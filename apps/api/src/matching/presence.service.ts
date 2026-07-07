import { Inject, Injectable } from '@nestjs/common';
import { PRESENCE_STORE, type PresenceInfo, type PresenceStore } from './presence.store';

/** Matching-context presence facade over the swappable PresenceStore (TD §2.4). */
@Injectable()
export class PresenceService {
  constructor(@Inject(PRESENCE_STORE) private readonly store: PresenceStore) {}

  setOnline(tutorId: string, online: boolean): Promise<void> {
    return this.store.setOnline(tutorId, online);
  }

  getFor(tutorIds: string[]): Promise<Map<string, PresenceInfo>> {
    return this.store.get(tutorIds);
  }

  listOnlineIds(): Promise<string[]> {
    return this.store.listOnlineIds();
  }
}
