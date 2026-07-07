import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ROLES_KEY } from '../identity.constants';
import type { RequestUser } from '../types';

/** RBAC guard: allows the request when the user holds at least one role required by `@Roles(...)`.
 *  Runs after JwtAuthGuard (which populates `req.user`). No `@Roles` ⇒ any authenticated user passes. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest<Request & { user?: RequestUser }>();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException({
        code: 'unauthorized',
        message: 'Authentication required.',
      });
    }

    if (!required.some((role) => user.roles.includes(role))) {
      throw new ForbiddenException({
        code: 'forbidden',
        message: 'You do not have permission to perform this action.',
      });
    }
    return true;
  }
}
