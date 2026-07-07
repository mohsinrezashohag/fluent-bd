/** Coloured status pill, shared across the learner app. Unknown statuses fall back to neutral. */
const TONE: Record<string, string> = {
  active: 'badge-ok',
  online: 'badge-ok',
  completed: 'badge-ok',
  paid: 'badge-ok',
  verified: 'badge-ok',
  approved: 'badge-ok',
  sent: 'badge-ok',
  read: 'badge-muted',
  booked: 'badge-warn',
  pending: 'badge-warn',
  issued: 'badge-warn',
  accrued: 'badge-warn',
  held: 'badge-warn',
  cancelled: 'badge-muted',
  consumed: 'badge-muted',
  reversed: 'badge-muted',
  expired: 'badge-danger',
  failed: 'badge-danger',
  rejected: 'badge-danger',
  suspended: 'badge-danger',
  no_show: 'badge-danger',
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${TONE[status] ?? 'badge-muted'}`}>{status}</span>;
}
