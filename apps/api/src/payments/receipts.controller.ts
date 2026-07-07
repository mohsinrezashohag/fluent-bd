import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import type { RequestUser } from '../identity/types';
import { ReceiptDetailDto, ReceiptDto, ReceiptLineItemDto } from './dto/payments.response.dto';
import {
  InvoicesRepository,
  type InvoiceLineItemRow,
  type InvoiceRow,
} from './invoices.repository';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const PAYER_USER = 'user';

/** A learner's receipts — their own invoices (TD §2.7). Owner-scoped; one user can't read another's. */
@ApiTags('payments')
@ApiBearerAuth()
@Controller()
@UseGuards(JwtAuthGuard)
export class ReceiptsController {
  constructor(private readonly invoices: InvoicesRepository) {}

  @ApiOperation({ summary: "List the learner's receipts (cursor-paginated)." })
  @ApiEnvelope(ReceiptDto, { isArray: true })
  @Get('me/receipts')
  async list(
    @CurrentUser() user: RequestUser,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<ReceiptDto[]>> {
    const limit = clampLimit(limitRaw);
    const page = await this.invoices.listByPayer(PAYER_USER, user.id, limit, cursor ?? null);
    return {
      data: page.rows.map(toReceiptDto),
      meta: { pagination: { next_cursor: page.nextCursor, limit } },
    };
  }

  @ApiOperation({ summary: 'Get a single receipt with its line items.' })
  @ApiEnvelope(ReceiptDetailDto)
  @Get('receipts/:id')
  async one(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ApiResponse<ReceiptDetailDto>> {
    const invoice = await this.invoices.findByPayer(PAYER_USER, user.id, id);
    if (!invoice) {
      throw new NotFoundException({ code: 'receipt_not_found', message: 'Receipt not found.' });
    }
    const items = await this.invoices.listLineItems(id);
    return { data: { ...toReceiptDto(invoice), lineItems: items.map(toLineItemDto) } };
  }
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}

function toReceiptDto(inv: InvoiceRow): ReceiptDto {
  return {
    id: inv.id,
    number: inv.number,
    currency: inv.currency,
    subtotalMinor: inv.subtotalMinor,
    taxMinor: inv.taxMinor,
    totalMinor: inv.totalMinor,
    status: inv.status,
    issuedAt: inv.issuedAt ? inv.issuedAt.toISOString() : null,
    paidAt: inv.paidAt ? inv.paidAt.toISOString() : null,
    pdfRef: inv.pdfRef,
    createdAt: inv.createdAt.toISOString(),
  };
}

function toLineItemDto(li: InvoiceLineItemRow): ReceiptLineItemDto {
  return {
    id: li.id,
    description: li.description,
    quantity: li.quantity,
    unitPriceMinor: li.unitPriceMinor,
    amountMinor: li.amountMinor,
  };
}
