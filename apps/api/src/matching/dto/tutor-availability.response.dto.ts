/**
 * OpenAPI response DTOs for a tutor's availability + presence (CLAUDE.md §9). Plain typed classes — the
 * @nestjs/swagger CLI plugin fills `@ApiProperty` from the field types.
 */
export class AvailabilitySlotViewDto {
  id!: string;
  startsAt!: string;
  endsAt!: string;
}

export class AvailabilityViewDto {
  onlineNow!: boolean;
  slots!: AvailabilitySlotViewDto[];
}

export class PresenceViewDto {
  online!: boolean;
}
