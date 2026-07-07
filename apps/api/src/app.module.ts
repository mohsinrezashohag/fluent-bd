import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { HttpExceptionFilter } from './common/http-exception.filter';
import configuration from './config/configuration';
import { validateEnv } from './config/env.validation';
import { B2bModule } from './b2b/b2b.module';
import { CatalogueModule } from './catalogue/catalogue.module';
import { CatalogueReadModule } from './catalogue/catalogue-read.module';
import { DatabaseModule } from './database/database.module';
import { EngagementModule } from './engagement/engagement.module';
import { IdentityModule } from './identity/identity.module';
import { MatchingModule } from './matching/matching.module';
import { ModerationModule } from './moderation/moderation.module';
import { PaymentsModule } from './payments/payments.module';
import { PayoutsModule } from './payouts/payouts.module';
import { PlatformModule } from './platform/platform.module';
import { ProvidersModule } from './providers/providers.module';
import { ReportingModule } from './reporting/reporting.module';
import { SessionsModule } from './sessions/sessions.module';
import { HealthModule } from './health/health.module';

/**
 * Root module. As bounded contexts land (identity, catalogue, sessions, payments, …) each
 * becomes its own feature module imported here — keep this list one-per-context to preserve the
 * modular-monolith boundaries (CLAUDE.md §7). ProvidersModule is the cross-cutting vendor
 * abstraction layer (TD §1.4) that those contexts inject. The global filter renders the standard
 * error envelope (CLAUDE.md §9).
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [configuration],
      validate: validateEnv,
    }),
    DatabaseModule,
    ProvidersModule.forRoot(),
    PlatformModule,
    CatalogueModule,
    CatalogueReadModule,
    IdentityModule,
    MatchingModule,
    PaymentsModule,
    PayoutsModule,
    SessionsModule,
    EngagementModule,
    ModerationModule,
    ReportingModule,
    B2bModule,
    HealthModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: HttpExceptionFilter }],
})
export class AppModule {}
