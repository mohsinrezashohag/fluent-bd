import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MockPaymentProvider } from './mock-payment.provider';

function makeProvider(): MockPaymentProvider {
  const config = {
    get: (key: string, def?: unknown) => (key === 'payment.webhookSecret' ? 'test-secret' : def),
  } as unknown as ConfigService;
  return new MockPaymentProvider(config);
}

describe('MockPaymentProvider', () => {
  it('initiateCheckout returns a redirect (no card data handled here)', async () => {
    const session = await makeProvider().initiateCheckout({
      reference: 'pay_1',
      amountMinor: 50000,
      currency: 'BDT',
    });
    expect(session.providerRef).toMatch(/^mock_/);
    expect(session.redirectUrl).toContain('ref=pay_1');
  });

  it('simulate() produces a webhook that verifyWebhook accepts (round trip)', () => {
    const provider = makeProvider();
    const signed = provider.simulate({ reference: 'pay_1', amountMinor: 50000, currency: 'BDT' });
    const event = provider.verifyWebhook(signed.rawBody, signed.signature);
    expect(event.type).toBe('payment.paid');
    expect(event.reference).toBe('pay_1');
    expect(event.amountMinor).toBe(50000);
  });

  it('verifyWebhook rejects a tampered body', () => {
    const provider = makeProvider();
    const signed = provider.simulate({ reference: 'pay_1', amountMinor: 50000, currency: 'BDT' });
    const tampered = signed.rawBody.replace('50000', '999999');
    expect(() => provider.verifyWebhook(tampered, signed.signature)).toThrow(UnauthorizedException);
  });

  it('simulate() can produce a failed outcome', () => {
    const signed = makeProvider().simulate({
      reference: 'pay_2',
      amountMinor: 100,
      currency: 'BDT',
      outcome: 'failed',
    });
    expect(signed.event.type).toBe('payment.failed');
  });
});
