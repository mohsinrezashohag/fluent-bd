import { ApiProperty } from '@nestjs/swagger';

/** OpenAPI payload schema for a moderation report in the staff queue (CLAUDE.md §9). The target is a
 *  polymorphic (type, id) pair — not resolved across context boundaries (TD §0.5/§7). */
export class ReportViewDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  reporterUserId!: string;

  @ApiProperty({ description: 'Polymorphic target type: session | user | review.' })
  targetType!: string;

  @ApiProperty()
  targetId!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty({ description: 'Report status: open | actioned | dismissed.' })
  status!: string;

  @ApiProperty({ type: String, nullable: true })
  handledBy!: string | null;

  @ApiProperty({ type: String, nullable: true })
  handledAt!: string | null;

  @ApiProperty()
  createdAt!: string;
}
