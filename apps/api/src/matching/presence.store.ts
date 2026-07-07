import { Inject, Injectable } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { presence } from '../database/schema';

export interface PresenceInfo {
  isOnline: boolean;
  lastSeenAt: Date | null;
}

/**
 * Small presence interface (online + last-seen). The pilot backs it with the durable `presence`
 * table; swapping in a Redis-backed store later (hot presence, TTL-based staleness) is just a
 * different binding for PRESENCE_STORE — no caller changes (TD §1.3/§2.4).
 */
export interface PresenceStore {
  setOnline(tutorId: string, online: boolean): Promise<void>;
  get(tutorIds: string[]): Promise<Map<string, PresenceInfo>>;
  listOnlineIds(): Promise<string[]>;
}

export const PRESENCE_STORE = Symbol('PresenceStore');

/** Durable-DB presence store (the mirror of the hot Redis data, TD §2.4). */
@Injectable()
export class DbPresenceStore implements PresenceStore {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async setOnline(tutorId: string, online: boolean): Promise<void> {
    const now = new Date();
    await this.db
      .insert(presence)
      .values({ tutorId, isOnline: online, lastSeenAt: now })
      .onConflictDoUpdate({
        target: presence.tutorId,
        set: { isOnline: online, lastSeenAt: now, updatedAt: now },
      });
  }

  async get(tutorIds: string[]): Promise<Map<string, PresenceInfo>> {
    const map = new Map<string, PresenceInfo>();
    if (tutorIds.length === 0) return map;
    const rows = await this.db.select().from(presence).where(inArray(presence.tutorId, tutorIds));
    for (const r of rows) map.set(r.tutorId, { isOnline: r.isOnline, lastSeenAt: r.lastSeenAt });
    return map;
  }

  async listOnlineIds(): Promise<string[]> {
    const rows = await this.db
      .select({ tutorId: presence.tutorId })
      .from(presence)
      .where(eq(presence.isOnline, true));
    return rows.map((r) => r.tutorId);
  }
}
