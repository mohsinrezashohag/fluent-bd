import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { CatalogueService } from '../catalogue/catalogue.service';
import { STORAGE_PROVIDER } from '../providers/provider.tokens';
import type { StorageProvider } from '../providers/storage/storage-provider.interface';
import type { CreateTutorApplicationDto } from './dto/create-tutor-application.dto';
import type { UpdateTutorProfileDto } from './dto/update-tutor-profile.dto';
import { TutorProfilesRepository, type TutorProfileRow } from './tutor-profiles.repository';
import { UsersRepository } from './users.repository';

/** A parsed intro-video upload handed to the service by the controller (multipart file part). */
export interface IntroVideoUpload {
  buffer: Buffer;
  mimetype: string;
  originalName: string;
  size: number;
}

export interface TutorProfileResult {
  profile: TutorProfileRow;
  trackIds: string[];
}

const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB

/**
 * Tutor onboarding (identity context, TD §2.2). A user submits an application → a `pending` tutor
 * profile (NOT discoverable until verified), optionally with an intro video uploaded through the
 * StorageProvider (never a vendor SDK — §7.4). Catalogue references (accent, tracks) are validated via
 * the Catalogue service, never a cross-context join (§7).
 */
@Injectable()
export class TutorService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly profiles: TutorProfilesRepository,
    private readonly users: UsersRepository,
    private readonly catalogue: CatalogueService,
  ) {}

  async apply(
    userId: string,
    dto: CreateTutorApplicationDto,
    video?: IntroVideoUpload,
  ): Promise<TutorProfileResult> {
    const existing = await this.profiles.findByUserId(userId);
    if (existing) {
      throw new ConflictException({
        code: 'application_exists',
        message: 'A tutor profile already exists for this user.',
      });
    }
    await this.assertAccent(dto.accentId);

    // Upload the intro video OUTSIDE the DB transaction (external side effect) before persisting.
    const introVideoUrl = video ? await this.uploadIntroVideo(userId, video) : null;

    const profile = await this.db.transaction(async (tx) => {
      const created = await this.profiles.createWithinTx(tx, {
        userId,
        headline: dto.headline,
        bio: dto.bio,
        accentId: dto.accentId,
        introVideoUrl,
      });
      await this.users.addRoleWithinTx(tx, userId, 'tutor');
      return created;
    });

    return { profile, trackIds: [] };
  }

  async getProfile(userId: string): Promise<TutorProfileResult> {
    const profile = await this.requireProfile(userId);
    return { profile, trackIds: await this.profiles.listTracks(userId) };
  }

  async updateProfile(userId: string, dto: UpdateTutorProfileDto): Promise<TutorProfileResult> {
    const current = await this.requireProfile(userId);
    await this.assertAccent(dto.accentId);
    if (dto.trackIds) await this.assertTracks(dto.trackIds);

    // All writes use `tx` (never this.db) so PGlite's single connection doesn't deadlock mid-tx.
    const profile = await this.db.transaction(async (tx) => {
      let updated = current;
      if (dto.headline !== undefined || dto.bio !== undefined || dto.accentId !== undefined) {
        updated = await this.profiles.updateWithinTx(tx, userId, {
          headline: dto.headline,
          bio: dto.bio,
          accentId: dto.accentId,
        });
      }
      if (dto.trackIds) await this.profiles.replaceTracksWithinTx(tx, userId, dto.trackIds);
      return updated;
    });

    return { profile, trackIds: await this.profiles.listTracks(userId) };
  }

  private async requireProfile(userId: string): Promise<TutorProfileRow> {
    const profile = await this.profiles.findByUserId(userId);
    if (!profile) {
      throw new NotFoundException({
        code: 'tutor_profile_not_found',
        message: 'No tutor profile for this user.',
      });
    }
    return profile;
  }

  private async assertAccent(accentId?: string): Promise<void> {
    if (accentId && !(await this.catalogue.accentExists(accentId))) {
      throw new BadRequestException({ code: 'unknown_accent', message: 'Unknown accent.' });
    }
  }

  private async assertTracks(trackIds: string[]): Promise<void> {
    for (const trackId of trackIds) {
      if (!(await this.catalogue.trackExists(trackId))) {
        throw new BadRequestException({
          code: 'unknown_track',
          message: `Unknown track: ${trackId}.`,
        });
      }
    }
  }

  private async uploadIntroVideo(userId: string, video: IntroVideoUpload): Promise<string> {
    if (!video.mimetype.startsWith('video/')) {
      throw new BadRequestException({
        code: 'invalid_video',
        message: 'Intro video must be a video file.',
      });
    }
    if (video.size > MAX_VIDEO_BYTES) {
      throw new BadRequestException({
        code: 'video_too_large',
        message: 'Intro video exceeds the size limit.',
      });
    }
    const stored = await this.storage.put({
      key: `tutors/${userId}/intro-${randomUUID()}`,
      body: video.buffer,
      contentType: video.mimetype,
    });
    return stored.url;
  }
}
