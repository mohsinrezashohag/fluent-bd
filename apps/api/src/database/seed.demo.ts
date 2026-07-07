import { and, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { LedgerPostingService } from '../payments/ledger-posting.service';
import type { DrizzleDB, DrizzleTx } from './drizzle.types';
import * as schema from './schema';
import {
  accents,
  entitlements,
  kycRecords,
  learnerProfiles,
  markets,
  notifications,
  orgMembers,
  orgSubscriptions,
  organizations,
  paymentTransactions,
  payouts,
  payoutRuns,
  presence,
  products,
  purchases,
  referrals,
  reports,
  reviews,
  sessions,
  tracks,
  tutorAvailability,
  tutorEarnings,
  tutorProfiles,
  tutorTracks,
  tutorVerifications,
  users,
  userRoles,
  wallets,
  learnerProgress,
} from './schema';
import { seed } from './seed';

/**
 * DEMO seed — a realistic, interconnected dataset for manual end-to-end testing. SEPARATE from the
 * reference `seed.ts` (production runs only `db:seed`; this never merges into it). Idempotent and
 * re-runnable: every row carries `metadata.demo = true` and upserts on a stable key, and every money
 * movement goes through the REAL `LedgerPostingService` with a fixed Idempotency-Key (CLAUDE.md §6) —
 * so wallet balances + reconciliation stay correct and a re-run never double-posts.
 *
 * Login uses the real phone-OTP flow (the seed only creates the users/roles); see docs/DEMO_GUIDE.md.
 */
type Db = NodePgDatabase<typeof schema>;

const DEMO = { demo: true } as const;
const RATE_PER_MIN_MINOR = 1000; // SESSION_RATE_PER_MINUTE_MINOR
const COMMISSION_BP = 2000; // 20%
const CCY = 'BDT';

// Fixed UUIDs (v4 shape) so re-runs upsert instead of duplicating. Demo block: prefix `de…`.
const U = {
  staff: 'de000000-0000-4000-a000-000000000001',
  ayesha: 'de000000-0000-4000-a000-000000000002',
  rahim: 'de000000-0000-4000-a000-000000000003',
  nadia: 'de000000-0000-4000-a000-000000000004',
  kabir: 'de000000-0000-4000-a000-000000000005',
  tania: 'de000000-0000-4000-a000-000000000006',
  sajid: 'de000000-0000-4000-a000-000000000007',
  mim: 'de000000-0000-4000-a000-000000000008',
  pavel: 'de000000-0000-4000-a000-000000000009',
  orgAdmin: 'de000000-0000-4000-a000-000000000010',
  orgMember: 'de000000-0000-4000-a000-000000000011',
} as const;
const id = (n: number) => `de000000-0000-4000-b000-${String(n).padStart(12, '0')}`;
const PRODUCT_PACK_ID = 'de000000-0000-4000-c000-000000000001';

interface Account {
  name: string;
  role: string;
  phone: string;
  state: string;
}

export async function seedDemo(db: Db): Promise<void> {
  await seed(db); // ensure catalogue + ledger accounts exist (idempotent)
  const posting = new LedgerPostingService(db as unknown as DrizzleDB);
  const accounts: Account[] = [];

  const [market] = await db.select({ id: markets.id }).from(markets).where(eq(markets.code, 'BD'));
  const marketId = market?.id ?? null;
  const ielts = await requireTrack(db, 'ielts');
  const general = await requireTrack(db, 'general');

  // Accents (the reference seed has none) — so tutors carry an accent and the discovery filter has options.
  const bdAccent = await upsertAccent(db, 'bd', 'Bangladeshi');
  await upsertAccent(db, 'uk', 'British');

  // A demo 10-lesson pack product (so the pack purchase references a real product).
  await db
    .insert(products)
    .values({
      id: PRODUCT_PACK_ID,
      type: 'bundle',
      marketId: marketId!,
      languageId: (await langIdForTrack(db, ielts)) ?? marketId!,
      trackId: ielts,
      minutes: null,
      priceMinor: 250000,
      currency: CCY,
      period: null,
      isActive: true,
      metadata: DEMO,
    })
    .onConflictDoUpdate({ target: products.id, set: { priceMinor: 250000, isActive: true } });

  // ---------- Staff ----------
  await upsertUser(
    db,
    U.staff,
    '+8801711110001',
    'Demo Staff',
    'staff.demo@fluentbd.test',
    marketId,
  );
  await setRoles(db, U.staff, ['staff']);
  accounts.push({
    name: 'Demo Staff',
    role: 'staff',
    phone: '+8801711110001',
    state: 'admin console',
  });

  // ---------- Tutors ----------
  await upsertUser(
    db,
    U.ayesha,
    '+8801711110002',
    'Ayesha Rahman (demo)',
    'ayesha.demo@fluentbd.test',
    marketId,
  );
  await setRoles(db, U.ayesha, ['learner', 'tutor']);
  await upsertTutorProfile(db, U.ayesha, {
    status: 'verified',
    headline: 'IELTS 7.5 speaking coach · 6 yrs',
    bio: 'Friendly, exam-focused practice. I help you sound natural under pressure.',
    accentId: bdAccent,
    verifiedBand: '7.5',
    verifiedAt: new Date(),
    kidsApproved: true,
    ratingAvg: '4.70',
    ratingCount: 3,
  });
  await setTutorTracks(db, U.ayesha, [ielts, general]);
  await upsertKyc(db, id(1), U.ayesha, 'approved');
  await setPresence(db, U.ayesha, true);
  await upsertAvailability(db, id(101), U.ayesha, 'online_now', null, null);
  await upsertAvailability(db, id(102), U.ayesha, 'slot', daysFromNow(1, 10), daysFromNow(1, 11));

  await upsertUser(
    db,
    U.rahim,
    '+8801711110003',
    'Rahim Khan (demo)',
    'rahim.demo@fluentbd.test',
    marketId,
  );
  await setRoles(db, U.rahim, ['learner', 'tutor']);
  await upsertTutorProfile(db, U.rahim, {
    status: 'pending',
    headline: 'General English · conversation',
    bio: 'New tutor, awaiting verification. Patient and encouraging.',
    accentId: bdAccent,
  });
  await setTutorTracks(db, U.rahim, [general]);
  await upsertKyc(db, id(2), U.rahim, 'pending');
  await upsertVerification(db, id(201), U.rahim, 'assessment', 'pending');

  await upsertUser(
    db,
    U.nadia,
    '+8801711110004',
    'Nadia Islam (demo)',
    'nadia.demo@fluentbd.test',
    marketId,
  );
  await setRoles(db, U.nadia, ['learner', 'tutor']);
  await upsertTutorProfile(db, U.nadia, {
    status: 'verified',
    headline: 'IELTS & General · calm and structured',
    bio: 'Verified tutor — currently offline. Book a slot and I will confirm.',
    accentId: bdAccent,
    verifiedBand: '7.0',
    verifiedAt: new Date(),
    ratingAvg: '5.00',
    ratingCount: 1,
  });
  await setTutorTracks(db, U.nadia, [ielts, general]);
  await upsertKyc(db, id(3), U.nadia, 'approved');
  await setPresence(db, U.nadia, false);

  await upsertUser(
    db,
    U.kabir,
    '+8801711110005',
    'Kabir Hasan (demo)',
    'kabir.demo@fluentbd.test',
    marketId,
  );
  await setRoles(db, U.kabir, ['learner', 'tutor']);
  await upsertTutorProfile(db, U.kabir, {
    status: 'pending',
    headline: 'IELTS speaking · certificate submitted',
    bio: 'Submitted my certificate — waiting on staff review.',
    accentId: bdAccent,
  });
  await setTutorTracks(db, U.kabir, [ielts]);
  await upsertVerification(db, id(202), U.kabir, 'certificate', 'pending');

  accounts.push(
    {
      name: 'Ayesha Rahman',
      role: 'tutor',
      phone: '+8801711110002',
      state: 'verified · online · kids-ok · earning',
    },
    {
      name: 'Rahim Khan',
      role: 'tutor',
      phone: '+8801711110003',
      state: 'pending — in vetting queue',
    },
    { name: 'Nadia Islam', role: 'tutor', phone: '+8801711110004', state: 'verified · offline' },
    {
      name: 'Kabir Hasan',
      role: 'tutor',
      phone: '+8801711110005',
      state: 'pending — certificate in vetting queue',
    },
  );

  // ---------- Learners ----------
  for (const [uid, phone, name] of [
    [U.tania, '+8801711110006', 'Tania Akter (demo)'],
    [U.sajid, '+8801711110007', 'Sajid Alam (demo)'],
    [U.mim, '+8801711110008', 'Mim Chowdhury (demo)'],
    [U.pavel, '+8801711110009', 'Pavel Roy (demo)'],
  ] as const) {
    await upsertUser(
      db,
      uid,
      phone,
      name,
      `${name.split(' ')[0]!.toLowerCase()}.demo@fluentbd.test`,
      marketId,
    );
    await setRoles(db, uid, ['learner']);
    await db
      .insert(learnerProfiles)
      .values({ userId: uid, targetTrackId: ielts, metadata: DEMO })
      .onConflictDoUpdate({ target: learnerProfiles.userId, set: { targetTrackId: ielts } });
  }

  // Fund 2 wallets via the REAL posting service (+ a paid payment_transaction so reconciliation matches).
  const taniaWallet = await fundWallet(db, posting, U.tania, 120000, id(301));
  const sajidWallet = await fundWallet(db, posting, U.sajid, 90000, id(302));

  // Mim: buy a 10-lesson pack (real purchase post → issue a lesson_pack entitlement).
  await purchasePack(db, posting, U.mim, id(303), id(401));

  accounts.push(
    {
      name: 'Tania Akter',
      role: 'learner',
      phone: '+8801711110006',
      state: 'wallet funded ৳1,200 · 2 lessons',
    },
    {
      name: 'Sajid Alam',
      role: 'learner',
      phone: '+8801711110007',
      state: 'wallet funded ৳900 · 1 lesson',
    },
    {
      name: 'Mim Chowdhury',
      role: 'learner',
      phone: '+8801711110008',
      state: 'active 10-lesson pack (9 left) · 1 lesson',
    },
    {
      name: 'Pavel Roy',
      role: 'learner',
      phone: '+8801711110009',
      state: 'empty wallet — demo the top-up',
    },
  );

  // ---------- Completed sessions → tutor earnings + reviews + progress ----------
  await completedSession(db, posting, {
    sessionId: id(501),
    learnerUserId: U.tania,
    tutorUserId: U.ayesha,
    trackId: ielts,
    walletId: taniaWallet,
    earningId: id(601),
    reviewId: id(701),
    reviewText: 'Super helpful — my fluency improved.',
  });
  await completedSession(db, posting, {
    sessionId: id(502),
    learnerUserId: U.tania,
    tutorUserId: U.ayesha,
    trackId: general,
    walletId: taniaWallet,
    earningId: id(602),
    reviewId: id(702),
    reviewText: 'Great conversation practice.',
  });
  await completedSession(db, posting, {
    sessionId: id(503),
    learnerUserId: U.sajid,
    tutorUserId: U.nadia,
    trackId: ielts,
    walletId: sajidWallet,
    earningId: id(603),
    reviewId: id(703),
    reviewText: 'Calm and clear, thank you.',
  });
  await completedSession(db, posting, {
    sessionId: id(504),
    learnerUserId: U.mim,
    tutorUserId: U.ayesha,
    trackId: general,
    entitlementId: id(401),
    earningId: id(604),
    reviewId: id(704),
    reviewText: 'Used my pack — smooth experience.',
  });

  // Overall rows (track_id NULL) drive the streak + totals on /me/progress; per-track rows feed the breakdown.
  await upsertProgress(db, id(801), U.tania, null, 5, { lessons: 2, minutes: 60 });
  await upsertProgress(db, id(802), U.sajid, null, 2, { lessons: 1, minutes: 30 });
  await upsertProgress(db, id(803), U.mim, null, 3, { lessons: 1, minutes: 30 });
  await upsertProgress(db, id(811), U.tania, ielts, 5, { lessons: 2, minutes: 60 });
  await upsertProgress(db, id(812), U.sajid, ielts, 2, { lessons: 1, minutes: 30 });
  await upsertProgress(db, id(813), U.mim, general, 3, { lessons: 1, minutes: 30 });

  for (const [nid, uid] of [
    [id(901), U.tania],
    [id(902), U.sajid],
    [id(903), U.mim],
  ] as const) {
    await db
      .insert(notifications)
      .values({
        id: nid,
        userId: uid,
        channel: 'inapp',
        template: 'session.completed',
        payload: { title: 'Lesson complete', body: 'Your lesson summary is ready.' },
        status: 'sent',
        sentAt: new Date(),
        metadata: DEMO,
      })
      .onConflictDoNothing({ target: notifications.id });
  }

  // ---------- One settled payout for Ayesha (so payout history isn't empty) ----------
  await settleOnePayout(db, posting, U.ayesha, id(601), {
    runId: id(1001),
    payoutId: id(1002),
    netMinor: 24000,
  });

  // ---------- Referral + moderation reports ----------
  await db
    .insert(referrals)
    .values({
      id: id(1101),
      referrerUserId: U.tania,
      code: 'WELCOME-TANIA',
      rewardStatus: 'pending',
      metadata: DEMO,
    })
    .onConflictDoNothing({ target: referrals.id });
  await db
    .insert(reports)
    .values([
      {
        id: id(1201),
        reporterUserId: U.sajid,
        targetType: 'session',
        targetId: id(503),
        reason: 'Audio kept cutting out.',
        status: 'open',
        metadata: DEMO,
      },
      {
        id: id(1202),
        reporterUserId: U.tania,
        targetType: 'review',
        targetId: id(701),
        reason: 'Please double-check this review.',
        status: 'open',
        metadata: DEMO,
      },
    ])
    .onConflictDoNothing({ target: reports.id });

  // ---------- B2B (data-only — no money created, so no posting needed) ----------
  await upsertUser(
    db,
    U.orgAdmin,
    '+8801711110010',
    'Acme Admin (demo)',
    'acme.admin.demo@fluentbd.test',
    marketId,
  );
  await setRoles(db, U.orgAdmin, ['learner']);
  await upsertUser(
    db,
    U.orgMember,
    '+8801711110011',
    'Acme Learner (demo)',
    'acme.learner.demo@fluentbd.test',
    marketId,
  );
  await setRoles(db, U.orgMember, ['learner']);
  await db
    .insert(organizations)
    .values({
      id: id(1301),
      name: 'Acme English Academy (demo)',
      marketId,
      status: 'active',
      metadata: DEMO,
    })
    .onConflictDoUpdate({ target: organizations.id, set: { status: 'active' } });
  await db
    .insert(orgSubscriptions)
    .values({
      id: id(1302),
      orgId: id(1301),
      seats: 5,
      plan: 'standard',
      periodStart: new Date(),
      periodEnd: daysFromNow(30, 0),
      status: 'active',
      metadata: DEMO,
    })
    .onConflictDoNothing({ target: orgSubscriptions.id });
  await db
    .insert(orgMembers)
    .values([
      { id: id(1303), orgId: id(1301), userId: U.orgAdmin, role: 'admin', metadata: DEMO },
      { id: id(1304), orgId: id(1301), userId: U.orgMember, role: 'learner', metadata: DEMO },
    ])
    .onConflictDoNothing({ target: orgMembers.id });
  await db
    .insert(entitlements)
    .values({
      id: id(1305),
      ownerUserId: U.orgMember,
      kind: 'seat',
      sourceOrgSubscriptionId: id(1302),
      expiresAt: daysFromNow(30, 0),
      status: 'active',
      metadata: DEMO,
    })
    .onConflictDoNothing({ target: entitlements.id });
  accounts.push(
    { name: 'Acme Admin', role: 'org admin', phone: '+8801711110010', state: 'B2B org (5 seats)' },
    {
      name: 'Acme Learner',
      role: 'org member',
      phone: '+8801711110011',
      state: 'seat entitlement (seat-funded lessons)',
    },
  );

  printSummary(accounts);
}

// ---------------------------------------------------------------------------------------------------
// Money helpers — every movement goes through LedgerPostingService.post() (§6).
// ---------------------------------------------------------------------------------------------------

async function fundWallet(
  db: Db,
  posting: LedgerPostingService,
  userId: string,
  amountMinor: number,
  ptxnId: string,
): Promise<string> {
  const [w] = await db
    .insert(wallets)
    .values({ ownerUserId: userId, currency: CCY, balanceCachedMinor: 0, metadata: DEMO })
    .onConflictDoUpdate({
      target: [wallets.ownerUserId, wallets.currency],
      set: { updatedAt: new Date() },
    })
    .returning({ id: wallets.id });
  const walletId = w!.id;
  await db
    .insert(paymentTransactions)
    .values({
      id: ptxnId,
      payerType: 'user',
      payerId: userId,
      provider: 'demo_seed',
      amountMinor,
      currency: CCY,
      status: 'paid',
      webhookVerifiedAt: new Date(),
      idempotencyKey: `demo:ptxn:${ptxnId}`,
      metadata: DEMO,
    })
    .onConflictDoNothing({ target: paymentTransactions.id });
  await posting.post({
    idempotencyKey: `demo:topup:${ptxnId}`,
    currency: CCY,
    entries: [
      {
        accountCode: 'gateway_clearing',
        direction: 'debit',
        amountMinor,
        entryType: 'topup',
        refType: 'payment_transaction',
        refId: ptxnId,
      },
      {
        accountCode: 'user_wallet',
        direction: 'credit',
        amountMinor,
        walletId,
        entryType: 'topup',
        refType: 'payment_transaction',
        refId: ptxnId,
      },
    ],
  });
  return walletId;
}

async function purchasePack(
  db: Db,
  posting: LedgerPostingService,
  userId: string,
  ptxnId: string,
  entitlementId: string,
): Promise<void> {
  const amountMinor = 250000;
  await db
    .insert(paymentTransactions)
    .values({
      id: ptxnId,
      payerType: 'user',
      payerId: userId,
      provider: 'demo_seed',
      amountMinor,
      currency: CCY,
      status: 'paid',
      webhookVerifiedAt: new Date(),
      idempotencyKey: `demo:ptxn:${ptxnId}`,
      metadata: DEMO,
    })
    .onConflictDoNothing({ target: paymentTransactions.id });
  await posting.post(
    {
      idempotencyKey: `demo:purchase:${ptxnId}`,
      currency: CCY,
      // Prepaid pack gross recognised to platform_revenue at purchase (ENTITLEMENT_ACCOUNTING).
      entries: [
        {
          accountCode: 'gateway_clearing',
          direction: 'debit',
          amountMinor,
          entryType: 'topup',
          refType: 'payment_transaction',
          refId: ptxnId,
        },
        {
          accountCode: 'platform_revenue',
          direction: 'credit',
          amountMinor,
          entryType: 'topup',
          refType: 'payment_transaction',
          refId: ptxnId,
        },
      ],
    },
    async (tx: DrizzleTx) => {
      // Cyclic FK (purchases.grants_entitlement_id ↔ entitlements.source_purchase_id): insert the
      // purchase unlinked first, then the entitlement (referencing the purchase), then link back —
      // mirrors PurchaseService.fulfillPurchase.
      const purchaseId = id(402);
      await tx
        .insert(purchases)
        .values({
          id: purchaseId,
          payerType: 'user',
          payerId: userId,
          productId: PRODUCT_PACK_ID,
          paymentTransactionId: ptxnId,
          quantity: 1,
          grantsEntitlementId: null,
          status: 'completed',
          metadata: DEMO,
        })
        .onConflictDoNothing({ target: purchases.id });
      await tx
        .insert(entitlements)
        .values({
          id: entitlementId,
          ownerUserId: userId,
          kind: 'lesson_pack',
          sourcePurchaseId: purchaseId,
          remainingUnits: 10,
          status: 'active',
          metadata: DEMO,
        })
        .onConflictDoNothing({ target: entitlements.id });
      await tx
        .update(purchases)
        .set({ grantsEntitlementId: entitlementId })
        .where(eq(purchases.id, purchaseId));
    },
  );
}

interface SessionInput {
  sessionId: string;
  learnerUserId: string;
  tutorUserId: string;
  trackId: string | null;
  earningId: string;
  reviewId: string;
  reviewText: string;
  walletId?: string;
  entitlementId?: string;
}

async function completedSession(
  db: Db,
  posting: LedgerPostingService,
  s: SessionInput,
): Promise<void> {
  const minutes = 30;
  const gross = minutes * RATE_PER_MIN_MINOR;
  const fee = Math.floor((gross * COMMISSION_BP) / 10000);
  const net = gross - fee;
  await db
    .insert(sessions)
    .values({
      id: s.sessionId,
      type: 'human_1on1',
      trackId: s.trackId,
      learnerUserId: s.learnerUserId,
      tutorUserId: s.tutorUserId,
      startedAt: daysFromNow(-2, 18),
      endedAt: daysFromNow(-2, 18, minutes),
      durationSec: minutes * 60,
      mode: 'audio',
      status: 'completed',
      metadata: DEMO,
    })
    .onConflictDoUpdate({
      target: sessions.id,
      set: { status: 'completed', durationSec: minutes * 60 },
    });

  const bookEarning = async (tx: DrizzleTx, txnGroupId: string, fundedByEntitlement: boolean) => {
    await tx
      .insert(tutorEarnings)
      .values({
        id: s.earningId,
        tutorUserId: s.tutorUserId,
        sessionId: s.sessionId,
        minutes,
        rateMinor: RATE_PER_MIN_MINOR,
        grossMinor: gross,
        feeMinor: fee,
        netMinor: net,
        currency: CCY,
        status: 'accrued',
        metadata: { ...DEMO, txnGroupId, fundedByEntitlement },
      })
      .onConflictDoNothing({ target: tutorEarnings.id });
  };

  if (s.walletId) {
    await posting.post(
      {
        idempotencyKey: `demo:lesson:${s.sessionId}`,
        currency: CCY,
        entries: [
          {
            accountCode: 'user_wallet',
            direction: 'debit',
            amountMinor: gross,
            walletId: s.walletId,
            entryType: 'lesson_spend',
            refType: 'session',
            refId: s.sessionId,
          },
          {
            accountCode: 'platform_revenue',
            direction: 'credit',
            amountMinor: fee,
            entryType: 'lesson_spend',
            refType: 'session',
            refId: s.sessionId,
          },
          {
            accountCode: 'tutor_payable',
            direction: 'credit',
            amountMinor: net,
            entryType: 'lesson_spend',
            refType: 'session',
            refId: s.sessionId,
          },
        ],
      },
      (tx, txnGroupId) => bookEarning(tx, txnGroupId, false),
    );
  } else {
    // Entitlement-funded: reclassify the tutor net out of platform_revenue; no wallet movement. Consume a unit.
    await posting.post(
      {
        idempotencyKey: `demo:lesson:${s.sessionId}`,
        currency: CCY,
        entries: [
          {
            accountCode: 'platform_revenue',
            direction: 'debit',
            amountMinor: net,
            entryType: 'lesson_spend',
            refType: 'session',
            refId: s.sessionId,
          },
          {
            accountCode: 'tutor_payable',
            direction: 'credit',
            amountMinor: net,
            entryType: 'lesson_spend',
            refType: 'session',
            refId: s.sessionId,
          },
        ],
      },
      async (tx, txnGroupId) => {
        await bookEarning(tx, txnGroupId, true);
        if (s.entitlementId) {
          await tx
            .update(entitlements)
            .set({ remainingUnits: sql`${entitlements.remainingUnits} - 1`, updatedAt: new Date() })
            .where(
              and(eq(entitlements.id, s.entitlementId), sql`${entitlements.remainingUnits} > 0`),
            );
        }
      },
    );
  }

  await db
    .insert(reviews)
    .values({
      id: s.reviewId,
      sessionId: s.sessionId,
      raterUserId: s.learnerUserId,
      rateeUserId: s.tutorUserId,
      score: 5,
      text: s.reviewText,
      metadata: DEMO,
    })
    .onConflictDoNothing({ target: reviews.id });
}

async function settleOnePayout(
  db: Db,
  posting: LedgerPostingService,
  tutorUserId: string,
  earningId: string,
  v: { runId: string; payoutId: string; netMinor: number },
): Promise<void> {
  await db
    .insert(payoutRuns)
    .values({
      id: v.runId,
      scheduledFor: new Date(),
      status: 'done',
      totals: { tutorsPaid: 1, tutorsHeld: 0 },
      metadata: DEMO,
    })
    .onConflictDoNothing({ target: payoutRuns.id });
  await db
    .insert(payouts)
    .values({
      id: v.payoutId,
      runId: v.runId,
      tutorUserId,
      amountMinor: v.netMinor,
      currency: CCY,
      method: 'bkash',
      disbursementProvider: 'demo_disbursement',
      status: 'sent',
      processedAt: new Date(),
      metadata: DEMO,
    })
    .onConflictDoNothing({ target: payouts.id });
  await posting.post({
    idempotencyKey: `demo:payout:${v.payoutId}`,
    currency: CCY,
    entries: [
      {
        accountCode: 'tutor_payable',
        direction: 'debit',
        amountMinor: v.netMinor,
        entryType: 'payout',
        refType: 'payout',
        refId: v.payoutId,
      },
      {
        accountCode: 'gateway_clearing',
        direction: 'credit',
        amountMinor: v.netMinor,
        entryType: 'payout',
        refType: 'payout',
        refId: v.payoutId,
      },
    ],
  });
  await db
    .update(tutorEarnings)
    .set({ status: 'paid', payoutId: v.payoutId, updatedAt: new Date() })
    .where(and(eq(tutorEarnings.id, earningId), eq(tutorEarnings.status, 'accrued')));
}

// ---------------------------------------------------------------------------------------------------
// Row helpers
// ---------------------------------------------------------------------------------------------------

async function upsertUser(
  db: Db,
  fixedId: string,
  phone: string,
  displayName: string,
  email: string,
  marketId: string | null,
): Promise<void> {
  await db
    .insert(users)
    .values({ id: fixedId, phone, displayName, email, marketId, status: 'active', metadata: DEMO })
    .onConflictDoUpdate({
      target: users.phone,
      set: { displayName, email, status: 'active', metadata: DEMO },
    });
}

async function setRoles(
  db: Db,
  userId: string,
  roles: Array<'learner' | 'tutor' | 'staff' | 'parent'>,
): Promise<void> {
  for (const role of roles) {
    await db
      .insert(userRoles)
      .values({ userId, role, metadata: DEMO })
      .onConflictDoNothing({ target: [userRoles.userId, userRoles.role] });
  }
}

interface TutorProfileInput {
  status: 'pending' | 'verified' | 'suspended';
  headline: string;
  bio: string;
  accentId: string;
  verifiedBand?: string;
  verifiedAt?: Date;
  kidsApproved?: boolean;
  ratingAvg?: string;
  ratingCount?: number;
}

async function upsertTutorProfile(db: Db, userId: string, v: TutorProfileInput): Promise<void> {
  const set = {
    status: v.status,
    headline: v.headline,
    bio: v.bio,
    accentId: v.accentId,
    verifiedBand: v.verifiedBand ?? null,
    verifiedAt: v.verifiedAt ?? null,
    kidsApproved: v.kidsApproved ?? false,
    ratingAvg: v.ratingAvg ?? '0',
    ratingCount: v.ratingCount ?? 0,
  };
  await db
    .insert(tutorProfiles)
    .values({ userId, ...set, metadata: DEMO })
    .onConflictDoUpdate({ target: tutorProfiles.userId, set });
}

async function setTutorTracks(db: Db, tutorId: string, trackIds: string[]): Promise<void> {
  for (const trackId of trackIds) {
    await db
      .insert(tutorTracks)
      .values({ tutorId, trackId, metadata: DEMO })
      .onConflictDoNothing({ target: [tutorTracks.tutorId, tutorTracks.trackId] });
  }
}

async function upsertVerification(
  db: Db,
  fixedId: string,
  tutorId: string,
  kind: 'certificate' | 'assessment',
  decision: 'pending' | 'approved' | 'rejected',
): Promise<void> {
  await db
    .insert(tutorVerifications)
    .values({
      id: fixedId,
      tutorId,
      kind,
      evidenceUrl: 'demo://evidence',
      decision,
      metadata: DEMO,
    })
    .onConflictDoUpdate({ target: tutorVerifications.id, set: { decision } });
}

async function upsertKyc(
  db: Db,
  fixedId: string,
  userId: string,
  status: 'pending' | 'approved' | 'rejected',
): Promise<void> {
  await db
    .insert(kycRecords)
    .values({
      id: fixedId,
      userId,
      docType: 'nid',
      docRef: 'demo://kyc',
      status,
      reviewedAt: status === 'approved' ? new Date() : null,
      metadata: DEMO,
    })
    .onConflictDoUpdate({ target: kycRecords.id, set: { status } });
}

async function setPresence(db: Db, tutorId: string, isOnline: boolean): Promise<void> {
  await db
    .insert(presence)
    .values({ tutorId, isOnline, lastSeenAt: new Date(), metadata: DEMO })
    .onConflictDoUpdate({ target: presence.tutorId, set: { isOnline, lastSeenAt: new Date() } });
}

async function upsertAvailability(
  db: Db,
  fixedId: string,
  tutorId: string,
  kind: 'online_now' | 'slot',
  startsAt: Date | null,
  endsAt: Date | null,
): Promise<void> {
  await db
    .insert(tutorAvailability)
    .values({ id: fixedId, tutorId, kind, startsAt, endsAt, metadata: DEMO })
    .onConflictDoNothing({ target: tutorAvailability.id });
}

async function upsertProgress(
  db: Db,
  fixedId: string,
  learnerUserId: string,
  trackId: string | null,
  streakDays: number,
  totals: Record<string, number>,
): Promise<void> {
  const set = { trackId, streakDays, lastActiveOn: todayDateStr(), totals };
  await db
    .insert(learnerProgress)
    .values({ id: fixedId, learnerUserId, ...set, metadata: DEMO })
    .onConflictDoUpdate({ target: learnerProgress.id, set });
}

async function upsertAccent(db: Db, code: string, label: string): Promise<string> {
  const [row] = await db
    .insert(accents)
    .values({ code, label, metadata: DEMO })
    .onConflictDoUpdate({ target: accents.code, set: { label } })
    .returning({ id: accents.id });
  return row!.id;
}

async function requireTrack(db: Db, code: string): Promise<string> {
  const [row] = await db
    .select({ id: tracks.id })
    .from(tracks)
    .where(eq(tracks.code, code))
    .limit(1);
  if (!row) throw new Error(`Track "${code}" not found — run pnpm db:seed first.`);
  return row.id;
}

async function langIdForTrack(db: Db, tid: string | null): Promise<string | null> {
  if (!tid) return null;
  const [row] = await db
    .select({ languageId: tracks.languageId })
    .from(tracks)
    .where(eq(tracks.id, tid))
    .limit(1);
  return row?.languageId ?? null;
}

// ---------------------------------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------------------------------

function daysFromNow(days: number, hour: number, addMinutes = 0): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(hour, addMinutes, 0, 0);
  return d;
}

function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function printSummary(accounts: Account[]): void {
  console.log('\n=================== FluentBD DEMO DATA ===================');
  console.log(
    'Log in with these phones (real OTP — the 6-digit code prints in the API console).\n',
  );
  const pad = (s: string, n: number) => s.padEnd(n);
  console.log(`${pad('NAME', 18)}${pad('ROLE', 12)}${pad('PHONE', 18)}STATE`);
  console.log('-'.repeat(90));
  for (const a of accounts) {
    console.log(`${pad(a.name, 18)}${pad(a.role, 12)}${pad(a.phone, 18)}${a.state}`);
  }
  console.log('-'.repeat(90));
  console.log('Activity: 2 funded wallets, 1 active pack, 4 completed lessons, 1 settled payout,');
  console.log('1 referral code (WELCOME-TANIA), 2 open moderation reports, 1 B2B org with seats.');
  console.log(
    'Reconciliation for today should be clean (every top-up has a matching paid transaction).',
  );
  console.log('See docs/DEMO_GUIDE.md for the step-by-step walkthroughs.');
  console.log('==========================================================\n');
}
