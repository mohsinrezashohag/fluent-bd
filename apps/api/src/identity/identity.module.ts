import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { PlatformModule } from '../platform/platform.module';
import { AdminKycController } from './admin-kyc.controller';
import { AdminTutorVerificationsController } from './admin-tutor-verifications.controller';
import { AdminUsersController } from './admin-users.controller';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { Clock } from './clock';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { KycController } from './kyc.controller';
import { KycReviewService } from './kyc-review.service';
import { KycService } from './kyc.service';
import { ACCESS_TOKEN_TTL } from './identity.constants';
import { MeController } from './me.controller';
import { OtpStore } from './otp.store';
import { RefreshTokenStore } from './refresh-token.store';
import { TokenService } from './token.service';
import { TutorController } from './tutor.controller';
import { TutorDirectoryService } from './tutor-directory.service';
import { TutorRatingService } from './tutor-rating.service';
import { TutorProfilesRepository } from './tutor-profiles.repository';
import { TutorService } from './tutor.service';
import { TutorVerificationService } from './tutor-verification.service';
import { TutorVerificationsRepository } from './tutor-verifications.repository';
import { UsersAdminService } from './users-admin.service';
import { UsersRepository } from './users.repository';

/**
 * Identity context (Playbook A7) — phone-OTP auth, JWT issuance, roles, and the RBAC guards. Owns
 * the `users`/`user_roles` tables; injects the global DRIZZLE client and SMS provider. Exports the
 * guards + TokenService so other contexts can protect their own routes.
 */
@Module({
  imports: [
    CatalogueModule,
    PlatformModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('auth.jwtSecret'),
        signOptions: { expiresIn: ACCESS_TOKEN_TTL },
      }),
    }),
  ],
  controllers: [
    AuthController,
    MeController,
    TutorController,
    KycController,
    AdminTutorVerificationsController,
    AdminKycController,
    AdminUsersController,
  ],
  providers: [
    Clock,
    OtpStore,
    RefreshTokenStore,
    TokenService,
    UsersRepository,
    KycService,
    KycReviewService,
    TutorProfilesRepository,
    TutorService,
    TutorDirectoryService,
    TutorRatingService,
    TutorVerificationsRepository,
    TutorVerificationService,
    UsersAdminService,
    AuthService,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [
    JwtAuthGuard,
    RolesGuard,
    TokenService,
    KycService,
    TutorDirectoryService,
    TutorRatingService,
  ],
})
export class IdentityModule {}
