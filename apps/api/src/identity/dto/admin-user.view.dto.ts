import { ApiProperty } from '@nestjs/swagger';

/** OpenAPI payload schema for a user row in the staff console (CLAUDE.md §9). Tightens `data` so the
 *  generated client types it — the admin app does not hand-roll the shape. */
export class AdminUserViewDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  phone!: string;

  @ApiProperty({ type: String, nullable: true })
  email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  displayName!: string | null;

  @ApiProperty({ description: 'Account status: active | suspended | deleted.' })
  status!: string;

  @ApiProperty({
    type: [String],
    description: 'Coarse account roles (learner|tutor|parent|staff).',
  })
  roles!: string[];

  @ApiProperty({ type: String, nullable: true })
  marketId!: string | null;

  @ApiProperty()
  createdAt!: string;
}
