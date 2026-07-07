import { IsIn } from 'class-validator';

export class SubmitVerificationDto {
  /** `certificate` (a qualification document) or `assessment` (a recorded speaking assessment). */
  @IsIn(['certificate', 'assessment'])
  kind!: 'certificate' | 'assessment';
}
