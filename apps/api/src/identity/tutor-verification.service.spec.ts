import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import type {
  PutObjectInput,
  StorageProvider,
  StoredObject,
} from '../providers/storage/storage-provider.interface';
import { AuditLogService } from '../platform/audit-log.service';
import { TutorProfilesRepository } from './tutor-profiles.repository';
import { TutorVerificationService } from './tutor-verification.service';
import { TutorVerificationsRepository } from './tutor-verifications.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

class FakeStorage implements StorageProvider {
  readonly name = 'fake';
  readonly puts: PutObjectInput[] = [];
  put(input: PutObjectInput): Promise<StoredObject> {
    this.puts.push(input);
    return Promise.resolve({
      key: input.key,
      url: `mem://${input.key}`,
      size: 0,
      contentType: input.contentType,
    });
  }
  get(): Promise<Buffer> {
    return Promise.resolve(Buffer.from(''));
  }
  getUrl(key: string): Promise<string> {
    return Promise.resolve(`mem://${key}`);
  }
  delete(): Promise<void> {
    return Promise.resolve();
  }
}

const evidence = { buffer: Buffer.from('cert-bytes'), mimetype: 'application/pdf', size: 10 };

describe('TutorVerificationService (PGlite — verification gate)', () => {
  let pg: PGlite;
  let service: TutorVerificationService;
  let profiles: TutorProfilesRepository;
  let storage: FakeStorage;
  let staffId: string; // a real reviewer user (reviewer_user_id has an FK to users)

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    storage = new FakeStorage();
    profiles = new TutorProfilesRepository(db);
    service = new TutorVerificationService(
      db,
      storage,
      new TutorVerificationsRepository(db),
      profiles,
      new AuditLogService(db),
    );
    staffId = (
      await pg.query<{ id: string }>(
        `insert into users (phone) values ('+8801999000001') returning id`,
      )
    ).rows[0]!.id;
  });

  afterAll(async () => {
    await pg.close();
  });

  async function newTutor(): Promise<string> {
    const userId = (
      await pg.query<{ id: string }>(`insert into users (phone) values ($1) returning id`, [
        `+8801${Math.floor(100000000 + Math.random() * 800000000)}`,
      ])
    ).rows[0]!.id;
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1, 'pending')`, [userId]);
    return userId;
  }
  async function audit(
    targetId: string,
  ): Promise<Array<{ action: string; actor: string; status: string | null }>> {
    const r = await pg.query<{ action: string; actor: string; status: string | null }>(
      `select action, actor_user_id as actor, (after->>'status') as status from audit_logs where target_id=$1`,
      [targetId],
    );
    return r.rows;
  }

  it('captures a certificate via the StorageProvider as a pending verification', async () => {
    const tutorId = await newTutor();
    const row = await service.submit(tutorId, { kind: 'certificate' }, evidence);

    expect(row.decision).toBe('pending');
    expect(row.kind).toBe('certificate');
    expect(row.aiBandEstimate).toBeNull(); // dormant Stage-2 slot
    expect(row.evidenceUrl).toBe(`mem://${storage.puts.at(-1)!.key}`);
    expect(storage.puts.at(-1)!.key).toContain(`tutors/${tutorId}/verifications/`);
  });

  it('approval flips the tutor to verified (band + kids), writes audit, and makes them discoverable', async () => {
    const tutorId = await newTutor();
    const v = await service.submit(tutorId, { kind: 'assessment' }, evidence);

    expect(await profiles.listVerifiedTutorIds()).not.toContain(tutorId); // pending → not discoverable

    const result = await service.decide(
      staffId,
      v.id,
      { decision: 'approved', verifiedBand: 7.5, kidsApproved: true },
      '127.0.0.1',
    );

    expect(result.verification.decision).toBe('approved');
    expect(result.profile?.status).toBe('verified');
    expect(result.profile?.verifiedBand).toBe('7.5');
    expect(result.profile?.kidsApproved).toBe(true);
    expect(await profiles.listVerifiedTutorIds()).toContain(tutorId); // now discoverable

    const logs = await audit(v.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: 'tutor_verification.approved',
      actor: staffId,
      status: 'verified',
    });
  });

  it('rejection keeps the tutor pending (not discoverable) and writes audit', async () => {
    const tutorId = await newTutor();
    const v = await service.submit(tutorId, { kind: 'certificate' }, evidence);

    const result = await service.decide(staffId, v.id, {
      decision: 'rejected',
      notes: 'blurry scan',
    });

    expect(result.verification.decision).toBe('rejected');
    expect(result.profile?.status).toBe('pending');
    expect(await profiles.listVerifiedTutorIds()).not.toContain(tutorId);
    expect((await audit(v.id))[0]?.action).toBe('tutor_verification.rejected');
  });

  it('refuses to approve without a band (400)', async () => {
    const tutorId = await newTutor();
    const v = await service.submit(tutorId, { kind: 'certificate' }, evidence);
    await expect(service.decide(staffId, v.id, { decision: 'approved' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('refuses to re-decide an already-decided verification (409)', async () => {
    const tutorId = await newTutor();
    const v = await service.submit(tutorId, { kind: 'certificate' }, evidence);
    await service.decide(staffId, v.id, { decision: 'approved', verifiedBand: 6 });
    await expect(service.decide(staffId, v.id, { decision: 'rejected' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
