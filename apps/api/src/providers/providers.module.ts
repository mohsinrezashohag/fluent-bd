import { DynamicModule, Module, Provider, Type } from '@nestjs/common';
import {
  DISBURSEMENT_PROVIDER,
  MEDIA_PROVIDER,
  PAYMENT_PROVIDER,
  SMS_PROVIDER,
  STORAGE_PROVIDER,
} from './provider.tokens';
import { resolveProvidersMode } from './providers.mode';
import { ConsoleSmsProvider } from './sms/console-sms.provider';
import { LiveSmsProvider } from './sms/live-sms.provider';
import { MockPaymentProvider } from './payment/mock-payment.provider';
import { LivePaymentProvider } from './payment/live-payment.provider';
import { DevPaymentsController } from './payment/dev-payments.controller';
import { MockDisbursementProvider } from './disbursement/mock-disbursement.provider';
import { LiveDisbursementProvider } from './disbursement/live-disbursement.provider';
import { MockMediaProvider } from './media/mock-media.provider';
import { LiveMediaProvider } from './media/live-media.provider';
import { LocalFileStorage } from './storage/local-file.storage';
import { LiveStorageProvider } from './storage/live-storage.provider';

/**
 * Binds each vendor-agnostic provider token to its dev or live adapter based on the global
 * `PROVIDERS` switch (TD §1.4 / CLAUDE.md §7.4). Domain modules inject the tokens and never
 * touch a vendor SDK directly. The dev-only "simulate" controller is registered ONLY in dev
 * mode. Per-market selection (`market_provider_config`) is a later, additive evolution of the
 * factory below.
 */
@Module({})
export class ProvidersModule {
  static forRoot(): DynamicModule {
    const mode = resolveProvidersMode(process.env.PROVIDERS);

    const concretes: Provider[] = [
      ConsoleSmsProvider,
      LiveSmsProvider,
      MockPaymentProvider,
      LivePaymentProvider,
      MockDisbursementProvider,
      LiveDisbursementProvider,
      MockMediaProvider,
      LiveMediaProvider,
      LocalFileStorage,
      LiveStorageProvider,
    ];

    const bind = (token: symbol, dev: Type<object>, live: Type<object>): Provider => ({
      provide: token,
      inject: [dev, live],
      useFactory: (devImpl: object, liveImpl: object): object =>
        mode === 'live' ? liveImpl : devImpl,
    });

    const bindings: Provider[] = [
      bind(SMS_PROVIDER, ConsoleSmsProvider, LiveSmsProvider),
      bind(PAYMENT_PROVIDER, MockPaymentProvider, LivePaymentProvider),
      bind(DISBURSEMENT_PROVIDER, MockDisbursementProvider, LiveDisbursementProvider),
      bind(MEDIA_PROVIDER, MockMediaProvider, LiveMediaProvider),
      bind(STORAGE_PROVIDER, LocalFileStorage, LiveStorageProvider),
    ];

    return {
      module: ProvidersModule,
      global: true,
      controllers: mode === 'dev' ? [DevPaymentsController] : [],
      providers: [...concretes, ...bindings],
      exports: [
        SMS_PROVIDER,
        PAYMENT_PROVIDER,
        DISBURSEMENT_PROVIDER,
        MEDIA_PROVIDER,
        STORAGE_PROVIDER,
      ],
    };
  }
}
