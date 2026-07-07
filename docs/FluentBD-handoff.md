# FluentBD — Design System Handoff Spec

A styling reference for **restyling your existing React components** (Next.js 16 App Router · React 19 · TypeScript · plain CSS with custom properties). It does **not** assume you adopt any markup from the design-system page — every pattern below is described in terms of the tokens in `tokens.css`, so you keep your component structure and just point styles at the variables.

- Import once, globally: `@import "./tokens.css";` at the top of your `globals.css` (in both `apps/web` and `apps/admin`).
- All visual targets reference `var(--token)` names, never raw hex/px. If a value below isn't a token, it's a one-off and is called out.
- Components flagged **[reusable]** map to your existing shared components (`StatusBadge`, `DataState`, app shells, etc.) — restyle those once and the change propagates.

---

## Foundations

### Color usage rules
- **Forest (`--color-primary`)** leads: primary buttons, active nav, hero/page-header bands, key figures.
- **Lime (`--color-secondary`)** is an accent only: brand mark, progress rings, positive micro-states. Never a large fill behind text.
- **Citron (`--color-accent`)** is reserved for *one* high-emphasis CTA per view (e.g. "Subscribe"). Text on citron is always `--color-ink`.
- **Ink (`--color-ink`)** is for full dark sections (footer/CTA). On ink, body text is `rgba(255,255,255,.66)`, headings are `--color-text-on-primary`.
- Page background is `--color-bg`; cards sit on it in `--color-surface` with `--color-border` + `--shadow-card`.
- Semantic colors always come as a **fg + `-bg` pair** (e.g. `--color-success` text on `--color-success-bg`). Never use a semantic fg as a large background.

### Typography
| Role | Family | Size | Weight | Leading | Tracking |
|---|---|---|---|---|---|
| Hero display | `--font-display` | `--text-display-xl` → clamp on mobile | `--weight-display` | `--leading-tight` | `--tracking-display` |
| Section display | `--font-display` | `--text-display` | `--weight-display` | `--leading-tight` | `--tracking-display` |
| H1 / page title | `--font-display` | `--text-h1` | `--weight-bold` | `--leading-snug` | `--tracking-tight` |
| H2 | `--font-display` | `--text-h2` | `--weight-bold` | `--leading-snug` | `--tracking-tight` |
| H3 / card title | `--font-display` | `--text-h3` | `--weight-semibold` | `--leading-snug` | `--tracking-tight` |
| Body | `--font-body` | `--text-body` | `--weight-regular` | `--leading-relaxed` | `--tracking-normal` |
| UI / label | `--font-body` | `--text-body-sm` | `--weight-semibold` | `--leading-normal` | — |
| Caption / meta | `--font-body` | `--text-caption` | `--weight-regular` | `--leading-normal` | — |
| Eyebrow / spec label | `--font-mono` | `--text-mono` | `--weight-medium` | — | `--tracking-mono`, `text-transform:uppercase` |

> Numbers that should read as "data" (prices ৳, counts, hex, IDs) use `--font-mono` or `--font-display` bold — not body weight.

### Spacing, radii, elevation
- Lay out with **flex/grid + `gap`** using the `--space-*` scale; avoid per-element margins for groups (buttons, chips, nav items).
- Card internal padding: `--space-5` (24px) desktop, `--space-4` (16px) mobile.
- Section rhythm: `--space-8` (64px) between major sections.
- Radii: inputs/small cards `--radius-md`, cards `--radius-lg`, panels `--radius-xl`, hero/feature `--radius-2xl`, all pills/buttons/badges `--radius-pill`.
- Elevation: resting cards `--shadow-card`; interactive/hovered `--shadow-raised`; floating menus/popovers `--shadow-popover`; modals `--shadow-overlay`.

---

## Components & patterns

