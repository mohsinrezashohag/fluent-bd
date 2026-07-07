import { IsUUID } from 'class-validator';

export class PurchaseDto {
  /** The product to buy (a `pass` or `bundle` product priced in minor units). */
  @IsUUID()
  productId!: string;
}
