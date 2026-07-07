/**
 * OpenAPI response DTOs for the payments endpoints (CLAUDE.md §6/§9). Plain typed classes — the swagger
 * CLI plugin fills `@ApiProperty` from the field types. Money is integer minor units (§6.3).
 */
export class PaymentInitiationDto {
  /** Hosted gateway redirect URL (no card data on our servers — §6.5). */
  redirectUrl!: string;
  paymentTransactionId!: string;
}

export class WalletBalanceDto {
  id!: string;
  currency!: string;
  balanceMinor!: number;
}

export class WalletBalancesDto {
  wallets!: WalletBalanceDto[];
}

export class LedgerEntryDto {
  id!: string;
  txnGroupId!: string;
  direction!: 'debit' | 'credit';
  amountMinor!: number;
  currency!: string;
  entryType!: string;
  refType!: string | null;
  refId!: string | null;
  createdAt!: string;
}

export class EntitlementDto {
  id!: string;
  /** lesson_pack | pass | bundle | seat. */
  kind!: string;
  /** Remaining lessons for a pack; null for a pass/seat (unlimited within its period). */
  remainingUnits!: number | null;
  expiresAt!: string | null;
  status!: string;
  sourcePurchaseId!: string | null;
  createdAt!: string;
}

export class ReceiptDto {
  id!: string;
  number!: string;
  currency!: string;
  subtotalMinor!: number;
  taxMinor!: number;
  totalMinor!: number;
  status!: string;
  issuedAt!: string | null;
  paidAt!: string | null;
  pdfRef!: string | null;
  createdAt!: string;
}

export class ReceiptLineItemDto {
  id!: string;
  description!: string;
  quantity!: number;
  unitPriceMinor!: number;
  amountMinor!: number;
}

export class ReceiptDetailDto {
  id!: string;
  number!: string;
  currency!: string;
  subtotalMinor!: number;
  taxMinor!: number;
  totalMinor!: number;
  status!: string;
  issuedAt!: string | null;
  paidAt!: string | null;
  pdfRef!: string | null;
  createdAt!: string;
  lineItems!: ReceiptLineItemDto[];
}
