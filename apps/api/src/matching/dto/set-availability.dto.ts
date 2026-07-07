import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsISO8601,
  IsOptional,
  ValidateNested,
} from 'class-validator';

export class AvailabilitySlotDto {
  @IsISO8601()
  startsAt!: string;

  @IsISO8601()
  endsAt!: string;
}

/** Replace the tutor's availability: an `online_now` flag plus zero or more scheduled slots. */
export class SetAvailabilityDto {
  @IsOptional()
  @IsBoolean()
  onlineNow?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AvailabilitySlotDto)
  slots?: AvailabilitySlotDto[];
}
