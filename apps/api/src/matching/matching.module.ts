import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { AvailabilityRepository } from './availability.repository';
import { AvailabilityService } from './availability.service';
import { BookingsController } from './bookings.controller';
import { BookingsRepository } from './bookings.repository';
import { BookingsService } from './bookings.service';
import { DiscoveryService } from './discovery.service';
import { FavouritesController } from './favourites.controller';
import { FavouritesRepository } from './favourites.repository';
import { FavouritesService } from './favourites.service';
import { DbPresenceStore, PRESENCE_STORE } from './presence.store';
import { PresenceService } from './presence.service';
import { TutorAvailabilityController } from './tutor-availability.controller';
import { TutorPresenceController } from './tutor-presence.controller';
import { TutorsController } from './tutors.controller';

/**
 * Matching context (CLAUDE.md §4; TD §2.4) — discovery, presence, availability, favourites, bookings.
 * Reads VERIFIED tutor profile data through identity's public TutorDirectoryService (never its tables,
 * §7) and composes it with matching-owned presence. Presence sits behind PRESENCE_STORE so a Redis
 * store can replace the DB one later with no caller changes.
 */
@Module({
  imports: [IdentityModule],
  controllers: [
    TutorsController,
    TutorAvailabilityController,
    TutorPresenceController,
    FavouritesController,
    BookingsController,
  ],
  providers: [
    AvailabilityRepository,
    AvailabilityService,
    { provide: PRESENCE_STORE, useClass: DbPresenceStore },
    PresenceService,
    DiscoveryService,
    FavouritesRepository,
    FavouritesService,
    BookingsRepository,
    BookingsService,
  ],
  exports: [AvailabilityService, PresenceService],
})
export class MatchingModule {}
