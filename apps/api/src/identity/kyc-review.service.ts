import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import type { FileUpload } from '../common/uploaded-file';
import { AuditLogService } from '../platform/audit-log.service';
import { STORAGE_PROVIDER } from '../providers/provider.tokens';
import type { StorageProvider } from '../providers/storage/storage-provider.interface';
import type { DecideKycDto } from './dto/decide-kyc.dto';
import type { SubmitKycDto } from './dto/submit-kyc.dto';
import { KycService, type KycRecordRow } from './kyc.service';

/** Owner-facing view — no document pointer/url. */
export interface OwnKycView {
  id: string;
  docType: string;
  status: string;
  submittedAt: string;
}

/** Staff-facing view — includes a resolved document url for review (restricted to staff). */
export interface StaffKycView {
  id: string;
  userId: string;
  docType: string;
  status: string;
  documentUrl: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

/**
 * KYC capture, restricted read, and staff decision (TD §2.2; the same kyc_records the payout gate
 * reads via KycService.findApprovedKyc). The document is stored via the StorageProvider and only its
 * key is persisted (docRef); the url is resolved on demand and exposed ONLY through restricted reads
 * (the owner's status, or staff review) — PII is never returned to other users (§10). Decisions are
 * audited (§10).
 */
@Injectable()
export class KycReviewService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly kyc: KycService,
    private readonly audit: AuditLogService,
  ) {}

  async submit(userId: string, dto: SubmitKycDto, document: FileUpload): Promise<OwnKycView> {
    const stored = await this.storage.put({
      key: `kyc/${userId}/${randomUUID()}`,
      body: document.buffer,
      contentType: document.mimetype,
    });
    // Persist only the storage KEY as the doc pointer (not a public url).
    const row = await this.kyc.create({ userId, docType: dto.docType, docRef: stored.key });
    return toOwnView(row);
  }

  /** The owner's own KYC status (no document url). */
  async getOwnStatus(userId: string): Promise<OwnKycView | null> {
    const row = await this.kyc.findLatestForUser(userId);
    return row ? toOwnView(row) : null;
  }

  /** Staff review read — resolves the stored document to a url for the reviewer only. */
  async getForStaff(id: string): Promise<StaffKycView> {
    const row = await this.kyc.findById(id);
    if (!row) {
      throw new NotFoundException({ code: 'kyc_not_found', message: 'KYC record not found.' });
    }
    return { ...toStaffBase(row), documentUrl: await this.storage.getUrl(row.docRef) };
  }

  listPending(): Promise<KycRecordRow[]> {
    return this.kyc.listByStatus('pending');
  }

  async decide(
    reviewerUserId: string,
    id: string,
    dto: DecideKycDto,
    ip?: string,
  ): Promise<{ id: string; status: string }> {
    const row = await this.kyc.findById(id);
    if (!row) {
      throw new NotFoundException({ code: 'kyc_not_found', message: 'KYC record not found.' });
    }
    if (row.status !== 'pending') {
      throw new ConflictException({
        code: 'already_decided',
        message: 'This KYC record has already been decided.',
      });
    }

    const decided = await this.db.transaction(async (tx) => {
      const updated = await this.kyc.decideWithinTx(tx, id, {
        status: dto.decision,
        reviewedBy: reviewerUserId,
      });
      await this.audit.recordWithinTx(tx, {
        actorUserId: reviewerUserId,
        action: `kyc.${dto.decision}`,
        targetType: 'kyc_record',
        targetId: id,
        before: { status: row.status },
        after: { status: dto.decision },
        ip: ip ?? null,
      });
      return updated;
    });

    return { id: decided.id, status: decided.status };
  }
}

function toOwnView(row: KycRecordRow): OwnKycView {
  return {
    id: row.id,
    docType: row.docType,
    status: row.status,
    submittedAt: row.createdAt.toISOString(),
  };
}

function toStaffBase(row: KycRecordRow): Omit<StaffKycView, 'documentUrl'> {
  return {
    id: row.id,
    userId: row.userId,
    docType: row.docType,
    status: row.status,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
  };
}
