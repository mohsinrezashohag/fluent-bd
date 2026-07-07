import { IsString, Matches } from 'class-validator';

/** E.164 phone number, e.g. +8801712345678 (leading `+`, country code, 8–15 digits total). */
export const E164_REGEX = /^\+[1-9]\d{7,14}$/;

export class RequestOtpDto {
  @IsString()
  @Matches(E164_REGEX, { message: 'phone must be an E.164 number, e.g. +8801712345678' })
  phone!: string;
}
