import { SetMetadata } from '@nestjs/common';
import { ROLES_KEY } from '../identity.constants';

/** Restrict a route/controller to users holding at least one of the given roles (RBAC). Pair with
 *  `@UseGuards(JwtAuthGuard, RolesGuard)`. With no `@Roles`, an authenticated user of any role passes. */
export const Roles = (...roles: string[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);
