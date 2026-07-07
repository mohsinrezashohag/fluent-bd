import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { Roles } from '../identity/decorators/roles.decorator';
import { RolesGuard } from '../identity/guards/roles.guard';
import { LedgerAccountsDto, ReconciliationDto } from './dto/reporting.response.dto';
import {
  ReportingService,
  type LedgerAccountsView,
  type ReconciliationView,
} from './reporting.service';

/** Back-office finance read models (TD §2.12). RBAC: staff only — read-only over the ledger (§6/§9). */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/finance')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('staff')
export class AdminFinanceController {
  constructor(private readonly reporting: ReportingService) {}

  @Get('reconciliation')
  @ApiOperation({ summary: 'Ledger-vs-settlement reconciliation for a day.' })
  @ApiEnvelope(ReconciliationDto)
  async reconciliation(@Query('date') date?: string): Promise<ApiResponse<ReconciliationView>> {
    return { data: await this.reporting.reconciliation(date) };
  }

  @Get('ledger-accounts')
  @ApiOperation({ summary: 'Per-account ledger balances + integrity check.' })
  @ApiEnvelope(LedgerAccountsDto)
  async ledgerAccounts(): Promise<ApiResponse<LedgerAccountsView>> {
    return { data: await this.reporting.ledgerAccounts() };
  }
}
