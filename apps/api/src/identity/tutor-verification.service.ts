import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import type { FileUpload } from '../common/uploaded-file';
import { AuditLogService } from '../platform/audit-log.service';
import { STORAGE_PROVIDER } from '../providers/provider.tokens';
import type { StorageProvider } from '../providers/storage/storage-provider.interface';
import type { DecideVerificationDto } from './dto/decide-verification.dto';
import type { SubmitVerificationDto } from './dto/submit-verification.dto';
import { TutorProfilesRepository, type TutorProfileRow } from './tutor-profiles.repository';
import {
  TutorVerificationsRepository,
  type TutorVerificationRow,
} from './tutor-verifications.repository';

export interface DecisionResult {
  verification: TutorVerificationRow;
  profile: TutorProfileRow | null;
}

/**
 * Tutor verification gate (TD §2.2, CLAUDE.md §2). A tutor submits evidence (a certificate or a
 * recorded assessment) stored via the StorageProvider; staff approve/reject. Approval flips the tutor
 * to `verified` (so they become discoverable) and stamps verified_band + kids_approved. Every decision
 * writes an audit_log entry (§10). `ai_band_estimate` stays dormant — no AI in the pilot.
 */
@Injectable()
export class TutorVerificationService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly verifications: TutorVerificationsRepository,
    private readonly profiles: TutorProfilesRepository,
    private readonly audit: AuditLogService,
  ) {}

  async submit(
    tutorUserId: string,
    dto: SubmitVerificationDto,
    evidence: FileUpload,
  ): Promise<TutorVerificationRow> {
    const profile = await this.profiles.findByUserId(tutorUserId);
    if (!profile) {
      throw new BadRequestException({
        code: 'not_a_tutor',
        message: 'Submit a tutor application before adding verification evidence.',
      });
    }
    const stored = await this.storage.put({
      key: `tutors/${tutorUserId}/verifications/${randomUUID()}`,
      body: evidence.buffer,
      contentType: evidence.mimetype,
    });
    return this.verifications.create({
      tutorId: tutorUserId,
      kind: dto.kind,
      evidenceUrl: stored.url,
    });
  }

  list(decision: 'pending' | 'approved' | 'rejected' = 'pending'): Promise<TutorVerificationRow[]> {
    return this.verifications.listByDecision(decision);
  }

  async decide(
    reviewerUserId: string,
    verificationId: string,
    dto: DecideVerificationDto,
    ip?: string,
  ): Promise<DecisionResult> {
    const verification = await this.verifications.findById(verificationId);
    if (!verification) {
      throw new NotFoundException({
        code: 'verification_not_found',
        message: 'Verification not found.',
      });
    }
    if (verification.decision !== 'pending') {
      throw new ConflictException({
        code: 'already_decided',
        message: 'This verification has already been decided.',
      });
    }
    if (dto.decision === 'approved' && dto.verifiedBand === undefined) {
      throw new BadRequestException({
        code: 'band_required',
        message: 'verifiedBand is required to approve a verification.',
      });
    }

    const profile = await this.profiles.findByUserId(verification.tutorId);
    if (dto.decision === 'approved' && !profile) {
      throw new BadRequestException({
        code: 'tutor_profile_missing',
        message: 'Cannot verify: the tutor has no profile.',
      });
    }

    const before = {
      decision: verification.decision,
      status: profile?.status ?? null,
      verifiedBand: profile?.verifiedBand ?? null,
      kidsApproved: profile?.kidsApproved ?? null,
    };

    // Atomic: decide the verification, (on approve) flip the profile, and write the audit entry.
    return this.db.transaction(async (tx) => {
      const decided = await this.verifications.decideWithinTx(tx, verificationId, {
        decision: dto.decision,
        reviewerUserId,
        notes: dto.notes,
      });
      let resultingProfile = profile;
      if (dto.decision === 'approved') {
        resultingProfile = await this.profiles.verifyWithinTx(tx, verification.tutorId, {
          verifiedBand: dto.verifiedBand !== undefined ? dto.verifiedBand.toFixed(1) : null,
          kidsApproved: dto.kidsApproved ?? false,
        });
      }
      await this.audit.recordWithinTx(tx, {
        actorUserId: reviewerUserId,
        action: `tutor_verification.${dto.decision}`,
        targetType: 'tutor_verification',
        targetId: verificationId,
        before,
        after: {
          decision: dto.decision,
          status: resultingProfile?.status ?? null,
          verifiedBand: resultingProfile?.verifiedBand ?? null,
          kidsApproved: resultingProfile?.kidsApproved ?? null,
        },
        ip: ip ?? null,
      });
      return { verification: decided, profile: resultingProfile };
    });
  }
}
