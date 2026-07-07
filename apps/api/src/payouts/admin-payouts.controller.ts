import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { Roles } from '../identity/decorators/roles.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../identity/guards/roles.guard';
import { CreatePayoutRunDto } from './dto/create-payout-run.dto';
import { PayoutDto, PayoutRunDto, PayoutRunSummaryDto } from './dto/payouts.response.dto';
import { PayoutRunService } from './payout-run.service';
import {
  PayoutsRepository,
  type PayoutRow,
  type PayoutRunRow,
  type PayoutStatusCounts,
} from './payouts.repository';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

interface PayoutView {
  id: string;
  runId: string;
  tutorUserId: string;
  amountMinor: number;
  currency: string;
  status: string;
  method: string;
  disbursementProvider: string;
  providerRef: string | null;
  processedAt: string | null;
}

interface RunView {
  id: string;
  status: string;
  scheduledFor: string;
  totals: unknown;
  payouts: PayoutView[];
}

interface RunSummaryView {
  id: string;
  status: string;
  scheduledFor: string;
  totals: unknown;
  payoutCount: number;
  pendingCount: number;
  sentCount: number;
  failedCount: number;
  createdAt: string;
}

/** Back-office payout administration. RBAC: staff only (CLAUDE.md §10) via JwtAuthGuard + RolesGuard. */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('staff')
export class AdminPayoutsController {
  constructor(
    private readonly payoutRun: PayoutRunService,
    private readonly payouts: PayoutsRepository,
  ) {}

  @Post('payout-runs')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run a tutor payout and return the run + payouts.' })
  @ApiEnvelope(PayoutRunDto)
  async createRun(@Body() dto: CreatePayoutRunDto): Promise<ApiResponse<RunView>> {
    const summary = await this.payoutRun.runPayout({
      tutorUserId: dto.tutorUserId,
      scheduledFor: dto.scheduledFor ? new Date(dto.scheduledFor) : undefined,
    });
    return {
      data: toRunView(summary.run, summary.payouts),
      meta: { tutorsPaid: summary.tutorsPaid, tutorsHeld: summary.tutorsHeld },
    };
  }

  @Get('payout-runs')
  @ApiOperation({ summary: 'List payout runs (cursor-paginated) for staff.' })
  @ApiEnvelope(PayoutRunSummaryDto, { isArray: true })
  async listRuns(
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<RunSummaryView[]>> {
    const limit = clampLimit(limitRaw);
    const page = await this.payouts.listRuns(limit, cursor ?? null);
    const counts = await this.payouts.statusCountsForRuns(page.rows.map((r) => r.id));
    return {
      data: page.rows.map((r) => toSummaryView(r, counts.get(r.id))),
      meta: { pagination: { next_cursor: page.nextCursor, limit } },
    };
  }

  @Get('payout-runs/:id')
  @ApiOperation({ summary: 'Get a payout run and its payouts.' })
  @ApiEnvelope(PayoutRunDto)
  async getRun(@Param('id', new ParseUUIDPipe()) id: string): Promise<ApiResponse<RunView>> {
    const run = await this.payouts.findRun(id);
    if (!run) {
      throw new NotFoundException({ code: 'run_not_found', message: 'Payout run not found.' });
    }
    const rows = await this.payouts.listPayoutsForRun(id);
    return { data: toRunView(run, rows) };
  }

  @Post('payouts/:id/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Retry a failed payout disbursement.' })
  @ApiEnvelope(PayoutDto)
  async retry(@Param('id', new ParseUUIDPipe()) id: string): Promise<ApiResponse<PayoutView>> {
    return { data: toPayoutView(await this.payoutRun.retryPayout(id)) };
  }
}

function toRunView(run: PayoutRunRow, rows: PayoutRow[]): RunView {
  return {
    id: run.id,
    status: run.status,
    scheduledFor: run.scheduledFor.toISOString(),
    totals: run.totals,
    payouts: rows.map(toPayoutView),
  };
}

function toPayoutView(p: PayoutRow): PayoutView {
  return {
    id: p.id,
    runId: p.runId,
    tutorUserId: p.tutorUserId,
    amountMinor: p.amountMinor,
    currency: p.currency,
    status: p.status,
    method: p.method,
    disbursementProvider: p.disbursementProvider,
    providerRef: p.providerRef,
    processedAt: p.processedAt ? p.processedAt.toISOString() : null,
  };
}

function toSummaryView(run: PayoutRunRow, counts?: PayoutStatusCounts): RunSummaryView {
  return {
    id: run.id,
    status: run.status,
    scheduledFor: run.scheduledFor.toISOString(),
    totals: run.totals,
    payoutCount: counts?.total ?? 0,
    pendingCount: counts?.pending ?? 0,
    sentCount: counts?.sent ?? 0,
    failedCount: counts?.failed ?? 0,
    createdAt: run.createdAt.toISOString(),
  };
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}
