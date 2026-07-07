/** The learner web app requires the platform `learner` role (the default role every signup gets). */
export const LEARNER_ROLE = 'learner';

/**
 * Fail-closed learner check: only an array that explicitly contains `learner` grants access. Anything
 * falsy/missing/non-learner returns false, so a missing or tampered roles value never opens the door
 * (CLAUDE.md §10). This gates the learner app — it is NOT the staff back-office.
 */
export function isLearner(roles: readonly string[] | null | undefined): boolean {
  return Array.isArray(roles) && roles.includes(LEARNER_ROLE);
}

/** The supply-side `/tutor` section requires the `tutor` role (granted on a successful application). */
export const TUTOR_ROLE = 'tutor';

/** Fail-closed tutor check — gates the tutor section; a learner who hasn't applied yet returns false. */
export function isTutor(roles: readonly string[] | null | undefined): boolean {
  return Array.isArray(roles) && roles.includes(TUTOR_ROLE);
}
