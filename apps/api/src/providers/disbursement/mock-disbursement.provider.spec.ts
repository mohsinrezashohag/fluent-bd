import { MockDisbursementProvider } from './mock-disbursement.provider';

describe('MockDisbursementProvider', () => {
  it('disburses and reports sent status', async () => {
    const provider = new MockDisbursementProvider();
    const result = await provider.disburse({
      reference: 'payout_1',
      amountMinor: 30000,
      currency: 'BDT',
      recipientRef: 'tutor-bkash-token',
    });
    expect(result.status).toBe('sent');
    expect(result.providerRef).toMatch(/^mockpayout_/);
    await expect(provider.getStatus(result.providerRef)).resolves.toBe('sent');
  });

  it('reports failed for an unknown provider ref', async () => {
    await expect(new MockDisbursementProvider().getStatus('nope')).resolves.toBe('failed');
  });
});
