import { Module } from '@nestjs/common';
import { AuditLogQueryService } from './audit-log-query.service';
import { AuditLogService } from './audit-log.service';
import { OutboxHandlerRegistry } from './outbox-handler.registry';
import { OutboxRelay } from './outbox-relay';
import { OutboxService } from './outbox.service';

/**
 * Platform context (CLAUDE.md §4/§7; TD §2.10) — RBAC, the audit log, the outbox + async relay,
 * feature flags, moderation. Exposes the AuditLogService (§10), the OutboxService that contexts emit
 * domain events through (§0.8), and the OutboxHandlerRegistry that consuming contexts register
 * handlers with. The OutboxRelay drains the outbox to those handlers. Owns `audit_logs` +
 * `outbox_events`.
 */
@Module({
  providers: [
    AuditLogService,
    AuditLogQueryService,
    OutboxService,
    OutboxHandlerRegistry,
    OutboxRelay,
  ],
  exports: [
    AuditLogService,
    AuditLogQueryService,
    OutboxService,
    OutboxHandlerRegistry,
    OutboxRelay,
  ],
})
export class PlatformModule {}
