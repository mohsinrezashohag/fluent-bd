import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PlatformModule } from '../platform/platform.module';
import { AdminAuditLogsController } from './admin-audit-logs.controller';
import { AdminFinanceController } from './admin-finance.controller';
import { AdminMetricsController } from './admin-metrics.controller';
import { FinanceRepository } from './finance.repository';
import { MetricsRepository } from './metrics.repository';
import { ReportingService } from './reporting.service';

/**
 * Reporting/BI context (CLAUDE.md §4; TD §1.2/§2.12) — the back-office finance & KPI read models. A
 * separate Nest module importing IdentityModule for the staff RBAC guards. It is READ-ONLY: it only
 * aggregates existing data (ledger, payments, sessions, tutor profiles) and never writes, posts to the
 * ledger, or adds money logic (§6). Reporting is the documented context permitted to read across
 * boundaries to build KPIs; in production these reads move to a warehouse/read model. Owns no tables.
 * The back-office audit view is hosted here too, reading the platform's append-only trail through the
 * exported AuditLogQueryService (PlatformModule) — never touching `audit_logs` directly (§7).
 */
@Module({
  imports: [IdentityModule, PlatformModule],
  controllers: [AdminFinanceController, AdminMetricsController, AdminAuditLogsController],
  providers: [FinanceRepository, MetricsRepository, ReportingService],
})
export class ReportingModule {}
