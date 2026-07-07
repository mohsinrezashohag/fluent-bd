import { IsIn, IsInt, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { SUBSCRIPTION_PERIOD_VALUES } from '../b2b.constants';

export class CreateSubscriptionDto {
  /** Number of seats (capacity) to buy. */
  @IsInt()
  @Min(1)
  @Max(1000)
  seats!: number;

  /** Plan label (free-form in the pilot; priced by seat count). */
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  plan!: string;

  /** Billing period — determines the seat validity window. */
  @IsIn(SUBSCRIPTION_PERIOD_VALUES)
  period!: string;
}
