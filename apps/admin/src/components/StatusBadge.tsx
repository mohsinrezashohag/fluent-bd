/** Coloured status pill, shared across the console. Unknown statuses fall back to neutral. */
const TONE: Record<string, string> = {
  active: 'badge-ok',
  verified: 'badge-ok',
  approved: 'badge-ok',
  actioned: 'badge-ok',
  // payouts / runs
  sent: 'badge-ok',
  done: 'badge-ok',
  reconciled: 'badge-ok',
  pending: 'badge-warn',
  open: 'badge-warn',
  processing: 'badge-warn',
  held: 'badge-warn',
  suspended: 'badge-danger',
  rejected: 'badge-danger',
  deleted: 'badge-danger',
  failed: 'badge-danger',
  dismissed: 'badge-muted',
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${TONE[status] ?? 'badge-muted'}`}>{status}</span>;
}
