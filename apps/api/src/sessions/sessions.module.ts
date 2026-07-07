import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PaymentsModule } from '../payments/payments.module';
import { PlatformModule } from '../platform/platform.module';
import { ReviewsController } from './reviews.controller';
import { ReviewsRepository } from './reviews.repository';
import { ReviewsService } from './reviews.service';
import { SessionsController } from './sessions.controller';
import { SessionsRepository } from './sessions.repository';
import { SessionsService } from './sessions.service';

/**
 * Sessions context (CLAUDE.md §4; TD §2.5) — live human_1on1 lessons over the MediaProvider, wired to
 * the money core, plus two-way reviews/ratings. Imports PaymentsModule (LessonChargeService/
 * RefundService), IdentityModule (auth guards + TutorDirectoryService + TutorRatingService) and
 * PlatformModule (OutboxService); the MediaProvider/StorageProvider come from the global
 * ProvidersModule. Owns `sessions`/`session_participants`/`reviews` (§7).
 */
@Module({
  imports: [PaymentsModule, IdentityModule, PlatformModule],
  controllers: [SessionsController, ReviewsController],
  providers: [SessionsRepository, SessionsService, ReviewsRepository, ReviewsService],
  exports: [SessionsService],
})
export class SessionsModule {}
