/**
 * Port the payments context uses to ask the B2B context whether a learner is covered by an org seat
 * subscription — WITHOUT importing B2B (which would cycle, since B2B imports payments for invoicing).
 * Payments depends only on this token/interface; the B2B context binds the implementation and exposes
 * it globally. LessonChargeService injects it `@Optional()`, so payments works (seats skipped) when no
 * provider is registered, e.g. in payments unit tests (CLAUDE.md §7).
 */
export const SEAT_ELIGIBILITY = Symbol('SEAT_ELIGIBILITY');

export interface SeatCoverage {
  orgSubscriptionId: string;
  /** Purchased seat capacity. */
  seats: number;
  /** End of the subscription period — a claimed seat is valid until here. */
  periodEnd: Date;
}

export interface SeatEligibilityPort {
  /** The active, current seat subscription covering this user (member of an org with one), or null. */
  findCoverageForUser(userId: string): Promise<SeatCoverage | null>;
}
