import type { DirectoryTutor } from '../identity/tutor-directory.service';
import type { PresenceInfo } from './presence.store';

/** A discovery card: identity profile data + matching presence (the composed cross-context view). */
export interface TutorCardView {
  userId: string;
  headline: string | null;
  bio: string | null;
  accentId: string | null;
  verifiedBand: string | null;
  kidsApproved: boolean;
  ratingAvg: string;
  ratingCount: number;
  introVideoUrl: string | null;
  trackIds: string[];
  online: boolean;
  lastSeenAt: string | null;
}

export function toTutorCard(tutor: DirectoryTutor, presence?: PresenceInfo): TutorCardView {
  return {
    userId: tutor.userId,
    headline: tutor.headline,
    bio: tutor.bio,
    accentId: tutor.accentId,
    verifiedBand: tutor.verifiedBand,
    kidsApproved: tutor.kidsApproved,
    ratingAvg: tutor.ratingAvg,
    ratingCount: tutor.ratingCount,
    introVideoUrl: tutor.introVideoUrl,
    trackIds: tutor.trackIds,
    online: presence?.isOnline ?? false,
    lastSeenAt: presence?.lastSeenAt ? presence.lastSeenAt.toISOString() : null,
  };
}
