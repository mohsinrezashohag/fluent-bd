import { ConfigService } from '@nestjs/config';
import { MockPaymentProvider } from './mock-payment.provider';
import { DevPaymentsController } from './dev-payments.controller';
import { PAYMENT_WEBHOOK_SIGNATURE_HEADER } from './payment-provider.interface';

function setup(): { provider: MockPaymentProvider; controller: DevPaymentsController } {
  const config = {
    get: (key: string, def?: unknown) => (key === 'payment.webhookSecret' ? 'test-secret' : def),
  } as unknown as ConfigService;
  const provider = new MockPaymentProvider(config);
  return { provider, controller: new DevPaymentsController(provider) };
}

describe('DevPaymentsController', () => {
  it('returns a signed webhook that the provider can verify', () => {
    const { provider, controller } = setup();
    const res = controller.simulatePaid({ reference: 'r1', amountMinor: 1200, currency: 'BDT' });
    expect(res.data.signatureHeader).toBe(PAYMENT_WEBHOOK_SIGNATURE_HEADER);

    const event = provider.verifyWebhook(res.data.rawBody, res.data.signature);
    expect(event.reference).toBe('r1');
    expect(event.amountMinor).toBe(1200);
  });
});
