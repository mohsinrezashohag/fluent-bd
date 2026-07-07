import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { TutorDirectoryService } from '../identity/tutor-directory.service';
import { LessonChargeService } from '../payments/lesson-charge.service';
import { RefundService } from '../payments/refund.service';
import { OutboxService } from '../platform/outbox.service';
import { MEDIA_PROVIDER, STORAGE_PROVIDER } from '../providers/provider.tokens';
import type { JoinToken, MediaProvider } from '../providers/media/media-provider.interface';
import type { StorageProvider } from '../providers/storage/storage-provider.interface';
import type { CreateSessionDto } from './dto/create-session.dto';
import {
  DEFAULT_CURRENCY,
  PLATFORM_COMMISSION_BP,
  SESSION_OUTCOME,
  SESSION_RATE_PER_MINUTE_MINOR,
  SESSION_STATUS,
} from './sessions.constants';
import { SessionsRepository, type SessionRow } from './sessions.repository';

export interface SessionActor {
  id: string;
  roles: string[];
}

export interface SessionView {
  id: string;
  type: string;
  status: string;
  mode: string;
  learnerUserId: string | null;
  tutorUserId: string | null;
  trackId: string | null;
  startedAt: string | null;
  endedAt: string | null;
  durationSec: number;
  recordingUrl: string | null;
}

export interface StartedSession {
  session: SessionView;
  join: JoinToken & { roomId: string };
}

export interface EndResult {
  session: SessionView;
  charge?: { txnGroupId: string; fundedByEntitlement: boolean; alreadyCharged: boolean };
  refund?: { txnGroupId: string; alreadyRefunded: boolean };
}

const TERMINAL: ReadonlySet<string> = new Set([
  SESSION_STATUS.COMPLETED,
  SESSION_STATUS.FAILED,
  SESSION_STATUS.CANCELLED,
]);

/**
 * Live human_1on1 sessions (TD §2.5) wired to the money core. Start/join over the MediaProvider; on
 * end, meter by the server clock and drive the existing (idempotent) LessonChargeService — or
 * RefundService on technical failure. The session state change AND its outbox event are written in one
 * transaction (transactional outbox): for a charged completion the emit is folded into the charge's
 * onPosted hook, so the event commits atomically with the ledger (no separate-write gap). All
 * cross-context work goes through public services (identity/payments/platform), never their tables (§7).
 */
