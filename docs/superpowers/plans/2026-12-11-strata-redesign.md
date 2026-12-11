# Strata-style redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every Antara page the approved Strata-inspired look (dark landing, light app, Poppins 300, warm palette, flat rounded surfaces, calm motion) without changing any behavior.

**Architecture:** Three layers. (1) A theme remap in `tailwind.config.js` + `globals.css` so the ~1,500 existing `zinc`/`teal`/`amber`/`emerald`/`rose`/`red` utility uses, radii and shadows adopt the new palette at once. (2) A mechanical sweep that removes the AI tells the theme can't (heavy weights, uppercase tracked labels, Sparkles, pulses, glass). (3) Hand-built surfaces where the look is the point: landing, dashboard shell, overview, experiment report, demo, login, storefront home and product card. A guard test keeps the tells from coming back.

**Tech Stack:** Next 14 app router, Tailwind 3, framer-motion, recharts, lucide-react, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-strata-redesign-design.md` (approved mockup: `private/mockups/antara-mockup.html`, local only)

## Global Constraints

- No change to logic, data, APIs, agents, stats, payments, auth; only markup, styling, page copy and presentational components.
- No new dependencies; Poppins via `next/font/google` (weights 300 and 400), JetBrains Mono kept for figures.
- Palette: ink `#131311`, ink-2 `#2b2b27`, paper `#ffffff`, stone `#f2f1ec`, cream `#f1f0ec`, honey `#f4cb8d`, forest `#1d3a2c`, clay `#c58a79`, rust `#8e4f42`, blush `#ead9ce`, sand `#e0cfa5`.
- Honey is never text on white; text on honey is ink. Meaning never by color alone.
- Radii: cards 18/24, buttons and inputs 12, pills full. No box shadows. Hairlines at ink 8%.
- Type weights 300/400 only; sentence case; no wide tracking on small text; no italics for emphasis.
- Copy: no exclamation marks, no "AI-powered", no hype words (presentation test already bans them in docs).
- Every animation has a reduced-motion version; no pulsing.
- Dashboard pages keep `px-4 sm:px-6 lg:px-8 py-6 max-w-…` on their root (page-container test).
- `npm run type-check`, `npm test`, `npm run build` pass at the end of every task.

## Review Focus

- Text contrast after the remap: grey-400/500 text on stone must stay readable (≥4.5:1 for body) — remapped `zinc-400` text is used for captions; Task 1's test pins the ramp values.
- Pages that used `teal` as a button fill must keep white text readable on the remapped accent (forest) — check in Task 7's browser pass.
- Reduced motion: hero ribbons draw one static frame, agents slider becomes plain scroll-to-card, reveal shows all words.
- Narrow screens (375px): agents slider becomes a grid, dashboard sidebar becomes the existing mobile nav row, nothing overflows sideways.
- Charts after the remap: recharts colors are hex props, not classes, so they must be changed in the chart components themselves (Task 5).

---

### Task 1: Theme, fonts and the guard test

**Files:**
- Modify: `tailwind.config.js`, `src/app/globals.css`, `src/app/layout.tsx`, `src/app/performance.test.ts:14-19`
- Create: `src/app/design-system.test.ts`

**Interfaces:**
- Produces: Tailwind colors `ink`, `ink-2`, `paper`, `stone`, `cream`, `honey`, `forest`, `clay`, `rust`, `blush`, `sand`; remapped scales `zinc` (warm neutral ramp: 50 `#f7f6f2`, 100 `#f2f1ec`, 200 `#e6e4dc`, 300 `#d3d0c6`, 400 `#a9a8a2`, 500 `#7a7973`, 600 `#5c5b56`, 700 `#3d3c38`, 800 `#2b2b27`, 900 `#131311`, 950 `#0b0b0a`), `teal` → forest ramp (50 `#eef2ef` … 600 `#2a4d3b`, 700 `#1d3a2c`, 800 `#16302a`), `amber` → honey/sand ramp, `emerald` → forest ramp, `rose`/`red` → clay/rust ramp; `font-sans` = Poppins var; fontWeight `medium|semibold|bold|extrabold|black` all → 400; `boxShadow` keys (`subtle`, `xs`, `sm`, `md`, `lg`, `xl`, `2xl`, `float`, `card`) → `none`; borderRadius `xl` 12px, `2xl` 18px, `3xl` 24px. CSS classes `.reveal`/`.rise` (16px rise, `cubic-bezier(.22,1,.36,1)`, 0.9s) and retuned `.page-enter`.

