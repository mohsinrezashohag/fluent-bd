import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import type { SeatBillingService } from '../payments/seat-billing.service';
import { ORG_MEMBER_ROLE } from './b2b.constants';
import { OrganizationsRepository } from './organizations.repository';
import { OrganizationsService } from './organizations.service';

// These tests seed no subscriptions, so seat release is never invoked — a stub keeps the spec focused.
const seatBillingStub = { releaseSeat: async () => undefined } as unknown as SeatBillingService;

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('OrganizationsService (PGlite)', () => {
  let pg: PGlite;
  let service: OrganizationsService;

  /** A fresh org with a brand-new creator (sole admin). */
  async function freshOrg(): Promise<{ creator: string; orgId: string }> {
    const creator = randomUUID();
    const { org } = await service.createOrg(creator, { name: 'Acme English' });
    return { creator, orgId: org.id };
  }

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    service = new OrganizationsService(db, new OrganizationsRepository(db), seatBillingStub);
  });

  afterAll(async () => {
    await pg.close();
  });

  it('creates an org with the creator as the sole admin', async () => {
    const creator = randomUUID();
    const { org, membership } = await service.createOrg(creator, {
      name: 'Globe Tutoring',
      marketId: randomUUID(),
    });

    expect(org.name).toBe('Globe Tutoring');
    expect(org.status).toBe('active');
    expect(membership.userId).toBe(creator);
    expect(membership.role).toBe(ORG_MEMBER_ROLE.ADMIN);

    const list = await service.listMembers(creator, org.id, 20, null);
    expect(list.members).toHaveLength(1);
    expect(list.members[0]!.role).toBe(ORG_MEMBER_ROLE.ADMIN);
  });

  it('lets a member read the org but hides it from non-members (403) and 404s a missing org', async () => {
    const { creator, orgId } = await freshOrg();
    expect((await service.getOrg(creator, orgId)).id).toBe(orgId);

    await expect(service.getOrg(randomUUID(), orgId)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getOrg(creator, randomUUID())).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lets an admin add a member, defaulting the role to learner', async () => {
    const { creator, orgId } = await freshOrg();
    const member2 = randomUUID();

    const m = await service.addMember(creator, orgId, { userId: member2 });
    expect(m.userId).toBe(member2);
    expect(m.role).toBe(ORG_MEMBER_ROLE.LEARNER);
  });

  it('forbids a non-admin member from adding members (per-resource authz)', async () => {
    const { creator, orgId } = await freshOrg();
    const learner = randomUUID();
    await service.addMember(creator, orgId, { userId: learner }); // a learner member

    await expect(
      service.addMember(learner, orgId, { userId: randomUUID() }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects adding an already-active member (409)', async () => {
    const { creator, orgId } = await freshOrg();
    const member2 = randomUUID();
    await service.addMember(creator, orgId, { userId: member2 });

    await expect(service.addMember(creator, orgId, { userId: member2 })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('reactivates a removed member on re-add, reusing the same row', async () => {
    const { creator, orgId } = await freshOrg();
    const member2 = randomUUID();

    const added = await service.addMember(creator, orgId, { userId: member2 });
    await service.removeMember(creator, orgId, member2);
    const readded = await service.addMember(creator, orgId, {
      userId: member2,
      role: ORG_MEMBER_ROLE.ADMIN,
    });

    expect(readded.id).toBe(added.id); // same row reused (unique index respected)
    expect(readded.role).toBe(ORG_MEMBER_ROLE.ADMIN);
  });

  it('protects the last admin and 404s an unknown member', async () => {
    const { creator, orgId } = await freshOrg();

    await expect(service.removeMember(creator, orgId, creator)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.removeMember(creator, orgId, randomUUID())).rejects.toBeInstanceOf(
      NotFoundException,
    );

    // With a second admin in place, the original admin can be removed.
    const admin2 = randomUUID();
    await service.addMember(creator, orgId, { userId: admin2, role: ORG_MEMBER_ROLE.ADMIN });
    const removed = await service.removeMember(creator, orgId, creator);
    expect(removed.userId).toBe(creator);
  });

  it('lists only active members, excluding removed ones', async () => {
    const { creator, orgId } = await freshOrg();
    const keep = randomUUID();
    const drop = randomUUID();
    await service.addMember(creator, orgId, { userId: keep });
    await service.addMember(creator, orgId, { userId: drop });
    await service.removeMember(creator, orgId, drop);

    const list = await service.listMembers(creator, orgId, 20, null);
    const ids = list.members.map((m) => m.userId);
    expect(ids).toContain(creator);
    expect(ids).toContain(keep);
    expect(ids).not.toContain(drop);
    expect(list.members).toHaveLength(2);
  });

  it('paginates members with an opaque cursor', async () => {
    const { creator, orgId } = await freshOrg();
    await service.addMember(creator, orgId, { userId: randomUUID() });
    await service.addMember(creator, orgId, { userId: randomUUID() }); // 3 members total

    const page1 = await service.listMembers(creator, orgId, 2, null);
    expect(page1.members).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await service.listMembers(creator, orgId, 2, page1.nextCursor);
    expect(page2.members).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();

    const seen = new Set([...page1.members, ...page2.members].map((m) => m.id));
    expect(seen.size).toBe(3); // no overlap across pages
  });
});
