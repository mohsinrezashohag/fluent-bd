import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { TokenService } from '../token.service';
import type { RequestUser } from '../types';

/** Authenticates a request from its `Authorization: Bearer <jwt>` header and attaches `req.user`.
 *  Protected routes use `@UseGuards(JwtAuthGuard)` (optionally with RolesGuard). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly tokens: TokenService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { user?: RequestUser }>();
    const header = request.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException({ code: 'unauthorized', message: 'Missing bearer token.' });
    }

    const payload = await this.tokens.verifyAccess(header.slice('Bearer '.length).trim());
    request.user = { id: payload.sub, roles: payload.roles ?? [] };
    return true;
  }
}
