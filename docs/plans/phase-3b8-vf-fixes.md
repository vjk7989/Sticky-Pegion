# Phase 3b.8: VF audit fix wave

- **Input:** `docs/phases/3b/VF-AUDIT.md`; screens `G:/saas-run/preview/screens/3b7/`.
- **Planned by:** lean-planner (Opus), 2026-12-17; all files traced with grep.
- **Rules:** CLAUDE.md work rules; ≤5 files per sub-task except the sweeps 3b.8.3 and 3b.8.5 (ADR-071).
- **Verify shorthands:** `CH` = `cd webapp/channels &&`; `J` = `TZ=UTC nice -n 19 npx jest -w 1`; `SL` = `nice -n 19 npx stylelint --config .stylelintrc.json`; `ES` = `nice -n 19 npx eslint --rule '@stylistic/linebreak-style: off'`; `WB` = `cd webapp/workbench && nice -n 19 npx jest -w 1 "<re>" && NODE_OPTIONS=--max-old-space-size=8192 nice -n 19 npx tsc --noEmit`.
- **ADR-054 pinned files in this wave:** `advanced_text_editor.scss`, `burn_on_read_label.scss`, `call_button.scss` (all in 3b.8.3, same-line edits).

## Root causes (traced)
- **V4-1** Columns/Duration boxes: `sass/components/_inputs.scss:130-132` `.inputWithMenu input.form-control:read-only { background-color: $white }` (0,3,1) beats `_admin-console.scss:249-253` (0,3,0).
- **V4-2** Team Membership: every colour in `system_user_detail/team_list/abstract_list.scss` (L12, 22, 31-32, 52-53, 56) and `team_row.scss` (L5, 55, 60, 64) is a Sass literal.
- **N1** accent text missed by 3b.7.29: `rgb(var(--button-bg-rgb))` / `rgba(…, 1)` forms (`_buttons.scss` L76, 212, 233, 398 = role links); the `leveled-color` mixin ("Following", `threading/common/button/button.scss:31-44, 94-97`); TSX strings (`search_box_type_selector.tsx:40`, `action_bar.tsx:44`); `platform/components/src/footer_pagination/footer_pagination.scss:17`.
- **N4** danger text: compass `Button` paints its label with `var(--button-fg)`, so the 3b.7.15 `color` rule (`system_users.scss:1-10`) never reaches it (Revoke All Sessions, Deactivate). `tag.tsx:106-109` uses `--semantic-color-danger`. `input.scss` L2, 88, 171, 176, 179, 188 use `--error-text`. Workbench `style_tokens.ts:34` `errorText` → `--sp-error-text`.
- **N3** licence page: `license_settings.tsx:206-216` renders `TeamEditionRightPanel` when `!enterpriseReady` (always in the fork); L288 EE terms, L294 Compare Plans.
- **V4-6** roles upsell: `admin_console.tsx:152-158` still routes restricted items; key icon `system_user_detail.tsx:1537-1561` via `showLockedManageUserSettings`.
- **N2** error page: unthemed route. `error_page.tsx:28-33` always calls `useUserTheme()`, which defaults to Light when logged out.
- **V1-2/N5** team initials: probably by design (IBM Plex Sans capital I has slab bars); built CSS already uses `--sp-font-sans`. Close by probe at 3b.8.R.
- **V3-6** marketplace description: `_modal.scss:926` `opacity: .6` stacks on `--sp-text-secondary`.
- **V7-8/9** workbench: `doc_editor.tsx:56` 28/700, L52 crumbs `opacity: 0.7`; `month_grid.tsx:135` other-month cell `opacity: 0.5`.