- [ ] **Step 1: Write `src/app/design-system.test.ts`** — reads every `.tsx` under `src/app` and `src/components` and asserts none match: `/from 'lucide-react'[^;]*Sparkles|<Sparkles/`, `/\bfont-(black|extrabold)\b/`, `/\buppercase\b[^"]*\btracking-(wider|widest)\b|\btracking-(wider|widest)\b[^"]*\buppercase\b/`, `/animate-(pulse|soft-pulse|ping)/`, `/backdrop-blur|glass-panel/`; asserts `layout.tsx` matches `/Poppins\(\{[^}]*weight: \['300', '400'\]/` and does not match `/Plus_Jakarta_Sans|Newsreader/`; asserts `tailwind.config.js` contains `'#131311'` and `'#f4cb8d'`.
- [ ] **Step 2: Run** `npx vitest run src/app/design-system.test.ts` — expected FAIL (Sparkles, font-black, Newsreader present).
- [ ] **Step 3: Implement the theme** in the three files with the values above; `layout.tsx` loads `Poppins({ subsets: ['latin'], weight: ['300', '400'], variable: '--font-sans', display: 'swap' })` and `JetBrains_Mono`, body `bg-paper text-ink font-light`, metadata title "Antara: find out if your AI actually sells", description one plain sentence. In `performance.test.ts` replace the Newsreader assertion with `expect(read('src/app/layout.tsx')).toMatch(/Poppins\(\{[^}]*display: 'swap'/)`. Remove `.glass-panel`, `soft-pulse`, `.bg-sand-pattern`, `.font-editorial` from `globals.css`.
- [ ] **Step 4: Run** `npx vitest run src/app/design-system.test.ts src/app/performance.test.ts` — the layout/theme assertions pass; the tell assertions still fail until Task 2 (expected).
- [ ] **Step 5: Commit** `feat(design): Poppins and the warm palette as the theme`

### Task 2: Sweep the AI tells

**Files:** Modify every `.tsx` under `src/app` and `src/components` that the guard test flags.

- [ ] **Step 1: Mechanical pass** (one script in the scratchpad, not committed): drop `font-black`/`font-extrabold` (replace with nothing; theme maps weights), drop `uppercase` + `tracking-wider|widest` pairs, drop `animate-pulse|animate-soft-pulse|animate-ping`, drop `backdrop-blur*`/`glass-panel`, replace `bg-[#faf9f6]` → `bg-paper`, `text-[#111318]` → `text-ink`.
- [ ] **Step 2: Hand pass on Sparkles**: remove the icon where it decorates a heading or badge; where it marks "AI did this", use `Bot` or nothing; remove pill badges above headings.
- [ ] **Step 3: Copy pass on visible strings**: sentence case, no exclamation marks, no "AI-powered" / "autonomous growth engine"; "ANTARA" → "Antara" in text.
- [ ] **Step 4: Run** `npx vitest run` and `npm run type-check` — all pass, including `design-system.test.ts`.
- [ ] **Step 5: Commit** `refactor(design): remove heavy weights, tracked caps, sparkles and pulses`

### Task 3: Shared UI pieces

**Files:**
- Create: `src/components/ui/Button.tsx`, `src/components/ui/Card.tsx`, `src/components/ui/PageHeader.tsx`, `src/components/ui/Metric.tsx`, `src/components/ui/Status.tsx`, `src/components/ui/Segmented.tsx`, `src/components/ui/Reveal.tsx`, `src/lib/intervalGeometry.ts`, `src/lib/intervalGeometry.test.ts`
- Modify: `src/components/common/Logo.tsx`, `PageSkeleton.tsx`, `LoadError.tsx`, `SourceBadge.tsx`

