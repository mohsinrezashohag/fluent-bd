/**
 * OpenAPI response DTOs for the identity endpoints (CLAUDE.md §9). Plain typed classes — the
 * `@nestjs/swagger` CLI plugin derives `@ApiProperty` from the field types at build time. They mirror
 * the `AuthUser`/`AuthSession` shapes in `@fluentbd/shared`; referenced by `@ApiEnvelope(...)`.
 */
export class AuthUserDto {
  id!: string;
  phone!: string;
  displayName!: string | null;
  locale!: string | null;
  status!: 'active' | 'suspended' | 'deleted';
  roles!: string[];
}

export class AuthSessionDto {
  access!: string;
  refresh!: string;
  user!: AuthUserDto;
}

export class TokenPairDto {
  access!: string;
  refresh!: string;
}

export class OtpRequestResultDto {
  phone!: string;
  expiresAt!: string;
  resendAvailableAt!: string;
}

export class LogoutResultDto {
  success!: boolean;
}
