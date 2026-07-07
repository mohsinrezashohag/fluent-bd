/**
 * OpenAPI response DTOs for the learner-facing sessions endpoints (CLAUDE.md §9). Plain typed classes —
 * the @nestjs/swagger CLI plugin fills `@ApiProperty` from the field types (nested classes become $refs).
 */
export class SessionViewDto {
  id!: string;
  type!: string;
  status!: string;
  mode!: string;
  learnerUserId!: string | null;
  tutorUserId!: string | null;
  trackId!: string | null;
  startedAt!: string | null;
  endedAt!: string | null;
  durationSec!: number;
  recordingUrl!: string | null;
}

export class JoinTokenViewDto {
  token!: string;
  url!: string;
  /** ISO-8601 expiry of the join token. */
  expiresAt!: string;
  roomId!: string;
}

export class StartedSessionDto {
  session!: SessionViewDto;
  join!: JoinTokenViewDto;
}

export class ChargeResultDto {
  txnGroupId!: string;
  /** True when the lesson was funded by an entitlement/seat rather than the money wallet. */
  fundedByEntitlement!: boolean;
  /** True on an idempotent replay (the session was already charged). */
  alreadyCharged!: boolean;
}

export class RefundResultDto {
  txnGroupId!: string;
  alreadyRefunded!: boolean;
}

export class EndResultDto {
  session!: SessionViewDto;
  /** Present only when ending a `completed` session with billable minutes. */
  charge?: ChargeResultDto;
  /** Present only on the `failed` auto-refund / explicit refund path. */
  refund?: RefundResultDto;
}

export class ReviewViewDto {
  id!: string;
  sessionId!: string;
  raterUserId!: string;
  rateeUserId!: string;
  score!: number;
  text!: string | null;
  createdAt!: string;
}

export class RecordingViewDto {
  recordingUrl!: string | null;
}
