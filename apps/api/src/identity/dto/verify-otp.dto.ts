import { IsString, Matches } from 'class-validator';
import { E164_REGEX } from './request-otp.dto';

export class VerifyOtpDto {
  @IsString()
  @Matches(E164_REGEX, { message: 'phone must be an E.164 number, e.g. +8801712345678' })
  phone!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be a 6-digit number' })
  code!: string;
}
