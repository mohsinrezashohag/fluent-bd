import { type ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { TokenService } from './token.service';
import type { RequestUser } from './types';

const TEST_SECRET = 'test-jwt-secret-0123456789-0123456789-abcdef';

function reflectorReturning(roles: string[] | undefined): Reflector {
  return { getAllAndOverride: jest.fn().mockReturnValue(roles) } as unknown as Reflector;
}

function contextWithUser(user?: RequestUser): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard (RBAC)', () => {
  it('allows any authenticated user when no roles are required', () => {
    const guard = new RolesGuard(reflectorReturning(undefined));
    expect(guard.canActivate(contextWithUser({ id: 'u1', roles: [] }))).toBe(true);
  });

  it('allows when the user holds a required role', () => {
    const guard = new RolesGuard(reflectorReturning(['staff']));
    expect(guard.canActivate(contextWithUser({ id: 'u1', roles: ['learner', 'staff'] }))).toBe(
      true,
    );
  });

  it('denies (403) when the user lacks every required role', () => {
    const guard = new RolesGuard(reflectorReturning(['staff']));
    expect(() => guard.canActivate(contextWithUser({ id: 'u1', roles: ['learner'] }))).toThrow(
      ForbiddenException,
    );
  });

  it('denies (401) when there is no authenticated user', () => {
    const guard = new RolesGuard(reflectorReturning(['staff']));
    expect(() => guard.canActivate(contextWithUser(undefined))).toThrow(UnauthorizedException);
  });
});

describe('JwtAuthGuard', () => {
  const tokens = new TokenService(new JwtService({ secret: TEST_SECRET }));
  const guard = new JwtAuthGuard(tokens);

  function httpContext(headers: Record<string, string>): {
    context: ExecutionContext;
    request: { headers: Record<string, string>; user?: RequestUser };
  } {
    const request: { headers: Record<string, string>; user?: RequestUser } = { headers };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { context, request };
  }

  it('authenticates a valid bearer token and attaches the user', async () => {
    const token = await tokens.signAccess('user-1', ['learner']);
    const { context, request } = httpContext({ authorization: `Bearer ${token}` });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({ id: 'user-1', roles: ['learner'] });
  });

  it('rejects a missing Authorization header', async () => {
    const { context } = httpContext({});
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects an invalid token', async () => {
    const { context } = httpContext({ authorization: 'Bearer not-a-real-token' });
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });
});
