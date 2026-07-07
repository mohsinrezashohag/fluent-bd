import { IsUUID } from 'class-validator';

export class TopupDto {
  /** The product to top up with (a `payg` product priced in minor units). */
  @IsUUID()
  productId!: string;
}
