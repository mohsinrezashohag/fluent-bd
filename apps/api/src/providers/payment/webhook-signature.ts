import { createHmac, timingSafeEqual } from 'node:crypto';

interface SignatureParts {
  timestamp: number; // unix seconds
  signature: string; // hex hmac
}

/**
 * Stripe-style signed-webhook helper: the signature header is `t=<unix>,v1=<hex hmac>` computed
 * over `<t>.<rawBody>`. Verification is constant-time and rejects stale timestamps, giving
 * replay protection (CLAUDE.md §6.7). Durable nonce de-duplication is layered on top by the
 * payments context's idempotency store.
 */
export class WebhookSigner {
  constructor(
    private readonly secret: string,
    private readonly toleranceSeconds = 300,
  ) {
    if (!secret) throw new Error('WebhookSigner requires a non-empty secret.');
  }

  sign(rawBody: string, nowMs: number = Date.now()): string {
    const t = Math.floor(nowMs / 1000);
    return `t=${t},v1=${this.computeHmac(t, rawBody)}`;
  }

  verify(rawBody: string, header: string, nowMs: number = Date.now()): boolean {
    const parsed = this.parseHeader(header);
    if (!parsed) return false;

    const nowSec = Math.floor(nowMs / 1000);
    if (Math.abs(nowSec - parsed.timestamp) > this.toleranceSeconds) return false;

    const expected = this.computeHmac(parsed.timestamp, rawBody);
    return this.safeEqualHex(expected, parsed.signature);
  }

  private computeHmac(timestamp: number, rawBody: string): string {
    return createHmac('sha256', this.secret).update(`${timestamp}.${rawBody}`).digest('hex');
  }

  private parseHeader(header: string): SignatureParts | null {
    const fields: Record<string, string> = {};
    for (const kv of header.split(',')) {
      const idx = kv.indexOf('=');
      if (idx > 0) fields[kv.slice(0, idx).trim()] = kv.slice(idx + 1).trim();
    }
    const tRaw = fields['t'];
    const v1 = fields['v1'];
    if (!tRaw || !v1) return null;
    const timestamp = Number(tRaw);
    if (!Number.isFinite(timestamp)) return null;
    return { timestamp, signature: v1 };
  }

  private safeEqualHex(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    try {
      return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
    } catch {
      return false;
    }
  }
}
