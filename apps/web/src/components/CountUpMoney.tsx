'use client';

import { useRef } from 'react';
import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { formatMoney } from '@/lib/format';
import { prefersReducedMotion } from '@/lib/motion';

/**
 * Purposeful money count-up (the wallet balance counts up on load). The visible text is owned by GSAP
 * so React never fights it over the same text node; `aria-label` carries the real value for screen
 * readers. Under prefers-reduced-motion the final value is set immediately (no tween). Same currency
 * formatting as a plain {formatMoney(...)} — purely presentational, no data change.
 */
export function CountUpMoney({
  amountMinor,
  currency,
}: {
  amountMinor: number;
  currency?: string | null;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const final = formatMoney(amountMinor, currency);

  useGSAP(
    () => {
      const el = ref.current;
      if (!el) return;
      if (prefersReducedMotion()) {
        el.textContent = final;
        return;
      }
      const counter = { v: 0 };
      el.textContent = formatMoney(0, currency);
      gsap.to(counter, {
        v: amountMinor,
        duration: 0.8,
        ease: 'power1.out',
        onUpdate: () => {
          el.textContent = formatMoney(Math.round(counter.v), currency);
        },
        onComplete: () => {
          el.textContent = final;
        },
      });
    },
    { dependencies: [amountMinor, currency] },
  );

  return <span ref={ref} aria-label={final} />;
}
