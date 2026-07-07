import { Injectable, NotFoundException } from '@nestjs/common';
import type { ChargeMeta, EarningRow } from './earnings.repository';
import { EarningsRepository } from './earnings.repository';
import { EntitlementsRepository } from './entitlements.repository';
import type { LedgerEntryInput } from './ledger-posting.service';
import { LedgerPostingService } from './ledger-posting.service';
import { EARNING_STATUS, ENTRY_TYPE, LEDGER_ACCOUNT, REF_TYPE } from './payments.constants';
import { WalletsRepository } from './wallets.repository';

export interface RefundResult {
  txnGroupId: string;
  alreadyRefunded: boolean;
}

/**
 * Refunds (incl. auto-refund on technical session failure) — TD §2.11. Reverses the original charge
 * as a NEW balanced group (the original immutable entries are never edited): credit the wallet back
 * / restore the entitlement, and debit platform_revenue + tutor_payable accordingly. Idempotent per
 * session and atomic with the entitlement restore + marking the earning reversed.
 */
@Injectable()
export class RefundService {
  constructor(
    private readonly posting: LedgerPostingService,
    private readonly wallets: WalletsRepository,
    private readonly entitlements: EntitlementsRepository,
    private readonly earnings: EarningsRepository,
  ) {}

  async refundSession(sessionId: string): Promise<RefundResult> {
    const earning = await this.earnings.findBySession(sessionId);
    if (!earning) {
      throw new NotFoundException({
        code: 'nothing_to_refund',
        message: 'Session has no charge to refund.',
      });
    }
    const meta = earning.metadata as ChargeMeta;
    if (earning.status === EARNING_STATUS.REVERSED) {
      return { txnGroupId: meta.txnGroupId, alreadyRefunded: true }; // already refunded
    }

    const entitlement = meta.entitlementId
      ? await this.entitlements.findById(meta.entitlementId)
      : null;

    const entries = meta.fundedByEntitlement
      ? this.entitlementReversal(earning)
      : await this.walletReversal(earning, meta);

    const posted = await this.posting.post(
      {
        idempotencyKey: `refund:${sessionId}`,
        currency: earning.currency,
        entries: entries.filter((e) => e.amountMinor > 0),
      },
      async (tx) => {
        if (meta.fundedByEntitlement && entitlement)
          await this.entitlements.restore(tx, entitlement);
        await this.earnings.markReversed(tx, sessionId);
      },
    );

    return { txnGroupId: posted.txnGroupId, alreadyRefunded: posted.idempotent };
  }

  /** Reverse of the entitlement charge: move the tutor's net back out of tutor_payable. */
  private entitlementReversal(earning: EarningRow): LedgerEntryInput[] {
    const ref = {
      entryType: ENTRY_TYPE.REFUND,
      refType: REF_TYPE.SESSION,
      refId: earning.sessionId!,
    };
    return [
      {
        accountCode: LEDGER_ACCOUNT.TUTOR_PAYABLE,
        direction: 'debit',
        amountMinor: earning.netMinor,
        ...ref,
      },
      {
        accountCode: LEDGER_ACCOUNT.PLATFORM_REVENUE,
        direction: 'credit',
        amountMinor: earning.netMinor,
        ...ref,
      },
    ];
  }

  /** Reverse of the wallet charge: credit the gross back to the learner's wallet, undo the split. */
  private async walletReversal(earning: EarningRow, meta: ChargeMeta): Promise<LedgerEntryInput[]> {
    const wallet = await this.wallets.findOrCreate(meta.learnerUserId, earning.currency);
    const ref = {
      entryType: ENTRY_TYPE.REFUND,
      refType: REF_TYPE.SESSION,
      refId: earning.sessionId!,
    };
    return [
      {
        accountCode: LEDGER_ACCOUNT.USER_WALLET,
        direction: 'credit',
        amountMinor: earning.grossMinor,
        walletId: wallet.id,
        ...ref,
      },
      {
        accountCode: LEDGER_ACCOUNT.PLATFORM_REVENUE,
        direction: 'debit',
        amountMinor: earning.feeMinor,
        ...ref,
      },
      {
        accountCode: LEDGER_ACCOUNT.TUTOR_PAYABLE,
        direction: 'debit',
        amountMinor: earning.netMinor,
        ...ref,
      },
    ];
  }
}
