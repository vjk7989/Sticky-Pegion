# Phase 3b plan: Huly design system, icons, pigeon loader, branding leftovers, feature re-check

Status: draft for review (2026-12-15), checked against master 79a0750f. Inputs: user request (todo.md Phase 3b), branding audit, Huly design research (summarised in §0 and §2). Constraint: ADR-016, no Huly code or SVG assets copied; colour values and dimensions are facts restated as our own tokens.

## 0. What the code tells us
- Theme is applied in one place: `applyTheme` / `applyThemeStyles` (`webapp/channels/src/utils/utils.tsx:358-500`) writes 26 theme slots to `:root` as hex and `*-rgb` triples. Defaults: `sass/base/_css_variables.scss`. Existing SCSS already builds an alpha text ramp from `rgba(var(--center-channel-color-rgb), a)`.
- Saved themes keep stale colours: `resolveTheme` (`mattermost-redux/src/selectors/entities/preferences.ts:175-199`) returns the stored object. Editing a colour sets `type: 'custom'` (`custom_theme_chooser.tsx:197`), so matching built-in `type` is safe.
- Icons have one entry point each: the `@mattermost/compass-icons` font (355 glyphs, `icon-*`, ~336 files, loaded once at `src/entry.tsx:16`) and React components from `@mattermost/compass-icons/components` (336 index imports, 32 subpath imports, plus `platform/components`). `@mattermost/compass-ui` renders glyphs through the same components. The workbench uses host font classes. 5 SCSS rules use raw codepoints, 1 names `font-family: compass-icons`.
- No snapshot tests in channels (0 `.snap`).
- compass-ui Spinner is a theme-aware conic ring, used by compass-ui `Button` and `SpinnerButton`.
- Workbench: 23 components with inline `styles` on host vars; loading states are plain "Loading…" text.
- First-load screen: `initial_loading_screen_template.html` L5-4680 hex texture, L4681-4816 compass animation; CSS keyframes L247-360; hook `initial_loading_screen_class.ts:8,58` waits for `LoadingAnimation__compass-shrink` (no test today); injected at `src/root.html:35` before JS.
- DM Sans literal in 78 SCSS/TS files; guards `sass/font_family_sweep.test.ts`, `sass/base/typography_fonts.test.ts`.
- Plugin export list: `window.Components` (`plugins/export.ts:232`).

## 1. Order and lanes
3b.1 branding leftovers + pigeon loader → 3b.2 tokens → 3b.3 icons → 3b.4 Mattermost UI restyle → 3b.5 workbench alignment → 3b.6 feature re-check (roadmap only). 3b.1-3b.3 touch disjoint files and run in parallel lanes; 3b.4 starts after 3b.2 and 3b.3 are green. Generated outputs (locale catalogs, `_sp_tokens.scss`, `sp_icons/**`) do not count toward the 5-file limit; the generator, its input and its test do.

## 2. Token architecture (ADR-043)
- Source `webapp/channels/src/sass/tokens/sp_tokens.ts` (plain data `{shared, light, dark}` + pure `renderSpTokensScss()`); `scripts/build_sp_tokens.mjs` writes `src/sass/base/_sp_tokens.scss`, `--check` exits 1 on drift (Node strips types natively; no new toolchain).
- One `--sp-*` layer, three kinds:
  1. Aliases of Mattermost slots (`--sp-panel-bg: var(--center-channel-bg)`, nav, app bar, primary, link, presence, `--sp-text-base-rgb`). The theme object stays the source for its 26 slots; custom themes and the editor keep working.
  2. Mode-fixed Huly extras keyed on `html[data-sp-theme=dark|light]`: surfaces (app-bg, back, comp-header, popup/hover/header, tooltip, list-row, table-header, kanban card, code-bg), text ramp (1/.8/.6/.5/.4/.3), divider .06, nav hover .04 / selected .08, ghost buttons, button border .09, focus `#5190EC`. `applyTheme` sets `data-sp-theme` from `isDarkTheme`; light is the `:root` default.
  3. Shared scales: primary `#205DC2/#3575DE/#1C52AB/#5190EC`, secondary, positive, negative, error/urgent/warning/won; type 11/12/14/16/18/20, weights 400-700, UI line-height 16; 2px space grid; control heights 24/32/40/48; radius 2/4/6/8/16; shadows popover/modal/popup; motion .15s cubic-bezier(.25,.46,.45,.94), .2s transform, springy chevron; shell app bar 68, navigator 280, aside 400, header 56, status bar 36. 24-colour label palette added in 3b.5 (YAGNI).
