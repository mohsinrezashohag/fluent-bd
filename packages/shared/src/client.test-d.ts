/**
 * Compile-time assertions that the GENERATED client matches the real API surface (CLAUDE.md §9). This
 * file is never executed — `tsc` (the `typecheck` script / CI) validates it. The `@ts-expect-error`
 * lines FAIL the build if the typed client stops rejecting a wrong body or an unknown path, proving the
 * contract is strict and clients can't hand-roll/mistype API calls.
 */
import { createApiClient } from './client';

export async function _typeChecks(token: string): Promise<void> {
  const client = createApiClient({ baseUrl: 'https://api.fluentbd.com/api/v1' });

  // Typed request body + precisely-typed response payload (core endpoints).
  const created = await client.POST('/orgs', {
    body: { name: 'Acme English' },
    headers: { Authorization: `Bearer ${token}` },
  });
  const orgId: string | undefined = created.data?.data.org.id;
  void orgId;

  const wallet = await client.GET('/wallet');
  const balance: number | undefined = wallet.data?.data.wallets[0]?.balanceMinor;
  void balance;

  const session = await client.POST('/auth/otp/verify', {
    body: { phone: '+8801700000000', code: '123456' },
  });
  const access: string | undefined = session.data?.data.access;
  void access;

  // @ts-expect-error — `name` must be a string, not a number.
  await client.POST('/orgs', { body: { name: 123 } });

  // @ts-expect-error — an unknown path is rejected by the typed client.
  await client.GET('/definitely-not-a-real-route');
}
