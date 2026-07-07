import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import configuration from './configuration';
import { validateEnv } from './env.validation';

const VALID = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_SECRET: 'x'.repeat(32),
  PROVIDERS: 'dev',
};

describe('validateEnv', () => {
  it('accepts a fully valid environment', () => {
    expect(() => validateEnv({ ...VALID })).not.toThrow();
  });

  it('throws when DATABASE_URL is missing', () => {
    const { DATABASE_URL: _omit, ...rest } = VALID;
    expect(() => validateEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it('throws when DATABASE_URL has a non-postgres scheme', () => {
    expect(() => validateEnv({ ...VALID, DATABASE_URL: 'mysql://u:p@localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('throws when JWT_SECRET is missing', () => {
    const { JWT_SECRET: _omit, ...rest } = VALID;
    expect(() => validateEnv(rest)).toThrow(/JWT_SECRET/);
  });

  it('throws when JWT_SECRET is too short', () => {
    expect(() => validateEnv({ ...VALID, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it('throws on an invalid PROVIDERS value', () => {
    expect(() => validateEnv({ ...VALID, PROVIDERS: 'prod' })).toThrow(/PROVIDERS/);
  });

  it('defaults PROVIDERS to dev when unset', () => {
    const { PROVIDERS: _omit, ...rest } = VALID;
    expect(() => validateEnv(rest)).not.toThrow();
  });

  describe('live mode', () => {
    it('requires a non-default payment webhook secret', () => {
      expect(() => validateEnv({ ...VALID, PROVIDERS: 'live' })).toThrow(
        /MOCK_PAYMENT_WEBHOOK_SECRET/,
      );
      expect(() =>
        validateEnv({
          ...VALID,
          PROVIDERS: 'live',
          MOCK_PAYMENT_WEBHOOK_SECRET: 'dev-mock-payment-secret',
        }),
      ).toThrow(/MOCK_PAYMENT_WEBHOOK_SECRET/);
    });

    it('accepts a real payment webhook secret', () => {
      expect(() =>
        validateEnv({
          ...VALID,
          PROVIDERS: 'live',
          MOCK_PAYMENT_WEBHOOK_SECRET: 'a-strong-real-secret',
        }),
      ).not.toThrow();
    });
  });
});

describe('application boot (fail-fast)', () => {
  const TRACKED = [
    'DATABASE_URL',
    'JWT_SECRET',
    'PROVIDERS',
    'MOCK_PAYMENT_WEBHOOK_SECRET',
    'PAYMENT_WEBHOOK_TOLERANCE_SEC',
    'STORAGE_LOCAL_DIR',
    'STORAGE_PUBLIC_BASE_URL',
    'PORT',
  ];
  let snapshot: Record<string, string | undefined>;

  beforeEach(() => {
    snapshot = {};
    for (const key of TRACKED) snapshot[key] = process.env[key];
  });

  afterEach(() => {
    for (const key of TRACKED) {
      const original = snapshot[key];
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    }
  });

  function applyEnv(env: Record<string, string>): void {
    for (const key of TRACKED) delete process.env[key];
    for (const [key, value] of Object.entries(env)) process.env[key] = value;
  }

  async function boot() {
    return Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [configuration],
          validate: validateEnv,
        }),
      ],
    }).compile();
  }

  it('refuses to boot when a required var (DATABASE_URL) is missing', async () => {
    applyEnv({ JWT_SECRET: 'x'.repeat(32), PROVIDERS: 'dev' }); // DATABASE_URL intentionally absent
    await expect(boot()).rejects.toThrow(/DATABASE_URL/);
  });

  it('boots when all required vars are present', async () => {
    applyEnv({
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      JWT_SECRET: 'x'.repeat(32),
      PROVIDERS: 'dev',
    });
    const moduleRef = await boot();
    expect(moduleRef).toBeDefined();
    await moduleRef.close();
  });
});
