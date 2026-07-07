import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { AppModule } from '../app.module';
import { ApiErrorEnvelopeDto } from '../common/swagger/envelope.dto';

/** Routes excluded from the CLIENT contract: health is an infra probe (unversioned); dev/* is test-only. */
const EXCLUDED_PATH_PREFIXES = ['/health', '/dev/'];

/**
 * Builds the OpenAPI 3 document from the live NestJS module graph (CLAUDE.md §9). Run AFTER `nest build`
 * so the `@nestjs/swagger` CLI plugin (a build-time transform) has injected the DTO schemas. Boots the
 * app offline — dummy env satisfies config validation, the PG pool is lazy (never connects), and the
 * outbox relay is disabled — and never calls `listen()`. Paths are controller-relative; the `/api/v1`
 * prefix is carried by the server URL (health stays unversioned and is dropped from the client spec).
 */
export async function buildOpenApiDocument(): Promise<OpenAPIObject> {
  process.env.DATABASE_URL ||= 'postgres://openapi:openapi@localhost:5432/openapi';
  process.env.JWT_SECRET ||= 'openapi-spec-generation-secret-key-0123456789';
  process.env.ASYNC_RELAY_POLL_MS ||= '0';

  const app = await NestFactory.create(AppModule, { logger: false });
  try {
    const config = new DocumentBuilder()
      .setTitle('FluentBD API')
      .setDescription('The single versioned API for all FluentBD clients (CLAUDE.md §9).')
      .setVersion('1')
      .addServer('/api/v1')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, config, {
      extraModels: [ApiErrorEnvelopeDto],
    });

    for (const path of Object.keys(document.paths)) {
      if (EXCLUDED_PATH_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix))) {
        delete document.paths[path];
      }
    }
    return document;
  } finally {
    await app.close();
  }
}