- compass-ui bridge `sass/base/_compass_bridge.scss` re-points compass-ui root tokens to `--sp-*`.
- Theme objects (`mattermost-redux/src/constants/preferences.ts:98-153`), pending D1/D3: centre text dark `#D0D1D1` / light `#333333`; sidebar text `#CFCFCF` / `#323232`; accent dark `#5190EC` / light `#205DC2` (was indigo); separator `#F47758`; away `#9099A2`; sidebar hover dark `#18191A` / light `#F1F1F2`; light team bar `#FBFBFC`; light centre stays `#FFFFFF` with `#F1F1F4` as `--sp-app-bg`.
- Doc `docs/design-system.md` (~80 lines), linked from the codebase map.

## 3. Font (D2)
A. Keep DM Sans / Space Mono (0 points). B. IBM Plex Sans + Mono, OFL, from IBM/Google Fonts (~4 points: 3b.2.7, 3b.2.8), subset latin + latin-ext, 400-700 + 400 italic, ~250 KB; 78 literals swept to `var(--sp-font-*)`.

## 4. Pigeon loader (ADR-047)
Fable designs an original pigeon (48 viewBox, `currentColor` body, accent var, wing groups with pivots, ~0.6s flap + 1-2px bob, renders at 24/48/96 light/dark); a Sonnet developer implements. Pigeon at ≥24px; below 24px and in `SpinnerButton` the compass-ui ring stays (D4). Reduced motion stops the wings; the first-load exit keeps a short opacity fade so `animationend` still fires. Users: first-load screen, `LoadingScreen` (48), `LoadingSpinner` ≥24, preparing-workspace apng spots, workbench via `window.Components.PigeonLoader` with text fallback.

## 5. Branding leftovers
- `no_script_template.html:16` → "To use Sticky Pigeon, please enable JavaScript."
- `server/i18n/en.json` `api.templates.email_footer_v2` (+28 locales via an exact-id override in `branding/rebrand_text.py`, legal-inc rule kept for other ids) and `server/templates/unsupported_desktop_app.html:153` → D5 text.
- Onboarding tour media: Fable checks for old UI; replace or drop.
- Kept: webapp about-box upstream copyright (legal-inc), unless D5 says otherwise.

## 6. Sub-tasks 3b.1 (branding + loader)
CH = `cd webapp/channels && nice -n 19 npx jest <tests> && node ../node_modules/typescript/bin/tsc6 -b && npx eslint <files>`; WB = `cd webapp/workbench && npx jest -w 2 <tests> && npx tsc --noEmit && npx eslint <files>`.

| id | files | acceptance | verify | size | deps | lane |
|---|---|---|---|---|---|---|
| 3b.1.1 noscript | no_script_template.html | no "Mattermost"; says Sticky Pigeon | grep + branding pytest | S | — | D2 |
| 3b.1.2a footer source | server/i18n/en.json, unsupported_desktop_app.html | D5 text, no address, description updated, key order kept | `make i18n-verify` + fork-verify (app/email, web) | S | D5 | D2 |
| 3b.1.2b footer locales | branding/rebrand_text.py + test (+28 generated catalogs) | only this id changes; idempotent | pytest + dry-run 0 changes + i18n-verify | M | 1.2a | D2 |
| 3b.1.3 pigeon design | scratchpad pigeon.svg, spec, renders | original, ≤3 KB, readable at 24/48/96 on #161719 and #F1F1F4 | visual check + XML parse | M | — | Fable |
| 3b.1.4 PigeonLoader | components/pigeon_loader/{index,tsx,scss,test} | size prop (48), role=status + aria-label, reduced motion, no Mattermost text | CH | M | 1.3 | D1 |
| 3b.1.5 first-load | template (drop texture, pigeon), css, class.ts, new class test | Huly bg by prefers-color-scheme; `LoadingAnimation__pigeon-shrink` ends loader; compass names gone; reduced-motion fade ≤200ms; drift test vs component paths | CH | L | 1.4 | D1 |
| 3b.1.6 LoadingScreen/Spinner | loading_screen.tsx, loading_spinner.tsx + tests | pigeon 48 / ≥24, ring <24, legacy unchanged, test ids kept | CH | M | 1.4 | D1 |
| 3b.1.7 apng removal | site_url_status.tsx, launching_workspace.tsx, delete apng, tests | no apng refs; pigeon 24/48 | CH | S | 1.4 | D1 |
| 3b.1.8a host export | plugins/export.ts + test | `window.Components.PigeonLoader` | CH | S | 1.4 | D1 |
| 3b.1.8b workbench loading | workbench loading.tsx (new) + 4 users | host loader when present, else text; name stays "Loading…" | WB | M | 1.8a | D1 |
| 3b.1.9 onboarding media | 2 tour tips + assets | Fable verdict; replaced/removed if old UI | CH | S | — | D2+Fable |

