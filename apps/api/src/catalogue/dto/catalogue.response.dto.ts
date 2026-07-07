/**
 * OpenAPI response DTOs for the learner-facing catalogue reads (CLAUDE.md §9). Plain typed classes —
 * the @nestjs/swagger CLI plugin fills `@ApiProperty` from the field types. Money is integer minor units.
 */
export class TrackDto {
  id!: string;
  code!: string;
  name!: string;
  languageId!: string;
  description!: string | null;
  status!: string;
}

export class AccentDto {
  id!: string;
  code!: string;
  label!: string;
}

export class ProductDto {
  id!: string;
  /** payg | pass | bundle. */
  type!: string;
  trackId!: string | null;
  marketId!: string;
  languageId!: string;
  minutes!: number | null;
  priceMinor!: number;
  currency!: string;
  period!: string | null;
  taxRateBp!: number | null;
  isActive!: boolean;
}
