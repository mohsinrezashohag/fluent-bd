'use client';

/**
 * THROWAWAY shadcn/ui ↔ FluentBD token proof page (not linked from the app; safe to delete).
 * Purpose: prove the shadcn primitives render in the FluentBD forest palette / radii / fonts —
 * NOT default shadcn slate. This is a foundation demo only; real screens are migrated later.
 *
 * Public route, outside any (app)/(tutor) group → no AppShell, no auth gate, no no-flash interaction.
 */

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

export default function UiDemoPage() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8 p-6">
      <header className="flex flex-col gap-1">
        <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
          foundation demo
        </p>
        <h1
          className="text-2xl font-bold text-foreground"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          shadcn/ui · FluentBD tokens
        </h1>
        <p className="text-sm text-muted-foreground">
          Every primitive below is unmodified shadcn, themed entirely through the FluentBD design
          tokens — forest primary, mint hovers, FluentBD radii, Hanken/Sora fonts. No slate.
        </p>
      </header>

      {/* Buttons */}
      <section className="flex flex-wrap items-center gap-3">
        <Button>Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="outline">Outline</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="destructive">Destructive</Button>
        <Button disabled>Disabled</Button>
      </section>

      {/* Card with form primitives, badges, select, tabs */}
      <Card>
        <CardHeader>
          <CardTitle>Tutor application</CardTitle>
          <CardDescription>
            shadcn Card / Input / Select / Badge / Tabs on FluentBD tokens.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <Badge>Verified</Badge>
            <Badge variant="secondary">Pending</Badge>
            <Badge variant="destructive">Suspended</Badge>
            <Badge variant="outline">General</Badge>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="headline" className="text-sm font-semibold text-foreground">
              Headline
            </label>
            <Input id="headline" placeholder="IELTS speaking coach, Band 8" />
          </div>

          <div className="flex flex-col gap-2">
            <label className="text-sm font-semibold text-foreground">Track</label>
            <Select>
              <SelectTrigger className="w-60">
                <SelectValue placeholder="Pick a track" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ielts">IELTS</SelectItem>
                <SelectItem value="general">General</SelectItem>
                <SelectItem value="job">Job interview</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <Tabs defaultValue="overview">
            <TabsList>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="reviews">Reviews</TabsTrigger>
            </TabsList>
            <TabsContent value="overview" className="pt-2 text-sm text-muted-foreground">
              Active segment uses the forest primary; the track is FluentBD surface-3.
            </TabsContent>
            <TabsContent value="reviews" className="pt-2 text-sm text-muted-foreground">
              Nothing to show yet.
            </TabsContent>
          </Tabs>
        </CardContent>
        <CardFooter className="justify-end gap-2">
          <Dialog>
            <DialogTrigger asChild>
              <Button>Open dialog</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Submit for vetting?</DialogTitle>
                <DialogDescription>
                  This shadcn Dialog uses the FluentBD surface, border, radius, and overlay tokens.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="outline">Cancel</Button>
                </DialogClose>
                <DialogClose asChild>
                  <Button>Confirm</Button>
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </CardFooter>
      </Card>
    </div>
  );
}
