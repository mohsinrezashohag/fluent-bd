import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DRIZZLE, PG_POOL } from '../src/database/database.tokens';
import type { DrizzleDB } from '../src/database/drizzle.types';
import * as schema from '../src/database/schema';
import { TokenService } from '../src/identity/token.service';
import { STORAGE_PROVIDER } from '../src/providers/provider.tokens';
import type {
  PutObjectInput,
  StorageProvider,
  StoredObject,
} from '../src/providers/storage/storage-provider.interface';

const MIGRATIONS_DIR = join(__dirname, '../../../db/migrations');

const fakePool = {
  query: () => Promise.resolve({ rows: [{ '?column?': 1 }] }),
  end: () => Promise.resolve(),
} as unknown as Pool;

const fakeStorage: StorageProvider = {
  name: 'fake',
  put: (input: PutObjectInput): Promise<StoredObject> =>
    Promise.resolve({
      key: input.key,
      url: `mem://${input.key}`,
      size: 0,
      contentType: input.contentType,
    }),
  get: () => Promise.resolve(Buffer.from('')),
  getUrl: (key: string) => Promise.resolve(`signed://${key}`),
  delete: () => Promise.resolve(),
};

describe('Verification gate — admin RBAC (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let tutorToken: string;
  let staffToken: string;
  let learnerToken: string;
  let tutorUserId: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;

    const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL)
      .useValue(fakePool)
      .overrideProvider(DRIZZLE)
      .useValue(db)
      .overrideProvider(STORAGE_PROVIDER)
      .useValue(fakeStorage)
      .compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    // A pending tutor (real user + profile) and a real staff reviewer (FK on reviewer_user_id).
    tutorUserId = (
      await pg.query<{ id: string }>(
        `insert into users (phone) values ('+8801710000050') returning id`,
      )
    ).rows[0]!.id;
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1, 'pending')`, [
      tutorUserId,
    ]);
    const staffUserId = (
      await pg.query<{ id: string }>(
        `insert into users (phone) values ('+8801710000051') returning id`,
      )
    ).rows[0]!.id;

    const tokens = moduleRef.get(TokenService, { strict: false });
    tutorToken = await tokens.signAccess(tutorUserId, ['tutor']);
    staffToken = await tokens.signAccess(staffUserId, ['staff']);
    learnerToken = await tokens.signAccess(randomUUID(), ['learner']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('runs the full verification gate: submit → staff approve → tutor verified', async () => {
    // Tutor submits a certificate (multipart upload via StorageProvider).
    const submitted = await request(app.getHttpServer())
      .post('/api/v1/tutor/me/verifications')
      .set(...bearer(tutorToken))
      .field('kind', 'certificate')
      .attach('evidence', Buffer.from('cert'), {
        filename: 'cert.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);
    expect(submitted.body.data.decision).toBe('pending');
    const verificationId: string = submitted.body.data.id;

    // RBAC: non-staff cannot list or decide.
    await request(app.getHttpServer())
      .get('/api/v1/admin/tutor-verifications')
      .set(...bearer(learnerToken))
      .expect(403);

    const listed = await request(app.getHttpServer())
      .get('/api/v1/admin/tutor-verifications?decision=pending')
      .set(...bearer(staffToken))
      .expect(200);
    expect(listed.body.data.some((v: { id: string }) => v.id === verificationId)).toBe(true);

    // Staff approves → tutor flips to verified with band + kids gate.
    const decided = await request(app.getHttpServer())
      .post(`/api/v1/admin/tutor-verifications/${verificationId}/decision`)
      .set(...bearer(staffToken))
      .send({ decision: 'approved', verifiedBand: 7.5, kidsApproved: true })
      .expect(200);
    expect(decided.body.data.tutor.status).toBe('verified');
    expect(decided.body.data.tutor.verifiedBand).toBe('7.5');
    expect(decided.body.data.tutor.kidsApproved).toBe(true);
  });

  it('forbids a non-staff decision (403)', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/admin/tutor-verifications/${randomUUID()}/decision`)
      .set(...bearer(tutorToken))
      .send({ decision: 'approved', verifiedBand: 6 })
      .expect(403);
  });

  it('captures KYC and restricts the document url to staff', async () => {
    // Tutor submits a KYC document.
    await request(app.getHttpServer())
      .post('/api/v1/me/kyc')
      .set(...bearer(tutorToken))
      .field('docType', 'nid')
      .attach('document', Buffer.from('nid'), { filename: 'nid.jpg', contentType: 'image/jpeg' })
      .expect(201);

    // Owner sees their status — no document url.
    const own = await request(app.getHttpServer())
      .get('/api/v1/me/kyc')
      .set(...bearer(tutorToken))
      .expect(200);
    expect(own.body.data.status).toBe('pending');
    expect(own.body.data.documentUrl).toBeUndefined();

    // Staff list + restricted read (document url) + approve.
    const list = await request(app.getHttpServer())
      .get('/api/v1/admin/kyc')
      .set(...bearer(staffToken))
      .expect(200);
    const kycId: string = list.body.data[0].id;

    await request(app.getHttpServer())
      .get(`/api/v1/admin/kyc/${kycId}`)
      .set(...bearer(learnerToken))
      .expect(403);

    const staffRead = await request(app.getHttpServer())
      .get(`/api/v1/admin/kyc/${kycId}`)
      .set(...bearer(staffToken))
      .expect(200);
    expect(staffRead.body.data.documentUrl).toContain('signed://kyc/');

    const decided = await request(app.getHttpServer())
      .post(`/api/v1/admin/kyc/${kycId}/decision`)
      .set(...bearer(staffToken))
      .send({ decision: 'approved' })
      .expect(200);
    expect(decided.body.data.status).toBe('approved');
  });
});
