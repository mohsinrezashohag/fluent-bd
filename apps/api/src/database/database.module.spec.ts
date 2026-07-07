import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { DatabaseModule } from './database.module';
import { DatabaseService } from './database.service';
import { DRIZZLE, PG_POOL } from './database.tokens';

async function buildModule(databaseUrl: string): Promise<TestingModule> {
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        load: [() => ({ database: { url: databaseUrl } })],
      }),
      DatabaseModule,
    ],
  }).compile();
}

describe('DatabaseModule', () => {
  it('bootstraps and exposes the Drizzle client, pool, and DatabaseService', async () => {
    // A valid URL builds a *lazy* pool — no connection is opened, so this needs no live DB.
    const moduleRef = await buildModule('postgresql://user:pass@localhost:5432/fluentbd');

    expect(moduleRef.get(DRIZZLE, { strict: false })).toBeDefined();
    expect(moduleRef.get(PG_POOL, { strict: false })).toBeDefined();

    const service = moduleRef.get(DatabaseService, { strict: false });
    expect(service).toBeInstanceOf(DatabaseService);
    expect(typeof service.ping).toBe('function');

    await moduleRef.close();
  });

  it('ping() returns false when the database is unreachable (no throw)', async () => {
    // Port 1 is closed → connection refused immediately; exercises the ping failure path.
    const moduleRef = await buildModule('postgresql://user:pass@127.0.0.1:1/fluentbd');
    const service = moduleRef.get(DatabaseService, { strict: false });

    await expect(service.ping()).resolves.toBe(false);

    await moduleRef.close();
  });
});
