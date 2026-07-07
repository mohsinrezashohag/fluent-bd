'use client';

import { useRef, type RefObject } from 'react';
import { useGSAP } from '@gsap/react';
import gsap from 'gsap';

/**
 * Motion is purposeful and opt-out-aware. Every animation in the app gates on this: when the user has
 * asked their OS to reduce motion, we render the final state with no tweening. Kept intentionally small
 * and transform/opacity-only so it stays cheap on low-end Android.
 */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * List-entrance motion: stagger the direct children of `.list` in once — the first time `ready`
 * becomes true. No-op under prefers-reduced-motion. Later appends (load-more) and filter reloads do
 * NOT re-animate (this is an entrance, not decoration). useGSAP reverts/cleans up on unmount.
 */
export function useListEntrance(scope: RefObject<HTMLElement | null>, ready: boolean): void {
  const done = useRef(false);
  useGSAP(
    () => {
      if (!ready || done.current || prefersReducedMotion()) return;
      done.current = true;
      gsap.from('.list > *', {
        opacity: 0,
        y: 10,
        duration: 0.4,
        stagger: 0.05,
        ease: 'power1.out',
        overwrite: true,
      });
    },
    { scope, dependencies: [ready] },
  );
}