### Buttons
- **Shape:** `--radius-pill`, `--font-body`, `--weight-semibold`, `--text-body-sm`/`--text-body`.
- **Padding:** sm `--space-2 --space-4`; md `--space-3 --space-5`; lg `--space-4 --space-6`.
- **Variants:**
  - *Primary* — bg `--color-primary`, text `--color-text-on-primary`.
  - *Accent* — bg `--color-accent`, text `--color-ink`, `--weight-bold`. One per view.
  - *Secondary/outline* — bg `--color-surface`, 1.5px border `--color-primary`, text `--color-primary`.
  - *Ghost* — transparent, text `--color-primary`.
  - *Destructive* — bg `--color-danger`, text white (used for "Delete All", "Remove").
  - *Icon button* — square→circle, `--radius-pill`, bg `--color-surface-3` (neutral) or `--color-primary`.
- **States:** hover → primary shifts to `--color-primary-strong`; accent darkens ~8%; outline/ghost gain `--color-surface-mint` bg. Focus → add `--ring-primary` (or `--ring-accent` on dark). Disabled → `opacity:.5` over a desaturated forest (`#2A3B33` on dark), `cursor:not-allowed`. Loading → swap label for a spinner glyph + keep width; disable pointer events.
- **On dark sections:** primary becomes `--color-secondary` or `--color-accent`; outline uses `rgba(255,255,255,.4)` border.

### Form fields **[reusable: form field]**
- **Input/select/textarea:** bg `--color-surface`, 1px `--color-border`, `--radius-md`, padding `--space-3 --space-4`, text `--text-body`, `--font-body`.
- **Label:** `--text-body-sm`, `--weight-semibold`, `--color-text`, `--space-2` below. Required marker: `*` in `--color-danger`.
- **Placeholder:** `--color-text-faint`.
- **States:**
  - *Focus* → border `--color-primary` + `--ring-primary`.
  - *Error* → border `--color-danger`, bg `#FFF8F8` (tint of danger), helper text `--text-caption` `--color-danger` below.
  - *Disabled* → bg `--color-surface-2`, text `--color-text-faint`.
- **Search field:** pill (`--radius-pill`), bg `--color-surface-2`, leading search glyph in `--color-text-faint`; on focus bg → `--color-surface`.
- **Checkbox:** 18–20px, `--radius-sm`; checked = `--color-primary` fill + white tick; unchecked = 1.5px `--color-border` on `--color-surface`.
- **Toggle:** track `--color-secondary` when on, knob white; off track `--color-surface-3`.
- **Segmented control / pill tabs:** track `--color-surface-3` in a `--radius-pill` wrapper; active segment `--color-primary` + white text; inactive `--color-text-muted`. Use for Upcoming/Completed/Cancelled and Settings tabs. Mobile: allow horizontal scroll, don't wrap.

### Badges, tags, status **[reusable: StatusBadge]**
- **Pill:** `--radius-pill`, `--text-caption`, `--weight-bold`, padding `--space-1 --space-3`.
- **Status pairs:** Accepted/Paid → `--color-success` on `--color-success-bg`; Pending → `--color-warning` on `--color-warning-bg`; Cancelled/Failed → `--color-danger` on `--color-danger-bg`.
- **Session mode:** Video → `--color-video` on `--color-video-bg`; Audio → `--color-audio` on `--color-audio-bg` (with a leading glyph/icon).
- **Category tag:** neutral — `--color-surface-3` bg, 1px `--color-border`, `--color-text-body`, `--radius-sm`, `--weight-semibold`.
- **Counter badge:** `--color-danger` bg, white, `--radius-pill`, min 20px (e.g. unread "03").
- **Rating chip:** star glyph in `--color-star` + value in `--weight-bold`.
- → Map your `StatusBadge` `variant` prop to the pairs above; everything else is data.

### Avatars
- Circular; initials on a brand fill (`--color-primary`, `--color-secondary`, `--color-video`, `--color-audio`, etc. cycled by hash). Text white, `--weight-bold`.
- Sizes: 24 / 38 / 52 / 64 / 72–96px.
- **Progress ring:** wrap avatar in `conic-gradient(var(--color-secondary) <pct>, var(--color-border) 0)` with a `--color-surface` inner border to show lesson completion.
- **Stack:** overlap with `margin-left:-12px` + 2px `--color-surface` border; overflow chip `+N` on `--color-surface-3`.