## Sub-tasks
| ID | Title | VF IDs | Files | AC | Verify | Deps |
|---|---|---|---|---|---|---|
| 3b.8.1 | Columns/Duration not white | V4-1 | `sass/components/_inputs.scss` (L130-132), `sass/restyle/console_fields.test.ts` | Delete the `:read-only` `$white` declaration; no `$white`/`#fff` left in `.inputWithMenu`; value text ≥4.5:1 both themes. | `CH J src/sass/restyle/console_fields && SL src/sass/components/_inputs.scss` | — |
| 3b.8.2 | Team Membership list on tokens | V4-2, N4 row | `team_list/team_row.scss`, `team_list/abstract_list.scss`, new `sass/restyle/console_team_list.test.ts` | Panel bg, transparent odd rows, `--sp-divider` borders, caption/secondary text, `--sp-hover`, `.warning` `--sp-danger-text`; `// ADR-053`; no Sass colour variable left. | `CH J src/sass/restyle/console_team_list src/components/admin_console/system_user_detail && SL "src/components/admin_console/system_user_detail/team_list/*.scss"` | — |
| 3b.8.3 | Sweep: rgb-form primary text → `--sp-link` | N1, R1 | `_buttons.scss` (76, 212, 233, 398), `advanced_text_editor.scss` (252), `burn_on_read_label.scss` (50, 55), `channel_bookmarks.scss` (42, 73), `post_attachment_opengraph.scss` (72), `call_button.scss` (9, 71), `platform/components/src/footer_pagination/footer_pagination.scss` (17), `sass/accent_text_guard.test.ts` | Same-line `color: var(--sp-link); // ADR-067`; guard bans rgb/rgba full-opacity forms and scans `platform/components/src`; backgrounds/borders untouched. | `CH J src/sass && SL "src/**/*.scss" "../platform/components/src/footer_pagination/*.scss"` | — |
| 3b.8.4 | Accent text: Following, Manage, Messages tab | N1 | `threading/common/button/button.scss`, `new_search/search_box_type_selector.tsx`, `channel_members_rhs/action_bar.tsx`, their tests | Active text `var(--sp-link)`; tints stay; delete `leveled-color` if unused. | `CH J src/components/threading/common/button src/components/new_search src/components/channel_members_rhs && SL …button.scss && ES <2 tsx>` | — |
| 3b.8.5 | Sweep: TSX primary text + TSX guard | N1 tail | `secure_connection_detail.tsx:395`, `linelimiter.tsx:81`, `onboarding_tasklist_completed.tsx:107`, `post_priority_picker_item.tsx:41`, `notify_admin_cta.tsx:24`, `bookmark_item_content.tsx:291,295`, `accent_text_sweep_edge.test.ts` | Text `color:` → `var(--sp-link)` same line; todo becomes a guard for channels TSX styled strings. | `CH J src/sass/restyle/accent_text_sweep_edge src/components/channel_bookmarks src/components/notify_admin_cta && npm run check-types && ES <tsx>` | 3b.8.4 |
| 3b.8.6 | Danger text: compass destructive + Tag | N4, V4-7, V3-7 | `_buttons.scss` (append), `system_users.scss` (L1-10 delete), `widgets/tag/tag.tsx` (108), `buttons.test.ts`, `tag.test.tsx` | `[class*='_button--destructive_']:not([class*='_button--emphasis-primary_']) { --button-fg: var(--sp-danger-text); }`; `Tag--dangerDim` text `--sp-danger-text`; fills stay. | `CH J src/sass/restyle/buttons src/components/widgets/tag && SL … && ES tag.tsx` | 3b.8.3 |
| 3b.8.7 | Input widget error text + focus label | N4, N7 | `widgets/inputs/input/input.scss`, `auth_pages.test.ts` | Text → `--sp-danger-text`; focus label (L161, 164) → `--sp-link`; borders/shadows unchanged; notch holds. | `CH J src/sass/restyle/auth_pages src/sass/restyle/input_notch src/components/widgets/inputs && SL input.scss` | 3b.8.5 |
| 3b.8.8 | Workbench danger token | N4 | `workbench/src/style_tokens.ts` (34), `style_tokens.test.ts` | `errorText` → `var(--sp-danger-text)`; report `time_grid.tsx:59`. | `WB "style_tokens\|meta_manager\|time_grid"` | — |
| 3b.8.9 | Licence page: drop the upsell | N3 | `license_settings.tsx`, `team_edition_right_panel.tsx` (delete), `en.json` (3 ids), `license_settings.test.tsx` | Unlicensed: no right panel, no Compare Plans, no EE Terms; left-panel legal notices verbatim; licensed paths untouched. | `CH J src/components/admin_console/license_settings && npm run check-types` | — |
| 3b.8.10 | No route for unlicensed discovery pages | V4-6 | `admin_console.tsx` (153-158), new `admin_console_routes.test.tsx` | Skip items where `restrictedIndicator?.shouldDisplay()`; licensed still routes. | `CH J src/components/admin_console/admin_console_routes src/components/admin_console/admin_sidebar && npm run check-types` | 3b.8.9 |
| 3b.8.11 | Remove locked "Manage User Settings" | V4-6 | `system_user_detail.tsx`, `system_user_detail/index.ts`, its test, `selectors/admin_console.tsx`, `en.json` (2 ids) | No key icon/locked button; prop and selector gone. | `CH J src/components/admin_console/system_user_detail src/selectors && npm run check-types` | 3b.8.10 |
| 3b.8.12 | Error page follows theme logged out | N2, V5-7 | `error_page.tsx`, `error_page.test.tsx` | `useUserTheme` only when signed in. | `CH J src/components/error_page src/components/theme_provider && ES error_page.tsx` | — |
| 3b.8.13 | Marketplace description contrast | V3-6 | `marketplace_modal.scss` (136-141 `opacity: 1; // ADR-061`), `settings_market_drafts.test.ts` | ≥4.5:1 both themes; shared `_modal.scss:926` untouched. | `CH J src/sass/restyle/settings_market_drafts src/components/plugin_marketplace && SL …` | — |
| 3b.8.14 | Docs title and breadcrumbs | V7-8, V7-9 | `workbench/src/components/doc_editor.tsx` (52, 56), `doc_editor_tokens_edge.test.tsx` | Title fontSize20/600; crumbs `sp.textSecondary`, no opacity. | `WB "doc_editor"` | 3b.8.8 |
| 3b.8.15 | Other-month dates | V7-9 | `month_grid.tsx` (28-37, 135, 148), `month_grid_tokens_edge.test.tsx` | No cell opacity; other-month day number `sp.textSecondary`. | `WB "month_grid"` | 3b.8.14 |
| 3b.8.16 | 32px controls: console + settings footer | V4-8, V3-11 | `_buttons.scss` (append), `list_table.scss` (274-282), `buttons_32_edge.test.ts` | Compass medium buttons in `.admin-console`/`.setting-list-item__buttons` 32px; rows-per-page 32px; auth/composer/modals/Input unchanged. | `CH J src/sass/restyle/buttons_32_edge src/components/admin_console/list_table && SL …` | 3b.8.6 |
| 3b.8.17 | VE rendered email capture (runner) | VE-1, VE-2 | none in repo; `G:/saas-run/preview/pw/ve.js` | Inbucket (`inbucket/inbucket:3.1.1`) sink, SMTP patch, 3 emails, screenshot HTML, revert. Defer if Docker fails. | `node G:/saas-run/preview/pw/ve.js` | — |
| 3b.8.R | Rebuild, recapture to `screens/3b8`, probe, Opus re-audit | all | — | Every P0/P1 FIXED or deferred with an ADR. | — | all |

