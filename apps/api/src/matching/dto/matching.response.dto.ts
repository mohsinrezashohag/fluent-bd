/**
 * OpenAPI response DTOs for the learner-facing matching endpoints (CLAUDE.md §9). Plain typed classes —
 * the @nestjs/swagger CLI plugin fills `@ApiProperty` from the field types. These tighten the previously
 * permissive `data` payloads so the generated client types them.
 */
export class TutorCardViewDto {
  userId!: string;
  headline!: string | null;
  bio!: string | null;
  accentId!: string | null;
  verifiedBand!: string | null;
  kidsApproved!: boolean;
  ratingAvg!: string;
  ratingCount!: number;
  introVideoUrl!: string | null;
  trackIds!: string[];
  online!: boolean;
  lastSeenAt!: string | null;
}

export class BookingViewDto {
  id!: string;
  tutorUserId!: string;
  learnerUserId!: string;
  scheduledStart!: string;
  durationMin!: number;
  status!: string;
}
