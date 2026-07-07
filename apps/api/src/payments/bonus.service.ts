import { Injectable } from '@nestjs/common';
import { LedgerPostingService, type OnPosted } from './ledger-posting.service';
import { ENTRY_TYPE, LEDGER_ACCOUNT, REF_TYPE } from './payments.constants';
import { WalletsRepository } from './wallets.repository';

export interface GrantReferralBonusInput {
  referrerUserId: string;
  referralId: string;
  amountMinor: number;
  currency: string;
}

export interface BonusResult {
  txnGroupId: string;
  idempotent: boolean;
}

/**
 * Platform-funded bonus credits to a user's money wallet (TD §2.11 — a granted referral reward posts a
 * `bonus` ledger entry). This is the payments-owned money flow other contexts (engagement) call instead
 * of touching the ledger/wallets directly (§7). Balanced (debit `promo` / credit `user_wallet`) and
 * idempotent per referral via the ledger key (§6).
 */
@Injectable()
export class BonusService {
  constructor(
    private readonly posting: LedgerPostingService,
    private readonly wallets: WalletsRepository,
  ) {}

  /** Credit the referrer's wallet with the referral bonus. Idempotent per referral — a repeated call
   *  returns the original group and never double-credits. `onPosted` runs in the post tx (e.g. to flip
   *  the referral to `granted` atomically) and is skipped on an idempotent replay. */
  async grantReferralBonus(
    input: GrantReferralBonusInput,
    onPosted?: OnPosted,
  ): Promise<BonusResult> {
    const wallet = await this.wallets.findOrCreate(input.referrerUserId, input.currency);
    const ref = {
      entryType: ENTRY_TYPE.BONUS,
      refType: REF_TYPE.REFERRAL,
      refId: input.referralId,
    };
    const posted = await this.posting.post(
      {
        idempotencyKey: `referral_bonus:${input.referralId}`,
        currency: input.currency,
        entries: [
          {
            accountCode: LEDGER_ACCOUNT.PROMO,
            direction: 'debit',
            amountMinor: input.amountMinor,
            ...ref,
          },
          {
            accountCode: LEDGER_ACCOUNT.USER_WALLET,
            direction: 'credit',
            amountMinor: input.amountMinor,
            walletId: wallet.id,
            ...ref,
          },
        ],
      },
      onPosted,
    );
    return { txnGroupId: posted.txnGroupId, idempotent: posted.idempotent };
  }
}
