import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { KycService } from '../identity/kyc.service';
import { LedgerPostingService } from '../payments/ledger-posting.service';
import { ENTRY_TYPE, LEDGER_ACCOUNT, REF_TYPE } from '../payments/payments.constants';
import { OutboxService } from '../platform/outbox.service';
import { DISBURSEMENT_PROVIDER } from '../providers/provider.tokens';
import type { DisbursementProvider } from '../providers/disbursement/disbursement-provider.interface';
import { PayoutEarningsRepository } from './payout-earnings.repository';
import { DEFAULT_DISBURSEMENT_METHOD, PAYOUT_STATUS, RUN_STATUS } from './payouts.constants';
import { PayoutsRepository, type PayoutRow, type PayoutRunRow } from './payouts.repository';

export interface RunPayoutInput {
  /** Pay just this tutor, or omit to pay every tutor with accrued earnings. */
  tutorUserId?: string;
  scheduledFor?: Date;
}

export interface PayoutRunSummary {
  run: PayoutRunRow;
  payouts: PayoutRow[];
  tutorsPaid: number;
  tutorsHeld: number;
}

/**
 * Tutor payout run — the money-out side (CLAUDE.md §6.6, TD §2.8/§2.11). For each eligible tutor it
 * atomically (via LedgerPostingService.post + onPosted): links the tutor's accrued earnings to a new
 * payout and flips them to `paid`, and posts the balanced group debit tutor_payable / credit
 * gateway_clearing. Then it disburses via the DisbursementProvider (the money-OUT rail, never the
 * collection gateway — §6.4). A tutor without approved KYC is held, not paid.
 */
@Injectable()
export class PayoutRunService {
  private readonly logger = new Logger(PayoutRunService.name);

  constructor(
    private readonly posting: LedgerPostingService,
    @Inject(DISBURSEMENT_PROVIDER) private readonly disbursement: DisbursementProvider,
    private readonly kyc: KycService,
    private readonly earnings: PayoutEarningsRepository,
    private readonly payouts: PayoutsRepository,
    private readonly outbox: OutboxService,
  ) {}

  async runPayout(input: RunPayoutInput = {}): Promise<PayoutRunSummary> {
    const run = await this.payouts.createRun(input.scheduledFor ?? new Date());
    const tutors = input.tutorUserId
      ? [input.tutorUserId]
      : await this.earnings.distinctTutorsWithAccrued();

    let tutorsPaid = 0;
    let tutorsHeld = 0;
    for (const tutorUserId of tutors) {
      const outcome = await this.processTutor(run.id, tutorUserId);
      if (outcome === 'paid') tutorsPaid += 1;
      else if (outcome === 'held') tutorsHeld += 1;
    }

    await this.payouts.finishRun(run.id, RUN_STATUS.DONE, { tutorsPaid, tutorsHeld });
    const created = await this.payouts.listPayoutsForRun(run.id);
    const refreshed = (await this.payouts.findRun(run.id)) ?? run;
    return { run: refreshed, payouts: created, tutorsPaid, tutorsHeld };
  }

  private async processTutor(
    runId: string,
    tutorUserId: string,
  ): Promise<'paid' | 'held' | 'skipped'> {
    // KYC gate (§10): no approved KYC → withhold, do not pay.
    const kycRecord = await this.kyc.findApprovedKyc(tutorUserId);
    if (!kycRecord) {
      await this.earnings.markHeldByTutor(tutorUserId);
      this.logger.warn(`Held payout for tutor ${tutorUserId}: no approved KYC.`);
      return 'held';
    }

    const accrued = await this.earnings.findAccruedByTutor(tutorUserId);
    if (accrued.length === 0) return 'skipped';

    const amountMinor = PayoutEarningsRepository.sumNet(accrued);
    const currency = accrued[0]!.currency;
    const earningIds = accrued.map((e) => e.id);
    const payoutId = randomUUID();

    // Atomic: ledger debit tutor_payable / credit gateway_clearing + link earnings + create payout.
    await this.posting.post(
      {
        idempotencyKey: `payout:${payoutId}`,
        currency,
        entries: [
          {
            accountCode: LEDGER_ACCOUNT.TUTOR_PAYABLE,
            direction: 'debit',
            amountMinor,
            entryType: ENTRY_TYPE.PAYOUT,
            refType: REF_TYPE.PAYOUT,
            refId: payoutId,
          },
          {
            accountCode: LEDGER_ACCOUNT.GATEWAY_CLEARING,
            direction: 'credit',
            amountMinor,
            entryType: ENTRY_TYPE.PAYOUT,
            refType: REF_TYPE.PAYOUT,
            refId: payoutId,
          },
        ],
      },
      async (tx) => {
        // Insert the payout first — tutor_earnings.payout_id has an immediate FK to payouts.id.
        await this.payouts.insertPayoutWithinTx(tx, {
          id: payoutId,
          runId,
          tutorUserId,
          amountMinor,
          currency,
          method: DEFAULT_DISBURSEMENT_METHOD,
          disbursementProvider: this.disbursement.name,
          status: PAYOUT_STATUS.PENDING,
          kycRecordId: kycRecord.id,
        });
        const updated = await this.earnings.markPaidWithinTx(tx, earningIds, payoutId);
        if (updated !== earningIds.length) {
          // Another run settled some of these earnings first — abort so the ledger is not double-debited.
          throw new ConflictException({
            code: 'payout_conflict',
            message: 'Earnings changed during payout; retry the run.',
          });
        }
        // Transactional outbox: the event commits atomically with the ledger debit + earnings-paid.
        await this.outbox.writeWithinTx(tx, {
          aggregateType: 'payout',
          aggregateId: payoutId,
          eventType: 'payout.created',
          payload: { payoutId, runId, tutorUserId, amountMinor, currency },
        });
      },
    );

    // Disburse OUTSIDE the transaction (external send). A failure leaves the payout retryable.
    await this.disburse(payoutId, amountMinor, currency, tutorUserId);
    return 'paid';
  }

  /** Re-attempt the disbursement for a non-sent payout (no ledger re-post). */
  async retryPayout(payoutId: string): Promise<PayoutRow> {
    const payout = await this.payouts.findPayout(payoutId);
    if (!payout) {
      throw new NotFoundException({ code: 'payout_not_found', message: 'Payout not found.' });
    }
    if (payout.status === PAYOUT_STATUS.SENT) return payout; // already disbursed (idempotent)

    await this.disburse(payoutId, payout.amountMinor, payout.currency, payout.tutorUserId);
    return (await this.payouts.findPayout(payoutId))!;
  }

  private async disburse(
    payoutId: string,
    amountMinor: number,
    currency: string,
    tutorUserId: string,
  ): Promise<void> {
    const result = await this.disbursement.disburse({
      reference: payoutId,
      amountMinor,
      currency,
      // Pilot placeholder; production resolves the tutor's bKash/bank handle.
      recipientRef: tutorUserId,
      method: DEFAULT_DISBURSEMENT_METHOD,
    });
    await this.payouts.updatePayoutResult(payoutId, {
      status: result.status === 'sent' ? PAYOUT_STATUS.SENT : PAYOUT_STATUS.FAILED,
      providerRef: result.providerRef,
      processedAt: new Date(),
    });
  }
}
