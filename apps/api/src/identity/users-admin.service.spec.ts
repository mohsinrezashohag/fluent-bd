import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { AuditLogService } from '../platform/audit-log.service';
import { Clock } from './clock';
import { RefreshTokenStore } from './refresh-token.store';
import { UsersAdminService } from './users-admin.service';
import { UsersRepository } from './users.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('UsersAdminService (PGlite)', () => {
  let pg: PGlite;
  let users: UsersRepository;
  let refreshTokens: RefreshTokenStore;
  let service: UsersAdminService;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    users = new UsersRepository(db);
    refreshTokens = new RefreshTokenStore(new Clock());
    service = new UsersAdminService(db, users, refreshTokens, new AuditLogService(db));
  });

  afterAll(async () => {
    await pg.close();
  });

  async function auditCount(userId: string, action: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from audit_logs where target_type='user' and target_id=$1 and action=$2`,
      [userId, action],
    );
    return Number(r.rows[0]!.n);
  }
  async function statusOf(userId: string): Promise<string> {
    const r = await pg.query<{ status: string }>(`select status from users where id=$1`, [userId]);
    return r.rows[0]!.status;
  }

  it('lists users newest-first, cursor-paginated, with roles', async () => {
    const created = [
      await users.findOrCreateByPhone('+8801711000001'),
      await users.findOrCreateByPhone('+8801711000002'),
      await users.findOrCreateByPhone('+8801711000003'),
    ];

    const page1 = await service.list(null, null, 2, null);
    expect(page1.users).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    expect(page1.users[0]!.roles).toContain('learner');

    const page2 = await service.list(null, null, 2, page1.nextCursor);
    expect(page2.nextCursor).toBeNull();

    const seen = new Set([...page1.users, ...page2.users].map((u) => u.id));
    for (const u of created) expect(seen.has(u.id)).toBe(true);
  });

  it('searches by phone substring and filters by status', async () => {
    const u = await users.findOrCreateByPhone('+8801799SEARCHME');
    const found = await service.list('SEARCHME', null, 20, null);
    expect(found.users.map((x) => x.id)).toContain(u.id);

    const active = await service.list(null, 'active', 20, null);
    expect(active.users.every((x) => x.status === 'active')).toBe(true);
  });

  it('rejects an unknown status filter (400)', async () => {
    await expect(service.list(null, 'banned', 20, null)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('gets a single user with roles, 404 for an unknown id', async () => {
    const u = await users.findOrCreateByPhone('+8801712000010');
    const view = await service.get(u.id);
    expect(view.id).toBe(u.id);
    expect(view.roles).toContain('learner');
    await expect(service.get(randomUUID())).rejects.toBeInstanceOf(NotFoundException);
  });

  it('suspends an active user: flips status, writes an audit row, revokes refresh sessions', async () => {
    const staff = randomUUID();
    const u = await users.findOrCreateByPhone('+8801712000020');
    const token = refreshTokens.issue(u.id);

    const view = await service.suspend(staff, u.id, { reason: 'abusive behaviour' }, '203.0.113.7');

    expect(view.status).toBe('suspended');
    expect(await statusOf(u.id)).toBe('suspended');
    expect(await auditCount(u.id, 'user.suspended')).toBe(1);
    // Refresh session revoked → the old token can no longer rotate.
    expect(refreshTokens.rotate(token)).toBeNull();
  });

  it('refuses to suspend yourself (403) and a non-active user (409)', async () => {
    const staff = randomUUID();
    await expect(
      service.suspend(staff, staff, { reason: 'no self suspend' }, null),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const u = await users.findOrCreateByPhone('+8801712000030');
    await service.suspend(staff, u.id, { reason: 'first' }, null);
    await expect(service.suspend(staff, u.id, { reason: 'again' }, null)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('suspending a missing user is 404', async () => {
    await expect(
      service.suspend(randomUUID(), randomUUID(), { reason: 'ghost' }, null),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reinstates a suspended user (audit row) and 409s a non-suspended one', async () => {
    const staff = randomUUID();
    const u = await users.findOrCreateByPhone('+8801712000040');
    await service.suspend(staff, u.id, { reason: 'temp' }, null);

    const view = await service.reinstate(staff, u.id, { note: 'appeal upheld' }, null);
    expect(view.status).toBe('active');
    expect(await statusOf(u.id)).toBe('active');
    expect(await auditCount(u.id, 'user.reinstated')).toBe(1);

    // Already active → cannot reinstate again.
    await expect(service.reinstate(staff, u.id, {}, null)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
