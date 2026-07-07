import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ACCESS_TOKEN_TTL } from './identity.constants';
import type { AccessTokenPayload } from './types';

/** Signs and verifies short-lived JWT access tokens. The signing secret + default expiry come from
 *  the JwtModule configuration (JWT_SECRET via ConfigService — CLAUDE.md §10). */
@Injectable()
export class TokenService {
  constructor(private readonly jwt: JwtService) {}

  signAccess(userId: string, roles: string[]): Promise<string> {
    return this.jwt.signAsync(
      { sub: userId, roles, typ: 'access' },
      { expiresIn: ACCESS_TOKEN_TTL },
    );
  }

  async verifyAccess(token: string): Promise<AccessTokenPayload> {
    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(token);
    } catch {
      throw new UnauthorizedException({
        code: 'invalid_token',
        message: 'Invalid or expired access token.',
      });
    }
    if (payload.typ !== 'access') {
      throw new UnauthorizedException({ code: 'invalid_token', message: 'Wrong token type.' });
    }
    return payload;
  }
}
