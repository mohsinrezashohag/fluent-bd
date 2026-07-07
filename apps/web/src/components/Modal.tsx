'use client';

import { type ReactNode } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

/**
 * Modal dialog used by the action forms. Backed by the shadcn/ui Dialog (Radix) for a proper focus
 * trap, escape-to-close, scroll lock and ARIA, while keeping the exact same `{ title, onClose,
 * children }` API — every caller is unchanged. As before, callers mount this only while it should be
 * open; any close affordance (overlay click, Escape, or the close button) calls `onClose`.
 */
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {/* content IS the description here; opt out of the aria-describedby warning rather than invent one */}
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
