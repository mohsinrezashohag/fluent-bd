/**
 * OpenAPI response DTOs for the back-office payout endpoints (CLAUDE.md §6/§9). Plain typed classes —
 * the swagger CLI plugin fills `@ApiProperty` from the field types.
 */
export class PayoutDto {
  id!: string;
  runId!: string;
  tutorUserId!: string;
  amountMinor!: number;
  currency!: string;
  status!: string;
  method!: string;
  disbursementProvider!: string;
  providerRef!: string | null;
  processedAt!: string | null;
}

export class PayoutRunDto {
  id!: string;
  status!: string;
  scheduledFor!: string;
  totals!: Record<string, unknown>;
  payouts!: PayoutDto[];
}

/** Run-level summary for the back-office list (no per-payout array; counts instead). */
export class PayoutRunSummaryDto {
  id!: string;
  status!: string;
  scheduledFor!: string;
  totals!: Record<string, unknown>;
  payoutCount!: number;
  pendingCount!: number;
  sentCount!: number;
  failedCount!: number;
  createdAt!: string;
}
