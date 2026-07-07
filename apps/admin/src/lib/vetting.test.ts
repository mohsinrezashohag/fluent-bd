import { describe, expect, it } from 'vitest';
import { type DecisionDraft, decisionError, toDecisionBody } from './vetting';

const base: DecisionDraft = {
  decision: 'approved',
  verifiedBand: '',
  kidsApproved: false,
  notes: '',
};

describe('decisionError', () => {
  it('requires a band to approve', () => {
    expect(decisionError({ ...base, decision: 'approved', verifiedBand: '' })).not.toBeNull();
  });

  it('rejects a band outside 0–9', () => {
    expect(decisionError({ ...base, verifiedBand: '12' })).not.toBeNull();
    expect(decisionError({ ...base, verifiedBand: '-1' })).not.toBeNull();
  });

  it('accepts a valid approval', () => {
    expect(decisionError({ ...base, verifiedBand: '7.5' })).toBeNull();
  });

  it('never blocks a rejection (band not required)', () => {
    expect(decisionError({ ...base, decision: 'rejected', verifiedBand: '' })).toBeNull();
  });
});

describe('toDecisionBody', () => {
  it('includes band + kids flag + trimmed notes on approval', () => {
    const body = toDecisionBody({
      decision: 'approved',
      verifiedBand: '7.5',
      kidsApproved: true,
      notes: ' great ',
    });
    expect(body).toEqual({
      decision: 'approved',
      notes: 'great',
      verifiedBand: 7.5,
      kidsApproved: true,
    });
  });

  it('omits the band on rejection and drops empty notes', () => {
    const body = toDecisionBody({
      decision: 'rejected',
      verifiedBand: '',
      kidsApproved: false,
      notes: '',
    });
    expect(body).toEqual({ decision: 'rejected' });
  });
});