### Cards **[reusable: card]**
- Base: `--color-surface`, 1px `--color-border`, `--radius-lg`/`--radius-xl`, `--shadow-card`. Hover (if interactive) → `--shadow-raised` + `translateY(-3px)`.
- **Stat card:** label `--text-body-sm` `--color-text-muted`; value `--font-display` `--weight-bold` `--text-h2`; trailing 46px circular icon well in a soft semantic tint.
- **Session-request card:** avatar + name/email header, datetime row in `--color-text-muted`, `--color-divider` separator, footer = session-mode badge + accept/decline icon buttons.
- **Tutor result card:** image (16:9) with favourite heart top-right; body = name (`--font-display` bold), specialty (`--color-text-muted`), location + rating row, divider, then price (`৳`, `--font-display` bold) + action icon buttons.
- **Blog card:** cover (16:9) with date badge (`--color-ink` bg, white) overlaid top-right; title `--font-display` `--weight-semibold`; footer = author avatar+name + read-time meta.
- **Favourite card:** location + rating top row, filled heart (`--color-danger`) top-right, centered avatar/name/specialty, price, full-width "Book Session" button (mint → forest on hover).

### Data table **[reusable: table]**
- Wrapper: `--color-surface`, `--radius-xl`, `--shadow-card`, clipped corners.
- Header row: `--color-surface-2` bg, `--text-caption` `--weight-bold` `--color-text-body`, bottom `--color-divider`.
- Body rows: `--space-4 --space-5` padding, `--color-divider` between rows, cell text `--text-body-sm`.
- Identity cell = avatar + name(`--weight-bold`)/email(`--color-text-muted`) stack. Status/mode cells use the badge pairs above.
- **Mobile:** below `--bp-md`, collapse to stacked cards (label/value pairs) rather than horizontal scroll where possible.

### Empty / loading / error states **[reusable: DataState]**
- Centered block, `--space-7` vertical padding, `--color-text-muted` copy, optional `--color-primary` action button.
- *Loading* → skeleton blocks in `--color-surface-3` with a subtle shimmer, or a spinner glyph in `--color-primary`. Preserve final layout height to avoid shift.
- *Empty* → short `--font-display` `--text-h3` headline + muted line + primary CTA.
- *Error* → `--color-danger` accent on the icon/headline; retry button is *outline*, not destructive.
- → This is exactly your `DataState` component — wire its three modes to the above.

### Navigation & shell **[reusable: app shell]**
- **Top bar:** `--color-surface`, bottom `--color-border`, sticky (`--z-sticky`). Wordmark left, nav center (`--text-body-sm` `--weight-medium`, active = `--color-primary` `--weight-bold`), utilities right (theme/notify icon wells `--color-surface-3`, avatar).
- **Sidebar (dashboard):** `--color-surface` panel, grouped with mono uppercase section labels (`--font-mono`, `--color-text-faint`). Item = pill row; active = `--color-primary` bg + white; idle = `--color-text-body` with faint icon. Trailing counter badge supported.
- **Page-header band:** full-bleed `--color-primary`, centered `--font-display` title + breadcrumb (home glyph · crumbs in `rgba(255,255,255,.85)`). Optional faint radial lime glow on the right.
- **Breadcrumb:** crumbs separated by `·`, current crumb brighter.
- **Pagination:** circular 38px controls; current page `--color-primary` bg/white; others `--color-surface` + `--color-border`; supports `‹ « 1 2 3 … 10 » ›`.
- **Dark footer/CTA:** `--color-ink` section; columns of links in `rgba(255,255,255,.66)`; newsletter input dark with `--color-accent` subscribe button; oversized outlined display line via `color:transparent; -webkit-text-stroke:1px rgba(255,255,255,.22)`.

