import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { EntitlementsRepository } from '../payments/entitlements.repository';
import { InvoicesRepository } from '../payments/invoices.repository';
import { LedgerPostingService } from '../payments/ledger-posting.service';
import { SeatBillingService } from '../payments/seat-billing.service';
import { OutboxService } from '../platform/outbox.service';
import type { OutboxEventRow } from '../platform/outbox-handler';
import { OutboxHandlerRegistry } from '../platform/outbox-handler.registry';
import { MockPaymentProvider } from '../providers/payment/mock-payment.provider';
import { B2B_SEAT_UNIT_PRICE_MINOR, ORG_MEMBER_ROLE } from './b2b.constants';
import { OrgSeatEligibilityProvider } from './org-seat-eligibility.provider';
import { OrganizationsRepository } from './organizations.repository';
import { OrganizationsService } from './organizations.service';
import { SeatSubscriptionPaidHandler } from './seat-subscription-paid.handler';
import { SubscriptionsService } from './subscriptions.service';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');
const configStub = {
  get: (key: string, def?: unknown) =>
    key === 'payment.webhookSecret' ? 'test-webhook-secret' : def,
} as unknown as ConfigService;

function paidEvent(orgSubscriptionId: string): OutboxEventRow {
  const now = new Date();
  return {
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    metadata: {},
    aggregateType: 'org_subscription',
    aggregateId: orgSubscriptionId,
    eventType: 'org_subscription.paid',
    payload: { orgSubscriptionId },
    publishedAt: null,
  } as OutboxEventRow;
}

describe('SubscriptionsService (PGlite)', () => {
  let pg: PGlite;
  let repo: OrganizationsRepository;
  let orgs: OrganizationsService;
  let subscriptions: SubscriptionsService;
  let paidHandler: SeatSubscriptionPaidHandler;
  let eligibility: OrgSeatEligibilityProvider;

  async function adminOrg(): Promise<{ admin: string; orgId: string }> {
    const admin = randomUUID();
    const { org } = await orgs.createOrg(admin, { name: 'Acme' });
    return { admin, orgId: org.id };
  }

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    await pg.exec(
      `insert into ledger_accounts (code, kind) values ('gateway_clearing','asset'),('platform_revenue','revenue')`,
    );
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    repo = new OrganizationsRepository(db);
    const seatBilling = new SeatBillingService(
      db,
      new MockPaymentProvider(configStub),
      new LedgerPostingService(db),
      new InvoicesRepository(db),
      new EntitlementsRepository(db),
      new OutboxService(db),
    );
    orgs = new OrganizationsService(db, repo, seatBilling);
    subscriptions = new SubscriptionsService(db, repo, orgs, seatBilling);
    paidHandler = new SeatSubscriptionPaidHandler(repo, new OutboxHandlerRegistry());
    eligibility = new OrgSeatEligibilityProvider(repo);
  });

  afterAll(async () => {
    await pg.close();
  });

  it('an admin buys seats: a pending subscription + an issued invoice + a redirect', async () => {
    const { admin, orgId } = await adminOrg();

    const res = await subscriptions.createSubscription(admin, orgId, {
      seats: 5,
      plan: 'Team',
      period: 'monthly',
    });

    expect(res.subscription.status).toBe('pending');
    expect(res.subscription.seats).toBe(5);
    expect(res.invoice.totalMinor).toBe(5 * B2B_SEAT_UNIT_PRICE_MINOR);
    expect(res.invoice.status).toBe('issued');
    expect(res.redirectUrl).toBeTruthy();
    expect(res.paymentTransactionId).toBeTruthy();

    const sub = await repo.findSubscriptionById(res.subscription.id);
    expect(sub?.invoiceId).toBe(res.invoice.id); // subscription linked to its invoice
  });

  it('forbids a non-admin (learner member or outsider) from buying seats', async () => {
    const { admin, orgId } = await adminOrg();
    const learner = randomUUID();
    await orgs.addMember(admin, orgId, { userId: learner, role: ORG_MEMBER_ROLE.LEARNER });

    const dto = { seats: 2, plan: 'Team', period: 'monthly' };
    await expect(subscriptions.createSubscription(learner, orgId, dto)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(subscriptions.createSubscription(randomUUID(), orgId, dto)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('activates the subscription on the paid event, unlocking seat eligibility for members only', async () => {
    const { admin, orgId } = await adminOrg();
    const res = await subscriptions.createSubscription(admin, orgId, {
      seats: 3,
      plan: 'Team',
      period: 'monthly',
    });

    // Pending → not yet covered.
    expect(await eligibility.findCoverageForUser(admin)).toBeNull();

    await paidHandler.handle(paidEvent(res.subscription.id));
    expect((await repo.findSubscriptionById(res.subscription.id))?.status).toBe('active');

    // A member is now covered; an outsider is not.
    const coverage = await eligibility.findCoverageForUser(admin);
    expect(coverage?.orgSubscriptionId).toBe(res.subscription.id);
    expect(coverage?.seats).toBe(3);
    expect(await eligibility.findCoverageForUser(randomUUID())).toBeNull();
  });
});
