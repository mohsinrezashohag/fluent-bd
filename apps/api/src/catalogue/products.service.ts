import { Inject, Injectable } from '@nestjs/common';
import { type SQL, and, asc, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { products } from '../database/schema';

export type ProductRow = typeof products.$inferSelect;

export interface ProductFilter {
  trackId?: string;
  type?: ProductRow['type'];
}

/**
 * Catalogue context's public read interface for products. Other contexts (e.g. payments) depend on
 * THIS service — never on the `products` table directly — preserving bounded-context boundaries
 * (CLAUDE.md §7).
 */
@Injectable()
export class ProductsService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async getProduct(id: string): Promise<ProductRow | null> {
    const [row] = await this.db
      .select()
      .from(products)
      .where(and(eq(products.id, id), isNull(products.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** Active products (cheapest first), optionally filtered by track + type — for the learner store. */
  async listActive(filter: ProductFilter = {}): Promise<ProductRow[]> {
    const conditions: SQL[] = [isNull(products.deletedAt), eq(products.isActive, true)];
    if (filter.trackId) conditions.push(eq(products.trackId, filter.trackId));
    if (filter.type) conditions.push(eq(products.type, filter.type));
    return this.db
      .select()
      .from(products)
      .where(and(...conditions))
      .orderBy(asc(products.priceMinor));
  }
}