### Auth (split screen)
- Two-column: left = brand stage on a gradient (`--color-surface-mint` → lime → sky; one-off gradient, not a token), with a glass card (`rgba(255,255,255,.22)` + `backdrop-filter:blur(6px)`) and tilted "polaroid" tutor cards. Right = `--color-surface` form panel, centered, max ~440px.
- Social buttons: 50px circular, `--color-surface-2`, 1px `--color-border`.
- Primary action is full-width pill `--color-primary`.
- **Mobile:** stack to one column; hide/great-reduce the brand stage, lead with the form.

### Charts / data-viz
- Bar chart: bars `--color-chart-bar`, the highlighted bar `--color-primary`; axis labels `--text-mono`-ish `--color-text-faint`; baseline `--color-divider`.
- Progress/breakdown bars: track `--color-surface-3`, fill by series (`--color-primary`, `--color-secondary`, `--color-chart-bar`, `--color-accent`), `--radius-pill`.
- Render real charts with your charting lib themed to these tokens; the design-system bars are CSS mocks.

### Invoice / document
- White document on `--color-bg`, `--radius-xl`, `--shadow-card`, generous `--space-7` padding, max ~760px centered.
- Meta strip on `--color-surface-2`, billed-from/to in bordered sub-cards, line-item mini-table, totals box with the grand-total row on `--color-surface-mint` in `--color-primary`.
- Currency is BDT (`৳`); payment methods are bKash/Nagad/Card (local-first).

### Scheduler (availability)
- Day selector = pill chips (active `--color-primary`/white, idle `--color-surface-3`).
- Slot chips = `--color-surface-3`, 1px `--color-border`, `--radius-sm`, with a `✕` remove affordance in `--color-text-faint`.
- Action buttons: Add (primary), Edit (ink), Delete All (destructive).

### Map view
- Two-pane: results grid + a sticky map panel (`--radius-xl`, `--color-border`). Map type toggle = mini segmented control. Pins = circular `--color-primary` (cluster `--color-secondary`) with `--shadow-popover`. Info popup = `--color-surface` card with `--shadow-popover`, mirroring the tutor-card footer (price + actions).
- **Mobile:** collapse map to a toggle/sheet above the list; don't show both side-by-side below `--bp-lg`.

---

## Fonts & performance

The system depends on three webfonts. **Flag:** any heading, eyebrow, price, or spec label will fall back to system sans until these load — acceptable with `font-display:swap`, but subset aggressively given your mobile-first, low-data users.

**Weights actually used (load only these):**
- Sora — 600, 700, 800
- Hanken Grotesk — 400, 500, 600, 700
- JetBrains Mono — 400, 700

**Recommended: self-host woff2** (best for low-data + no third-party round-trip). With Next 16, prefer `next/font/local` (or `next/font/google`) so fonts are self-hosted, preloaded, and assigned to the CSS variables:

```ts
// app/fonts.ts
import { Sora, Hanken_Grotesk, JetBrains_Mono } from "next/font/google";

export const sora = Sora({ subsets: ["latin"], weight: ["600","700","800"], variable: "--font-display-loaded", display: "swap" });
export const hanken = Hanken_Grotesk({ subsets: ["latin"], weight: ["400","500","600","700"], variable: "--font-body-loaded", display: "swap" });
export const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400","700"], variable: "--font-mono-loaded", display: "swap" });
```

Then add the three `*.variable` class names to `<body>` and either point the token families at the generated variables, or keep `tokens.css` as-is (the family stacks already name `"Sora"`, `"Hanken Grotesk"`, `"JetBrains Mono"` first and fall back gracefully).

**If you must use the CDN** (simplest, but a blocking third-party request), the single import is in the header comment of `tokens.css`.

Performance notes:
- Subset to `latin` (add `bengali` only if you render Bengali UI in these families — otherwise serve Bengali via a separate, lighter face).
- Preload only the **display** weight used above the fold; let body/mono swap.
- Don't load Sora 400/500 — the system never uses them.

---

## Dark mode (optional, future)
The tokens are structured so a `:root[data-theme="dark"]` block can override `--color-bg`, `--color-surface*`, `--color-text*`, and `--color-border*` only — brand/semantic hues stay constant. The reference UI also exposes a theme toggle in the top bar if you wire one up.
