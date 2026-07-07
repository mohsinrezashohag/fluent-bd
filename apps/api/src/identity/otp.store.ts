import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Clock } from './clock';
import {
  OTP_CODE_LENGTH,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_PER_WINDOW,
  OTP_RATE_WINDOW_MS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
} from './identity.constants';
import type { OtpVerifyResult } from './types';

interface Challenge {
  codeHash: string;
  salt: string;
  expiresAt: number;
  attempts: number;
}

interface RateState {
  windowStart: number;
  count: number;
  lastRequestAt: number;
}

export interface OtpChallenge {
  /** The plaintext code to deliver via SMS — never stored or returned anywhere else. */
  code: string;
  expiresAt: number;
  resendAvailableAt: number;
}

/**
 * In-memory OTP challenge store: codes are kept only as salted SHA-256 hashes with an expiry and an
 * attempt counter, and requests are rate-limited per phone. NOTE: in-memory means single-instance
 * and non-durable — back this with Redis before running more than one API replica (CLAUDE.md §3).
 */
@Injectable()
export class OtpStore {
  private readonly challenges = new Map<string, Challenge>();
  private readonly rate = new Map<string, RateState>();

  constructor(private readonly clock: Clock) {}

  /** Issue a fresh code for `phone`, enforcing the per-phone rate limit. Returns the plaintext code
   *  for delivery; only its hash is retained. Throws 429 when rate-limited. */
  request(phone: string): OtpChallenge {
    const now = this.clock.now();
    this.enforceRateLimit(phone, now);

    const code = generateCode();
    const salt = randomBytes(16).toString('hex');
    this.challenges.set(phone, {
      codeHash: hashCode(code, salt),
      salt,
      expiresAt: now + OTP_TTL_MS,
      attempts: 0,
    });

    return { code, expiresAt: now + OTP_TTL_MS, resendAvailableAt: now + OTP_RESEND_COOLDOWN_MS };
  }

  /** Verify a code for `phone`. A correct code is single-use (burned on success); a wrong code
   *  increments the attempt counter and burns the challenge once attempts are exhausted. */
  verify(phone: string, code: string): OtpVerifyResult {
    const challenge = this.challenges.get(phone);
    if (!challenge) return 'not_found';

    if (this.clock.now() > challenge.expiresAt) {
      this.challenges.delete(phone);
      return 'expired';
    }
    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      this.challenges.delete(phone);
      return 'too_many_attempts';
    }
    if (!safeEqualHex(challenge.codeHash, hashCode(code, challenge.salt))) {
      challenge.attempts += 1;
      return 'invalid';
    }

    this.challenges.delete(phone);
    return 'ok';
  }

  private enforceRateLimit(phone: string, now: number): void {
    const state = this.rate.get(phone);
    if (!state || now - state.windowStart >= OTP_RATE_WINDOW_MS) {
      this.rate.set(phone, { windowStart: now, count: 1, lastRequestAt: now });
      return;
    }
    if (now - state.lastRequestAt < OTP_RESEND_COOLDOWN_MS) {
      throw new HttpException(
        { code: 'rate_limited', message: 'Please wait before requesting another code.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (state.count >= OTP_MAX_PER_WINDOW) {
      throw new HttpException(
        { code: 'rate_limited', message: 'Too many code requests. Try again later.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    state.count += 1;
    state.lastRequestAt = now;
  }
}

function generateCode(): string {
  return randomInt(0, 10 ** OTP_CODE_LENGTH)
    .toString()
    .padStart(OTP_CODE_LENGTH, '0');
}

function hashCode(code: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${code}`).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