**Interfaces:**
- Produces:
  - `Button({ variant: 'cream'|'ink'|'line'|'ghost', size?: 'md'|'lg', href?, ...buttonProps })` (Link when `href`).
  - `Card({ tone?: 'stone'|'paper'|'dark', className?, children })`.
  - `PageHeader({ title: string, description?: string, actions?: ReactNode })`.
  - `Metric({ label: string, value: string, note?: ReactNode })`.
  - `Status({ tone: 'good'|'warn'|'bad'|'idle', children })` — dot + text.
  - `Segmented<T extends string>({ options: {value:T,label:string}[], value: T, onChange(v:T) })` — sliding knob.
  - `Reveal({ children, delay?: number, as?: keyof JSX.IntrinsicElements })` — fade + 16px rise once in view, framer-motion `whileInView`, `viewport={{ once: true }}`.
  - `intervalGeometry({ lo: number, hi: number, est: number }, pad = 0.15): { zero: number, left: number, width: number, dot: number, clearsZero: boolean }` — percentages 0–100 on a symmetric axis that always includes 0.
  - `Logo({ tone?: 'light'|'dark', size?: 'sm'|'md' })` — wordmark "antara" only, Poppins 400, tracking -0.04em.
- [ ] **Step 1: Write `intervalGeometry.test.ts`**: `{lo:0.4,hi:3.8,est:2.1}` → `clearsZero === true`, `left > zero`, `dot` between `left` and `left+width`; `{lo:-61,hi:229,est:84}` → `clearsZero === false`, `zero` between `left` and `left+width`; `{lo:-5,hi:-1,est:-3}` → `clearsZero === true`, `left+width < zero`; all outputs within [0,100]; `{lo:0,hi:0,est:0}` returns finite numbers.
- [ ] **Step 2: Run** `npx vitest run src/lib/intervalGeometry.test.ts` — FAIL (module missing).
- [ ] **Step 3: Implement** `intervalGeometry` (axis half-width = max(|lo|,|hi|,tiny)·(1+pad), zero at 50) and the components.
- [ ] **Step 4: Run** `npx vitest run` and `npm run type-check` — PASS.
- [ ] **Step 5: Commit** `feat(ui): shared buttons, cards, metrics, status, segmented, reveal`

### Task 4: Landing page

**Files:**
- Create: `src/components/landing/HeroRibbons.tsx`, `src/components/landing/Contours.tsx`, `src/components/landing/Statement.tsx`, `src/components/landing/AgentsSlider.tsx`, `src/components/landing/ReportPreview.tsx`, `src/components/landing/LandingNav.tsx`
- Modify: `src/app/page.tsx` (replace), `src/components/layout/Navbar.tsx` (restyle for light pages)

**Interfaces:**
- Consumes: `Button`, `Logo`, `intervalGeometry` (Task 3).
- Produces: `AgentsSlider({ agents: {name,job,meta,bg,fg,art: ReactNode}[] })`.
- [ ] **Step 1: Port the approved mockup** section by section (nav, hero, about, agents, the report, built by, footer) into these client components; the ribbon and contour drawing logic moves from the mockup's script into `HeroRibbons`/`Contours` (`'use client'`, `useEffect` + rAF, paused by IntersectionObserver, static under `useReducedMotion()`); `HeroRibbons` and `AgentsSlider` loaded with `next/dynamic` `{ ssr: false }` so they don't block first paint. `ReportPreview` is static sample figures labelled as simulated, drawn with `intervalGeometry`. Links: demo `/demo`, dashboard `/dashboard`, shop `/shop`, GitHub `https://github.com/fwnishaant/Antara`, architecture `https://github.com/fwnishaant/Antara/blob/main/docs/ARCHITECTURE.md`.
- [ ] **Step 2: Run** `npm run type-check`, `npx vitest run`, `npm run build` — PASS.
- [ ] **Step 3: Browser check** `npm run dev`, `/` at 1440 and 375: hero ribbons animate, slider pins and glides, report rows animate in, no sideways scroll.
- [ ] **Step 4: Commit** `feat(landing): Strata-style landing with ribbons, agents slider and report preview`

