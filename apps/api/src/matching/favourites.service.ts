import { Injectable, NotFoundException } from '@nestjs/common';
import { TutorDirectoryService } from '../identity/tutor-directory.service';
import { FavouritesRepository } from './favourites.repository';
import { PresenceService } from './presence.service';
import { toTutorCard, type TutorCardView } from './tutor-card';

/** Favourites (matching context, TD §2.4). A learner favourites verified tutors; the list is enriched
 *  with the same directory + presence data as discovery. */
@Injectable()
export class FavouritesService {
  constructor(
    private readonly favourites: FavouritesRepository,
    private readonly directory: TutorDirectoryService,
    private readonly presence: PresenceService,
  ) {}

  async add(learnerUserId: string, tutorUserId: string): Promise<void> {
    if (!(await this.directory.isVerified(tutorUserId))) {
      throw new NotFoundException({ code: 'tutor_not_found', message: 'Tutor not found.' });
    }
    await this.favourites.add(learnerUserId, tutorUserId);
  }

  remove(learnerUserId: string, tutorUserId: string): Promise<void> {
    return this.favourites.remove(learnerUserId, tutorUserId);
  }

  async list(learnerUserId: string): Promise<TutorCardView[]> {
    const ids = await this.favourites.listTutorIds(learnerUserId);
    const tutors = await this.directory.getVerifiedByIds(ids); // verified-only, input order preserved
    const presence = await this.presence.getFor(tutors.map((t) => t.userId));
    return tutors.map((t) => toTutorCard(t, presence.get(t.userId)));
  }
}
