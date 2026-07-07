import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PG_POOL } from '../src/database/database.tokens';

// Fake pool so the suite is deterministic and needs no live Postgres: `SELECT 1` resolves,
// `end()` is a no-op (avoids open handles on app close).
const fakePool = {
  query: () => Promise.resolve({ rows: [{ '?column?': 1 }] }),
  end: () => Promise.resolve(),
} as unknown as Pool;

describe('API (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PG_POOL)
      .useValue(fakePool)
      .compile();

    app = moduleRef.createNestApplication();
    // Mirror the production bootstrap so the test exercises the real routing.
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health → 200 with status "ok" and database "up"', async () => {
    const response = await request(app.getHttpServer()).get('/health').expect(200);

    expect(response.body.status).toBe('ok');
    expect(response.body.checks.database).toBe('up');
    expect(typeof response.body.uptimeSeconds).toBe('number');
    expect(typeof response.body.timestamp).toBe('string');
  });

  it('GET /api/v1/health → 404 (health is excluded from the version prefix)', async () => {
    await request(app.getHttpServer()).get('/api/v1/health').expect(404);
  });

  it('POST /api/v1/dev/payments/simulate → 201 with a signed webhook (dev mode)', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/dev/payments/simulate')
      .send({ reference: 'e2e_1', amountMinor: 50000, currency: 'BDT' })
      .expect(201);

    expect(typeof response.body.data.signature).toBe('string');
    expect(response.body.data.event.reference).toBe('e2e_1');
    expect(response.body.data.event.type).toBe('payment.paid');
  });

  it('POST /api/v1/dev/payments/simulate → 400 on an invalid body', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/dev/payments/simulate')
      .send({ reference: '', amountMinor: -1, currency: 'TOOLONG' })
      .expect(400);
  });
});
