import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { NotificationsRepository } from './notifications.repository';
import { NotificationsService } from './notifications.service';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('NotificationsService (PGlite)', () => {
  let pg: PGlite;
  let service: NotificationsService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    service = new NotificationsService(new NotificationsRepository(db));
  });

  afterAll(async () => {
    await pg.close();
  });

  /** Insert a notification for a user; `ageMs` lets us order rows deterministically by created_at. */
  async function seed(userId: string, status = 'queued', ageMs = 0): Promise<string> {
    const r = await pg.query<{ id: string }>(
      `insert into notifications (user_id, channel, template, status, created_at)
       values ($1,'inapp','session_completed',$2, now() - ($3 || ' milliseconds')::interval) returning id`,
      [userId, status, ageMs],
    );
    return r.rows[0]!.id;
  }

  it('lists a user newest-first and paginates with a cursor (no overlap, terminates)', async () => {
    const user = randomUUID();
    const newest = await seed(user, 'queued', 0);
    const middle = await seed(user, 'queued', 1000);
    const oldest = await seed(user, 'queued', 2000);

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i++) {
      const page = await service.list(user, false, 2, cursor);
      seen.push(...page.notifications.map((n) => n.id));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toEqual([newest, middle, oldest]); // newest first, all pages, no dupes
    expect(new Set(seen).size).toBe(3);
  });

  it('only returns the requesting user (owner-scoped)', async () => {
    const me = randomUUID();
    const other = randomUUID();
    const mine = await seed(me);
    await seed(other);
    const page = await service.list(me, false, 20, null);
    expect(page.notifications.map((n) => n.id)).toEqual([mine]);
  });

  it('filters unread (excludes status=read)', async () => {
    const user = randomUUID();
    const unread = await seed(user, 'queued', 0);
    await seed(user, 'read', 1000);

    const all = await service.list(user, false, 20, null);
    expect(all.notifications).toHaveLength(2);

    const onlyUnread = await service.list(user, true, 20, null);
    expect(onlyUnread.notifications.map((n) => n.id)).toEqual([unread]);
  });

  it('marks a notification read (then it drops out of the unread list) and can un-read it', async () => {
    const user = randomUUID();
    const id = await seed(user, 'queued');

    const read = await service.markRead(user, id, true);
    expect(read.status).toBe('read');
    expect(read.read).toBe(true);
    expect((await service.list(user, true, 20, null)).notifications).toHaveLength(0);

    const unread = await service.markRead(user, id, false);
    expect(unread.read).toBe(false);
    expect((await service.list(user, true, 20, null)).notifications.map((n) => n.id)).toEqual([id]);
  });

  it("404s when marking another user's notification, or an unknown id", async () => {
    const owner = randomUUID();
    const stranger = randomUUID();
    const id = await seed(owner);

    await expect(service.markRead(stranger, id, true)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.markRead(owner, randomUUID(), true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    // The owner's notification is untouched by the failed stranger attempt.
    expect((await service.list(owner, true, 20, null)).notifications.map((n) => n.id)).toEqual([
      id,
    ]);
  });
});
