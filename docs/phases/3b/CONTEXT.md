# Phase 3b: CONTEXT (decisions captured in Discuss)

Goal (one sentence): make the whole app look and feel like Huly in light and dark. That means one design-token system, one icon system and an original pigeon loader, plus the removal of the remaining Mattermost branding.

Plan: `docs/plans/phase-3b-design-system.md` (§16 review changes override; §17 icon recon). ADRs: 043-051.

## Decisions (user, 2026-12-15)
- D1 text colour: Huly .8 alpha made opaque, `#D0D1D1` dark / `#333333` light (ADR-044).
- D2 font: IBM Plex Sans + Plex Mono, self-hosted, OFL (ADR-048).
- D3 colours: Huly blue accent, away `#9099A2`, light app bar `#FBFBFC`, separator `#F47758` (ADR-044).
- D4 loaders: pigeon at ≥24px; ring below 24px and in buttons (ADR-047).
- D5 legal line: "© {year} Sticky Pigeon", no address. The About box keeps the upstream code credit (ADR-049).
- D6: delete the first-load hex texture (ADR-047).
- D7: add waves H15-H19 (ADR-051).
- D8: icon stroke 1.5, Lucide → Tabler → compass (ADR-046).

## Decisions made during execution
- The compass-ui bridge also re-points the app's own `--elevation-2/3/4` and `--radius-xs/s/m`, which `_css_variables.scss` shares. Accepted: the goal is the Huly look app-wide (3b.2.5 finding 1).
- Plex Mono has no 700, so mono bold falls back to 600 (3b.2.7).
- Lucide 1.x has no brand icons, so brands come from Tabler. `brand-one-login` and `element-of` keep the compass path (3b.3.1).

## Requirements (verifier checks each)
- R1 No user-visible Mattermost name or logo outside the legal-inc, plugin-name and identifier exceptions.
- R2 Pigeon loader on first load and on every loading screen ≥24px, in light and dark, with reduced motion handled and no hang.
- R3 One `--sp-*` token layer used by host and workbench; light/dark/custom themes all resolve.
- R4 Every icon (compass font, compass components, Font Awesome) drawn from the Lucide-based set, including in forced colours and print.
- R5 IBM Plex everywhere; no DM Sans/Space Mono literals.
- R6 Screens restyled to Huly (3b.4) and workbench aligned (3b.5), each passing a light/dark visual check.
