import { type ReactNode } from 'react';
import type { Metadata } from 'next';
import { AuthProvider } from '@/lib/auth-context';
import { hanken, mono, sora } from './fonts';
import './globals.css';

export const metadata: Metadata = {
  title: 'FluentBD Admin',
  description: 'FluentBD back-office (staff only).',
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
