# Phase 3b: VERIFICATION (phase end, 2026-12-17)

Requirements are from `docs/phases/3b/CONTEXT.md`. The read-only Opus verifier checked them on master at 5525a998. Wave 3b.9 then fixed the R1 and R2 gaps it found.

| Req | Verdict | Evidence |
|---|---|---|
| R1 No user-visible Mattermost name or logo (outside the legal-inc, plugin-name and identifier exceptions) | **PASS after 3b.9** | Every remaining "Mattermost" in `en.json` (webapp and server) falls under the `branding/rebrand_text.py` denylist. `root.html` shows Sticky Pigeon, and `MattermostLogo` renders the pigeon. **3b.9.1:** the health report (`server/platform/shared/healthcheck/report/report.html.tmpl`) now shows "Sticky Pigeon", the pigeon mark, Plex fonts and `#205DC2`, and its default file name uses `sticky-pigeon`. Guarded by `branding_test.go`. **3b.9.3:** the `:mattermost:` emoji is now the pigeon (same short_name), and the two `siteName \|\| …` fallbacks now read "Sticky Pigeon". Guarded by `phase_end_branding_edge.test.tsx`. |
| R2 Pigeon loader on first load and on every loading screen ≥24px, light and dark, reduced motion, no hang | **PASS after 3b.9** | **First load:** `initial_loading_screen_template.html` follows `prefers-color-scheme`, handles reduced motion and has a watchdog. **Elsewhere:** `LoadingSpinner` draws the pigeon at 24px and up. **3b.9.2:** five admin-console list spinners now use the pigeon (`admin_list_pigeon_spinner_edge.test.tsx`). **3b.9.3:** the recap processing ring now uses the pigeon. Shots: `screens/3b8/V5/pigeon-loader-*`. Known limit: the first-load screen follows the OS theme, because JS has not loaded the saved theme yet. |
| R3 One `--sp-*` token layer for host and workbench; light, dark and custom themes all resolve | **PASS** | `sp_tokens.ts` generates `_sp_tokens.scss` (checked by `--check`). It has light, dark, custom-light and custom-dark blocks. The workbench uses token names only (ADR-050). 11 token test files. |
| R4 Every icon from the Lucide-based set, including in forced colours and print | **PASS** | The webpack and jest aliases point compass components to `sp_icons`. `icons.css` has forced-colors and print blocks. Font Awesome is mapped. Guarded by `used_classes_mapped*`, `no_compass_codepoints`, `fa_masks_edge` and `wire_in_edge`. Prepackaged plugins are an accepted exception (ADR-046). |
| R5 IBM Plex everywhere; no DM Sans or Space Mono literals | **PASS after 3b.9** | 0 `DM Sans` / `Space Mono` / `Open Sans` / `Metropolis` literals in webapp, platform or workbench source. Plex is self-hosted under the OFL. The server health report moved to Plex in 3b.9.1. |
| R6 Screens restyled (3b.4) and workbench aligned (3b.5), each passing a light/dark visual check | **PASS with deferrals** | `docs/phases/3b/VF-REAUDIT.md` counted FIXED 63, PARTLY 8, NOT FIXED 0, and no P0 or P1 open. There are 162+ light/dark shots in `G:/saas-run/preview/screens/3b8`. The deferrals are in ADR-079, 080, 081 and 082. |

## Test evidence (Haiku runs)
- **3b.8.18:** `src/sass` 84 suites, 6222 tests, plus eslint, stylelint and tsc.
- **3b.8.20:** 181 tests. Web App CI is green on 5525a998 (13/13 jobs).
- **3b.9.1–3:** Go report package; 483 targeted webapp tests; `src/sass` 6222 tests; eslint, stylelint and tsc all clean.

## Deferred (not blocking; each has an ADR)
- **3b.8.17:** rendered email capture (VE-1/2). Needs Docker Desktop working again. ADR-080.
- **3b.8.19:** sidebar filter button alpha and selector typo, P2. ADR-081.
- **P2 polish:** the rows listed in ADR-080 and ADR-082.
- **Not done:** no custom-theme screenshot; custom themes are proven by code and tests only.

## 100x phase-end invariants (ADR-083)
`verify/ledger.tsv`: 6/6 rows hold (r1-shell-branding, r1-text-denylist, r2-loader, r3-tokens, r4-icons, r5-fonts). 17 planted bugs were caught. Haiku re-ran them independently and they are green. No product defects. The healthcheck `TestGolden` fails only on Windows checkouts, where `.md` goldens are CRLF in the working tree; Linux CI is unaffected.
