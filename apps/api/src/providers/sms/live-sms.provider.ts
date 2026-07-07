import { Injectable, NotImplementedException } from '@nestjs/common';
import { SendOtpInput, SendSmsInput, SmsProvider, SmsResult } from './sms-provider.interface';

/** Live SMS adapter (local BD aggregator / intl. provider). STUB — wire the real vendor before
 *  going live; do not guess provider request formats (CLAUDE.md §11.2). */
@Injectable()
export class LiveSmsProvider implements SmsProvider {
  readonly name = 'live-sms';

  sendSms(_input: SendSmsInput): Promise<SmsResult> {
    throw new NotImplementedException('LiveSmsProvider.sendSms is not implemented yet.');
  }

  sendOtp(_input: SendOtpInput): Promise<SmsResult> {
    throw new NotImplementedException('LiveSmsProvider.sendOtp is not implemented yet.');
  }
}
