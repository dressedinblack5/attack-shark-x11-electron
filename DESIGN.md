# DESIGN.md

## 1. Atmosphere & Identity

Attack Shark X11 Electron is a compact desktop utility for configuring a gaming mouse. The screen is an operational tool, not a marketing surface: information density is higher than a consumer web app, decoration is minimal, and every control has a direct hardware effect. The visual signature is a small shark-blue primary colour on neutral tonal surfaces, a permanently visible left navigation rail, and data-first panels (DPI stages, macros, battery, connection state). Dark is the default theme; light and cappuccino are alternate palettes of the same structure.

## 2. Color

All colours are CSS custom properties in `src/renderer/src/assets/main.css`. Tailwind v4 consumes them through `@theme inline`; no component may introduce a raw hex value.

| Role | Token | Dark | Light | Cappuccino | Usage |
| --- | --- | --- | --- | --- | --- |
| Page background | `--bg-primary` | `#0f172a` | `#f8fafc` | `#f5f0eb` | App canvas |
| Card surface | `--bg-card` | `#1e293b` | `#ffffff` | `#ffffff` | Panels and cards |
| Raised surface | `--bg-elevated` | `#334155` | `#f1f5f9` | `#ede6dd` | Icon wells, hover, selected rows |
| Sidebar | `--sidebar-bg` | `#0f172a` | `#f1f5f9` | `#e8ddd0` | Navigation rail |
| Primary text | `--text-primary` | `#f8fafc` | `#0f172a` | `#3d2b1f` | Headings, values |
| Secondary text | `--text-secondary` | `#94a3b8` | `#334155` | `#7a6a5d` | Labels, descriptions |
| Muted text | `--text-muted` | `#64748b` | `#64748b` | `#a39589` | Metadata, placeholders |
| Border | `--border-color` | `#334155` | `#e2e8f0` | `#e8ddd0` | Hairlines between groups |
| Border hover | `--border-hover` | `#475569` | `#cbd5e1` | `#d4c5a9` | Interactive hover edges |
| Primary accent | `--shark-primary` | `#3b82f6` | `#3b82f6` | `#8b5e3c` | Single primary action per view |
| Success | `--shark-accent` | `#22c55e` | `#22c55e` | `#6d4c2e` | Status only, never decoration |
| Focus ring | `--focus-ring` | `rgba(59,130,246,.5)` | `rgba(59,130,246,.5)` | `rgba(139,94,60,.4)` | Keyboard focus only |
| Error / warning / info | `--color-error`, `--color-warning`, `--color-info` | `#ef4444`, `#f59e0b`, `#3b82f6` | same light variants | same light variants | Validation and status messages |

Rules: the primary accent marks one action per view. Success, warning and error colours carry state only. Selection is encoded with a tonal surface plus a check glyph, never with an accent ring or coloured card edge.

## 3. Typography

- One family only: the platform sans-serif stack (`font-family: sans-serif` on `body`). No second family, no display face.
- Sizes come from the Tailwind utility scale at the call site (`text-xs` through `text-2xl`). Body copy stays at or above 14px; tabular numerals are used for DPI values, battery percentage and polling rate.
- Heading hierarchy uses weight and size together; a subtitle appears only when the heading alone would be misread.

## 4. Spacing & Layout

- 4px base unit (Tailwind `1` = 4px). Common gaps: 8px inside controls, 12px inside groups, 24px between groups, 32px between major sections.
- Shell is a 100vh flex column with a fixed left navigation rail. The rail collapses from its full width to 4rem; labels give way to icon-only controls with tooltips.
- Content is a single column inside a card-based main region. Tabs swap the whole content region; no two-column dashboard grid is used.
- Desktop-first, but panels must reflow at 320 CSS px without horizontal scrolling.

## 5. Components

