import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import type { InvoiceDetailView, InvoiceView } from '../payments/seat-billing.service';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import type { RequestUser } from '../identity/types';
import {
  INVOICES_DEFAULT_LIMIT,
  INVOICES_MAX_LIMIT,
  MEMBERS_DEFAULT_LIMIT,
  MEMBERS_MAX_LIMIT,
} from './b2b.constants';
import {
  CreateSubscriptionResultDto,
  InvoiceDetailDto,
  InvoiceDto,
  MemberDto,
  OrgDto,
  OrgWithMembershipDto,
} from './dto/b2b.response.dto';
import { AddMemberDto } from './dto/add-member.dto';
import { CreateOrgDto } from './dto/create-org.dto';
import { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { OrganizationsService, type MemberView, type OrgView } from './organizations.service';
import { SubscriptionsService, type CreateSubscriptionResult } from './subscriptions.service';

/**
 * B2B organizations (TD §2.9/§3.2). Only authentication is enforced at the edge — admin/membership
 * rights are PER-ORG and checked in the service from `org_members`, never via a global `@Roles` (§7).
 */
@ApiTags('b2b')
@ApiBearerAuth()
@Controller('orgs')
@UseGuards(JwtAuthGuard)
export class OrgsController {
  constructor(
    private readonly orgs: OrganizationsService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create an organization; the creator becomes its admin.' })
  @ApiEnvelope(OrgWithMembershipDto, { created: true })
  async create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateOrgDto,
  ): Promise<ApiResponse<{ org: OrgView; membership: MemberView }>> {
    return { data: await this.orgs.createOrg(user.id, dto) };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an organization (members only).' })
  @ApiEnvelope(OrgDto)
  async get(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ApiResponse<OrgView>> {
    return { data: await this.orgs.getOrg(user.id, id) };
  }

  @Post(':id/members')
  @ApiOperation({ summary: 'Add a member to an organization (admin only).' })
  @ApiEnvelope(MemberDto, { created: true })
  async addMember(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AddMemberDto,
  ): Promise<ApiResponse<MemberView>> {
    return { data: await this.orgs.addMember(user.id, id, dto) };
  }

  @Delete(':id/members/:userId')
  @ApiOperation({ summary: 'Remove a member from an organization (admin only).' })
  @ApiEnvelope(MemberDto)
  async removeMember(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ): Promise<ApiResponse<MemberView>> {
    return { data: await this.orgs.removeMember(user.id, id, userId) };
  }

  @Get(':id/members')
  @ApiOperation({ summary: 'List an organization’s members (cursor-paginated).' })
  @ApiEnvelope(MemberDto, { isArray: true })
  async listMembers(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<MemberView[]>> {
    const limit = clampLimit(limitRaw, MEMBERS_DEFAULT_LIMIT, MEMBERS_MAX_LIMIT);
    const result = await this.orgs.listMembers(user.id, id, limit, cursor ?? null);
    return {
      data: result.members,
      meta: { pagination: { next_cursor: result.nextCursor, limit } },
    };
  }

  /** Buy seat capacity: issues an org invoice + gateway redirect (org-admin only). */
  @Post(':id/subscriptions')
  @ApiOperation({
    summary: 'Buy seat capacity; issues an invoice + gateway redirect (admin only).',
  })
  @ApiEnvelope(CreateSubscriptionResultDto, { created: true })
  async createSubscription(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateSubscriptionDto,
  ): Promise<ApiResponse<CreateSubscriptionResult>> {
    return { data: await this.subscriptions.createSubscription(user.id, id, dto) };
  }

  @Get(':id/invoices')
  @ApiOperation({ summary: 'List an organization’s invoices (admin only, cursor-paginated).' })
  @ApiEnvelope(InvoiceDto, { isArray: true })
  async listInvoices(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<InvoiceView[]>> {
    const limit = clampLimit(limitRaw, INVOICES_DEFAULT_LIMIT, INVOICES_MAX_LIMIT);
    const result = await this.subscriptions.listInvoices(user.id, id, limit, cursor ?? null);
    return {
      data: result.invoices,
      meta: { pagination: { next_cursor: result.nextCursor, limit } },
    };
  }

  @Get(':id/invoices/:invoiceId')
  @ApiOperation({ summary: 'Get a single organization invoice with line items (admin only).' })
  @ApiEnvelope(InvoiceDetailDto)
  async getInvoice(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('invoiceId', new ParseUUIDPipe()) invoiceId: string,
  ): Promise<ApiResponse<InvoiceDetailView>> {
    return { data: await this.subscriptions.getInvoice(user.id, id, invoiceId) };
  }
}

function clampLimit(raw: string | undefined, def: number, max: number): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return def;
  return Math.min(Math.max(parsed, 1), max);
}
