/** Back-office access requires the platform `staff` role (CLAUDE.md §10; same role the API enforces). */
export const STAFF_ROLE = 'staff';

/**
 * Fail-closed staff check: only an array that explicitly contains `staff` grants admin access. Anything
 * falsy/missing/non-staff returns false, so a missing or tampered roles value never opens the door.
 */
export function isStaff(roles: readonly string[] | null | undefined): boolean {
  return Array.isArray(roles) && roles.includes(STAFF_ROLE);
}
