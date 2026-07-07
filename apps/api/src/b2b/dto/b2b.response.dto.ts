/**
 * OpenAPI response DTOs for the B2B org/seat-billing endpoints (CLAUDE.md §9; TD §2.9). Plain typed
 * classes — the swagger CLI plugin fills `@ApiProperty` from the field types. Money is integer minor units.
 */
export class OrgDto {
  id!: string;
  name!: string;
  marketId!: string | null;
  status!: string;
  createdAt!: string;
}

export class MemberDto {
  id!: string;
  orgId!: string;
  userId!: string;
  role!: string;
  createdAt!: string;
}

export class OrgWithMembershipDto {
  org!: OrgDto;
  membership!: MemberDto;
}

export class SubscriptionDto {
  id!: string;
  orgId!: string;
  seats!: number;
  plan!: string;
  periodStart!: string | null;
  periodEnd!: string | null;
  status!: string;
  invoiceId!: string | null;
}

export class InvoiceSummaryDto {
  id!: string;
  currency!: string;
  totalMinor!: number;
  status!: string;
}

export class CreateSubscriptionResultDto {
  subscription!: SubscriptionDto;
  invoice!: InvoiceSummaryDto;
  redirectUrl!: string;
  paymentTransactionId!: string;
}

export class InvoiceDto {
  id!: string;
  number!: string;
  payerType!: string;
  payerId!: string;
  currency!: string;
  subtotalMinor!: number;
  taxMinor!: number;
  totalMinor!: number;
  status!: string;
  issuedAt!: string | null;
  paidAt!: string | null;
  createdAt!: string;
}

export class InvoiceLineItemDto {
  description!: string;
  quantity!: number;
  unitPriceMinor!: number;
  amountMinor!: number;
}

export class InvoiceDetailDto extends InvoiceDto {
  lineItems!: InvoiceLineItemDto[];
}
