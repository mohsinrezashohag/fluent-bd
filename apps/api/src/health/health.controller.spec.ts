import { Test, type TestingModule } from '@nestjs/testing';
import { HealthController } from './health.controller';
import { DatabaseService } from '../database/database.service';

async function buildController(ping: () => Promise<boolean>): Promise<HealthController> {
  const moduleRef: TestingModule = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [{ provide: DatabaseService, useValue: { ping } }],
  }).compile();

  return moduleRef.get(HealthController);
}

describe('HealthController', () => {
  it('reports ok and database "up" when the ping succeeds', async () => {
    const controller = await buildController(() => Promise.resolve(true));
    const result = await controller.check();
    expect(result.status).toBe('ok');
    expect(result.checks.database).toBe('up');
  });

  it('reports degraded and database "down" when the ping fails', async () => {
    const controller = await buildController(() => Promise.resolve(false));
    const result = await controller.check();
    expect(result.status).toBe('degraded');
    expect(result.checks.database).toBe('down');
  });

  it('returns a non-negative integer uptime and an ISO-8601 timestamp', async () => {
    const controller = await buildController(() => Promise.resolve(true));
    const result = await controller.check();
    expect(Number.isInteger(result.uptimeSeconds)).toBe(true);
    expect(result.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);
  });
});
