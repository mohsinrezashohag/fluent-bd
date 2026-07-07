import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PlatformModule } from '../platform/platform.module';
import { AdminModerationController } from './admin-moderation.controller';
import { ReportsController } from './reports.controller';
import { ReportsRepository } from './reports.repository';
import { ReportsService } from './reports.service';

/**
 * Moderation (platform/admin context, CLAUDE.md §4; TD §1.2/§2.6) — the `reports` flagging queue.
 * A separate Nest module (not part of PlatformModule) because its controllers need the identity RBAC
 * guards, and IdentityModule already imports PlatformModule — hosting the guarded routes here keeps
 * the dependency arrow moderation → {identity, platform} acyclic (§7). It owns the `reports` table and
 * records staff decisions to `audit_logs` only through the platform AuditLogService (§10), never
 * touching that table directly.
 */
@Module({
  imports: [IdentityModule, PlatformModule],
  controllers: [ReportsController, AdminModerationController],
  providers: [ReportsRepository, ReportsService],
})
export class ModerationModule {}
