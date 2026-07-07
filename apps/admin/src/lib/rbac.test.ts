import { describe, expect, it } from 'vitest';
import { STAFF_ROLE, isStaff } from './rbac';

describe('isStaff (fail-closed RBAC)', () => {
  it('grants access only when the staff role is present', () => {
    expect(isStaff(['staff'])).toBe(true);
    expect(isStaff(['learner', 'staff'])).toBe(true);
  });

  it('denies for non-staff, empty, or missing roles', () => {
    expect(isStaff([])).toBe(false);
    expect(isStaff(['learner'])).toBe(false);
    expect(isStaff(['tutor', 'parent'])).toBe(false);
    expect(isStaff(null)).toBe(false);
    expect(isStaff(undefined)).toBe(false);
  });

  it('uses the platform staff role string', () => {
    expect(STAFF_ROLE).toBe('staff');
  });
});