## 7. Sub-tasks 3b.2 (tokens)
| id | files | acceptance | verify | size | deps | lane |
|---|---|---|---|---|---|---|
| 3b.2.1 tokens + generator | sp_tokens.ts, test, build_sp_tokens.mjs, _sp_tokens.scss (gen), _module.scss | §2 families; identical light/dark keys; aliases to existing vars; drift test; deterministic | `--check` + CH | L | — | D3 |
| 3b.2.2 mode attribute | utils.tsx, utils.test.tsx | `data-sp-theme` from isDarkTheme, custom themes, updates on switch | CH | S | — | D2 |
| 3b.2.3 theme values | preferences.ts constants + ≤4 tests asserting hexes | §2 values per D1/D3; keys and types unchanged | CH | M | D1, D3 | D2 |
| 3b.2.4 saved-theme refresh | selectors/entities/preferences.ts + test | stored built-in type resolves to current preset; custom untouched | CH | M | — | D2 |
| 3b.2.5 compass-ui bridge | _compass_bridge.scss, _module.scss, test | used compass-ui root vars with a Huly equivalent map to `--sp-*`; loads after compass-ui | CH | M | 2.1 | D3 |
| 3b.2.6 doc | docs/design-system.md, codebase-map webapp.md/workbench.md | families + regeneration commands | grep | S | 2.1 | D3 |
| 3b.2.7 Plex fonts (D2=B) | fonts + OFL, _typography.scss, typography test, sp_tokens.ts | @font-face 400-700 + italic; DM Sans/Space Mono removed | CH | M | 2.1 | D3 |
| 3b.2.8 font sweep (D2=B) | scripted 78 files + sweep test | 0 literals; `var(--sp-font-*)` | CH | M | 2.7 | D3 |

## 8. Sub-tasks 3b.3 (icons, ADR-046)
Choice: replace the icon font with generated CSS-mask classes and alias the compass React components to generated Lucide components, same names, no call-site edits. (Call-site migration ≈700 files; a generated font needs a stroke-outline toolchain.) Fallback per glyph: Lucide (ISC) → Tabler (MIT) → original compass path (MIT). Inputs via `npm pack lucide-static@<pin>` / `@tabler/icons@<pin>` into the scratchpad; no package.json change; pins and licences in `sp_icons/NOTICE`. Stroke 1.5 (D8).

