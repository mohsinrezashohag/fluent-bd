import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthSession, AuthUser } from '@fluentbd/shared';
import { SMS_PROVIDER } from '../providers/provider.tokens';
import type { SmsProvider } from '../providers/sms/sms-provider.interface';
import { OTP_TTL_MS } from './identity.constants';
import { OtpStore } from './otp.store';
import { RefreshTokenStore } from './refresh-token.store';
import { TokenService } from './token.service';
import { UsersRepository, type UserRow } from './users.repository';

export interface OtpRequestResult {
  phone: string;
  expiresAt: string;
  resendAvailableAt: string;
}

/** Orchestrates phone-OTP authentication (Playbook A7): request → verify (creates user on first
 *  success) → access + refresh tokens, with refresh rotation and logout. */
@Injectable()
export class AuthService {
  constructor(
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    private readonly users: UsersRepository,
    private readonly otp: OtpStore,
    private readonly refreshTokens: RefreshTokenStore,
    private readonly tokens: TokenService,
  ) {}

  async requestOtp(rawPhone: string): Promise<OtpRequestResult> {
    const phone = normalizePhone(rawPhone);
    const challenge = this.otp.request(phone); // throws 429 if rate-limited
    await this.sms.sendOtp({ to: phone, code: challenge.code, ttlSeconds: OTP_TTL_MS / 1000 });
    return {
      phone,
      expiresAt: new Date(challenge.expiresAt).toISOString(),
      resendAvailableAt: new Date(challenge.resendAvailableAt).toISOString(),
    };
  }

  async verifyOtp(rawPhone: string, code: string): Promise<AuthSession> {
    const phone = normalizePhone(rawPhone);

    const result = this.otp.verify(phone, code);
    if (result === 'too_many_attempts') {
      throw new HttpException(
        { code: 'otp_too_many_attempts', message: 'Too many attempts. Request a new code.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (result !== 'ok') {
      throw new UnauthorizedException({ code: 'otp_invalid', message: 'Invalid or expired code.' });
    }

    const user = await this.users.findOrCreateByPhone(phone);
    if (user.status !== 'active') {
      throw new ForbiddenException({
        code: 'account_inactive',
        message: 'This account is not active.',
      });
    }

    const roles = await this.users.getRoles(user.id);
    const access = await this.tokens.signAccess(user.id, roles);
    const refresh = this.refreshTokens.issue(user.id);
    return { access, refresh, user: toAuthUser(user, roles) };
  }

  async refresh(refreshToken: string): Promise<{ access: string; refresh: string }> {
    const rotated = this.refreshTokens.rotate(refreshToken);
    if (!rotated) {
      throw new UnauthorizedException({
        code: 'invalid_token',
        message: 'Invalid or expired refresh token.',
      });
    }
    // Defence-in-depth: a suspended/deleted account cannot renew access even if it holds a refresh
    // token (suspension also revokes refresh sessions, but re-check here against the race window).
    const user = await this.users.findById(rotated.userId);
    if (!user || user.status !== 'active') {
      this.refreshTokens.revokeAllForUser(rotated.userId);
      throw new UnauthorizedException({
        code: 'account_inactive',
        message: 'This account is not active.',
      });
    }
    const roles = await this.users.getRoles(rotated.userId);
    const access = await this.tokens.signAccess(rotated.userId, roles);
    return { access, refresh: rotated.token };
  }

  logout(userId: string): void {
    this.refreshTokens.revokeAllForUser(userId);
  }
}

export function toAuthUser(user: UserRow, roles: string[]): AuthUser {
  return {
    id: user.id,
    phone: user.phone,
    displayName: user.displayName,
    locale: user.locale,
    status: user.status,
    roles,
  };
}

/** DTO validation already guarantees E.164; strip any stray spacing for a canonical key. */
function normalizePhone(phone: string): string {
  return phone.replace(/[\s-]/g, '');
}
