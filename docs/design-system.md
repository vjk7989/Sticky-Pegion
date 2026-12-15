# Design system (Huly-inspired tokens)

Source of truth: `webapp/channels/src/sass/tokens/sp_tokens.ts`. Generated output: `webapp/channels/src/sass/base/_sp_tokens.scss` (do not edit by hand). Plan: `docs/plans/phase-3b-design-system.md`.

## Tokens
All tokens are CSS custom properties named `--sp-<family>-<name>`. Families: `primary`, `secondary`, `positive`, `negative` (each with `-hover` / `-pressed`), `space`, `radius`, `font`, `shadow`, and surface families such as `back`, `card`, `popup`, `nav`, `list`, `table`, `control`, `text`, `code`, `tooltip`, `app`, `comp`.

There are three kinds:
- **Alias**: a single `var()` onto an existing Mattermost variable (for example `--sp-appbar-bg` -> `var(--sidebar-teambar-bg)`), so user theme settings still flow through. Targets must be declared in `_css_variables.scss`.
- **Derived**: computed from other tokens or the theme base colours; the value is shared by every theme block.
- **Fixed**: literal values (the shared scales: primary/secondary/status ramps, spacing, radii, fonts) in `:root`.

## Themes
`applyThemeStyles` (`src/utils/utils.tsx`) sets `document.documentElement.dataset.spTheme`: `light` / `dark` for the built-in Sticky Pigeon presets (legacy type names are normalised like `setThemeDefaults`), `custom-light` / `custom-dark` for any other theme. The surface tokens are declared per `html[data-sp-theme="..."]` block, with identical key sets in all four. Light vs dark is decided by `isDarkTheme(theme)` (centre channel background brightness).

## Rules
- New SCSS uses `--sp-*` tokens only: no raw hex, no new Mattermost-specific variables.
- Do not hard-code font names; use `var(--sp-font-sans)` / `var(--sp-font-mono)`. `node scripts/sweep_font_literals.mjs [--check]` enforces this.

## Regenerating
From `webapp/channels`:
- Tokens: `node scripts/build_sp_tokens.mjs [--check]`
- Icons: `node scripts/build_sp_icons.mjs [--check]` (coming in 3b.3)

## Fonts
IBM Plex Sans (400, 500, 600, 700, 400 italic) and IBM Plex Mono (400, 500, 600), latin and latin-ext woff2 in `src/fonts`, declared in `src/sass/base/_typography.scss`. Licensed under the SIL Open Font License 1.1 (`src/fonts/OFL-IBMPlex.txt`). Metropolis stays for headings.

## Icons
Pick from Lucide first, then Tabler, then the existing compass icons. Stroke width 1.5. Keep the existing icon class names so callers do not change.

## Pigeon loader
The animated pigeon is used at 24px and larger; below 24px show a plain ring spinner.

## Provenance
Never copy Huly code or SVGs. Work from this document and screenshots only.
