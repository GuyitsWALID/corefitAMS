# Core Fit AMS — Mobile Responsiveness Guidelines

All frontend views, components, charts, and modals in `corefitAMS/web` must follow these mobile-first guardrails so every role (trackside coaches on phones/tablets, organization admins, programme leads, and system administrators) gets a fluid, zero-overflow experience across Light, Dark, and System themes.

## 1. Supported Viewport Breakpoints

| Tier | Width | Layout Rules |
| --- | --- | --- |
| Compact phone | `320px – 430px` | Single-column KPI strip (`1 col`), icon-only workspace switcher pill, horizontal-scroll `.segmented` tabs, compact OTP slots, full-bleed sheets |
| Phone / Phablet | `431px – 639px` | Single-column KPI strip (`1 col`), stacked `.split-layout` and `.responsive-stack`, `1rem` page padding |
| Tablet | `640px – 1024px` | Two-column KPI strip (`2 cols`), sidebar defaults to collapsed (`compact`) and header adapts via `@container workspace-shell` when toggled open, stacked `.split-layout` below `920px`, slide-over nav drawer below `760px` |
| Desktop | `1025px+` | Four-column KPI strip (`4 cols`), persistent sidebar (`aside`), sticky right column in `.split-layout` |

## 2. Overflow & Safe-Area Rules

- **Zero horizontal page overflow:** `html` and `body` enforce `overflow-x: clip` (never `overflow-x: hidden`, which breaks `position: sticky`).
- **Viewport cover:** `index.html` includes `viewport-fit=cover`. Sticky headers, mobile drawers, sheets, and floating docks use `env(safe-area-inset-*)` padding.
- **Grid safety:** Always use `minmax(min(100%, <min-px>), 1fr)` in CSS Grid tracks so cards and forms never overflow narrow `320px` containers.

## 3. Touch Targets & Input Ergonomics

- **Minimum touch target:** All interactive controls (`button`, `summary`, `input`, `select`, `textarea`, `.check`, drawer links, icon close buttons) enforce `min-height: 44px` on mobile (`<= 760px`) and coarse pointers (`pointer: coarse`).
- **No iOS Safari zoom:** Inputs, selects, and textareas use `font-size: 16px` on mobile viewports.
- **No tap delay:** Interactive elements set `touch-action: manipulation`.
- **Optical typography:** Headings scale fluidly with `clamp()` (`h1`, `h2`, `h3`) so long English and Amharic titles wrap cleanly without cramping.

## 4. Reusable Responsive Patterns (`src/style.css`)

Use these built-in classes for all new pages instead of ad-hoc inline layouts:

- **`.split-layout`** — Two-column desktop layout (`1.3fr / 1fr`) with sticky secondary column above `920px`, automatically stacking to `1fr` on tablet/mobile.
- **`.form-grid` / `.org-grid`** — Auto-fitting form grid (`minmax(min(100%, 185px), 1fr)`) with `min-width: 0` on children.
- **`.responsive-stack`** — Flex row on desktop that collapses into a full-width vertical stack at `<= 640px`.
- **`.segmented`** — Spring segmented control that switches to smooth horizontal scrolling (`overflow-x: auto; scrollbar-width: none`) at `<= 640px`.
- **`.table-scroll` + `.data-table`** — Always wrap data tables in `.table-scroll` so dense columns scroll smoothly horizontally on small screens without crushing cells.
- **`.kpi-strip`** — Responsive KPI grid (`1 col` `<640px`, `2 cols` `640–1024px`, `4 cols` `>1024px`).
- **`.modal-dialog`** — Centered `<dialog>` with `width: min(calc(100vw - 2rem), 460px)`, `height: fit-content`, `max-height: calc(100dvh - 2rem)`, and internal vertical scrolling (`overflow-y: auto; overscroll-behavior: contain`).
- **`.nav-drawer`** — Slide-over `<dialog>` navigation drawer with backdrop blur, safe-area padding, and `44px+` touch targets.
- **`.actions`** — Wrapping button bar whose buttons clamp to `max-width: 100%` on mobile.

## 5. Charts & Data Visualizations

- All SVG charts must use a responsive `viewBox` with `.chart-svg` (`width: 100%; height: auto`).
- Interactive chart data points must include a generous transparent hit target (`r >= 16` in SVG units) and support tap/click toggling in addition to hover so touch users can inspect tooltips.
- Tooltips (`.chart-tooltip`) must wrap cleanly (`flex-wrap: wrap; max-width: 100%`) on narrow screens.

## 6. Verification Requirement

Before committing any frontend UI change, run:

```bash
cd corefitAMS/web
npm run build && npm test
```

`test.mjs` includes automated Playwright responsive checks across `320px`, `375px`, `430px`, `768px`, and `1280px` viewports verifying zero horizontal overflow, header fit, KPI column counts, modal/OTP sizing, and mobile touch targets.

## Full-Width Fluid Canvas & Vertical Section Stacking Philosophy
- **Use the full available workspace width:** `main` spans `width: 100%; max-width: none;` with clean edge padding (`1.75rem 2rem` desktop, `1.125rem 1rem` mobile) — never trap Dashboards, Reports, or Outlook views in a narrow centered `max-width` column with wasted side margins.
- **Stack major dashboard & report sections vertically (`.stack-col`):** Top KPI strip spans full width, followed by full-width charts, full-width action queues/lists, and full-width report panels. Never cram charts or dense report tables side-by-side in narrow half-width containers.
- **Tight pill segmented controls:** `.segmented` uses `width: fit-content; align-self: flex-start; max-width: 100%;` so tab bars hug their buttons tightly instead of stretching across the page.
