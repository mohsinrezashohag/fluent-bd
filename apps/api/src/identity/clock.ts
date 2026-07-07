import { Injectable } from '@nestjs/common';

/** Indirection over the wall clock so time-dependent logic (OTP expiry, token TTLs, rate limits)
 *  is deterministically testable — tests provide a fake clock. */
@Injectable()
export class Clock {
  now(): number {
    return Date.now();
  }
}
