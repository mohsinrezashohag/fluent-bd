import { ApiProperty } from '@nestjs/swagger';

/** OpenAPI payload schema for a tutor verification in the staff queue (CLAUDE.md §9). */
export class VerificationViewDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  tutorUserId!: string;

  @ApiProperty({ description: 'Evidence kind: certificate | assessment.' })
  kind!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Signed URL to the submitted evidence.',
  })
  evidenceUrl!: string | null;

  @ApiProperty({ description: 'Decision: pending | approved | rejected.' })
  decision!: string;

  @ApiProperty({ type: String, nullable: true })
  decidedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  reviewerUserId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  notes!: string | null;
}

/** The tutor-profile slice returned alongside a decision (null if the tutor has no profile). */
export class TutorDecisionViewDto {
  @ApiProperty()
  userId!: string;

  @ApiProperty({ description: 'Tutor status: pending | verified | suspended.' })
  status!: string;

  @ApiProperty({ type: String, nullable: true, description: 'IELTS band stamped on approval.' })
  verifiedBand!: string | null;

  @ApiProperty()
  kidsApproved!: boolean;
}

/** Response payload for `POST /admin/tutor-verifications/:id/decision`. */
export class DecisionViewDto {
  @ApiProperty({ type: () => VerificationViewDto })
  verification!: VerificationViewDto;

  @ApiProperty({ type: () => TutorDecisionViewDto, nullable: true })
  tutor!: TutorDecisionViewDto | null;
}
