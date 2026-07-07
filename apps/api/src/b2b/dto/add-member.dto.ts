import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { ORG_MEMBER_ROLES } from '../b2b.constants';

export class AddMemberDto {
  /** The user to add — a reference to identity.users by id, stored as a plain UUID (no FK; §7). */
  @IsUUID()
  userId!: string;

  /** Defaults to `learner` when omitted. */
  @IsOptional()
  @IsIn(ORG_MEMBER_ROLES)
  role?: string;
}
