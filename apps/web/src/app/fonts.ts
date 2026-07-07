import { Sora, Hanken_Grotesk, JetBrains_Mono } from 'next/font/google';

/**
 * Self-hosted design-system webfonts (FluentBD handoff §"Fonts & performance"). Only the weights the
 * system actually uses are loaded, subset to latin, with `display: swap` for a low-data, mobile-first
 * audience. The display face is preloaded (above-the-fold headings/wordmark); body + mono swap in.
 * Each font exposes a CSS variable that `globals.css` points the `--font-*` tokens at.
 */
export const sora = Sora({
  subsets: ['latin'],
  weight: ['600', '700', '800'],
  variable: '--font-display-loaded',
  display: 'swap',
  preload: true,
});

export const hanken = Hanken_Grotesk({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-body-loaded',
  display: 'swap',
  preload: false,
});

export const mono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '700'],
  variable: '--font-mono-loaded',
  display: 'swap',
  preload: false,
});
