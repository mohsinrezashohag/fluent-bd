import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { HttpException, HttpStatus, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { ConsoleSmsProvider } from '../providers/sms/console-sms.provider';
import { AuthService } from './auth.service';
import { Clock } from './clock';
import { OTP_RESEND_COOLDOWN_MS, OTP_TTL_MS } from './identity.constants';
import { OtpStore } from './otp.store';
import { RefreshTokenStore } from './refresh-token.store';
import { TokenService } from './token.service';
import { UsersRepository } from './users.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');
const TEST_SECRET = 'test-jwt-secret-0123456789-0123456789-abcdef';

class FakeClock extends Clock {
  current = 1_700_000_000_000;
  override now(): number {
    return this.current;
  }
  advance(ms: number): void {
    this.current += ms;
  }
}

describe('AuthService (phone OTP)', () => {
  let pg: PGlite;
  let auth: AuthService;
  let users: UsersRepository;
  let tokens: TokenService;
  let clock: FakeClock;
  let sendOtpSpy: jest.SpyInstance;

  // Unique phone per test so OTP/rate-limit state never leaks between cases.
  let phoneSeq = 0;
  const nextPhone = (): string => `+88017${String(10_000_000 + phoneSeq++).padStart(8, '0')}`;

  async function requestAndReadCode(phone: string): Promise<string> {
    await auth.requestOtp(phone);
    const lastCall = sendOtpSpy.mock.calls.at(-1);
    return (lastCall?.[0] as { code: string }).code;
  }

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;

    clock = new FakeClock();
    users = new UsersRepository(db);
    tokens = new TokenService(new JwtService({ secret: TEST_SECRET }));
    const sms = new ConsoleSmsProvider();
    sendOtpSpy = jest.spyOn(sms, 'sendOtp');
    auth = new AuthService(sms, users, new OtpStore(clock), new RefreshTokenStore(clock), tokens);
  });

  afterAll(async () => {
    await pg.close();
  });

  it('request → verify: creates an active learner and issues tokens (happy path)', async () => {
    const phone = nextPhone();
    const code = await requestAndReadCode(phone);

    const session = await auth.verifyOtp(phone, code);

    expect(session.user.phone).toBe(phone);
    expect(session.user.status).toBe('active');
    expect(session.user.roles).toContain('learner');
    expect(typeof session.access).toBe('string');
    expect(typeof session.refresh).toBe('string');

    // The access token is a valid JWT carrying the user's id + roles.
    const payload = await tokens.verifyAccess(session.access);
    expect(payload.sub).toBe(session.user.id);
    expect(payload.roles).toContain('learner');

    // The user really exists in the DB.
    const stored = await users.findByPhone(phone);
    expect(stored?.id).toBe(session.user.id);
  });

  it('does not create a duplicate user when an existing user signs in again', async () => {
    const phone = nextPhone();
    const first = await auth.verifyOtp(phone, await requestAndReadCode(phone));
    clock.advance(OTP_RESEND_COOLDOWN_MS + 1000); // clear the resend cooldown for a second cycle
    const second = await auth.verifyOtp(phone, await requestAndReadCode(phone));
    expect(second.user.id).toBe(first.user.id);
  });

  it('rejects a wrong code', async () => {
    const phone = nextPhone();
    const code = await requestAndReadCode(phone);
    const wrong = code === '000000' ? '111111' : '000000';
    await expect(auth.verifyOtp(phone, wrong)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects an expired code', async () => {
    const phone = nextPhone();
    const code = await requestAndReadCode(phone);
    clock.advance(OTP_TTL_MS + 1000);
    await expect(auth.verifyOtp(phone, code)).rejects.toThrow(UnauthorizedException);
  });

  it('rotates refresh tokens: the old token is single-use', async () => {
    const phone = nextPhone();
    const session = await auth.verifyOtp(phone, await requestAndReadCode(phone));

    const rotated = await auth.refresh(session.refresh);
    expect(typeof rotated.access).toBe('string');
    expect(rotated.refresh).not.toBe(session.refresh); // refresh token rotates

    // The new refresh works...
    await expect(auth.refresh(rotated.refresh)).resolves.toHaveProperty('access');
    // ...but the old (already-rotated) refresh is now rejected.
    await expect(auth.refresh(session.refresh)).rejects.toThrow(UnauthorizedException);
  });

  it('logout revokes the user’s refresh tokens', async () => {
    const phone = nextPhone();
    const session = await auth.verifyOtp(phone, await requestAndReadCode(phone));

    auth.logout(session.user.id);

    await expect(auth.refresh(session.refresh)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects refresh for a suspended account (cannot renew access)', async () => {
    const phone = nextPhone();
    const session = await auth.verifyOtp(phone, await requestAndReadCode(phone));

    // Suspend the account out-of-band (as the staff console would).
    await pg.query(`update users set status='suspended' where id=$1`, [session.user.id]);

    await expect(auth.refresh(session.refresh)).rejects.toThrow(UnauthorizedException);
  });

  it('rate-limits OTP requests per phone (429)', async () => {
    const phone = nextPhone();
    await auth.requestOtp(phone);
    const error = await auth.requestOtp(phone).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
  });
});