### Task 5: Dashboard shell, overview, experiment report, charts

**Files:** Modify `src/components/layout/Sidebar.tsx`, `DashboardSessionBar.tsx`, `src/app/dashboard/page.tsx`, `src/app/dashboard/experiment/page.tsx`, `src/components/charts/*.tsx`, `src/app/dashboard/loading.tsx`, `src/app/dashboard/template.tsx`.

- [ ] **Step 1:** Sidebar: `bg-ink text-cream`, wordmark, rows 36px, active row `bg-ink-2` + 3px honey bar, badges become muted text; mobile nav as pills. Session bar: 56px hairline row.
- [ ] **Step 2:** Overview: `PageHeader`, metrics row with `Metric` on stone, revenue chart in a 24-radius paper card with hairline, attribution and activity side by side.
- [ ] **Step 3:** Experiment page: headline sentence from `liftText` at 24px, three interval rows drawn with `intervalGeometry` (honey bar, forest when it clears zero, ink dot, zero line), split check as `Status`. Logic and data calls untouched.
- [ ] **Step 4:** Charts: series `#f4cb8d` (AI), `#c58a79` (holdout), `#e0cfa5`, `#131311`; axes `#a9a8a2` 12px, no grid fill, tooltip stone with hairline and no shadow.
- [ ] **Step 5: Run** type-check, tests, build; browser check `/dashboard` and `/dashboard/experiment` at 1440/375 — PASS.
- [ ] **Step 6: Commit** `feat(dashboard): dark sidebar, metrics, interval report, warm charts`

### Task 6: Remaining app pages

**Files:** Modify `src/app/dashboard/{agents,customers,products,orders,payments,campaigns,analytics,activity,settings}/page.tsx`, `src/components/common/{ExplainabilityDrawer,AgentFlowDiagram,DemoBanner}.tsx`, `src/app/demo/page.tsx`, `src/app/login/page.tsx`, `src/app/shop/**`, `src/app/cart/page.tsx`, `src/app/checkout/page.tsx`, `src/app/order-success/page.tsx`, `src/components/storefront/AiAssistant.tsx`, `src/components/common/ProductImage.tsx`.

- [ ] **Step 1:** Each dashboard page: `PageHeader`; tables get hairline rows, 13px muted heads, mono figures right-aligned, statuses via `Status`.
- [ ] **Step 2:** Demo: two scenario cards with ink "Run" pills, dark mono console for the log, reset as a ghost link. Login: centred stone card, wordmark above.
- [ ] **Step 3:** Storefront: hero band in ink with the wordmark style, product cards on stone with 18 radius, prices in 400; cart/checkout fields on stone with 12 radius and honey focus ring; order success calm, no confetti; assistant launcher an ink pill, panel paper with hairline.
- [ ] **Step 4: Run** type-check, tests, build — PASS.
- [ ] **Step 5: Commit** `feat(design): restyle remaining dashboard, demo, login and shop pages`

### Task 7: Verification and push

- [ ] **Step 1:** `npm run type-check && npm test && npm run build` — all pass.
- [ ] **Step 2:** Dev server in the browser pane; visit every route at 1440 and 375; fix anything off (contrast of remapped text, overflow, leftover tells: `grep -rn "Sparkles\|font-black\|uppercase tracking" src`).
- [ ] **Step 3:** Commit fixes; push to `main` (Vercel deploys); check the live site's `/`, `/dashboard/experiment`, `/shop` in the browser pane.
- [ ] **Step 4:** Ask the owner for email and LinkedIn links for "Built by".
