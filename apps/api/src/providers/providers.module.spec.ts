import { NotImplementedException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import configuration from '../config/configuration';
import { PAYMENT_PROVIDER } from './provider.tokens';
import { resolveProvidersMode } from './providers.mode';
import { ProvidersModule } from './providers.module';
import { MockPaymentProvider } from './payment/mock-payment.provider';
import { LivePaymentProvider } from './payment/live-payment.provider';
import type { PaymentProvider } from './payment/payment-provider.interface';

describe('resolveProvidersMode', () => {
  it('defaults to dev', () => {
    expect(resolveProvidersMode(undefined)).toBe('dev');
    expect(resolveProvidersMode('')).toBe('dev');
    expect(resolveProvidersMode('DEV')).toBe('dev');
  });

  it('accepts live', () => {
    expect(resolveProvidersMode('live')).toBe('live');
  });

  it('throws on an invalid value', () => {
    expect(() => resolveProvidersMode('prod')).toThrow();
  });
});

describe('ProvidersModule wiring', () => {
  const original = process.env.PROVIDERS;

  afterEach(() => {
    if (original === undefined) delete process.env.PROVIDERS;
    else process.env.PROVIDERS = original;
  });

  async function build() {
    return Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        ProvidersModule.forRoot(),
      ],
    }).compile();
  }

  it('binds dev adapters and registers the simulate controller in dev mode', async () => {
    process.env.PROVIDERS = 'dev';
    const moduleRef = await build();
    expect(moduleRef.get(PAYMENT_PROVIDER, { strict: false })).toBeInstanceOf(MockPaymentProvider);
    expect(ProvidersModule.forRoot().controllers).toHaveLength(1);
    await moduleRef.close();
  });

  it('binds live stubs and omits the dev controller in live mode', async () => {
    process.env.PROVIDERS = 'live';
    const moduleRef = await build();
    const payment = moduleRef.get<PaymentProvider>(PAYMENT_PROVIDER, { strict: false });
    expect(payment).toBeInstanceOf(LivePaymentProvider);
    expect(() => payment.verifyWebhook('{}', 'sig')).toThrow(NotImplementedException);
    expect(ProvidersModule.forRoot().controllers).toHaveLength(0);
    await moduleRef.close();
  });
});
