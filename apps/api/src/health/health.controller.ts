import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { HealthStatus } from '@fluentbd/shared';
import { DatabaseService } from '../database/database.service';

/**
 * Liveness endpoint. Served at `/health` (excluded from the `/api/v1` prefix in main.ts) so
 * infrastructure probes hit a stable, unversioned path. Reports overall status plus a per-
 * dependency connectivity check (currently the database). Always responds 200; the body's
 * `status` reflects health (`ok` vs `degraded`).
 */
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  @ApiOperation({ summary: 'Liveness probe with per-dependency connectivity checks.' })
  @Get()
  async check(): Promise<HealthStatus> {
    const database = (await this.database.ping()) ? 'up' : 'down';
    return {
      status: database === 'up' ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      checks: { database },
    };
  }
}
