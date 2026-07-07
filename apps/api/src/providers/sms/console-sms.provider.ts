import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { SendOtpInput, SendSmsInput, SmsProvider, SmsResult } from './sms-provider.interface';

/** Dev SMS adapter: prints messages/OTPs to the server log instead of sending real SMS. */
@Injectable()
export class ConsoleSmsProvider implements SmsProvider {
  readonly name = 'console';
  private readonly logger = new Logger(ConsoleSmsProvider.name);

  async sendSms(input: SendSmsInput): Promise<SmsResult> {
    this.logger.log(`[SMS -> ${input.to}] ${input.message}`);
    return { providerRef: `console_${randomUUID()}`, status: 'sent' };
  }

  async sendOtp(input: SendOtpInput): Promise<SmsResult> {
    const ttl = input.ttlSeconds ? ` (valid ${input.ttlSeconds}s)` : '';
    this.logger.log(`[OTP -> ${input.to}] code: ${input.code}${ttl}`);
    return { providerRef: `console_${randomUUID()}`, status: 'sent' };
  }
}
