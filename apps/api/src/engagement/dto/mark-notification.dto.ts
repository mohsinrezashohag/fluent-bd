import { IsBoolean, IsOptional } from 'class-validator';

export class MarkNotificationDto {
  /** Mark read (default) or, with `false`, back to unread. */
  @IsOptional()
  @IsBoolean()
  read?: boolean;
}
