import {
  BadRequestException,
  Inject,
  Injectable,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { DrizzleTx } from '../database/drizzle.types';
import type { ChargeMeta } from './earnings.repository';
import { EarningsRepository } from './earnings.repository';
import { EntitlementsRepository } from './entitlements.repository';
import type { LedgerEntryInput } from './ledger-posting.service';
import { LedgerPostingService } from './ledger-posting.service';
import { ENTRY_TYPE, LEDGER_ACCOUNT, REF_TYPE } from './payments.constants';
import {
  SEAT_ELIGIBILITY,
  type SeatCoverage,
  type SeatEligibilityPort,
} from './seat-eligibility.port';
import { WalletsRepository } from './wallets.repository';

/** Context handed to the caller's `onCharged` hook, which runs inside the ledger post transaction. */
export interface ChargedContext {
  txnGroupId: string;
  fundedByEntitlement: boolean;
}

export interface ChargeSessionInput {
  sessionId: string;
  learnerUserId: string;
  tutorUserId: string;
  currency: string;
  /** Total lesson price in minor units (gross = platform fee + tutor net). */
  grossMinor: number;
  /** Platform commission in minor units. */
  feeMinor: number;
  minutes: number;
  rateMinor?: number;
  /**
   * Optional caller hook run INSIDE the ledger post transaction (after the earning is booked), so the
   * caller's writes — e.g. a transactional-outbox emit — commit atomically with the ledger. Skipped
   * on an idempotent replay (the post never re-runs onPosted). Throwing here rolls the whole charge back.
   */
  onCharged?: (tx: DrizzleTx, ctx: ChargedContext) => Promise<void>;
}

export interface ChargeResult {
  txnGroupId: string;
  fundedByEntitlement: boolean;
  alreadyCharged: boolean;
}

/**
 * Charges a completed session (CLAUDE.md §6.8 / TD §2.11). Charging order: consume a valid
 * entitlement first; only if none applies, debit the money wallet. Either way the value is split
 * (platform fee + tutor net) and a tutor_earning is booked — all atomic with the ledger post and
 * idempotent per session (a session charges once even if completion fires twice).
 */
@Injectable()
export class LessonChargeService {
  constructor(
    private readonly posting: LedgerPostingService,
    private readonly wallets: WalletsRepository,
    private readonly entitlements: EntitlementsRepository,
    private readonly earnings: EarningsRepository,
    // Provided by the B2B context (@Global) — absent in payments-only unit tests, where seats are skipped.
    @Optional() @Inject(SEAT_ELIGIBILITY) private readonly seatEligibility?: SeatEligibilityPort,
  ) {}

  async chargeSession(input: ChargeSessionInput): Promise<ChargeResult> {
    const netMinor = input.grossMinor - input.feeMinor;
    if (input.grossMinor <= 0 || input.feeMinor < 0 || netMinor < 0) {
      throw new BadRequestException({ code: 'invalid_charge', message: 'Invalid charge amounts.' });
    }

    // Fast path: a session is charged once.
    const existing = await this.earnings.findBySession(input.sessionId);
    if (existing) {
      const meta = existing.metadata as ChargeMeta;
      return {
        txnGroupId: meta.txnGroupId,
        fundedByEntitlement: meta.fundedByEntitlement,
        alreadyCharged: true,
      };
    }

    // Charging order (§6.8): an existing entitlement (pack/pass/claimed seat) first; else a B2B seat
    // claim if the learner's org has spare capacity; else the wallet.
    const currentEntitlement = await this.entitlements.findValidForLearner(input.learnerUserId);
    const seatClaim = currentEntitlement ? null : await this.resolveSeatClaim(input.learnerUserId);
    const fundedByEntitlement = currentEntitlement !== null || seatClaim !== null;

    const entries = fundedByEntitlement
      ? this.entitlementEntries(input, netMinor)
      : await this.walletEntries(input, netMinor);

    const posted = await this.posting.post(
      {
        idempotencyKey: `charge:${input.sessionId}`,
        currency: input.currency,
        entries: entries.filter((e) => e.amountMinor > 0),
      },
      async (tx, txnGroupId) => {
        let entitlement = currentEntitlement;
        if (!entitlement && seatClaim) {
          // Lazily claim the seat for this member (idempotent per member+subscription).
          entitlement = await this.entitlements.claimSeatWithinTx(tx, {
            ownerUserId: input.learnerUserId,
            sourceOrgSubscriptionId: seatClaim.orgSubscriptionId,
            expiresAt: seatClaim.periodEnd,
          });
        }
        if (entitlement) await this.entitlements.consume(tx, entitlement);
        await this.earnings.book(tx, {
          tutorUserId: input.tutorUserId,
          sessionId: input.sessionId,
          minutes: input.minutes,
          rateMinor: input.rateMinor ?? 0,
          grossMinor: input.grossMinor,
          feeMinor: input.feeMinor,
          netMinor,
          currency: input.currency,
          meta: {
            txnGroupId,
            learnerUserId: input.learnerUserId,
            fundedByEntitlement,
            entitlementId: entitlement?.id,
          },
        });
        if (input.onCharged) await input.onCharged(tx, { txnGroupId, fundedByEntitlement });
      },
    );

    return {
      txnGroupId: posted.txnGroupId,
      fundedByEntitlement,
      alreadyCharged: posted.idempotent,
    };
  }

  /** Is the learner covered by an org seat subscription with spare capacity? Returns the coverage to
   *  claim against, or null. The actual claim happens in the post transaction (atomic, idempotent). */
  private async resolveSeatClaim(learnerUserId: string): Promise<SeatCoverage | null> {
    if (!this.seatEligibility) return null;
    const coverage = await this.seatEligibility.findCoverageForUser(learnerUserId);
    if (!coverage) return null;
    const claimed = await this.entitlements.countActiveSeatsForSubscription(
      coverage.orgSubscriptionId,
    );
    return claimed < coverage.seats ? coverage : null;
  }

  /** Entitlement-funded consumption — see ENTITLEMENT_ACCOUNTING in payments.constants.ts. The gross
   *  was recognised to platform_revenue at purchase; consuming a lesson reclassifies the tutor's net
   *  into tutor_payable, leaving the platform's fee. */
  private entitlementEntries(input: ChargeSessionInput, netMinor: number): LedgerEntryInput[] {
    const ref = {
      entryType: ENTRY_TYPE.LESSON_SPEND,
      refType: REF_TYPE.SESSION,
      refId: input.sessionId,
    };
    return [
      {
        accountCode: LEDGER_ACCOUNT.PLATFORM_REVENUE,
        direction: 'debit',
        amountMinor: netMinor,
        ...ref,
      },
      {
        accountCode: LEDGER_ACCOUNT.TUTOR_PAYABLE,
        direction: 'credit',
        amountMinor: netMinor,
        ...ref,
      },
    ];
  }

  /** Wallet-funded: debit the learner's wallet for the gross, split into platform fee + tutor net. */
  private async walletEntries(
    input: ChargeSessionInput,
    netMinor: number,
  ): Promise<LedgerEntryInput[]> {
    const wallet = await this.wallets.findOrCreate(input.learnerUserId, input.currency);
    if (wallet.balanceCachedMinor < input.grossMinor) {
      throw new UnprocessableEntityException({
        code: 'insufficient_funds',
        message: 'Wallet balance is too low for this lesson.',
      });
    }
    const ref = {
      entryType: ENTRY_TYPE.LESSON_SPEND,
      refType: REF_TYPE.SESSION,
      refId: input.sessionId,
    };
    return [
      {
        accountCode: LEDGER_ACCOUNT.USER_WALLET,
        direction: 'debit',
        amountMinor: input.grossMinor,
        walletId: wallet.id,
        ...ref,
      },
      {
        accountCode: LEDGER_ACCOUNT.PLATFORM_REVENUE,
        direction: 'credit',
        amountMinor: input.feeMinor,
        ...ref,
      },
      {
        accountCode: LEDGER_ACCOUNT.TUTOR_PAYABLE,
        direction: 'credit',
        amountMinor: netMinor,
        ...ref,
      },
    ];
  }
}
