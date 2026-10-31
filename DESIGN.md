# HUD design system

The interface is a local instrument panel: near-black teal surfaces, a faint technical grid,
squared panels with illuminated corner brackets, monospace metadata, and one cyan accent for
forward actions. The reference is a system-diagnostics HUD; the rules below keep it consistent
without inventing telemetry the app does not have.

## Design tokens

Tokens live in `src/index.css` under `@theme`. Use the generated Tailwind utilities rather than
new hex values.

| Token             | Value     | Use                                                 |
| ----------------- | --------- | --------------------------------------------------- |
| `--color-bg`      | `#050a0d` | App background, input wells, button text on primary |
| `--color-surface` | `#0b1418` | Panels, sidebar, canvas nodes                       |
| `--color-primary` | `#2ee6cf` | Primary action, active state, selection             |
| `--color-arcane`  | `#5cf2e2` | Hover/bright accent, corner brackets, links         |
| `--color-text`    | `#e7f4f2` | Body and headings                                   |
| `--color-muted`   | `#8aa5a6` | Labels, hints, secondary text                       |
| `--color-danger`  | `#ff6b81` | Errors, destructive actions, Stop                   |
| `--color-success` | `#3ee6a8` | Completed/healthy state, Save confirmation          |
| `--color-warn`    | `#f4c75b` | Validation warnings, degraded states                |
| `--font-mono`     | Cascadia  | Labels, numbers, ids, shortcuts                     |

Radii: panels and the canvas use 5px, controls 4px, chips 3px. Do not mix pill-shaped controls
into the instrumentation; only status pills are fully rounded.

## Typography

- `.hud-label` — mono, `0.62rem`, `0.2em` tracking, uppercase. For panel tags, not for sentences.
- `.hud-value` — mono with tabular numerals. All counters, ids and timings use it.
- Page title: 1.5rem semibold; panel title: 0.9rem semibold; body: 0.875rem.
- Descriptions stay sentence case and muted. Do not uppercase long explanatory text.
- Technical metadata (node ids, coordinates) is `text-xs` or smaller and always secondary.

## Shared primitives

`src/components/hud.tsx`:

- `PageHeader` — eyebrow, title, description, optional shortcut meta and actions. Every route uses it so
  the `h2` hierarchy and spacing stay identical.
- `PanelHeader` — mono label, optional `hud-chip` tag, optional right-side content. Pass `headingId`
  when the panel is labelled by that heading.
- `Callout` — one frame for `danger`, `warn`, `success` and `info`; `success` is a status, the others are alerts.
- `StatusPill` — LED dot plus text. Text always carries the state.
- `EmptyState` — quiet, bordered-free empty panel.

CSS components (in `@layer components` so utilities can override them):

- `.system-panel` — bordered surface with top-left and bottom-right brackets. One level only; use
  `.hud-subpanel` for nested groups.
- `.hud-button` with `--primary`, `--danger`, `--outline`, `--ghost`, `--warn`, `--success`, `--sm`.
- `.hud-input`, `.hud-input--number`; selects get a custom arrow and dark options.
- `.hud-field-label`, `.hud-hint`, `.hud-alert--*`, `.hud-kbd`, `.hud-chip`, `.hud-tab`.

## Status semantics

| State            | Treatment                                                         |
| ---------------- | ----------------------------------------------------------------- |
| Idle / ready     | muted dot, `READY` or `Idle` text, teal pill                      |
| Running / active | success dot and pill, optional restrained pulse on recording only |
| Paused / warning | warn dot and text                                                 |
| Failed / error   | danger dot, danger alert with an icon and the reason              |
| Simulation       | info callout with the "no input sent" statement                   |

Color is never the only signal: every state also has a text label, and every alert has an icon and a
role. Do not add decorative status lights for things the app does not measure (CPU, health, network).

## Layout and responsive rules

- App shell: 76px header, 228px sidebar, scrollable `main`. The header carries the only `h1`.
- Minimum window is 900×600. At that size the header hides the desktop and no-telemetry chips; the
  page still scrolls as one column and no control is clipped.
- The Dashboard and tool pages cap content at 5xl/4xl. The Workflow Builder uses three columns only
  at ≥1400px; below that the canvas comes first, then library, issues, variables and inspector.
- The workflow canvas has a fixed 520px height (600px on large screens) and is the only large fixed
  surface; the page scrolls, the canvas pans.
- Prefer wrapping rows over truncation. Truncate only ids, names and node labels that have a title.

## Accessibility decisions

- The wordmark is the page `h1`; each route starts at `h2`. Panel headers that are structural use a
  real `h3` and the section's `aria-labelledby` points at it.
- The live region announces only the page name, never the whole scrolling surface.
- Skip link targets the focusable `main`.
- Focus rings are a 2px arcane outline on every interactive control.
- Icon-only actions have `aria-label` and `title`; buttons keep visible text for destructive actions.
- Disabled controls use opacity plus `cursor: not-allowed`; the reason is stated nearby where one exists.
- Reduced motion is honoured by the OS media query and the Settings toggle.
- Text contrast is checked against the near-black surfaces; muted text is not used for primary actions.

## Adding a page or control

1. Wrap the route in `mx-auto flex max-w-5xl flex-col gap-6` (use `max-w-6xl` for dense editors).
2. Start with `PageHeader`; do not re-implement the eyebrow/title block.
3. Group content in `.system-panel` sections; label each with `PanelHeader` and a short chip.
4. Use `.hud-button` variants and `.hud-input`; do not add local button/input styles.
5. Put feedback in `Callout`; put empty content in `EmptyState`.
6. Verify 900×600 and 1280×720 in the browser preview and in the Tauri window.

## Known visual limitations

- The header's "Desktop" chip is intentionally product-wide; the app does not claim OS-specific data.
- The HUD grid and glows are static backgrounds, not live telemetry.
- The workflow canvas minimap is not enabled; the graph uses Fit view and Center selected.
- Long workflow names and macro names truncate with a `title` tooltip.
- At 900×600 the Workflow Builder requires scrolling to reach the inspector; the canvas stays usable.
