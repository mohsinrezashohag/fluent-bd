import { WebhookSigner } from './webhook-signature';

describe('WebhookSigner', () => {
  const secret = 'test-secret';
  const body = JSON.stringify({ hello: 'world', n: 42 });
  const now = 1_700_000_000_000; // fixed ms for deterministic timestamps

  it('verifies a signature it produced', () => {
    const signer = new WebhookSigner(secret);
    const sig = signer.sign(body, now);
    expect(signer.verify(body, sig, now)).toBe(true);
  });

  it('rejects a tampered body', () => {
    const signer = new WebhookSigner(secret);
    const sig = signer.sign(body, now);
    expect(signer.verify(`${body}x`, sig, now)).toBe(false);
  });

  it('rejects a wrong secret', () => {
    const sig = new WebhookSigner(secret).sign(body, now);
    expect(new WebhookSigner('other-secret').verify(body, sig, now)).toBe(false);
  });

  it('rejects a stale timestamp beyond tolerance (replay protection)', () => {
    const signer = new WebhookSigner(secret, 300);
    const sig = signer.sign(body, now);
    expect(signer.verify(body, sig, now + 301 * 1000)).toBe(false);
  });

  it('rejects malformed headers', () => {
    const signer = new WebhookSigner(secret);
    expect(signer.verify(body, 'not-a-valid-header', now)).toBe(false);
    expect(signer.verify(body, 't=abc,v1=', now)).toBe(false);
  });

  it('requires a non-empty secret', () => {
    expect(() => new WebhookSigner('')).toThrow();
  });
});
