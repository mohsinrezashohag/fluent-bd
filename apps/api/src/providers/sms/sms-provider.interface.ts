export interface SendSmsInput {
  to: string;
  message: string;
}

export interface SendOtpInput {
  to: string;
  code: string;
  ttlSeconds?: number;
}

export interface SmsResult {
  providerRef: string;
  status: 'sent' | 'failed';
}

/** Vendor-agnostic SMS/OTP gateway (TD §1.4: SmsProvider). */
export interface SmsProvider {
  readonly name: string;
  sendSms(input: SendSmsInput): Promise<SmsResult>;
  sendOtp(input: SendOtpInput): Promise<SmsResult>;
}
