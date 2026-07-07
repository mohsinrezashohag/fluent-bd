import type { DecideVerificationBody } from './admin-views';

export interface DecisionDraft {
  decision: 'approved' | 'rejected';
  verifiedBand: string; // raw text input (kept as a string until validated)
  kidsApproved: boolean;
  notes: string;
}

/**
 * Client-side guard mirroring the server rule (TutorVerificationService): a band in [0, 9] is required
 * to approve. Returns an error message, or null when the draft is submittable. Pure — unit-tested.
 */
export function decisionError(draft: DecisionDraft): string | null {
  if (draft.decision === 'approved') {
    const band = Number(draft.verifiedBand);
    if (draft.verifiedBand.trim() === '' || Number.isNaN(band)) {
      return 'A verified band (0–9) is required to approve.';
    }
    if (band < 0 || band > 9) {
      return 'The verified band must be between 0 and 9.';
    }
  }
  return null;
}

/** Build the decision request body from a draft. Band + kids flag are only sent on approval. */
export function toDecisionBody(draft: DecisionDraft): DecideVerificationBody {
  const body: DecideVerificationBody = { decision: draft.decision };
  if (draft.notes.trim() !== '') body.notes = draft.notes.trim();
  if (draft.decision === 'approved') {
    body.verifiedBand = Number(draft.verifiedBand);
    body.kidsApproved = draft.kidsApproved;
  }
  return body;
}