| Component | Structure | Variants / states | Accessibility |
| --- | --- | --- | --- |
| `BaseButton` | Labelled button with optional icon slot | primary (one per view), secondary, ghost; hover, pressed, focus-visible, disabled, loading | Accessible name from text or `aria-label`; loading spinner overlays a reserved label slot so box size never changes |
| `BaseInput` | Native input with `v-bind="$attrs"` | text and number; invalid, disabled | Label association required; number inputs must not swallow Enter |
| `BaseSelect` | Native select wrapper | default, disabled | Label association required |
| `BaseSlider` | Range input, custom 18px thumb | default, hover (`scale(1.15)`), focus | Keyboard-operable; value exposed to screen readers |
| `BaseToggle` | Switch over a boolean model | on, off, disabled | Role and state exposed; `label`/`description` are props, not an unused local |
| `Card` | Tonal surface with 1px border | default, optional `title` slot | Heading inside the card; `$attrs['class']` uses bracket access |
| `StatusMessage` | Inline success/error line | success, error | Announced politely; colour never the sole signal |
| `ThemeToggle` | Icon button cycling dark/light/cappuccino | three themes | Icon has tooltip and accessible name; icon type is `Component`, not `any` |
| Feature panels | DeviceInfo, DpiSettings, UserPreferences, MacroSettings, BatteryIndicator | connected/disconnected, wired/wireless/R1 | Guards must produce visible state, not only `console.error` |

Feature panels are mounted per tab and keyed by connection mode where device-specific data would otherwise go stale.

## 6. Motion & Interaction

| Change | Duration | Property |
| --- | --- | --- |
| Theme / surface colour | 200ms | `background-color`, `border-color`, `color` |
| Tab transition (enter / leave) | 300ms / 200ms | `opacity`, `translateX(16px)` |
| Sidebar collapse | 300ms | `width`, `opacity` |
| Range thumb hover | 150ms | `transform` |

Performance rules: animation is limited to `transform`, `opacity` and colour; no layout-driving properties. Do not put transitions on the universal `*` selector — scope them to interactive elements and themed surfaces. Debounce renderer writes that trigger IPC (`saveSettings`, `setDpi`) so dragging a slider cannot flood the main process. `prefers-reduced-motion: reduce` replaces movement with a cross-fade; it never removes state feedback.

## 7. Depth & Surface

One strategy: tonal shift plus 1px borders. Elevation comes from `--bg-card` → `--bg-elevated`, never from layered shadows. Shadows are reserved for focus rings and the range-thumb glow. Radius scale: 4px for controls, 8px for cards, 12px for large panels, 9999px for pills and the device icon well. Accent outlines, coloured one-sided bars and 2px colour rings on cards are prohibited, including on selected states.

## 8. Accessibility Constraints & Accepted Debt

Constraints: WCAG 2.2 AA — 4.5:1 text contrast (3:1 for large text and control edges), visible focus rings, at least 24x24 CSS px pointer targets, keyboard access to every action, no focus traps, and 320px reflow.

| Item | Location | Status / exit condition |
| --- | --- | --- |
| Scrollbar forced to dark palette in light themes | `main.css` scrollbar block | Resolved — colours derive from `--bg-elevated`, `--border-hover` and `--text-muted` |
| Global `*` transition | `main.css` transition block | Resolved — scoped to interactive elements with a reduced-motion override |
| Browser visual QA | whole app | Partial — self-review captures at 1440/390 in all three themes, 0 contrast fails on checked sidebar/version elements, sidebar collapse verified; independent dual-oracle review not run (user constraint). Exit when independent review passes |
| Device state feedback relies on guards and console errors | DeviceInfo, UserPreferences, DpiSettings | Open — exit when empty/loading/error/disconnected states are visible in the UI |
| Lint covered only `.ts` | `package.json` lint script | Resolved — lint script covers `.ts,.vue` |
| Vue types checked only by a temporary tool | `package.json` typecheck script / devDeps | Resolved — `vue-tsc --noEmit` is the permanent check |

This document records the current system. Consolidation proposals (semantic token rename, `data-theme` switch, grouped navigation) are not applied here until approved.
