import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import type { OutboxEventRow, OutboxHandler } from './outbox-handler';
import { OutboxHandlerRegistry } from './outbox-handler.registry';
import { OutboxRelay } from './outbox-relay';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');
const configStub = { get: () => 0 } as unknown as ConfigService;

/** Records every invocation (to prove at-least-once) but its EFFECT is a Set keyed by aggregateId
 *  (idempotent — re-delivery of the same event leaves the effect unchanged). */
class FakeHandler implements OutboxHandler {
  calls = 0;
  readonly received: string[] = [];
  readonly effects = new Set<string>();
  shouldThrow = false;
  constructor(readonly eventType: string) {}
  handle(event: OutboxEventRow): Promise<void> {
    this.calls += 1;
    this.received.push(event.aggregateId);
    if (this.shouldThrow) throw new Error('handler boom');
    this.effects.add(event.aggregateId);
    return Promise.resolve();
  }
}

describe('OutboxRelay (PGlite)', () => {
  let pg: PGlite;
  let db: DrizzleDB;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
  });

  afterAll(async () => {
    await pg.close();
  });

  // Clean slate so each test's runOnce only sees its own events.
  beforeEach(async () => {
    await pg.query(`update outbox_events set published_at = now() where published_at is null`);
  });

  function relayWith(...handlers: OutboxHandler[]): OutboxRelay {
    const registry = new OutboxHandlerRegistry();
    for (const h of handlers) registry.register(h);
    return new OutboxRelay(db, registry, configStub);
  }
  async function emit(eventType: string, aggregateId = randomUUID()): Promise<string> {
    const r = await pg.query<{ id: string }>(
      `insert into outbox_events (aggregate_type, aggregate_id, event_type, payload) values ('test',$1,$2,'{}'::jsonb) returning id`,
      [aggregateId, eventType],
    );
    return r.rows[0]!.id;
  }
  async function publishedAt(id: string): Promise<string | null> {
    const r = await pg.query<{ p: string | null }>(
      `select published_at as p from outbox_events where id=$1`,
      [id],
    );
    return r.rows[0]!.p;
  }

  it('dispatches unpublished events oldest-first and marks them published', async () => {
    const handler = new FakeHandler('a.event');
    const relay = relayWith(handler);
    const a1 = randomUUID();
    const a2 = randomUUID();
    const e1 = await emit('a.event', a1);
    const e2 = await emit('a.event', a2);

    const processed = await relay.runOnce();

    expect(processed).toBe(2);
    expect(handler.received).toEqual([a1, a2]); // created_at order
    expect(await publishedAt(e1)).not.toBeNull();
    expect(await publishedAt(e2)).not.toBeNull();
  });

  it('at-least-once: a re-delivered event invokes the handler again but the effect stays once', async () => {
    const handler = new FakeHandler('b.event');
    const relay = relayWith(handler);
    const agg = randomUUID();
    const id = await emit('b.event', agg);

    await relay.runOnce();
    expect(handler.calls).toBe(1);

    // Simulate a crash that lost the published mark ⇒ the event is redelivered.
    await pg.query(`update outbox_events set published_at = null where id=$1`, [id]);
    await relay.runOnce();

    expect(handler.calls).toBe(2); // delivered twice (at-least-once)
    expect(handler.effects.size).toBe(1); // idempotent — effect applied once
    expect(await publishedAt(id)).not.toBeNull();
  });

  it('leaves an event unpublished when its handler throws (retried next poll)', async () => {
    const handler = new FakeHandler('c.event');
    handler.shouldThrow = true;
    const relay = relayWith(handler);
    const id = await emit('c.event');

    const processed = await relay.runOnce();

    expect(processed).toBe(0);
    expect(await publishedAt(id)).toBeNull(); // not marked → will retry

    // Once the handler recovers, the next poll publishes it.
    handler.shouldThrow = false;
    await relay.runOnce();
    expect(await publishedAt(id)).not.toBeNull();
  });

  it('marks an event with no registered handler as published (consumed by zero handlers)', async () => {
    const relay = relayWith(new FakeHandler('something.else'));
    const id = await emit('unhandled.event');

    const processed = await relay.runOnce();

    expect(processed).toBe(1);
    expect(await publishedAt(id)).not.toBeNull();
  });
});
