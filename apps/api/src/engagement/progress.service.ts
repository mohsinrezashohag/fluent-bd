import { Injectable } from '@nestjs/common';
import {
  ProgressRepository,
  readTotals,
  type ProgressRow,
  type Totals,
} from './progress.repository';
import { isStreakLive, toDateStr, utcDateStr } from './progress.util';

export interface TrackProgressView {
  trackId: string;
  lessons: number;
  minutes: number;
}

export interface ProgressView {
  totals: Totals;
  streak: { current: number; lastActiveOn: string | null };
  tracks: TrackProgressView[];
}

/**
 * Learner progress read surface (engagement, TD §2.10). Owner-scoped by the authenticated user. The
 * streak's `current` value is the live streak (the stored `streak_days` only if the last activity was
 * today or yesterday, else 0). `predicted_band` (AI) is a dormant Stage-2 slot — not surfaced (§2).
 */
@Injectable()
export class ProgressService {
  constructor(private readonly progress: ProgressRepository) {}

  async get(userId: string, now = new Date()): Promise<ProgressView> {
    const [overall, tracks] = await Promise.all([
      this.progress.getOverall(userId),
      this.progress.listTracks(userId),
    ]);

    const lastActiveOn = overall ? toDateStr(overall.lastActiveOn) : null;
    const current = overall && isStreakLive(lastActiveOn, utcDateStr(now)) ? overall.streakDays : 0;

    return {
      totals: overall ? readTotals(overall.totals) : { lessons: 0, minutes: 0 },
      streak: { current, lastActiveOn },
      tracks: tracks.map(toTrackView),
    };
  }
}

function toTrackView(row: ProgressRow): TrackProgressView {
  const t = readTotals(row.totals);
  return { trackId: row.trackId!, lessons: t.lessons, minutes: t.minutes };
}
