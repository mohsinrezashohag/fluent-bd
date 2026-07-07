import { BadRequestException, Injectable } from '@nestjs/common';
import {
  COST_PER_LESSON_PLACEHOLDER_MINOR,
  DEFAULT_METRICS_WINDOW_DAYS,
} from './reporting.constants';
import { FinanceRepository } from './finance.repository';
import { MetricsRepository } from './metrics.repository';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

export interface ReconciliationCurrency {
  currency: string;
  gateway: { paidCount: number; paidMinor: number };
  ledger: { topupCount: number; topupMinor: number };
  discrepancyMinor: number;
  reconciled: boolean;
}

export type ReconciliationDiscrepancy =
  | {
      kind: 'unrecorded_settlement';
      paymentTransactionId: string;
      amountMinor: number;
      currency: string;
    }
  | { kind: 'orphan_ledger_topup'; txnGroupId: string; amountMinor: number; currency: string };

export interface ReconciliationView {
  date: string;
  currencies: ReconciliationCurrency[];
  discrepancies: ReconciliationDiscrepancy[];
}

export interface LedgerAccountsView {
  accounts: Awaited<ReturnType<FinanceRepository['ledgerAccountBalances']>>;
  integrity: { currency: string; sumMinor: number; balanced: boolean }[];
}

export interface MetricsView {
  period: { from: string; to: string };
  learners: { active: number };
  lessons: { completed: number };
  revenue: { currency: string | null; grossCollectedMinor: number; platformRevenueMinor: number };
  arpuMinor: number;
  tutors: { verified: number; active: number; utilisation: number };
  costPerLessonMinor: number;
  costPerLessonPlaceholder: boolean;
}

/**
 * Reporting/BI read models for the back-office (TD §1.2/§2.12). READ-ONLY — these endpoints only
 * aggregate existing data; they never write, post to the ledger, or add money logic (CLAUDE.md §6).
 * Reporting is the documented context permitted to read across context boundaries to build KPIs; in
 * production these would read a warehouse/read model rather than the transactional tables directly.
 */
@Injectable()
export class ReportingService {
  constructor(
    private readonly finance: FinanceRepository,
    private readonly metricsRepo: MetricsRepository,
  ) {}

  /** Ledger-vs-settlement reconciliation for a single UTC day (defaults to today). */
  async reconciliation(dateInput?: string): Promise<ReconciliationView> {
    const date = dateInput ?? todayUtc();
    const { start, end } = dayRange(date);

    const [paid, topups] = await Promise.all([
      this.finance.paidSettlementsInRange(start, end),
      this.finance.ledgerTopupsInRange(start, end),
    ]);

    const paidIds = new Set(paid.map((p) => p.paymentTransactionId));
    const recordedTxnIds = new Set(
      topups.map((t) => t.paymentTransactionId).filter((id): id is string => id !== null),
    );

    // A paid settlement with no ledger topup referencing it — money in, not booked.
    const unrecorded = paid.filter((p) => !recordedTxnIds.has(p.paymentTransactionId));
    // A ledger topup with no matching paid settlement — booked, no confirmed collection.
    const orphans = topups.filter(
      (t) => !t.paymentTransactionId || !paidIds.has(t.paymentTransactionId),
    );

    const currencies = [...new Set([...paid, ...topups].map((r) => r.currency))].sort();
    const summary: ReconciliationCurrency[] = currencies.map((currency) => {
      const paidRows = paid.filter((p) => p.currency === currency);
      const topupRows = topups.filter((t) => t.currency === currency);
      const paidMinor = sumBy(paidRows, (r) => r.amountMinor);
      const topupMinor = sumBy(topupRows, (r) => r.amountMinor);
      const discrepancyMinor = paidMinor - topupMinor;
      const hasDetail =
        unrecorded.some((u) => u.currency === currency) ||
        orphans.some((o) => o.currency === currency);
      return {
        currency,
        gateway: { paidCount: paidRows.length, paidMinor },
        ledger: { topupCount: topupRows.length, topupMinor },
        discrepancyMinor,
        reconciled: discrepancyMinor === 0 && !hasDetail,
      };
    });

    const discrepancies: ReconciliationDiscrepancy[] = [
      ...unrecorded.map((p) => ({
        kind: 'unrecorded_settlement' as const,
        paymentTransactionId: p.paymentTransactionId,
        amountMinor: p.amountMinor,
        currency: p.currency,
      })),
      ...orphans.map((t) => ({
        kind: 'orphan_ledger_topup' as const,
        txnGroupId: t.txnGroupId,
        amountMinor: t.amountMinor,
        currency: t.currency,
      })),
    ];

    return { date, currencies: summary, discrepancies };
  }

