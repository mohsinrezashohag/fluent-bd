import { ApiProperty } from '@nestjs/swagger';

/** OpenAPI payload schema for an audit-log entry in the staff console (CLAUDE.md §9). `before`/`after`
 *  are free-form snapshots captured by the acting service. */
export class AuditLogViewDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  actorUserId!: string | null;

  @ApiProperty({ description: 'Action code, e.g. user.suspended, tutor_verification.approved.' })
  action!: string;

  @ApiProperty()
  targetType!: string;

  @ApiProperty({ type: String, nullable: true })
  targetId!: string | null;

  @ApiProperty({ type: 'object', additionalProperties: true })
  before!: Record<string, unknown>;

  @ApiProperty({ type: 'object', additionalProperties: true })
  after!: Record<string, unknown>;

  @ApiProperty({ type: String, nullable: true })
  ip!: string | null;

  @ApiProperty()
  createdAt!: string;
}
