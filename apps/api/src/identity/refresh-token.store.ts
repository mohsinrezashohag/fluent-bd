import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Clock } from './clock';
import { REFRESH_TOKEN_TTL_MS } from './identity.constants';

interface TokenRecord {
  userId: string;
  expiresAt: number;
}

/**
 * In-memory refresh-token store with rotation. Tokens are opaque random strings; only their SHA-256
 * hash is retained. `rotate` consumes the presented token and issues a new one, so a refresh token
 * is single-use and replaying an old one fails. NOTE: in-memory — back with Redis/DB for multi-
 * instance + durability before production (CLAUDE.md §3).
 */
@Injectable()
export class RefreshTokenStore {
  private readonly records = new Map<string, TokenRecord>();

  constructor(private readonly clock: Clock) {}

  /** Issue a new refresh token for a user and return the plaintext (the caller sends it to client). */
  issue(userId: string): string {
    const token = randomBytes(32).toString('base64url');
    this.records.set(this.key(token), {
      userId,
      expiresAt: this.clock.now() + REFRESH_TOKEN_TTL_MS,
    });
    return token;
  }

  /** Consume `token` and, if valid and unexpired, issue a replacement (rotation). Returns null when
   *  the token is unknown/already-used/expired. */
  rotate(token: string): { token: string; userId: string } | null {
    const key = this.key(token);
    const record = this.records.get(key);
    if (!record) return null;

    this.records.delete(key); // single-use: consume regardless of outcome
    if (this.clock.now() > record.expiresAt) return null;

    return { token: this.issue(record.userId), userId: record.userId };
  }

  /** Revoke every refresh token belonging to a user (used by logout). */
  revokeAllForUser(userId: string): void {
    for (const [key, record] of this.records) {
      if (record.userId === userId) this.records.delete(key);
    }
  }

  private key(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
