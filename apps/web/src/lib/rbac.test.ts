import { describe, expect, it } from 'vitest';
import { isLearner, isTutor } from './rbac';

describe('isLearner', () => {
  it('is true only when roles explicitly include learner', () => {
    expect(isLearner(['learner'])).toBe(true);
    expect(isLearner(['learner', 'tutor'])).toBe(true);
  });

  it('fails closed for missing / non-learner roles', () => {
    expect(isLearner(['staff'])).toBe(false);
    expect(isLearner([])).toBe(false);
    expect(isLearner(null)).toBe(false);
    expect(isLearner(undefined)).toBe(false);
  });
});

describe('isTutor', () => {
  it('is true only when roles explicitly include tutor', () => {
    expect(isTutor(['learner', 'tutor'])).toBe(true);
    expect(isTutor(['tutor'])).toBe(true);
  });

  it('fails closed for a learner who has not applied yet', () => {
    expect(isTutor(['learner'])).toBe(false);
    expect(isTutor([])).toBe(false);
    expect(isTutor(null)).toBe(false);
    expect(isTutor(undefined)).toBe(false);
  });
});
