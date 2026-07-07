import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class DecideVerificationDto {
  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  /** IELTS band to stamp on approval (0–9, half-band steps). Required when approving. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(9)
  verifiedBand?: number;

  @IsOptional()
  @IsBoolean()
  kidsApproved?: boolean;
}