## Batches
| Batch | A channels scss (owns `_buttons.scss`) | B console scss | C console TSX (owns `en.json`) | D TSX accent + inputs | E workbench + capture |
|---|---|---|---|---|---|
| 1 | 3b.8.3 | 3b.8.1 → 3b.8.2 | 3b.8.9 | 3b.8.4 | 3b.8.8 |
| 2 | 3b.8.6 | 3b.8.13 | 3b.8.10 → 3b.8.11 | 3b.8.5 → 3b.8.7 | 3b.8.14 → 3b.8.15 |
| 3 | 3b.8.16 | — | — | 3b.8.12 | 3b.8.17 |
| 4 | 3b.8.R | | | | |

## Decisions
- Control heights: 32px for console and settings-footer compass buttons and the rows-per-page select. Composer, auth and the floating-label `Input` keep their heights. Workbench buttons deferred (N14).
- Licence page keeps the left-panel legal notices verbatim ("Team Edition", "Mattermost MIT Compiled License", matching `LICENSE.txt`); renaming them would be new copy and needs the user.

## ADR candidates
Compass recolouring via `--button-fg`; ADR-067 guard widened (rgb forms, platform, TSX); restricted routes follow the sidebar; licence page legal-only; error page theme when signed out; control-height policy; workbench `errorText` → `--sp-danger-text`; V1-2 by design if the probe confirms.

## Deferred
- P2 not in a touched file: N6 tour-dot halo, N8 category placeholder, N9 members/switcher labels, N11 mobile badge, N12 reset layout, N13 label-manager layout, N15 console filter fill, N16 tracker/event-dialog tertiary.
- N14 workbench control heights, glyphs, tree icons: own workbench pass.
- N10 marketplace "Error connecting": product decision.
- V3-7 tag truncation: layout, not colour.
- Icon `color='var(--button-bg)'` props and `jobs/table.scss:52,79`: list for next audit.
- Shared `_modal.scss:926` opacity in other modals.
- VE-1 card layout after a capture exists; VE-2 too if Docker stays broken.
- Earlier P2 batch: V1-7..9, V2-6, V2-8, V2-9, V3-12, V6-3, V6-4, V7-10..14.
