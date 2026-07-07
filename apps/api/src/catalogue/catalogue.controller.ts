import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { CatalogueService } from './catalogue.service';
import { AccentDto, ProductDto, TrackDto } from './dto/catalogue.response.dto';
import { ProductsService, type ProductRow } from './products.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRODUCT_TYPES = ['payg', 'pass', 'bundle'] as const;

/**
 * Learner-facing catalogue reads (TD §3.2). Catalogue is data, not code (§8) — these expose the seeded
 * tracks/accents/products so the web app can build discovery filters and the wallet store. Read-only;
 * any authenticated user.
 */
@ApiTags('catalogue')
@ApiBearerAuth()
@Controller()
@UseGuards(JwtAuthGuard)
export class CatalogueController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly products: ProductsService,
  ) {}

  @ApiOperation({ summary: 'List tracks (data-driven catalogue).' })
  @ApiEnvelope(TrackDto, { isArray: true })
  @Get('tracks')
  async tracks(): Promise<ApiResponse<TrackDto[]>> {
    const rows = await this.catalogue.listTracks();
    return {
      data: rows.map((t) => ({
        id: t.id,
        code: t.code,
        name: t.name,
        languageId: t.languageId,
        description: t.description,
        status: t.status,
      })),
    };
  }

  @ApiOperation({ summary: 'List accents.' })
  @ApiEnvelope(AccentDto, { isArray: true })
  @Get('accents')
  async accents(): Promise<ApiResponse<AccentDto[]>> {
    const rows = await this.catalogue.listAccents();
    return { data: rows.map((a) => ({ id: a.id, code: a.code, label: a.label })) };
  }

  @ApiOperation({ summary: 'List active products (top-ups, packs, passes).' })
  @ApiEnvelope(ProductDto, { isArray: true })
  @Get('products')
  async productList(
    @Query('track') track?: string,
    @Query('type') type?: string,
  ): Promise<ApiResponse<ProductDto[]>> {
    const rows = await this.products.listActive({
      trackId: track && UUID_RE.test(track) ? track : undefined,
      type: isProductType(type) ? type : undefined,
    });
    return { data: rows.map(toProductDto) };
  }
}

function isProductType(value?: string): value is ProductRow['type'] {
  return (PRODUCT_TYPES as readonly string[]).includes(value ?? '');
}

function toProductDto(p: ProductRow): ProductDto {
  return {
    id: p.id,
    type: p.type,
    trackId: p.trackId,
    marketId: p.marketId,
    languageId: p.languageId,
    minutes: p.minutes,
    priceMinor: p.priceMinor,
    currency: p.currency,
    period: p.period,
    taxRateBp: p.taxRateBp,
    isActive: p.isActive,
  };
}
