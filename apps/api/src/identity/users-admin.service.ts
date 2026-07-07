import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { AuditLogService } from '../platform/audit-log.service';
import { AUDIT_ACTION_USER_REINSTATED, AUDIT_ACTION_USER_SUSPENDED } from './identity.constants';
import type { ReinstateUserDto } from './dto/reinstate-user.dto';
import type { SuspendUserDto } from './dto/suspend-user.dto';
import { RefreshTokenStore } from './refresh-token.store';
import { UsersRepository, type UserRow } from './users.repository';

export interface AdminUserView {
  id: string;
  phone: string;
  email: string | null;
  displayName: string | null;
  status: string;
  roles: string[];
  marketId: string | null;
  createdAt: string;
}

export interface AdminUserListResult {
  users: AdminUserView[];
  nextCursor: string | null;
}

// Statuses staff may filter the list by. `deleted` is included for completeness; soft-deleted rows are
// excluded by the repository regardless (they carry a non-null deleted_at).
const ADMIN_USER_STATUSES = ['active', 'suspended', 'deleted'] as const;

/**
 * Back-office user management (identity context, §7). Staff search/inspect users and suspend/reinstate
 * accounts. Status transitions are conditional (anti-race) and write the staff decision to the
 * append-only `audit_logs` through the platform AuditLogService, atomically with the change (§10). A
 * suspension also revokes the user's refresh sessions so the account cannot renew its access.
 */
@Injectable()
export class UsersAdminService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly users: UsersRepository,
    private readonly refreshTokens: RefreshTokenStore,
    private readonly audit: AuditLogService,
  ) {}

  async list(
    query: string | null,
    status: string | null,
    limit: number,
    cursor: string | null,
  ): Promise<AdminUserListResult> {
    if (status && !isUserStatus(status)) {
      throw new BadRequestException({
        code: 'invalid_status',
        message: 'Unknown user status filter.',
      });
    }
    const page = await this.users.listForStaff(
      query,
      (status as UserRow['status'] | null) ?? null,
      limit,
      cursor,
    );
    const roles = await this.users.rolesForUserIds(page.rows.map((r) => r.id));
    return {
      users: page.rows.map((r) => toView(r, roles.get(r.id) ?? [])),
      nextCursor: page.nextCursor,
    };
  }

  async get(id: string): Promise<AdminUserView> {
    const user = await this.users.findById(id);
    if (!user) throw new NotFoundException({ code: 'user_not_found', message: 'User not found.' });
    return toView(user, await this.users.getRoles(id));
  }

  /** Suspend an active account. Cannot suspend yourself. Records the reason + revokes refresh sessions. */
  async suspend(
    staffUserId: string,
    userId: string,
    dto: SuspendUserDto,
    ip: string | null,
  ): Promise<AdminUserView> {
    if (userId === staffUserId) {
      throw new ForbiddenException({
        code: 'cannot_suspend_self',
        message: 'You cannot suspend your own account.',
      });
    }
    const user = await this.users.findById(userId);
    if (!user) throw new NotFoundException({ code: 'user_not_found', message: 'User not found.' });
    if (user.status !== 'active') {
      throw new ConflictException({
        code: 'user_not_active',
        message: 'Only an active user can be suspended.',
      });
    }

    const updated = await this.db.transaction(async (tx) => {
      const row = await this.users.updateStatusWithinTx(tx, userId, 'active', 'suspended');
      if (!row) {
        // Lost the race to a concurrent status change.
        throw new ConflictException({
          code: 'user_not_active',
          message: 'Only an active user can be suspended.',
        });
      }
      await this.audit.recordWithinTx(tx, {
        actorUserId: staffUserId,
        action: AUDIT_ACTION_USER_SUSPENDED,
        targetType: 'user',
        targetId: userId,
        before: { status: 'active' },
        after: { status: 'suspended', reason: dto.reason },
        ip,
      });
      return row;
    });

    // Cut off renewal: existing access tokens lapse within their (short) TTL; refresh is blocked now.
    this.refreshTokens.revokeAllForUser(userId);
    return toView(updated, await this.users.getRoles(userId));
  }

  /** Reinstate a suspended account back to active. */
  async reinstate(
    staffUserId: string,
    userId: string,
    dto: ReinstateUserDto,
    ip: string | null,
  ): Promise<AdminUserView> {
    const user = await this.users.findById(userId);
    if (!user) throw new NotFoundException({ code: 'user_not_found', message: 'User not found.' });
    if (user.status !== 'suspended') {
      throw new ConflictException({
        code: 'user_not_suspended',
        message: 'Only a suspended user can be reinstated.',
      });
    }

    const updated = await this.db.transaction(async (tx) => {
      const row = await this.users.updateStatusWithinTx(tx, userId, 'suspended', 'active');
      if (!row) {
        throw new ConflictException({
          code: 'user_not_suspended',
          message: 'Only a suspended user can be reinstated.',
        });
      }
      await this.audit.recordWithinTx(tx, {
        actorUserId: staffUserId,
        action: AUDIT_ACTION_USER_REINSTATED,
        targetType: 'user',
        targetId: userId,
        before: { status: 'suspended' },
        after: { status: 'active', note: dto.note ?? null },
        ip,
      });
      return row;
    });

    return toView(updated, await this.users.getRoles(userId));
  }
}

function isUserStatus(value: string): boolean {
  return (ADMIN_USER_STATUSES as readonly string[]).includes(value);
}

function toView(user: UserRow, roles: string[]): AdminUserView {
  return {
    id: user.id,
    phone: user.phone,
    email: user.email,
    displayName: user.displayName,
    status: user.status,
    roles,
    marketId: user.marketId,
    createdAt: user.createdAt.toISOString(),
  };
}
