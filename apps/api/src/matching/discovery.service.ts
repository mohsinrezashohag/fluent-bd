import { Injectable, NotFoundException } from '@nestjs/common';
import { TutorDirectoryService } from '../identity/tutor-directory.service';
import { PresenceService } from './presence.service';
import { toTutorCard, type TutorCardView } from './tutor-card';

export interface DiscoverFilters {
  trackId?: string;
  accentId?: string;
  minRating?: number;
  online?: boolean;
}

export interface DiscoverResult {
  tutors: TutorCardView[];
  nextCursor: string | null;
}

/**
 * Tutor discovery (matching context, TD §2.4). Composes identity's verified-tutor directory (profile
 * filters + keyset pagination) with matching-owned presence — never a cross-context join (§7). For
 * `online=true`, the online-now id set is read from presence and handed to the directory query as an
 * id restriction, so pagination stays correct.
 */
@Injectable()
export class DiscoveryService {
  constructor(
    private readonly directory: TutorDirectoryService,
    private readonly presence: PresenceService,
  ) {}

  async discover(
    filters: DiscoverFilters,
    limit: number,
    cursor: string | null,
  ): Promise<DiscoverResult> {
    let restrictToIds: string[] | undefined;
    if (filters.online) {
      restrictToIds = await this.presence.listOnlineIds();
      if (restrictToIds.length === 0) return { tutors: [], nextCursor: null };
    }

    const page = await this.directory.searchVerified(
      {
        trackId: filters.trackId,
        accentId: filters.accentId,
        minRating: filters.minRating,
        restrictToIds,
      },
      limit,
      cursor,
    );

    const presence = await this.presence.getFor(page.tutors.map((t) => t.userId));
    return {
      tutors: page.tutors.map((t) => toTutorCard(t, presence.get(t.userId))),
      nextCursor: page.nextCursor,
    };
  }

  /** A single verified tutor's card (404 if not a discoverable tutor). */
  async getOne(tutorId: string): Promise<TutorCardView> {
    const [tutor] = await this.directory.getVerifiedByIds([tutorId]);
    if (!tutor) {
      throw new NotFoundException({ code: 'tutor_not_found', message: 'Tutor not found.' });
    }
    const presence = await this.presence.getFor([tutorId]);
    return toTutorCard(tutor, presence.get(tutorId));
  }
}