| id | files | acceptance | verify | size | deps | lane |
|---|---|---|---|---|---|---|
| 3b.3.0 recon | report | codepoint rules, subpath imports, platform/components src vs dist, `fill:` rules on icon SVGs, `background` on `.icon-*::before` | review | S | — | explorer |
| 3b.3.1 map A-L | sp_icons/map_a_l.json | every a-l glyph/component maps to lucide/tabler/compass; targets exist | `--validate-map` | M | — | D4 |
| 3b.3.2 map M-Z | sp_icons/map_m_z.json | same for m-z | same | M | — | D2 |
| 3b.3.3 generator | build_sp_icons.mjs + test, generated icons.css, components/**, NOTICE | all 355 glyph rules + base mask rules; components with compass names/props, inline fill none; subpath defaults; unknown target fails; deterministic; `--check`; `--preview` contact sheet | jest + `--check` | L | 3.1, 3.2 | D4 |
| 3b.3.4 wire-in | entry.tsx, webpack.config.js alias, jest.config.js mapper, sp_icons test | compass font not imported; components render stroke SVG; compass-ui Icon uses sp_icons; tsc unchanged | CH | M | 3.3 | D4 |
| 3b.3.5 codepoint fixes | ≤5 SCSS | no raw codepoints or compass font-family | grep + CH | S | 3.4 | D4 |
| 3b.3.6 visual review | Fable on contact sheet + light/dark screenshots; map fixes | no wrong-meaning glyph; alignment within 1px at 16/20/24 | `--check` + CH | M | 3.4 | Fable→D4/D2 |

## 9. Balance (S=1, M=2, L=3)
D1 loader 3b.1.4→1.5→1.6→1.7→1.8a→1.8b (11). D2 branding/theme 3b.1.1→1.2a→1.2b→1.9→2.2→2.4→2.3→3.2 (13). D3 tokens/font 3b.2.1→2.5→2.6→2.7→2.8 (10, or 6 if D2=A). D4 icons 3b.3.1→3.3→3.4→3.5 (9). One heavy job at a time; per-file jest only; no local production webpack build.

## 10. Outline 3b.4 restyle (~27 sub-tasks, ~50 points)
New SCSS uses `--sp-*` only; light/dark screenshots per area; Fable pass/fail per area; structure/typography tests updated in the same sub-task. Areas: shell/app bar/sidebar (3), headers (2), post list/thread/RHS (4), composer (2), menus/popovers/tooltips (2), modals (2), controls on the bridge (2), System Console (3), login/signup/MFA/error (2), emoji/search/files (2), toasts/banners (1), loader colours (1), Fable audit (1).

## 11. Outline 3b.5 workbench (~8 sub-tasks, ~13 points)
`workbench/src/style_tokens.ts` (var names only, ADR-050); 23 inline styles to `--sp-*` in groups of ≤5 (5); tracker labels on the 24-colour `--sp-label-*` palette; cards/rows on kanban/list tokens; one Fable audit.

## 12. 3b.6 Feature re-check against Huly plugins
Covered: chat (core), tracker H2/H4, inbox H3, documents H5, calendar/planner H6, drive H7, contacts/HR H8, leads H9, recruiting H10, inventory H11, virtual office H12, GitHub/Telegram/Gmail H13, AI H14. Verify only: issue keys in chat posts render as linked previews.
Missing (D7): H15 Time reports, H16 Test management, H17 Controlled documents/QMS (XL), H18 Custom cards + processes (XL), surveys/polls, screen/video recorder (with H12), approvals (H8), public share + print (H5b), message templates, PR diffs (H13). Huly has no whiteboard (`board` is legacy kanban). Skipped: achievement, rating, billing, support, analytics, bitrix, desktop-*, onboard, export.

## 13. ADR candidates
043 tokens; 044 theme values revision (supersedes colour part of ADR-019); 045 saved preset themes resolve to current preset; 046 icons; 047 pigeon loader; 048 font; 049 legal footer; 050 workbench uses host `--sp-*` and PigeonLoader only; 051 roadmap additions.

## 14. Risks
Icon test churn (explicit fill/path/class assertions); CSS `fill` rules (e.g. `utils.tsx:427-428`); masks painting squares where `background` is set on `::before`; bundle (~30 KB gzip icon CSS vs removed font; Plex ~250 KB; texture removal saves ~4,600 HTML lines); compass-ui root-var drift (bridge test); saved themes (3b.2.4); first-load hang (class test covers names and reduced motion); licences (Lucide ISC, Tabler MIT, compass MIT, Plex OFL; no Huly assets); time (~105 points, ~2.5× H6).

## 15. User decisions (recommended first)
1. Main text colour: Huly .8 made opaque (`#D0D1D1` / `#333333`); or pure white/black with alpha ramp; or keep `#8A8F98`.
2. Font: IBM Plex Sans/Mono; or keep DM Sans / Space Mono.
3. Take Huly's blue accent, grey away, light app bar `#FBFBFC`, separator `#F47758`.
4. Ring below 24px and in buttons; or pigeon everywhere.
5. Legal line "© {year} Sticky Pigeon" without address, keep the about-box upstream copyright; or keep Mattermost; or remove.
6. Delete the first-load hex texture.
7. Add H15 Time reports and H16 Test management now; park the rest.
8. Icon stroke 1.5 (Huly-like); or Lucide default 2.

## 16. Review changes (independent review, 2026-12-15: approve with changes; these override the sections above)
Lane names are now L1-L4 (L1 loader, L2 branding/theme, L3 tokens/font, L4 icons); decisions stay D1-D8.
1. **3b.2.2:** set `data-sp-theme` in `applyThemeStyles` (used by `theme_provider.tsx:47` and `component_library/index.tsx:46`), not `applyTheme`. Acceptance adds "set through ThemeProvider and on unthemed pages".
2. **3b.2.5:** import the compass-ui bridge from `entry.tsx` after line 17 (`@mattermost/compass-ui/styles`). `entry.tsx` is also in 3b.3.4, so 3b.2.5 lands first.
3. **3b.3.3:** hermetic. Commit the chosen source SVGs (≈355) under `src/sp_icons/src/` with NOTICE (ISC/MIT). The generator reads only from the repo; `--check` and the drift test run in CI. `npm pack` is used once, by the map sub-tasks, to fetch them.
4. **3b.2.4:** dropped, along with ADR-045. `resolveTheme` → `setThemeDefaults` (`utils/theme_utils.ts:129-152`) already returns the current preset for built-in types. One regression test moves into 3b.2.3. ADR-044 states that preset users get new colours at once.
5. **3b.3.3/3b.3.4:**
   - Generate `.js` component files too; the jest mapper regex is `components(/(.+?))?(\.js)?$`.
   - Acceptance: `components/close.js` and the index resolve in webpack (ESM) and jest (CJS).
6. **3b.3.1:** map the `mattermost` glyph and `icon-mattermost` class to the pigeon mark (compass-ui AdminConsoleHeader, AdminPanelHeader, FeatureDiscoveryPanel).
7. **3b.3.3 base rules:**
   - Forced colours: `forced-color-adjust: none; background-color: CanvasText`.
   - Print: `print-color-adjust: exact`.
   - Mask: `content: ''`, `width/height: 1em`, `margin 0 .2em`, a vertical-align correction, plus `-webkit-mask`.
   - Each gets a test.
8. **New 3b.3.7a..n (`fill` → `color`):**
   - Generated components use `stroke: currentColor`.
   - The icon-targeting `fill:` rules (143 in 58 SCSS files, 33 in TSX, `utils.tsx:372-373,416,427-433`) move to `color`, in groups of ≤5 files, sized from 3b.3.0.
9. **Font Awesome is a second icon system** (`sass/styles.scss:5`, 54 files use `fa fa-`). 3b.3.5 covers compass codepoints only (`test_modal.scss:40-41`, and check `_settings.scss:345`). Font Awesome becomes 3b.3.8: mask classes for the used `fa-*` names from the same generator; the legacy spinner moves to the ring.
10. **Kind-2 tokens:**
    - Tokens are derived from the slot rgb vars: `rgba(var(--center-channel-color-rgb), a)` for the centre and `--sidebar-text-rgb` for the nav.
    - The fixed Huly surface hexes apply only for built-in types (`data-sp-theme="dark"|"light"`); custom themes get `"custom-dark"|"custom-light"` and the derived values.
11. **Prepackaged plugins:**
    - The compass `@font-face` file stays loaded for plugins that use it.
    - ADR-046 notes their mixed look.
    - The 3b.3.6 review includes plugin screens.
12. **3b.1.5:** add a watchdog `setTimeout(destroy)` after `stop()`; test "destroys without animationend". The CSS adds `prefers-reduced-motion`.
13. **Exact verify commands:**
    - 3b.1.1 `! grep -q Mattermost webapp/channels/src/components/no_script/no_script_template.html`
    - 3b.1.3 `node -e "new (require('jsdom').JSDOM)(require('fs').readFileSync(process.argv[1],'utf8'),{contentType:'image/svg+xml'})" <svg>`
    - 3b.2.6 `grep -q build_sp_tokens docs/design-system.md`
    - 3b.3.0: orchestrator review.
    - 3b.2.8: the deliverable is `scripts/sweep_font_literals.mjs` plus its test, and the swept files are generated output.
    - 3b.3.6 fixes are capped at 2 rounds.
14. **Windows:** no `xmllint` or `python3`; use `python -m pytest`. `sp_tokens.ts` uses erasable TS syntax only (Node 22.18 type stripping).
15. **Order:** 3b.3.2 moves to the front of L2. `_post.scss` is shared by 3b.2.8 and 3b.3.5, and `_typography.scss` by 3b.2.7 and 3b.2.8; land them in that order.
16. **Pigeon threshold, in numbers:**
    - Pigeon: first load, `LoadingScreen` (60 files), 6 `LoadingSpinner` sites at 24/32, 2 workspace screens.
    - Ring: default 16px spinners and buttons.
17. **3b.4 login sub-task:** unthemed pages (login, signup) follow `prefers-color-scheme` like the loader, so there's no dark→light flash. Today `theme_provider.tsx:42` forces light.
18. **Scope:**
    - **In scope:** email template styling (15 `server/templates` files with upstream blue hexes), new 3b.4 email sub-task (2); the workbench product rail (`IconGlyphs` names stay valid because all 355 classes are generated).
    - **Out of scope here:** desktop and mobile repos (their own plans); their loaders follow later.
    - **Check:** whether A1 covered the notification and PWA icons (3b.1.9 adds it).
    - Decision 7 doesn't fully meet "all Huly features" unless the parked waves are added later.
19. **Licence:**
    - The label colours get our own names.
    - 3b.4 developers work from `docs/design-system.md` and screenshots, never Huly SCSS.
    - The `en.json:5483` description changes with the footer.

## 17. Icon recon results (3b.3.0, 2026-12-15)
Scratch lists are in `C:\Users\vijay\AppData\Local\Temp\claude\s\375934947838\scratchpad\icons\`: `compass-glyphs.txt`, `compass-components.txt`, `subpaths.txt`, `fill-scss.txt`, `fa-names.txt`, `fa-counts.txt`.
- **Compass glyphs:** 355 glyphs, which equal `IconGlyphs` and the 355 `components/<kebab>.js` files.
  - Each component is `React.FC<{size?, color?, title?, className?}>`, with `size || '1em'`, `fill = color || 'currentColor'`, viewBox 24, and `...rest` spread onto the svg.
  - `components/index.js` also has a **default export `glyphMap`**, used by `product_rail.tsx:12-13,318`. The generated package must provide named exports, `glyphMap`, `props`, `IconGlyphs` and the 355 `.js` subpaths.
- **Subpath imports:**
  - **channels:** 16 distinct names, including `props` (type-only). The bare index is imported in 339 files.
  - **platform/components:** bundled from dist in webpack, and the compass import is kept external, so the alias still catches it. In jest it's mapped to src.
  - **compass-ui dist:** 69 distinct `components/<name>.js` subpaths, in both ESM and CJS forms (including `mattermost.js` ×8).
- **Compass codepoints (3b.3.5):** 2 files, `admin_console/access_control/modals/policy_test/test_modal.scss:40-41` and `select_text_input.tsx:60` (`fontFamily: 'compass-icons'`).
- **Font Awesome codepoints (3b.3.8):** `_settings.scss:345`, `_post.scss:1479,1483`, `_signup.scss:313`, `_select.scss:16`, and the `%font-awesome` placeholder at `_functions.scss:23`.
- **Font Awesome classes:** 50 distinct `fa-*` names in 76 files. About 42 are glyphs. The modifiers are spin, pulse, 2x, 1x and fw, plus a custom `fa-wrapper`. There's one dynamic name at `team_channel_settings/errors.tsx:40`. Font Awesome comes from `font-awesome@4.7.0` via `sass/styles.scss:5`.
- **`fill:` rules (3b.3.7):**
  - **SCSS:** about 130 icon rules in about 47 files. Leave the 11 non-icon rules alone (charts, logos, illustration, tooltip arrow). That's about 12 groups of up to 5 files; `_post.scss` (18 rules) and `call_button.scss` (6) each get their own group.
  - **TSX:** about 17 icon rules in 3 files (`utils.tsx` changeCss, `post_priority_picker_item.tsx`, `remote_user_hour.tsx`), which fits 1 sub-task. Leave `theme_thumbnail.tsx` and `background_pill_symbol.tsx` alone.
- **`::before` rules:** none set background, content or size on `.icon-*::before`. `_icons.scss:1-25` sizes icons with font-size, so the masks must size in `em`.
- **Tests:** there are no snapshots and nothing asserts `fill` or `::before`. 47 tests use `icon-*` class names, which stay valid. The tests at risk are product_rail and `compass_icon_resolver`, through `glyphMap`/`IconGlyphs`.
