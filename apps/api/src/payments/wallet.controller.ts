import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import type { RequestUser } from '../identity/types';
import { LedgerEntryDto, WalletBalancesDto } from './dto/payments.response.dto';
import type { LedgerEntryRow } from './wallets.repository';
import { WalletsRepository } from './wallets.repository';

interface WalletBalance {
  id: string;
  currency: string;
  balanceMinor: number;
}

interface LedgerEntryView {
  id: string;
  txnGroupId: string;
  direction: 'debit' | 'credit';
  amountMinor: number;
  currency: string;
  entryType: string;
  refType: string | null;
  refId: string | null;
  createdAt: string;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

@ApiTags('payments')
@ApiBearerAuth()
@Controller('wallet')
@UseGuards(JwtAuthGuard)
export class WalletController {
  constructor(private readonly wallets: WalletsRepository) {}

  @Get()
  @ApiOperation({ summary: 'List the authenticated user’s wallet balances.' })
  @ApiEnvelope(WalletBalancesDto)
  async balance(
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponse<{ wallets: WalletBalance[] }>> {
    const rows = await this.wallets.listByOwner(user.id);
    return {
      data: {
        wallets: rows.map((w) => ({
          id: w.id,
          currency: w.currency,
          balanceMinor: w.balanceCachedMinor,
        })),
      },
    };
  }

  @Get('ledger')
  @ApiOperation({ summary: 'List the wallet ledger entries (cursor-paginated).' })
  @ApiEnvelope(LedgerEntryDto, { isArray: true })
  async ledger(
    @CurrentUser() user: RequestUser,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<LedgerEntryView[]>> {
    const limit = clampLimit(limitRaw);
    const page = await this.wallets.listLedger(user.id, limit, cursor ?? null);
    return {
      data: page.entries.map(toLedgerView),
      meta: { pagination: { next_cursor: page.nextCursor, limit } },
    };
  }
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}

function toLedgerView(entry: LedgerEntryRow): LedgerEntryView {
  return {
    id: entry.id,
    txnGroupId: entry.txnGroupId,
    direction: entry.direction,
    amountMinor: entry.amountMinor,
    currency: entry.currency,
    entryType: entry.entryType,
    refType: entry.refType,
    refId: entry.refId,
    createdAt: entry.createdAt.toISOString(),
  };
}
