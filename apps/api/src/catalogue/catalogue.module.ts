import { Module } from '@nestjs/common';
import { CatalogueService } from './catalogue.service';
import { ProductsService } from './products.service';

/** Catalogue context. Exposes read-only services that other contexts consume via their public
 *  interface (CLAUDE.md §7). Owns the catalogue tables. */
@Module({
  providers: [ProductsService, CatalogueService],
  exports: [ProductsService, CatalogueService],
})
export class CatalogueModule {}
