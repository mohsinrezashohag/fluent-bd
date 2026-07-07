import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { CatalogueController } from './catalogue.controller';
import { CatalogueModule } from './catalogue.module';

/**
 * Hosts the learner-facing catalogue read controller. A separate module (not `CatalogueModule` itself)
 * because the controller needs the identity RBAC guards, and `IdentityModule` already imports
 * `CatalogueModule` — keeping the dependency arrow catalogue-read → {identity, catalogue} acyclic (§7),
 * exactly like `ModerationModule`.
 */
@Module({
  imports: [IdentityModule, CatalogueModule],
  controllers: [CatalogueController],
})
export class CatalogueReadModule {}
