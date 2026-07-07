/**
 * OpenAPI response DTOs for the back-office finance/metrics reads (CLAUDE.md §6/§9; TD §2.12). Plain
 * typed classes — the swagger CLI plugin fills `@ApiProperty` from the field types. Read-only models.
 */
export class GatewaySettlementDto {
  paidCount!: number;
  paidMinor!: number;
}
export class LedgerTopupSummaryDto {
  topupCount!: number;
  topupMinor!: number;
}
export class ReconciliationCurrencyDto {
  currency!: string;
  gateway!: GatewaySettlementDto;
  ledger!: LedgerTopupSummaryDto;
  discrepancyMinor!: number;
  reconciled!: boolean;
}
export class ReconciliationDiscrepancyDto {
  /** `unrecorded_settlement` (paid, not ledgered) or `orphan_ledger_topup` (ledgered, not paid). */
  kind!: string;
  paymentTransactionId?: string;
  txnGroupId?: string;
  amountMinor!: number;
  currency!: string;
}
export class ReconciliationDto {
  date!: string;
  currencies!: ReconciliationCurrencyDto[];
  discrepancies!: ReconciliationDiscrepancyDto[];
}

export class LedgerAccountBalanceDto {
  code!: string;
  kind!: string;
  currency!: string | null;
  balanceMinor!: number;
  entryCount!: number;
}
export class LedgerIntegrityDto {
  currency!: string;
  sumMinor!: number;
  balanced!: boolean;
}
export class LedgerAccountsDto {
  accounts!: LedgerAccountBalanceDto[];
  integrity!: LedgerIntegrityDto[];
}

export class MetricsPeriodDto {
  from!: string;
  to!: string;
}
export class MetricsCountDto {
  active?: number;
  completed?: number;
}
export class MetricsRevenueDto {
  currency!: string | null;
  grossCollectedMinor!: number;
  platformRevenueMinor!: number;
}
export class MetricsTutorsDto {
  verified!: number;
  active!: number;
  utilisation!: number;
}
export class MetricsDto {
  period!: MetricsPeriodDto;
  learners!: MetricsCountDto;
  lessons!: MetricsCountDto;
  revenue!: MetricsRevenueDto;
  arpuMinor!: number;
  tutors!: MetricsTutorsDto;
  costPerLessonMinor!: number;
  costPerLessonPlaceholder!: boolean;
}
