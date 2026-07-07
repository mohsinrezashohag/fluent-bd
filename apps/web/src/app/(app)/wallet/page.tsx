'use client';

import { useCallback, useEffect, useState } from 'react';
import { CountUpMoney } from '@/components/CountUpMoney';
import { DataState } from '@/components/DataState';
import { StatusBadge } from '@/components/StatusBadge';
import { apiClient } from '@/lib/api';
import { toCursorPage } from '@/lib/cursor';
import { formatDate, formatMoney } from '@/lib/format';
import { useCursorList } from '@/lib/use-cursor-list';
import type { Entitlement, LedgerEntry, Product, Receipt, WalletBalances } from '@/lib/web-views';

/** Wallet — balances, top-up / buy a pack, owned entitlements, ledger activity, and receipts. */
export default function WalletPage() {
  const [balances, setBalances] = useState<WalletBalances | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [entitlements, setEntitlements] = useState<Entitlement[]>([]);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [version, setVersion] = useState(0); // bump to reload balances/entitlements/ledger/receipts

  const loadAccount = useCallback(async () => {
    const [w, e] = await Promise.all([
      apiClient().GET('/wallet'),
      apiClient().GET('/me/entitlements', { params: { query: { status: 'active' } } }),
    ]);
    if (w.data) setBalances(w.data.data);
    if (e.data) setEntitlements(e.data.data);
  }, []);
  useEffect(() => {
    void loadAccount();
  }, [loadAccount, version]);

  useEffect(() => {
    void apiClient()
      .GET('/products')
      .then((r) => {
        if (r.data) setProducts(r.data.data);
      });
  }, []);

  const ledgerFetcher = useCallback(
    (cursor: string | null) =>
      apiClient()
        .GET('/wallet/ledger', { params: { query: { cursor: cursor || undefined } } })
        .then((r) => toCursorPage<LedgerEntry>(r)),
    [version],
  );
  const ledger = useCursorList(ledgerFetcher, [version]);

  const receiptsFetcher = useCallback(
    (cursor: string | null) =>
      apiClient()
        .GET('/me/receipts', { params: { query: { cursor: cursor || undefined } } })
        .then((r) => toCursorPage<Receipt>(r)),
    [version],
  );
  const receipts = useCursorList(receiptsFetcher, [version]);

  async function buy(product: Product) {
    if (busyProductId) return;
    setBusyProductId(product.id);
    setNotice(null);
    const key = crypto.randomUUID();
    const initiate =
      product.type === 'payg'
        ? await apiClient().POST('/payments/topup', {
            params: { header: { 'idempotency-key': key } },
            body: { productId: product.id },
          })
        : await apiClient().POST('/purchases', {
            params: { header: { 'idempotency-key': key } },
            body: { productId: product.id },
          });
    if (initiate.error || !initiate.data) {
      setBusyProductId(null);
      setNotice('Could not start the payment.');
      return;
    }
    // Dev: complete the mock payment so the wallet credits / the entitlement is issued.
    const done = await fetch('/api/dev/complete-payment', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        paymentTransactionId: initiate.data.data.paymentTransactionId,
        amountMinor: product.priceMinor,
        currency: product.currency,
      }),
    });
    setBusyProductId(null);
    if (!done.ok) {
      setNotice('Payment initiated, but the dev completion failed.');
      return;
    }
    setNotice(product.type === 'payg' ? 'Wallet topped up.' : 'Purchase complete.');
    setVersion((v) => v + 1);
  }

  return (
    <div>
      <h1 className="page-title">Wallet</h1>

      <div className="stat-grid">
        {(balances?.wallets ?? []).map((w) => (
          <div className="stat" key={w.id}>
            <div className="stat-label">{w.currency} balance</div>
            <div className="stat-value num">
              <CountUpMoney amountMinor={w.balanceMinor} currency={w.currency} />
            </div>
          </div>
        ))}
        {balances && balances.wallets.length === 0 && (
          <p className="muted">No wallet yet — top up to create one.</p>
        )}
      </div>

      {notice && (
        <p className="muted" style={{ marginTop: 8 }}>
          {notice}
        </p>
      )}

      <h2 className="section-title">Top up &amp; packs</h2>
      <div className="list">
        {products.map((p) => (
          <div className="card" key={p.id}>
            <div className="between">
              <div>
                <strong>{labelForProduct(p)}</strong>
                <div className="muted">
                  {formatMoney(p.priceMinor, p.currency)}
                  {p.minutes ? ` · ${p.minutes} min` : ''}
                  {p.period ? ` · ${p.period}` : ''}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busyProductId !== null}
                onClick={() => void buy(p)}
              >
                {busyProductId === p.id ? '…' : p.type === 'payg' ? 'Top up' : 'Buy'}
              </button>
            </div>
          </div>
        ))}
        {products.length === 0 && <p className="muted">No products available.</p>}
      </div>

      <h2 className="section-title">Your packs &amp; passes</h2>
      {entitlements.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <div className="list">
          {entitlements.map((e) => (
            <div className="card" key={e.id}>
              <div className="between">
                <strong>{e.kind}</strong>
                <StatusBadge status={e.status} />
              </div>
              <div className="muted">
                {e.remainingUnits != null
                  ? `${e.remainingUnits} lessons left`
                  : 'Unlimited within period'}
                {e.expiresAt ? ` · expires ${formatDate(e.expiresAt)}` : ''}
              </div>
            </div>
          ))}
        </div>
      )}

      <h2 className="section-title">Recent activity</h2>
      <DataState
        loading={ledger.loading}
        error={ledger.error}
        empty={ledger.items.length === 0}
        emptyLabel="No ledger activity yet."
      >
        <div className="list">
          {ledger.items.map((l) => (
            <div className="card" key={l.id}>
              <div className="between">
                <span>{l.entryType}</span>
                <span className="num">
                  {l.direction === 'credit' ? '+' : '−'}
                  {formatMoney(l.amountMinor, l.currency)}
                </span>
              </div>
              <div className="muted">{formatDate(l.createdAt)}</div>
            </div>
          ))}
        </div>
        {ledger.hasMore && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ marginTop: 12 }}
            disabled={ledger.loading}
            onClick={ledger.loadMore}
          >
            {ledger.loading ? 'Loading…' : 'Load more'}
          </button>
        )}
      </DataState>

      <h2 className="section-title">Receipts</h2>
      <DataState
        loading={receipts.loading}
        error={receipts.error}
        empty={receipts.items.length === 0}
        emptyLabel="No receipts yet."
      >
        <div className="list">
          {receipts.items.map((r) => (
            <div className="card" key={r.id}>
              <div className="between">
                <span className="mono">{r.number}</span>
                <StatusBadge status={r.status} />
              </div>
              <div className="between">
                <span className="num">{formatMoney(r.totalMinor, r.currency)}</span>
                <span className="muted">{formatDate(r.createdAt)}</span>
              </div>
            </div>
          ))}
        </div>
        {receipts.hasMore && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ marginTop: 12 }}
            disabled={receipts.loading}
            onClick={receipts.loadMore}
          >
            {receipts.loading ? 'Loading…' : 'Load more'}
          </button>
        )}
      </DataState>
    </div>
  );
}

function labelForProduct(p: Product): string {
  if (p.type === 'payg') return 'Wallet top-up';
  if (p.type === 'pass') return 'Unlimited pass';
  return 'Lesson bundle';
}
