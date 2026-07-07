import { type ReactNode } from 'react';
import type { Metadata, Viewport } from 'next';
import { AuthProvider } from '@/lib/auth-context';
import { hanken, mono, sora } from './fonts';
import './globals.css';

export const metadata: Metadata = {
  title: 'FluentBD',
  description: 'Practice English conversation with on-demand tutors.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#F1F4F2',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sora.variable} ${hanken.variable} ${mono.variable}`}>
      <body>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
