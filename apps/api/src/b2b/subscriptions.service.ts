import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import {
  SeatBillingService,
  type InvoiceDetailView,
  type InvoiceView,
} from '../payments/seat-billing.service';
import {
  B2B_CURRENCY,
  B2B_SEAT_UNIT_PRICE_MINOR,
  SUBSCRIPTION_PERIODS,
  type SubscriptionPeriod,
} from './b2b.constants';
import type { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { OrganizationsService } from './organizations.service';
import { OrganizationsRepository, type OrgSubscriptionRow } from './organizations.repository';

const MS_PER_DAY = 86_400_000;

export interface SubscriptionView {
  id: string;
  orgId: string;
  seats: number;
  plan: string;
  periodStart: string | null;
  periodEnd: string | null;
  status: string;
  invoiceId: string | null;
}

export interface CreateSubscriptionResult {
  subscription: SubscriptionView;
  invoice: { id: string; currency: string; totalMinor: number; status: string };
  redirectUrl: string;
  paymentTransactionId: string;
}

export interface InvoiceListResult {
  invoices: InvoiceView[];
  nextCursor: string | null;
}

/**
 * Org seat subscriptions (B2B, TD §2.9). Admin-only (per-resource, via OrganizationsService). Creating a
 * subscription issues an `organization` invoice + a gateway redirect through the payments-owned
 * SeatBillingService (§7 — B2B never touches payments tables). The org pays per invoice; it has no wallet.
 * Seats are capacity claimed lazily at lesson time, not issued here.
 */
@Injectable()
export class SubscriptionsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly repo: OrganizationsRepository,
    private readonly orgs: OrganizationsService,
    private readonly seatBilling: SeatBillingService,
  ) {}

  async createSubscription(
    callerUserId: string,
    orgId: string,
    dto: CreateSubscriptionDto,
  ): Promise<CreateSubscriptionResult> {
    await this.orgs.assertAdmin(orgId, callerUserId);

    const now = new Date();
    const days = SUBSCRIPTION_PERIODS[dto.period as SubscriptionPeriod];
    const periodEnd = new Date(now.getTime() + days * MS_PER_DAY);

    const subscription = await this.db.transaction((tx) =>
      this.repo.createSubscriptionWithinTx(tx, {
        orgId,
        seats: dto.seats,
        plan: dto.plan,
        periodStart: now,
        periodEnd,
      }),
    );

    const opened = await this.seatBilling.openSeatSubscriptionInvoice({
      orgId,
      orgSubscriptionId: subscription.id,
      seats: dto.seats,
      unitPriceMinor: B2B_SEAT_UNIT_PRICE_MINOR,
      currency: B2B_CURRENCY,
      planLabel: dto.plan,
    });
    await this.repo.linkSubscriptionInvoice(subscription.id, opened.invoiceId);

    return {
      subscription: toSubscriptionView({ ...subscription, invoiceId: opened.invoiceId }),
      invoice: {
        id: opened.invoiceId,
        currency: B2B_CURRENCY,
        totalMinor: opened.totalMinor,
        status: 'issued',
      },
      redirectUrl: opened.redirectUrl,
      paymentTransactionId: opened.paymentTransactionId,
    };
  }

  async listInvoices(
    callerUserId: string,
    orgId: string,
    limit: number,
    cursor: string | null,
  ): Promise<InvoiceListResult> {
    await this.orgs.assertAdmin(orgId, callerUserId);
    return this.seatBilling.listOrgInvoices(orgId, limit, cursor);
  }

  async getInvoice(
    callerUserId: string,
    orgId: string,
    invoiceId: string,
  ): Promise<InvoiceDetailView> {
    await this.orgs.assertAdmin(orgId, callerUserId);
    const invoice = await this.seatBilling.getOrgInvoice(orgId, invoiceId);
    if (!invoice) {
      throw new NotFoundException({ code: 'invoice_not_found', message: 'Invoice not found.' });
    }
    return invoice;
  }
}

function toSubscriptionView(row: OrgSubscriptionRow): SubscriptionView {
  return {
    id: row.id,
    orgId: row.orgId,
    seats: row.seats,
    plan: row.plan,
    periodStart: row.periodStart ? row.periodStart.toISOString() : null,
    periodEnd: row.periodEnd ? row.periodEnd.toISOString() : null,
    status: row.status,
    invoiceId: row.invoiceId,
  };
}
