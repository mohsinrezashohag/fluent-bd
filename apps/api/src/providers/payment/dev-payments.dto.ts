import { IsIn, IsInt, IsOptional, IsString, Length, Min } from 'class-validator';

/** Input for the dev-only "simulate payment" endpoint. */
export class SimulatePaymentDto {
  @IsString()
  @Length(1, 200)
  reference!: string;

  @IsInt()
  @Min(1)
  amountMinor!: number;

  @IsString()
  @Length(3, 3)
  currency!: string;

  @IsOptional()
  @IsIn(['paid', 'failed'])
  outcome?: 'paid' | 'failed';
}
