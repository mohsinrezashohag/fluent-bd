import { IsBoolean } from 'class-validator';

export class SetPresenceDto {
  /** Whether the tutor is available to take a lesson right now. Also refreshes last-seen. */
  @IsBoolean()
  online!: boolean;
}
