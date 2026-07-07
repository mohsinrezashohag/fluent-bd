import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { NotFoundException } from '@nestjs/common';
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
import { KycReviewService } from './kyc-review.service';
import { KycService } from './kyc.service';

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
    return Promise.resolve(`signed://${key}`);
  }
  delete(): Promise<void> {
    return Promise.resolve();
  }
}

const doc = { buffer: Buffer.from('nid-scan'), mimetype: 'image/jpeg', size: 8 };

describe('KycReviewService (PGlite — capture, restricted read, decision)', () => {
  let pg: PGlite;
  let review: KycReviewService;
  let kyc: KycService;
  let storage: FakeStorage;
  let staffId: string; // a real reviewer user (reviewed_by has an FK to users)

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    storage = new FakeStorage();
    kyc = new KycService(db);
    review = new KycReviewService(db, storage, kyc, new AuditLogService(db));
    staffId = (
      await pg.query<{ id: string }>(
        `insert into users (phone) values ('+8801999000002') returning id`,
      )
    ).rows[0]!.id;
  });

  afterAll(async () => {
    await pg.close();
  });

  async function newUser(): Promise<string> {
    return (
      await pg.query<{ id: string }>(`insert into users (phone) values ($1) returning id`, [
        `+8801${Math.floor(100000000 + Math.random() * 800000000)}`,
      ])
    ).rows[0]!.id;
  }

  it('captures the document via StorageProvider, persisting only the key as docRef', async () => {
    const userId = await newUser();
    const own = await review.submit(userId, { docType: 'nid' }, doc);

    expect(own.status).toBe('pending');
    expect(own.docType).toBe('nid');
    expect(own).not.toHaveProperty('documentUrl'); // owner view never carries the pointer/url

    const stored = storage.puts.at(-1)!;
    expect(stored.key).toContain(`kyc/${userId}/`);
    const dbRow = await pg.query<{ doc_ref: string }>(
      `select doc_ref from kyc_records where user_id=$1`,
      [userId],
    );
    expect(dbRow.rows[0]!.doc_ref).toBe(stored.key); // the KEY, not a public url
  });

  it('restricts the document url to staff (owner read has none)', async () => {
    const userId = await newUser();
    await review.submit(userId, { docType: 'passport' }, doc);
    const row = await kyc.findLatestForUser(userId);

    const own = await review.getOwnStatus(userId);
    expect(own).not.toHaveProperty('documentUrl');

    const staff = await review.getForStaff(row!.id);
    expect(staff.documentUrl).toBe(`signed://${row!.docRef}`); // resolved on demand, staff only
  });

  it('approval is the same KYC the payout gate reads (findApprovedKyc) and is audited', async () => {
    const userId = await newUser();
    await review.submit(userId, { docType: 'nid' }, doc);
    const row = (await kyc.findLatestForUser(userId))!;

    expect(await kyc.findApprovedKyc(userId)).toBeNull(); // pending → payout gate would hold

    const decided = await review.decide(staffId, row.id, { decision: 'approved' }, '10.0.0.1');
    expect(decided.status).toBe('approved');

    const approved = await kyc.findApprovedKyc(userId);
    expect(approved?.id).toBe(row.id); // payout gate now passes

    const log = await pg.query<{ action: string; actor: string }>(
      `select action, actor_user_id as actor from audit_logs where target_id=$1`,
      [row.id],
    );
    expect(log.rows[0]).toMatchObject({ action: 'kyc.approved', actor: staffId });
  });

  it('rejection leaves the payout gate closed and is audited', async () => {
    const userId = await newUser();
    await review.submit(userId, { docType: 'nid' }, doc);
    const row = (await kyc.findLatestForUser(userId))!;

    await review.decide(staffId, row.id, { decision: 'rejected' });

    expect(await kyc.findApprovedKyc(userId)).toBeNull();
    const log = await pg.query<{ action: string }>(
      `select action from audit_logs where target_id=$1`,
      [row.id],
    );
    expect(log.rows[0]?.action).toBe('kyc.rejected');
  });

  it('404s a staff read of an unknown record', async () => {
    await expect(review.getForStaff(randomUUID())).rejects.toBeInstanceOf(NotFoundException);
  });
});
