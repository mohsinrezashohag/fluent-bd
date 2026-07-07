import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ForbiddenException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { TutorDirectoryService } from '../identity/tutor-directory.service';
import { TutorProfilesRepository } from '../identity/tutor-profiles.repository';
import { EarningsRepository } from '../payments/earnings.repository';
import { EntitlementsRepository } from '../payments/entitlements.repository';
import { LedgerPostingService } from '../payments/ledger-posting.service';
import { LessonChargeService } from '../payments/lesson-charge.service';
import { RefundService } from '../payments/refund.service';
import { WalletsRepository } from '../payments/wallets.repository';
import { OutboxService } from '../platform/outbox.service';
import type { MediaProvider } from '../providers/media/media-provider.interface';
import type { StorageProvider } from '../providers/storage/storage-provider.interface';
import { SessionsRepository } from './sessions.repository';
import { SessionsService } from './sessions.service';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

const fakeMedia: MediaProvider = {
  name: 'mock',
  createRoom: (i) => Promise.resolve({ roomId: `room_${randomUUID()}`, name: i.name }),
  issueJoinToken: (i) =>
    Promise.resolve({
      token: `tok_${i.identity}`,
      url: `mock://${i.roomId}`,
      expiresAt: '2099-01-01T00:00:00.000Z',
    }),
};
const fakeStorage: StorageProvider = {
  name: 'fake',
  put: (i) => Promise.resolve({ key: i.key, url: `mem://${i.key}`, size: 0 }),
  get: () => Promise.resolve(Buffer.from('')),
  getUrl: (k) => Promise.resolve(`mem://${k}`),
  delete: () => Promise.resolve(),
};