  /** Every ledger account's balance (signed sum) plus the per-currency integrity check (nets to 0). */
  async ledgerAccounts(): Promise<LedgerAccountsView> {
    const [accounts, integrity] = await Promise.all([
      this.finance.ledgerAccountBalances(),
      this.finance.ledgerIntegrity(),
    ]);
    return {
      accounts,
      integrity: integrity.map((r) => ({
        currency: r.currency,
        sumMinor: r.sumMinor,
        balanced: r.sumMinor === 0,
      })),
    };
  }

  /** KPI summary over [from, to] (inclusive days; defaults to the trailing 30 days). */
  async metrics(fromInput?: string, toInput?: string): Promise<MetricsView> {
    const { start, end, fromStr, toStr } = metricsRange(fromInput, toInput);

    const [active, completed, verified, activeTutors, gross, platformRev] = await Promise.all([
      this.metricsRepo.activeLearners(start, end),
      this.metricsRepo.completedLessons(start, end),
      this.metricsRepo.verifiedTutors(),
      this.metricsRepo.activeTutors(start, end),
      this.metricsRepo.grossCollected(start, end),
      this.metricsRepo.platformRevenue(start, end),
    ]);

    // Pilot is single-currency (BDT); sum is safe. Currency derived from the data (null when no money).
    const grossCollectedMinor = sumBy(gross, (r) => r.amountMinor);
    const platformRevenueMinor = sumBy(platformRev, (r) => r.amountMinor);
    const currency = gross[0]?.currency ?? platformRev[0]?.currency ?? null;

    const arpuMinor = active > 0 ? Math.round(grossCollectedMinor / active) : 0;
    const utilisation = verified > 0 ? round4(activeTutors / verified) : 0;

    return {
      period: { from: fromStr, to: toStr },
      learners: { active },
      lessons: { completed },
      revenue: { currency, grossCollectedMinor, platformRevenueMinor },
      arpuMinor,
      tutors: { verified, active: activeTutors, utilisation },
      costPerLessonMinor: COST_PER_LESSON_PLACEHOLDER_MINOR,
      costPerLessonPlaceholder: true,
    };
  }
}

function sumBy<T>(rows: T[], pick: (row: T) => number): number {
  return rows.reduce((sum, row) => sum + pick(row), 0);
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Parse a strict `YYYY-MM-DD` into the UTC start-of-day, rejecting malformed/overflowed dates (400). */
function parseDayStart(dateStr: string): Date {
  if (!DATE_RE.test(dateStr)) {
    throw new BadRequestException({
      code: 'invalid_date',
      message: 'Date must be in YYYY-MM-DD format.',
    });
  }
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dateStr) {
    throw new BadRequestException({ code: 'invalid_date', message: 'Not a valid calendar date.' });
  }
  return d;
}

/** A single UTC day as the half-open range [start, start+1day). */
function dayRange(dateStr: string): { start: Date; end: Date } {
  const start = parseDayStart(dateStr);
  return { start, end: new Date(start.getTime() + MS_PER_DAY) };
}

/** Resolve an inclusive [from, to] day window to a half-open [start, end) range, with a 30-day default. */
function metricsRange(
  fromInput?: string,
  toInput?: string,
): { start: Date; end: Date; fromStr: string; toStr: string } {
  const toStr = toInput ?? todayUtc();
  const toStart = parseDayStart(toStr);
  const end = new Date(toStart.getTime() + MS_PER_DAY); // `to` is inclusive

  const fromStr =
    fromInput ??
    new Date(toStart.getTime() - DEFAULT_METRICS_WINDOW_DAYS * MS_PER_DAY)
      .toISOString()
      .slice(0, 10);
  const start = parseDayStart(fromStr);

  if (start.getTime() >= end.getTime()) {
    throw new BadRequestException({
      code: 'invalid_range',
      message: '`from` must be on or before `to`.',
    });
  }
  return { start, end, fromStr, toStr };
}
