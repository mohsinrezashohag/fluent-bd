import { BadRequestException, Injectable } from '@nestjs/common';
import type { SetAvailabilityDto } from './dto/set-availability.dto';
import { AvailabilityRepository, type AvailabilityRow } from './availability.repository';
import { PresenceService } from './presence.service';

export interface AvailabilityView {
  onlineNow: boolean;
  slots: Array<{ id: string; startsAt: string; endsAt: string }>;
}

/**
 * Tutor availability (matching context, TD §2.4). A tutor declares whether they are available
 * `online_now` and/or schedules slots. PUT replaces the whole set. Setting `online_now` also drives
 * the tutor's live presence (which discovery's `online=true` filter reads). The tutor id is the
 * authenticated user's id — availability is keyed by it with no cross-context lookup (§7).
 */
@Injectable()
export class AvailabilityService {
  constructor(
    private readonly availability: AvailabilityRepository,
    private readonly presence: PresenceService,
  ) {}

  async setAvailability(tutorId: string, dto: SetAvailabilityDto): Promise<AvailabilityView> {
    const slots = (dto.slots ?? []).map((slot) => {
      const startsAt = new Date(slot.startsAt);
      const endsAt = new Date(slot.endsAt);
      if (startsAt >= endsAt) {
        throw new BadRequestException({
          code: 'invalid_slot',
          message: 'Slot startsAt must be before endsAt.',
        });
      }
      return { startsAt, endsAt };
    });

    const onlineNow = dto.onlineNow ?? false;
    await this.availability.replace(tutorId, { onlineNow, slots });
    await this.presence.setOnline(tutorId, onlineNow); // availability online_now ⇒ live presence
    return this.getAvailability(tutorId);
  }

  async getAvailability(tutorId: string): Promise<AvailabilityView> {
    return toView(await this.availability.listByTutor(tutorId));
  }
}

function toView(rows: AvailabilityRow[]): AvailabilityView {
  return {
    onlineNow: rows.some((r) => r.kind === 'online_now'),
    slots: rows
      .filter((r) => r.kind === 'slot' && r.startsAt && r.endsAt)
      .map((r) => ({
        id: r.id,
        startsAt: r.startsAt!.toISOString(),
        endsAt: r.endsAt!.toISOString(),
      })),
  };
}
