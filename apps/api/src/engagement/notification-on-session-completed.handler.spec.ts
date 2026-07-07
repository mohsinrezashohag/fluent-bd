import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import type { OutboxEventRow } from '../platform/outbox-handler';
import { OutboxHandlerRegistry } from '../platform/outbox-handler.registry';
import { NotificationOnSessionCompletedHandler } from './notification-on-session-completed.handler';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

function sessionCompletedEvent(learnerUserId: string): OutboxEventRow {
  const now = new Date();
  return {
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    metadata: {},
    aggregateType: 'session',
    aggregateId: randomUUID(),
    eventType: 'session.completed',
    payload: { learnerUserId },
    publishedAt: null,
  } as OutboxEventRow;
}

describe('NotificationOnSessionCompletedHandler (PGlite)', () => {
  let pg: PGlite;
  let handler: NotificationOnSessionCompletedHandler;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    handler = new NotificationOnSessionCompletedHandler(db, new OutboxHandlerRegistry());
  });

  afterAll(async () => {
    await pg.close();
  });

  async function notificationCount(userId: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from notifications where user_id=$1`,
      [userId],
    );
    return Number(r.rows[0]!.n);
  }

  it('queues a learner notification, idempotently (re-delivery is a no-op)', async () => {
    const learner = randomUUID();
    const event = sessionCompletedEvent(learner);

    await handler.handle(event);
    await handler.handle(event); // at-least-once redelivery

    expect(await notificationCount(learner)).toBe(1); // exactly one, despite two deliveries
  });

  it('does nothing when the event has no learner', async () => {
    const event = { ...sessionCompletedEvent(randomUUID()), payload: {} } as OutboxEventRow;
    await expect(handler.handle(event)).resolves.toBeUndefined();
  });
});
