import { NextResponse } from 'next/server';
import { apiBaseUrl } from '@/lib/env';

/**
 * DEV-ONLY convenience: complete a pending top-up/purchase the way the gateway would. The API's
 * `/dev/payments/*` controller is intentionally NOT in the typed OpenAPI contract (§9), so this BFF
 * route drives it server-side: it asks the API to mint a signed mock settlement event, then delivers
 * that exact signed body to the mock payments webhook (which credits the wallet / issues the
 * entitlement). Returns 404 in production so it can never run against a real gateway.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const body = (await request.json().catch(() => null)) as {
    paymentTransactionId?: string;
    amountMinor?: number;
    currency?: string;
  } | null;
  if (!body?.paymentTransactionId || !body.amountMinor || !body.currency) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }

  const base = apiBaseUrl();
  const origin = new URL(base).origin;

  // 1. Ask the API to produce a signed mock settlement event.
  const simRes = await fetch(`${base}/dev/payments/simulate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      reference: body.paymentTransactionId,
      amountMinor: body.amountMinor,
      currency: body.currency,
      outcome: 'paid',
    }),
  });
  if (!simRes.ok) {
    return NextResponse.json({ error: 'simulate_failed' }, { status: 502 });
  }
  const sim = (await simRes.json()) as {
    data: { signatureHeader: string; signature: string; rawBody: string; deliverTo: string };
  };

  // 2. Deliver the signed event to the mock webhook (verified on the raw bytes — send rawBody as-is).
  const hookRes = await fetch(`${origin}${sim.data.deliverTo}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [sim.data.signatureHeader]: sim.data.signature },
    body: sim.data.rawBody,
  });
  if (!hookRes.ok) {
    return NextResponse.json({ error: 'webhook_failed' }, { status: 502 });
  }

  return NextResponse.json({ ok: true });
}
