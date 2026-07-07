import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

/** API version prefix — every business endpoint lives under `/api/v1` (CLAUDE.md §9). */
const API_PREFIX = 'api/v1';

/** Routes intentionally served outside the version prefix (infra/liveness probes). */
const UNVERSIONED_ROUTES = ['health'];

async function bootstrap(): Promise<void> {
  // rawBody capture is required to verify payment webhook signatures over the exact bytes (§6.7).
  const app = await NestFactory.create(AppModule, { bufferLogs: false, rawBody: true });

  // One versioned API for all clients; health stays unversioned for load-balancer probes.
  app.setGlobalPrefix(API_PREFIX, { exclude: UNVERSIONED_ROUTES });

  // The browser clients (learner/tutor web, admin back-office) call this API cross-origin in dev — they
  // run on their own ports — so CORS must allow their origins or every fetch fails. Configurable via
  // `CORS_ORIGINS` (comma-separated); defaults to the local dev front-ends. Clients authenticate with a
  // Bearer token (the refresh cookie is same-origin to each app's own BFF), so credentials aren't needed
  // cross-origin. NestJS reflects the requested headers, so Authorization/Idempotency-Key/x-*-retry pass.
  const corsOrigins: (string | RegExp)[] = (
    process.env.CORS_ORIGINS ?? 'http://localhost:3001,http://localhost:3002'
  )
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  // In dev (PROVIDERS!=live) also allow the front-ends when they're opened over a LAN IP — e.g. testing
  // the web/admin apps on a phone over Wi-Fi (http://192.168.x.x:3001). Live mode stays strict to the
  // explicit CORS_ORIGINS allowlist. Requests with no Origin (curl, server-to-server webhooks) pass.
  if ((process.env.PROVIDERS ?? 'dev').toLowerCase() !== 'live') {
    corsOrigins.push(
      /^https?:\/\/(localhost|127\.0\.0\.1|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})(?::\d+)?$/,
    );
  }
  app.enableCors({ origin: corsOrigins });

  // Validate + strip unknown fields on every request body (CLAUDE.md §10: validate all input).
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);

  Logger.log(
    `FluentBD API listening on http://localhost:${port} (prefix /${API_PREFIX})`,
    'Bootstrap',
  );
}

void bootstrap();