describe('SessionsService (PGlite — lifecycle + money wiring)', () => {
  let pg: PGlite;
  let db: DrizzleDB;
  let service: SessionsService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    await pg.exec(
      `insert into ledger_accounts (code, kind) values ('user_wallet','liability'),('platform_revenue','revenue'),('tutor_payable','liability'),('gateway_clearing','asset')`,
    );
    db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    const posting = new LedgerPostingService(db);
    const entitlements = new EntitlementsRepository(db);
    const earnings = new EarningsRepository(db);
    const wallets = new WalletsRepository(db);
    service = new SessionsService(
      db,
      fakeMedia,
      fakeStorage,
      new SessionsRepository(db),
      new TutorDirectoryService(new TutorProfilesRepository(db)),
      new LessonChargeService(posting, wallets, entitlements, earnings),
      new RefundService(posting, wallets, entitlements, earnings),
      new OutboxService(db),
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  const learnerActor = (id: string) => ({ id, roles: ['learner'] });

  async function verifiedTutor(): Promise<string> {
    const id = (
      await pg.query<{ id: string }>(`insert into users (phone) values ($1) returning id`, [
        `+8801${Math.floor(100000000 + Math.random() * 800000000)}`,
      ])
    ).rows[0]!.id;
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1,'verified')`, [id]);
    return id;
  }
  async function backdateStart(sessionId: string, minutesAgo: number): Promise<void> {
    await pg.query(`update sessions set started_at=$1 where id=$2`, [
      new Date(Date.now() - minutesAgo * 60_000),
      sessionId,
    ]);
  }
  async function createWallet(userId: string, balance: number): Promise<void> {
    await pg.query(
      `insert into wallets (owner_user_id, currency, balance_cached_minor) values ($1,'BDT',$2)`,
      [userId, balance],
    );
  }
  async function createLessonPack(userId: string, units: number): Promise<string> {
    return (
      await pg.query<{ id: string }>(
        `insert into entitlements (owner_user_id, kind, remaining_units, status) values ($1,'lesson_pack',$2,'active') returning id`,
        [userId, units],
      )
    ).rows[0]!.id;
  }
  async function earningRows(sessionId: string): Promise<Array<{ net: number; status: string }>> {
    const r = await pg.query<{ net: string; status: string }>(
      `select net_minor as net, status from tutor_earnings where session_id=$1`,
      [sessionId],
    );
    return r.rows.map((x) => ({ net: Number(x.net), status: x.status }));
  }
  async function groupSum(txnGroupId: string): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s
       from ledger_entries where txn_group_id=$1`,
      [txnGroupId],
    );
    return Number(r.rows[0]!.s);
  }
  async function totalLedger(): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s from ledger_entries`,
    );
    return Number(r.rows[0]!.s);
  }
  async function outboxEvents(aggregateId: string): Promise<string[]> {
    const r = await pg.query<{ event_type: string }>(
      `select event_type from outbox_events where aggregate_id=$1`,
      [aggregateId],
    );
    return r.rows.map((x) => x.event_type);
  }
  async function walletBalance(userId: string): Promise<number> {
    const r = await pg.query<{ b: string }>(
      `select coalesce((select balance_cached_minor from wallets where owner_user_id=$1),0) as b`,
      [userId],
    );
    return Number(r.rows[0]!.b);
  }

  it('starts a session: active, with a media room, two participants, and a learner join token', async () => {
    const learner = randomUUID();
    const tutor = await verifiedTutor();
    const started = await service.start(learner, { tutorId: tutor, mode: 'video' });

    expect(started.session.status).toBe('active');
    expect(started.join.roomId).toMatch(/^room_/);
    expect(started.join.token).toContain(learner);

    const row = await pg.query<{ room: string }>(
      `select metadata->>'roomId' as room from sessions where id=$1`,
      [started.session.id],
    );
    expect(row.rows[0]!.room).toBe(started.join.roomId);
    const parts = await pg.query<{ n: string }>(
      `select count(*) as n from session_participants where session_id=$1`,
      [started.session.id],
    );
    expect(Number(parts.rows[0]!.n)).toBe(2);
  });

  it('rejects starting a session with a non-verified tutor', async () => {
    await expect(
      service.start(randomUUID(), { tutorId: randomUUID(), mode: 'audio' }),
    ).rejects.toThrow();
  });

  it('completed end charges the wallet exactly once and emits session.completed', async () => {
    const learner = randomUUID();
    await createWallet(learner, 1_000_000);
    const tutor = await verifiedTutor();
    const { session } = await service.start(learner, { tutorId: tutor, mode: 'video' });
    await backdateStart(session.id, 30);

    const first = await service.end(learnerActor(learner), session.id, 'completed');
    expect(first.session.status).toBe('completed');
    expect(first.charge?.alreadyCharged).toBe(false);
    expect(first.charge?.fundedByEntitlement).toBe(false);
    expect(await walletBalance(learner)).toBeLessThan(1_000_000); // debited the gross
    expect(await groupSum(first.charge!.txnGroupId)).toBe(0);

    const earnings = await earningRows(session.id);
    expect(earnings).toHaveLength(1);
    expect(earnings[0]!.net).toBeGreaterThan(0);

    // Re-end is an idempotent no-op (terminal) — no second charge.
    const second = await service.end(learnerActor(learner), session.id, 'completed');
    expect(second.charge).toBeUndefined();
    expect(await earningRows(session.id)).toHaveLength(1);

    expect(await outboxEvents(session.id)).toEqual(['session.completed']);
  });

  it('completed end consumes an entitlement when one applies', async () => {
    const learner = randomUUID();
    const pack = await createLessonPack(learner, 5);
    const tutor = await verifiedTutor();
    const { session } = await service.start(learner, { tutorId: tutor, mode: 'audio' });
    await backdateStart(session.id, 20);

    const result = await service.end(learnerActor(learner), session.id, 'completed');
    expect(result.charge?.fundedByEntitlement).toBe(true);
    expect(await groupSum(result.charge!.txnGroupId)).toBe(0);

    const units = await pg.query<{ u: number }>(
      `select remaining_units as u from entitlements where id=$1`,
      [pack],
    );
    expect(units.rows[0]!.u).toBe(4); // decremented exactly one
    expect(await earningRows(session.id)).toHaveLength(1);
  });

  it('a 0-minute completed end does not charge', async () => {
    const learner = randomUUID();
    await createWallet(learner, 1_000_000);
    const tutor = await verifiedTutor();
    const { session } = await service.start(learner, { tutorId: tutor, mode: 'video' });

    const result = await service.end(learnerActor(learner), session.id, 'completed'); // no backdate
    expect(result.charge).toBeUndefined();
    expect(await earningRows(session.id)).toHaveLength(0);
    expect(await walletBalance(learner)).toBe(1_000_000);
  });

  it('a failed end on an uncharged session refunds nothing (graceful) and emits session.failed', async () => {
    const learner = randomUUID();
    const tutor = await verifiedTutor();
    const { session } = await service.start(learner, { tutorId: tutor, mode: 'video' });
    await backdateStart(session.id, 10);

    const result = await service.end(learnerActor(learner), session.id, 'failed');
    expect(result.session.status).toBe('failed');
    expect(result.refund).toBeUndefined(); // nothing to refund
    expect(await earningRows(session.id)).toHaveLength(0);
    expect(await outboxEvents(session.id)).toEqual(['session.failed']);
  });

  it('refund reverses a completed session charge (learner or staff), idempotently', async () => {
    const learner = randomUUID();
    await createWallet(learner, 1_000_000);
    const tutor = await verifiedTutor();
    const { session } = await service.start(learner, { tutorId: tutor, mode: 'video' });
    await backdateStart(session.id, 30);
    await service.end(learnerActor(learner), session.id, 'completed');

    // A stranger cannot refund.
    await expect(
      service.refund({ id: randomUUID(), roles: ['learner'] }, session.id),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const refund = await service.refund(learnerActor(learner), session.id);
    expect(refund.refund?.alreadyRefunded).toBe(false);
    expect((await earningRows(session.id))[0]!.status).toBe('reversed');

    const again = await service.refund({ id: randomUUID(), roles: ['staff'] }, session.id);
    expect(again.refund?.alreadyRefunded).toBe(true); // idempotent

    expect(await totalLedger()).toBe(0); // charge + reversal net to zero
  });

  it('transactional outbox: a failing emit rolls back the WHOLE charge (no ledger/earning/event, session active)', async () => {
    const learner = randomUUID();
    await createWallet(learner, 1_000_000);
    const tutor = await verifiedTutor();
    const { session } = await service.start(learner, { tutorId: tutor, mode: 'video' });
    await backdateStart(session.id, 30);

    // A SessionsService whose outbox emit throws inside the charge transaction.
    const throwingOutbox = {
      write: () => Promise.resolve(),
      writeWithinTx: () => Promise.reject(new Error('outbox down')),
    } as unknown as OutboxService;
    const svc = new SessionsService(
      db,
      fakeMedia,
      fakeStorage,
      new SessionsRepository(db),
      new TutorDirectoryService(new TutorProfilesRepository(db)),
      new LessonChargeService(
        new LedgerPostingService(db),
        new WalletsRepository(db),
        new EntitlementsRepository(db),
        new EarningsRepository(db),
      ),
      new RefundService(
        new LedgerPostingService(db),
        new WalletsRepository(db),
        new EntitlementsRepository(db),
        new EarningsRepository(db),
      ),
      throwingOutbox,
    );

    await expect(svc.end(learnerActor(learner), session.id, 'completed')).rejects.toThrow();

    // The emit is inside the ledger post tx ⇒ its failure rolls back everything.
    expect(await earningRows(session.id)).toHaveLength(0); // no earning booked
    expect(await walletBalance(learner)).toBe(1_000_000); // wallet not debited
    expect(await outboxEvents(session.id)).toEqual([]); // no event written
    const s = await pg.query<{ status: string }>(`select status from sessions where id=$1`, [
      session.id,
    ]);
    expect(s.rows[0]!.status).toBe('active'); // markEnded rolled back too
  });
});
