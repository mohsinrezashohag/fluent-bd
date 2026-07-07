import { IsIn } from 'class-validator';

export class DecideKycDto {
  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';
}
