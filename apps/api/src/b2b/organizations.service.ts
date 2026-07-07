import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { SeatBillingService } from '../payments/seat-billing.service';
import { ORG_MEMBER_ROLE } from './b2b.constants';
import type { AddMemberDto } from './dto/add-member.dto';
import type { CreateOrgDto } from './dto/create-org.dto';
import {
  OrganizationsRepository,
  type OrgMemberRow,
  type OrganizationRow,
} from './organizations.repository';

export interface OrgView {
  id: string;
  name: string;
  marketId: string | null;
  status: string;
  createdAt: string;
}

export interface MemberView {
  id: string;
  orgId: string;
  userId: string;
  role: string;
  createdAt: string;
}

export interface MemberListResult {
  members: MemberView[];
  nextCursor: string | null;
}

/**
 * Organizations + membership (B2B, TD §2.9). Authorization is PER-RESOURCE: "org admin" is not a global
 * RBAC role but an `org_members` row with `role='admin'` on this specific org (CLAUDE.md §7). The
 * controller only authenticates; every method here re-derives membership/admin rights for the caller.
 * Cross-context ids (`user_id`, `market_id`) are stored as plain UUIDs, never validated across contexts.
 */
@Injectable()
export class OrganizationsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly repo: OrganizationsRepository,
    private readonly seatBilling: SeatBillingService,
  ) {}

  /** Per-resource admin/member assertions, reusable by sibling B2B services (e.g. subscriptions). */
  async assertAdmin(orgId: string, userId: string): Promise<void> {
    await this.requireAdmin(orgId, userId);
  }
  async assertMember(orgId: string, userId: string): Promise<void> {
    await this.requireMember(orgId, userId);
  }

  /** Create an org; the creator becomes its first `admin` member (atomic). */
  async createOrg(
    creatorUserId: string,
    dto: CreateOrgDto,
  ): Promise<{ org: OrgView; membership: MemberView }> {
    const { org, membership } = await this.db.transaction(async (tx) => {
      const org = await this.repo.createOrgWithinTx(tx, {
        name: dto.name,
        marketId: dto.marketId ?? null,
      });
      const membership = await this.repo.addMemberWithinTx(tx, {
        orgId: org.id,
        userId: creatorUserId,
        role: ORG_MEMBER_ROLE.ADMIN,
      });
      return { org, membership };
    });
    return { org: toOrgView(org), membership: toMemberView(membership) };
  }

  /** Any active member may read their org. */
  async getOrg(callerUserId: string, orgId: string): Promise<OrgView> {
    const { org } = await this.requireMember(orgId, callerUserId);
    return toOrgView(org);
  }

  /** Admin-only: add a member by user id. Reactivates a previously-removed member; 409 if already active. */
  async addMember(callerUserId: string, orgId: string, dto: AddMemberDto): Promise<MemberView> {
    await this.requireAdmin(orgId, callerUserId);
    const role = dto.role ?? ORG_MEMBER_ROLE.LEARNER;

    const existing = await this.repo.findMemberAny(orgId, dto.userId);
    if (existing && existing.deletedAt === null) {
      throw new ConflictException({
        code: 'already_member',
        message: 'This user is already a member of the organization.',
      });
    }

    const member = await this.db.transaction((tx) =>
      existing
        ? this.repo.reactivateMemberWithinTx(tx, existing.id, role)
        : this.repo.addMemberWithinTx(tx, { orgId, userId: dto.userId, role }),
    );
    return toMemberView(member);
  }

  /** Admin-only: remove a member. The org must always retain at least one admin. */
  async removeMember(
    callerUserId: string,
    orgId: string,
    targetUserId: string,
  ): Promise<MemberView> {
    await this.requireAdmin(orgId, callerUserId);

    const target = await this.repo.findActiveMember(orgId, targetUserId);
    if (!target) {
      throw new NotFoundException({
        code: 'member_not_found',
        message: 'This user is not a member of the organization.',
      });
    }
    if (target.role === ORG_MEMBER_ROLE.ADMIN && (await this.repo.countActiveAdmins(orgId)) === 1) {
      throw new ConflictException({
        code: 'last_admin',
        message: 'An organization must keep at least one admin.',
      });
    }

    const removed = await this.repo.softDeleteMember(orgId, targetUserId);
    if (!removed) {
      // Lost the race to a concurrent removal.
      throw new NotFoundException({
        code: 'member_not_found',
        message: 'This user is not a member of the organization.',
      });
    }

    // Leaving frees capacity: release any seat the member held against the org's subscriptions (§2.9).
    const subscriptionIds = await this.repo.findActiveSubscriptionIdsForOrg(orgId);
    for (const subscriptionId of subscriptionIds) {
      await this.seatBilling.releaseSeat(subscriptionId, targetUserId);
    }
    return toMemberView(removed);
  }

  /** Any active member may list the org's members. */
  async listMembers(
    callerUserId: string,
    orgId: string,
    limit: number,
    cursor: string | null,
  ): Promise<MemberListResult> {
    await this.requireMember(orgId, callerUserId);
    const page = await this.repo.listMembers(orgId, limit, cursor);
    return { members: page.rows.map(toMemberView), nextCursor: page.nextCursor };
  }

  /** Load the org (404) and the caller's active membership (403), or throw. */
  private async requireMember(
    orgId: string,
    userId: string,
  ): Promise<{ org: OrganizationRow; member: OrgMemberRow }> {
    const org = await this.repo.findOrgById(orgId);
    if (!org) {
      throw new NotFoundException({ code: 'org_not_found', message: 'Organization not found.' });
    }
    const member = await this.repo.findActiveMember(orgId, userId);
    if (!member) {
      throw new ForbiddenException({
        code: 'not_a_member',
        message: 'You are not a member of this organization.',
      });
    }
    return { org, member };
  }

  /** As requireMember, plus the caller must hold `role='admin'` on this org. */
  private async requireAdmin(
    orgId: string,
    userId: string,
  ): Promise<{ org: OrganizationRow; member: OrgMemberRow }> {
    const ctx = await this.requireMember(orgId, userId);
    if (ctx.member.role !== ORG_MEMBER_ROLE.ADMIN) {
      throw new ForbiddenException({
        code: 'forbidden',
        message: 'Only an organization admin can perform this action.',
      });
    }
    return ctx;
  }
}

function toOrgView(row: OrganizationRow): OrgView {
  return {
    id: row.id,
    name: row.name,
    marketId: row.marketId,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

function toMemberView(row: OrgMemberRow): MemberView {
  return {
    id: row.id,
    orgId: row.orgId,
    userId: row.userId,
    role: row.role,
    createdAt: row.createdAt.toISOString(),
  };
}
