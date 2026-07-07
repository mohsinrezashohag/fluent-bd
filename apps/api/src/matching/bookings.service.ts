import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TutorDirectoryService } from '../identity/tutor-directory.service';
import { BookingsRepository, type BookingRow, type BookingStatus } from './bookings.repository';
import type { CreateBookingDto } from './dto/create-booking.dto';

export interface BookingView {
  id: string;
  tutorUserId: string;
  learnerUserId: string;
  scheduledStart: string;
  durationMin: number;
  status: string;
}

export interface BookingListResult {
  bookings: BookingView[];
  nextCursor: string | null;
}

/**
 * Bookings (matching context, TD §2.4). A learner books a future lesson with a VERIFIED tutor
 * (validated via the identity directory, §7); only the owner can cancel a still-`booked` lesson.
 */
@Injectable()
export class BookingsService {
  constructor(
    private readonly bookings: BookingsRepository,
    private readonly directory: TutorDirectoryService,
  ) {}

  async create(learnerUserId: string, dto: CreateBookingDto): Promise<BookingView> {
    if (!(await this.directory.isVerified(dto.tutorId))) {
      throw new NotFoundException({ code: 'tutor_not_found', message: 'Tutor not found.' });
    }
    const scheduledStart = new Date(dto.scheduledStart);
    if (scheduledStart.getTime() <= Date.now()) {
      throw new BadRequestException({
        code: 'invalid_booking_time',
        message: 'scheduledStart must be in the future.',
      });
    }
    const row = await this.bookings.create({
      learnerUserId,
      tutorUserId: dto.tutorId,
      scheduledStart,
      durationMin: dto.durationMin,
    });
    return toView(row);
  }

  async cancel(learnerUserId: string, bookingId: string): Promise<BookingView> {
    const booking = await this.bookings.findById(bookingId);
    // Hide other learners' bookings behind a 404 rather than leaking their existence.
    if (!booking || booking.learnerUserId !== learnerUserId) {
      throw new NotFoundException({ code: 'booking_not_found', message: 'Booking not found.' });
    }
    if (booking.status !== 'booked') {
      throw new ConflictException({
        code: 'not_cancellable',
        message: `A ${booking.status} booking cannot be cancelled.`,
      });
    }
    return toView(await this.bookings.updateStatus(bookingId, 'cancelled'));
  }

  async list(
    learnerUserId: string,
    status: BookingStatus | undefined,
    limit: number,
    cursor: string | null,
  ): Promise<BookingListResult> {
    const page = await this.bookings.listByLearner(learnerUserId, status, limit, cursor);
    return { bookings: page.rows.map(toView), nextCursor: page.nextCursor };
  }
}

function toView(row: BookingRow): BookingView {
  return {
    id: row.id,
    tutorUserId: row.tutorUserId,
    learnerUserId: row.learnerUserId,
    scheduledStart: row.scheduledStart.toISOString(),
    durationMin: row.durationMin,
    status: row.status,
  };
}
