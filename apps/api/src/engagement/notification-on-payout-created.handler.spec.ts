import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import type { OutboxEventRow } from '../platform/outbox-handler';
import { OutboxHandlerRegistry } from '../platform/outbox-handler.registry';
import { OutboxRelay } from '../platform/outbox-relay';
import { OutboxService } from '../platform/outbox.service';
import { NotificationOnPayoutCreatedHandler } from './notification-on-payout-created.handler';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

function payoutCreatedEvent(tutorUserId: string | undefined): OutboxEventRow {
  const now = new Date();
  return {
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    metadata: {},
    aggregateType: 'payout',
    aggregateId: randomUUID(),
    eventType: 'payout.created',
    payload: { payoutId: randomUUID(), tutorUserId, amountMinor: 8000, currency: 'BDT' },
    publishedAt: null,
  } as OutboxEventRow;
}

const configStub = { get: () => 0 } as unknown as ConfigService;

describe('NotificationOnPayoutCreatedHandler (PGlite)', () => {
  let pg: PGlite;
  let db: DrizzleDB;
  let handler: NotificationOnPayoutCreatedHandler;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    handler = new NotificationOnPayoutCreatedHandler(db, new OutboxHandlerRegistry());
  });

  afterAll(async () => {
    await pg.close();
  });

  async function tutorNotifications(
    userId: string,
  ): Promise<Array<{ template: string; channel: string }>> {
    const r = await pg.query<{ template: string; channel: string }>(
      `select template, channel from notifications where user_id=$1`,
      [userId],
    );
    return r.rows;
  }

  it('queues a tutor notification for the payout, idempotently (re-delivery is a no-op)', async () => {
    const tutor = randomUUID();
    const event = payoutCreatedEvent(tutor);

    await handler.handle(event);
    await handler.handle(event); // at-least-once redelivery

    const rows = await tutorNotifications(tutor);
    expect(rows).toHaveLength(1); // exactly one, despite two deliveries
    expect(rows[0]).toEqual({ template: 'payout_created', channel: 'inapp' });
  });

  it('notifies the payout’s tutor (not anyone else)', async () => {
    const tutor = randomUUID();
    await handler.handle(payoutCreatedEvent(tutor));
    expect(await tutorNotifications(tutor)).toHaveLength(1);
    expect(await tutorNotifications(randomUUID())).toHaveLength(0);
  });

  it('does nothing when the event has no tutor', async () => {
    await expect(handler.handle(payoutCreatedEvent(undefined))).resolves.toBeUndefined();
  });

  it('self-registers so the relay dispatches payout.created to it', async () => {
    const tutor = randomUUID();
    const registry = new OutboxHandlerRegistry();
    new NotificationOnPayoutCreatedHandler(db, registry).onModuleInit(); // self-register
    const relay = new OutboxRelay(db, registry, configStub);

    // Emit a real payout.created into the outbox, then drain.
    await new OutboxService(db).write({
      aggregateType: 'payout',
      aggregateId: randomUUID(),
      eventType: 'payout.created',
      payload: { payoutId: randomUUID(), tutorUserId: tutor, amountMinor: 5000, currency: 'BDT' },
    });
    await relay.runOnce();

    expect(await tutorNotifications(tutor)).toEqual([
      { template: 'payout_created', channel: 'inapp' },
    ]);
  });
});
