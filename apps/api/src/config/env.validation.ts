import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
  validateSync,
  type ValidationError,
} from 'class-validator';
import { DEV_PAYMENT_WEBHOOK_SECRET } from './configuration';
import { resolveProvidersMode } from '../providers/providers.mode';

const JWT_SECRET_MIN_LENGTH = 32;

/**
 * Declarative schema for every environment variable the API reads. Required vars with no safe
 * default (DATABASE_URL, JWT_SECRET) have no `@IsOptional` and therefore fail validation when
 * absent — the app refuses to boot (CLAUDE.md §10: secrets come from env, never code). Vars with
 * a safe dev placeholder are optional here and defaulted in `configuration.ts`.
 */
class EnvironmentVariables {
  /** Postgres connection string — required, must use the postgres(ql) scheme. */
  @IsString()
  @Matches(/^postgres(ql)?:\/\/.+/i, {
    message: 'DATABASE_URL must be a postgres connection string (postgresql://…).',
  })
  DATABASE_URL!: string;

  /** JWT signing secret — required, must be long enough to be safe. */
  @IsString()
  @MinLength(JWT_SECRET_MIN_LENGTH, {
    message: `JWT_SECRET must be at least ${JWT_SECRET_MIN_LENGTH} characters.`,
  })
  JWT_SECRET!: string;

  /** Provider mode switch — optional, defaults to "dev" (see providers.mode.ts). */
  @IsOptional()
  @Matches(/^(dev|live)$/i, { message: 'PROVIDERS must be "dev" or "live".' })
  PROVIDERS?: string;

  /** Payment webhook signing secret — optional in dev; enforced for live below. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  MOCK_PAYMENT_WEBHOOK_SECRET?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  PAYMENT_WEBHOOK_TOLERANCE_SEC?: number;

  /** Local storage directory for the dev storage adapter — optional, defaults to ./storage. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  STORAGE_LOCAL_DIR?: string;

  @IsOptional()
  @IsString()
  STORAGE_PUBLIC_BASE_URL?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT?: number;

  /** Outbox relay poll interval in ms — optional, defaults to 5000; 0 disables the loop. */
  @IsOptional()
  @IsInt()
  @Min(0)
  ASYNC_RELAY_POLL_MS?: number;
}

function formatErrors(errors: ValidationError[]): string {
  return errors
    .map((e) => {
      const reasons = e.constraints ? Object.values(e.constraints).join('; ') : 'invalid value';
      return `  - ${e.property}: ${reasons}`;
    })
    .join('\n');
}

/**
 * ConfigModule validation hook (CLAUDE.md §10). Runs at startup; throwing here aborts the boot
 * before any request is served — fail-fast on missing/invalid configuration.
 */
export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    throw new Error(`Invalid environment configuration:\n${formatErrors(errors)}`);
  }

  // Live mode must use a real payment-gateway secret, never the dev placeholder (CLAUDE.md §6.7).
  if (resolveProvidersMode(validated.PROVIDERS) === 'live') {
    const secret = validated.MOCK_PAYMENT_WEBHOOK_SECRET;
    if (!secret || secret === DEV_PAYMENT_WEBHOOK_SECRET) {
      throw new Error(
        'Invalid environment configuration:\n' +
          '  - MOCK_PAYMENT_WEBHOOK_SECRET: must be a real (non-default) secret when PROVIDERS=live',
      );
    }
  }

  return validated;
}

export { EnvironmentVariables };
