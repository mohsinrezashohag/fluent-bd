import { IsIn } from 'class-validator';

export class SubmitKycDto {
  /** Government identity document type. */
  @IsIn(['nid', 'passport', 'driving_license'])
  docType!: 'nid' | 'passport' | 'driving_license';
}
