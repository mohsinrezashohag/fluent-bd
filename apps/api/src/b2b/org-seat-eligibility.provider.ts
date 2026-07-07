import { Injectable } from '@nestjs/common';
import type { SeatCoverage, SeatEligibilityPort } from '../payments/seat-eligibility.port';
import { OrganizationsRepository } from './organizations.repository';

/**
 * B2B implementation of the payments `SeatEligibilityPort` (TD §2.9). Answers "is this learner covered by
 * an org seat subscription?" from B2B's own tables only (§7) — payments consumes it via the
 * `SEAT_ELIGIBILITY` token without importing B2B, so there is no module cycle. Seats follow current
 * membership automatically: the join uses live `org_members`, so joiners become eligible and leavers drop.
 */
@Injectable()
export class OrgSeatEligibilityProvider implements SeatEligibilityPort {
  constructor(private readonly repo: OrganizationsRepository) {}

  async findCoverageForUser(userId: string): Promise<SeatCoverage | null> {
    const coverage = await this.repo.findActiveSubscriptionForUser(userId);
    if (!coverage) return null;
    return {
      orgSubscriptionId: coverage.orgSubscriptionId,
      seats: coverage.seats,
      periodEnd: coverage.periodEnd,
    };
  }
}
