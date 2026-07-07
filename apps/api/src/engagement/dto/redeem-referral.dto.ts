import { IsString, MaxLength, MinLength } from 'class-validator';

export class RedeemReferralDto {
  /** A referrer's share code (issued via GET /me/referral). */
  @IsString()
  @MinLength(4)
  @MaxLength(32)
  code!: string;
}
