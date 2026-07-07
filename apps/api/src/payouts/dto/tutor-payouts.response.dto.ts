/**
 * OpenAPI response DTOs for the tutor-facing earnings/payouts reads (CLAUDE.md §6/§9). Plain typed
 * classes — the @nestjs/swagger CLI plugin fills `@ApiProperty` from the field types. Money is integer
 * minor units.
 */
export class EarningViewDto {
  id!: string;
  sessionId!: string | null;
  minutes!: number;
  rateMinor!: number;
  grossMinor!: number;
  feeMinor!: number;
  /** What the tutor earns: gross − platform fee. */
  netMinor!: number;
  currency!: string;
  /** accrued | paid | held | reversed. */
  status!: string;
  /** Set once this earning is settled by a payout run. */
  payoutId!: string | null;
  createdAt!: string;
}

export class EarningsSummaryDto {
  /** Net owed but not yet paid. */
  accruedNetMinor!: number;
  /** Net already settled via payouts. */
  paidNetMinor!: number;
  /** Net withheld from payout (e.g. KYC pending). */
  heldNetMinor!: number;
  currency!: string | null;
}

export class TutorPayoutViewDto {
  id!: string;
  amountMinor!: number;
  currency!: string;
  /** pending | sent | failed. */
  status!: string;
  method!: string;
  disbursementProvider!: string;
  providerRef!: string | null;
  processedAt!: string | null;
  createdAt!: string;
}
