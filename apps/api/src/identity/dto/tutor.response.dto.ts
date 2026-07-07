/**
 * OpenAPI response DTOs for the tutor onboarding/profile endpoints (CLAUDE.md §9). Plain typed classes —
 * the @nestjs/swagger CLI plugin fills `@ApiProperty` from the field types — so the generated client
 * types these previously-permissive payloads.
 */
export class TutorProfileViewDto {
  userId!: string;
  /** pending | verified | suspended. */
  status!: string;
  headline!: string | null;
  bio!: string | null;
  accentId!: string | null;
  introVideoUrl!: string | null;
  kidsApproved!: boolean;
  verifiedBand!: string | null;
  ratingAvg!: string;
  ratingCount!: number;
  trackIds!: string[];
}

export class TutorVerificationViewDto {
  id!: string;
  tutorUserId!: string;
  /** certificate | assessment. */
  kind!: string;
  evidenceUrl!: string | null;
  /** pending | approved | rejected. */
  decision!: string;
  decidedAt!: string | null;
  notes!: string | null;
}