@Injectable()
export class SessionsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(MEDIA_PROVIDER) private readonly media: MediaProvider,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly sessions: SessionsRepository,
    private readonly directory: TutorDirectoryService,
    private readonly charge: LessonChargeService,
    private readonly refunds: RefundService,
    private readonly outbox: OutboxService,
  ) {}

  async start(learnerUserId: string, dto: CreateSessionDto): Promise<StartedSession> {
    if (!(await this.directory.isVerified(dto.tutorId))) {
      throw new NotFoundException({ code: 'tutor_not_found', message: 'Tutor not found.' });
    }
    const room = await this.media.createRoom({ name: `lesson-${dto.tutorId}`, maxParticipants: 2 });
    const session = await this.sessions.create({
      learnerUserId,
      tutorUserId: dto.tutorId,
      trackId: dto.trackId,
      mode: dto.mode,
      roomId: room.roomId,
      mediaProvider: this.media.name,
    });
    await this.sessions.addParticipants(session.id, [
      { userId: learnerUserId, role: 'learner' },
      { userId: dto.tutorId, role: 'tutor' },
    ]);
    const join = await this.media.issueJoinToken({
      roomId: room.roomId,
      identity: learnerUserId,
      role: 'participant',
    });
    return { session: toView(session), join: { ...join, roomId: room.roomId } };
  }

  async join(actor: SessionActor, sessionId: string): Promise<JoinToken & { roomId: string }> {
    const session = await this.requireSession(sessionId);
    await this.requireParticipant(session, actor);
    const roomId = (session.metadata as { roomId?: string }).roomId;
    if (!roomId) {
      throw new NotFoundException({ code: 'no_room', message: 'Session has no media room.' });
    }
    const join = await this.media.issueJoinToken({
      roomId,
      identity: actor.id,
      role: actor.id === session.tutorUserId ? 'host' : 'participant',
    });
    return { ...join, roomId };
  }

  async end(actor: SessionActor, sessionId: string, outcome: string): Promise<EndResult> {
    const session = await this.requireSession(sessionId);
    await this.requireParticipant(session, actor);
    if (TERMINAL.has(session.status)) {
      return { session: toView(session) }; // already ended — idempotent no-op
    }

    const endedAt = new Date();
    const startedAt = session.startedAt ?? endedAt;
    const durationSec = Math.max(0, Math.floor((endedAt.getTime() - startedAt.getTime()) / 1000));
    const minutes = Math.ceil(durationSec / 60);
    // Recording REFERENCE via the StorageProvider (pilot: MockMedia produces no real bytes — flagged).
    const recordingUrl = await this.storage.getUrl(`recordings/${sessionId}`);
    const ended = { endedAt, durationSec, recordingUrl };

    // FAILED: mark failed + emit in one tx (transactional outbox), then auto-refund (separate, idempotent).
    if (outcome === SESSION_OUTCOME.FAILED) {
      const updated = await this.db.transaction(async (tx) => {
        const row = await this.sessions.markEndedWithinTx(tx, sessionId, {
          status: SESSION_STATUS.FAILED,
          ...ended,
        });
        await this.emitWithinTx(tx, row, 'session.failed', { minutes, durationSec });
        return row;
      });
      const refund = await this.tryAutoRefund(sessionId);
      return { session: toView(updated), refund };
    }

    // COMPLETED + charge applies: fold markEnded + the emit into the charge's transaction, so the
    // session state, the ledger, the earning and the event all commit atomically (closes the gap).
    if (minutes > 0 && session.learnerUserId && session.tutorUserId) {
      const grossMinor = SESSION_RATE_PER_MINUTE_MINOR * minutes;
      const feeMinor = Math.floor((grossMinor * PLATFORM_COMMISSION_BP) / 10_000);
      const charge = await this.charge.chargeSession({
        sessionId,
        learnerUserId: session.learnerUserId,
        tutorUserId: session.tutorUserId,
        currency: DEFAULT_CURRENCY,
        grossMinor,
        feeMinor,
        minutes,
        rateMinor: SESSION_RATE_PER_MINUTE_MINOR,
        onCharged: async (tx, ctx) => {
          const row = await this.sessions.markEndedWithinTx(tx, sessionId, {
            status: SESSION_STATUS.COMPLETED,
            ...ended,
          });
          await this.emitWithinTx(tx, row, 'session.completed', {
            minutes,
            durationSec,
            txnGroupId: ctx.txnGroupId,
            fundedByEntitlement: ctx.fundedByEntitlement,
          });
        },
      });
      return { session: toView(await this.requireSession(sessionId)), charge };
    }

    // COMPLETED, 0-minute (no charge): mark completed + emit in one sessions-owned tx.
    const updated = await this.db.transaction(async (tx) => {
      const row = await this.sessions.markEndedWithinTx(tx, sessionId, {
        status: SESSION_STATUS.COMPLETED,
        ...ended,
      });
      await this.emitWithinTx(tx, row, 'session.completed', {
        minutes,
        durationSec,
        txnGroupId: null,
        fundedByEntitlement: null,
      });
      return row;
    });
    return { session: toView(updated) };
  }

  /** Refund a session's charge — the session's learner or staff (per policy). */
  async refund(actor: SessionActor, sessionId: string): Promise<EndResult> {
    const session = await this.requireSession(sessionId);
    if (!actor.roles.includes('staff') && session.learnerUserId !== actor.id) {
      throw new ForbiddenException({
        code: 'forbidden',
        message: 'Only the session learner or staff can refund this session.',
      });
    }
    try {
      const refund = await this.refunds.refundSession(sessionId);
      return { session: toView(session), refund };
    } catch (err) {
      if (isNothingToRefund(err)) {
        throw new NotFoundException({
          code: 'nothing_to_refund',
          message: 'Session has no charge to refund.',
        });
      }
      throw err;
    }
  }

  async getOne(actor: SessionActor, sessionId: string): Promise<SessionView> {
    const session = await this.requireSession(sessionId);
    await this.requireParticipant(session, actor);
    return toView(session);
  }

  async list(
    userId: string,
    limit: number,
    cursor: string | null,
  ): Promise<{ sessions: SessionView[]; nextCursor: string | null }> {
    const page = await this.sessions.listByUser(userId, limit, cursor);
    return { sessions: page.rows.map(toView), nextCursor: page.nextCursor };
  }

  async recording(
    actor: SessionActor,
    sessionId: string,
  ): Promise<{ recordingUrl: string | null }> {
    const session = await this.requireSession(sessionId);
    await this.requireParticipant(session, actor);
    return { recordingUrl: session.recordingUrl };
  }

  private async requireSession(sessionId: string): Promise<SessionRow> {
    const session = await this.sessions.findById(sessionId);
    if (!session) {
      throw new NotFoundException({ code: 'session_not_found', message: 'Session not found.' });
    }
    return session;
  }

  private async requireParticipant(session: SessionRow, actor: SessionActor): Promise<void> {
    if (actor.roles.includes('staff')) return;
    if (session.learnerUserId === actor.id || session.tutorUserId === actor.id) return;
    if (await this.sessions.isParticipant(session.id, actor.id)) return;
    throw new ForbiddenException({
      code: 'forbidden',
      message: 'You are not a participant in this session.',
    });
  }

  private async tryAutoRefund(sessionId: string): Promise<EndResult['refund'] | undefined> {
    try {
      return await this.refunds.refundSession(sessionId);
    } catch (err) {
      if (isNothingToRefund(err)) return undefined; // never charged — nothing to reverse
      throw err;
    }
  }

  /** Emit a session domain event INSIDE the caller's transaction (transactional outbox), so the event
   *  commits atomically with the session state change (and, for a charge, the ledger). */
  private async emitWithinTx(
    tx: DrizzleTx,
    session: SessionRow,
    eventType: string,
    extra: Record<string, unknown>,
  ): Promise<void> {
    await this.outbox.writeWithinTx(tx, {
      aggregateType: 'session',
      aggregateId: session.id,
      eventType,
      payload: {
        sessionId: session.id,
        learnerUserId: session.learnerUserId,
        tutorUserId: session.tutorUserId,
        trackId: session.trackId,
        ...extra,
      },
    });
  }
}

function isNothingToRefund(err: unknown): boolean {
  return (
    err instanceof NotFoundException &&
    typeof err.getResponse() === 'object' &&
    (err.getResponse() as { code?: string }).code === 'nothing_to_refund'
  );
}

function toView(s: SessionRow): SessionView {
  return {
    id: s.id,
    type: s.type,
    status: s.status,
    mode: s.mode,
    learnerUserId: s.learnerUserId,
    tutorUserId: s.tutorUserId,
    trackId: s.trackId,
    startedAt: s.startedAt ? s.startedAt.toISOString() : null,
    endedAt: s.endedAt ? s.endedAt.toISOString() : null,
    durationSec: s.durationSec,
    recordingUrl: s.recordingUrl,
  };
}
