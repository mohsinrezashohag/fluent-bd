import type { OpenAPIObject } from '@nestjs/swagger';
import { buildOpenApiDocument } from '../src/openapi/openapi-document';

/**
 * Asserts the generated OpenAPI document reflects the REAL route surface (CLAUDE.md §9). Route paths +
 * methods, bearer security, and the request/response `$ref`s come from Nest's route/param reflection, so
 * they are reliable here even though the swagger CLI plugin (which fills DTO property schemas) only runs
 * during `nest build`. Together with the strict drift check, this proves the contract can't silently drift.
 */
describe('OpenAPI document (route surface)', () => {
  let doc: OpenAPIObject;

  beforeAll(async () => {
    doc = await buildOpenApiDocument();
  });

  const has = (path: string, method: string): boolean =>
    Boolean((doc.paths[path] as Record<string, unknown> | undefined)?.[method]);

  it('covers the expected business route surface', () => {
    const expected: [string, string][] = [
      ['/auth/otp/request', 'post'],
      ['/auth/otp/verify', 'post'],
      ['/me', 'get'],
      ['/wallet', 'get'],
      ['/wallet/ledger', 'get'],
      ['/payments/topup', 'post'],
      ['/purchases', 'post'],
      ['/sessions', 'post'],
      ['/orgs', 'post'],
      ['/orgs/{id}', 'get'],
      ['/orgs/{id}/members', 'get'],
      ['/orgs/{id}/subscriptions', 'post'],
      ['/orgs/{id}/invoices', 'get'],
      ['/orgs/{id}/invoices/{invoiceId}', 'get'],
      ['/admin/finance/reconciliation', 'get'],
      ['/admin/finance/ledger-accounts', 'get'],
      ['/admin/metrics', 'get'],
      ['/admin/payout-runs', 'post'],
      ['/reports', 'post'],
      ['/admin/moderation/reports', 'get'],
    ];
    for (const [path, method] of expected) {
      expect(has(path, method)).toBe(true);
    }
  });

  it('excludes infra/dev routes from the client contract', () => {
    expect(doc.paths['/health']).toBeUndefined();
    expect(Object.keys(doc.paths).some((p) => p.startsWith('/dev'))).toBe(false);
  });

  it('declares bearer security + the versioned server, and references core schemas', () => {
    expect(doc.components?.securitySchemes?.['bearer']).toBeDefined();
    expect(doc.servers?.[0]?.url).toBe('/api/v1');

    const orgsPost = doc.paths['/orgs']?.post;
    expect(orgsPost?.security).toEqual([{ bearer: [] }]);
    expect(JSON.stringify(orgsPost?.requestBody)).toContain('CreateOrgDto');

    // A money/auth-critical endpoint references its precise response DTO (Option B fidelity).
    expect(JSON.stringify(doc.paths['/wallet']?.get?.responses)).toContain('WalletBalancesDto');
    expect(JSON.stringify(doc.paths['/orgs/{id}/subscriptions']?.post?.responses)).toContain(
      'CreateSubscriptionResultDto',
    );
  });
});
