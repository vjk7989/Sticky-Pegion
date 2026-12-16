# Plan: 3b.4 Huly restyle and 3b.5 workbench alignment

Written by lean-planner on 2026-12-16, checked against master 2699bb4a. `phase-3b-design-system.md` §16 overrides §10/§11; under §16.18, email template colours are part of 3b.4. Status: **approved with changes** after the independent Opus review; **§8 overrides everything above it**. User answers: Q1 = 68px, Q2 = console follows the user theme, Q3 = capture the label palette from Huly.

## 0. Facts that shape the plan
- **Token source:** `webapp/channels/src/sass/tokens/sp_tokens.ts`, generator `scripts/build_sp_tokens.mjs`, output `src/sass/base/_sp_tokens.scss`. The bridge is `src/sass/tokens/_compass_bridge.scss` (radius and elevation only).
- **Existing tokens:**
  - surfaces: `--sp-app-bg/back/comp-header/popup/popup-hover/popup-header/tooltip-bg/list-row/table-header/card-bg/card-border/code-bg`
  - text ramp: `--sp-text-caption/content/secondary/tertiary/placeholder/disabled`
  - states: `--sp-divider/border/hover/selected`, `--sp-ghost-hover/pressed`, `--sp-nav-hover/selected`, `--sp-focus`
  - scales: `--sp-font-size-11..20`, `--sp-font-weight-400..700`, `--sp-space-2..64`, `--sp-control-height-24/32/40/48`, `--sp-radius-2/4/6/8/16`, `--sp-shadow-popup/popover/modal`, `--sp-duration(-transform)`, `--sp-ease(-spring)`
  - shell: `--sp-appbar-width` 68, `--sp-navigator-width` 280, `--sp-aside-width` 400, `--sp-header-height` 56
- **Missing:** the `--sp-label-*` palette (3b.5.1), tooltip text, the modal overlay, and derived button hover/pressed (3b.4.1). The fixed `--sp-primary-hover` is wrong for dark and custom themes.
- **Workbench:**
  - `style_tokens.ts` doesn't exist yet.
  - 23 files carry inline styles using host vars.
  - Raw hex `DEFAULT_COLOR` appears in `calendar_main.tsx:20`, `planner_main.tsx:23` and `meta_manager.tsx:23`.
  - The server validates label colours as `#rrggbb` (`workbench/server/store/meta.go:15,83`).
- **Shared spots:**
  - The console sidebar is split across `_headers.scss:700-923` and `_admin-console.scss:621-912`.
  - Composer rules live in `_post.scss:37-134,245-460`.
  - The rail is 56px (`product_rail.scss:8`, asserted by `product_rail_huly.test.tsx`).
  - The loader accent is `pigeon_loader.tsx:56`, asserted at `pigeon_loader_edge.test.tsx:135`.
  - Unthemed pages force light at `theme_provider.tsx:42`.
  - The console uses fixed `--sys-*` hexes (`admin_console_base/_sys_css_variables.scss`).
- **Emails:** 13 files in `server/templates` use #1C58D9, #145DBF, #2389D7 or #6DA4EB, plus the text colours #3F4350 and #3D3C40.
- **Stylelint:** the config is only in `webapp/channels/.stylelintrc.json`. Pass `--config .stylelintrc.json` for platform files.

## 1. Rules for every 3b.4 sub-task
**Token-use rule** (ADR candidate A), for every declaration added or changed:
1. Use a `--sp-*` token wherever one exists.
2. **Banned** (a token exists):

   | Theme variable | Use instead |
   |---|---|
   | `--center-channel-bg` | `--sp-panel-bg` |
   | `--sidebar-bg` | `--sp-nav-bg` |
   | `--sidebar-teambar-bg` | `--sp-appbar-bg` |
   | `--button-bg` | `--sp-primary` |
   | `--button-color` | `--sp-primary-text` |
   | `--link-color` | `--sp-link` |
   | `--online/away/dnd-indicator` | `--sp-online/away/dnd` |
   | `--center-channel-color` and its `-rgb` alphas | `--sp-text-*`, `--sp-divider/border/hover/selected`, or `rgba(var(--sp-text-base-rgb), a)` |
   | `--sidebar-text(-rgb)` | `rgba(var(--sp-nav-text-rgb), a)` |
   | `--sidebar-text-hover-bg` | `--sp-nav-hover` |
   | compass `--radius-*`, `--elevation-*` | `--sp-radius-*`, `--sp-shadow-*` |
   | Sass colour variables, `v()` | a token |
3. **Allowed** (no token exists, and custom themes keep working):
   - `--sidebar-text-active-border`, `--sidebar-text-active-color`
   - `--sidebar-unread-text`, `--sidebar-header-bg`, `--sidebar-header-text-color`
   - `--mention-bg`, `--mention-color`, `--mention-highlight-bg`, `--mention-highlight-link`
   - `--new-message-separator`, `--error-text`
   - their `-rgb` forms, and `--button-bg-rgb` for primary tints
4. No hex or `rgb()` literals.
5. **Motion:** state backgrounds use `transition: background-color var(--sp-duration) var(--sp-ease)`. Chevrons and expanders use `transform var(--sp-duration-transform) var(--sp-ease-spring)`.
6. **Exception:** email HTML keeps literal hex, because mail clients don't support CSS variables.

**Tests.** Each SCSS sub-task gets `webapp/channels/src/sass/restyle/<slug>.test.ts`, using the 3b.4.0 helper. It compiles the SCSS (sass + postcss) and asserts on the named selectors, following the `src/sass/base/structure_*.test.ts` pattern:
- the exact AC token
- no banned variable
- no literal colour

Existing guards keep running through `jest src/sass`. Change an existing assertion only when the AC requires the new value, and do it in the same sub-task. Never loosen one.

**Verify forms.** In the commands below:
- `SL` = `nice -n 19 npx stylelint --config .stylelintrc.json`
- `J` = `nice -n 19 npx jest -w 2`

Run from `webapp/channels`. Workbench commands run from `webapp/workbench`: `nice -n 19 npx jest -w 2 "<regex>" && nice -n 19 npx tsc --noEmit`.

## 2. Sub-tasks (S=1, M=2, L=3)

| ID | Title | Size | Deps | Dev | Files | AC (summary) | Verify |
|---|---|---|---|---|---|---|---|
| 3b.4.0 | SCSS test helper | S | - | 5 | `src/sass/restyle/sp_scss_test_utils.ts` | Exports `compileScss(path)`, `declsFor(css, sel)`, `tokenViolations(decls)` encoding the §1 lists (flags hex, rgb(), banned vars, `$` vars). Unit-tested on inline SCSS | `J src/sass/restyle` |
| 3b.4.1 | Token additions | S | - | 5 | `sp_tokens.ts`, `_sp_tokens.scss` (gen) | Add:<br>- `--sp-tooltip-text: #FFFFFF`<br>- `--sp-modal-overlay` (light .4 / dark .6 black)<br>- `--sp-button-hover`: `color-mix(in srgb, var(--sp-primary), white 12%)`<br>- `--sp-button-pressed`: same mix, black 12%<br>`--check` passes. Tests: names are in the right blocks; derived tokens have no hex | `node scripts/build_sp_tokens.mjs --check && J src/sass/tokens src/sass/restyle` |
| 3b.4.3 | Team sidebar + global header | M | - | 1 | `sass/layout/_team-sidebar.scss`, `global_header/global_header.scss`, `left_controls/left_controls.scss`, `header_icon_button/header_icon_button.scss`, `right_controls/right_control.scss` | **Team bar:**<br>- bg `--sp-appbar-bg`<br>- buttons 40 sq, radius 8<br>- hover/active nav tokens<br>**Header:**<br>- bg `--sp-app-bg`<br>- icon buttons 32, radius 4, ghost hover/pressed, icon secondary<br>**Search:**<br>- 32 high, bg `--sp-hover`, border `--sp-border`, radius 4, text 14 | `SL src/sass/layout/_team-sidebar.scss src/components/global_header/**/*.scss && J src/sass src/components/global_header` |
| 3b.4.4 | Left sidebar | L | - | 1 | `sass/layout/_sidebar-left.scss`, `sidebar/sidebar_header/sidebar_header.scss`, `sidebar/unread_channel_indicator/unread_channel_indicator.scss` | **Sidebar:** bg `--sp-nav-bg`<br>**Row:**<br>- radius 6, nav hover/selected<br>- 14 text at nav-text .8, unread 600<br>**Category header:** 12/600 at .5<br>**Chevron:** spring transform<br>**Badges:** radius 16, 11/600, mention vars<br>**Header title:** 16/600<br>**Constraint:** don't edit `_structure.scss` | `SL <3 files> && J src/sass src/components/sidebar` |
| 3b.4.5 | Shell surfaces + cards | M | - | 1 | `sass/base/_structure.scss` (rail blocks L135-401), `sass/layout/_content.scss` | **`#root`** with rail: bg `--sp-app-bg`<br>**Cards:**<br>- radius 8, border `--sp-divider`<br>- bg `--sp-panel-bg` (centre, RHS) or `--sp-nav-bg`<br>- gap `--sp-space-4`<br>**Tests:** extend `structure_*` | `SL <2 files> && J src/sass` |
| 3b.4.2 | App bar | M | Q1 | 1 | `product_rail/product_rail.scss` (+ `product_rail_huly.test.tsx` if Q1=68) | **Bar:**<br>- bg `--sp-appbar-bg`<br>- width 56 or `--sp-appbar-width`<br>**Item:**<br>- 40 sq, radius 8, icon 20<br>- nav hover/selected, selected icon primary<br>**Other:**<br>- unread dot `--sp-inbox-dot`<br>- divider `--sp-divider`<br>- avatar 32 | `SL src/components/product_rail/product_rail.scss && J src/sass src/components/product_rail` |
| 3b.4.6 | Channel header | M | - | 2 | `_headers.scss` (L5-589), `channel_header/channel_header_text_popover.scss`, `channel_header/channel_info_button.scss` | **Header:**<br>- height `--sp-header-height`, bg panel<br>- border-bottom divider<br>**Text:**<br>- title 16/600 caption<br>- description 12 secondary<br>**Icon buttons:** 32, radius 4, ghost hover, toggled `--sp-selected`<br>**Popover:** popup, radius 8, shadow popover | `SL src/sass/layout/_headers.scss src/components/channel_header/*.scss && J src/sass src/components/channel_header` |
| 3b.4.7 | Channel intro + mobile navbar | S | 3b.4.6 | 2 | `_headers.scss` (L596-699, L924-957) | **Intro:**<br>- title 20/600, body 14 content<br>- buttons 32, radius 4, ghost<br>**Navbar:** bg panel, border divider | same as 3b.4.6 |
| 3b.4.21 | Console sidebar | M | 3b.4.7 | 2 | `_headers.scss` (L700-923), `routes/_admin-console.scss` (L621-912), `components/_admin-sidebar-header.scss` | **Nav (same values as 3b.4.4):**<br>- bg nav, row 28, radius 6<br>- nav hover/selected<br>- section header 12/600 at .5<br>**Header:** height 56 | `SL <3 files> && J src/sass` |
| 3b.4.20 | Console variables | S | Q2 | 2 | `admin_console_base/_sys_css_variables.scss` | **Q2 = follow theme:** `--sys-*` point at tokens/slots<br>**Q2 = fixed light:** use the Huly light hexes<br>**Test:** no upstream hex (#1c58d9, #2389d7, #145dbf) | `SL <file> && J src/sass` |
| 3b.4.22 | Console body | L | 3b.4.21 | 2 | `routes/_admin-console.scss` (L5-620, L913-1147), `admin_console/list_table/list_table.scss` | **Page:** bg app<br>**Section card:**<br>- panel bg, divider border, radius 8<br>- padding 24, title 16/600, help 12 secondary<br>**Table:**<br>- header `--sp-table-header`, 32, 12/500<br>- row 40, divider, hover | `SL <2 files> && J src/sass src/components/admin_console/list_table` |
| 3b.4.8 | Post rows | L | - | 3 | `_post.scss` (`.post` L485-1860) | **Row:**<br>- padding 8x20, hover `--sp-hover`<br>- highlight `--sp-selected`<br>- pinned tint `rgba(var(--button-bg-rgb), .08)`<br>**Text:**<br>- author 14/600, time 12 tertiary<br>- body 14, line-height 1.5<br>**Code:** `--sp-code-bg`, radius 4<br>**Consecutive posts:** layout kept | `SL src/sass/components/_post.scss && J src/sass` |
| 3b.4.9 | Post list chrome, hover menu, reactions | M | 3b.4.8 | 3 | `_post.scss` (L5-484, L1861-2335), `_post-menu.scss`, `post_view/reaction/reaction.scss` | **Date separator:** 12/500, divider line<br>**New-messages line:** var<br>**Hover menu:**<br>- popup, border, radius 6, shadow popup<br>- buttons 24, ghost hover<br>**Reaction:**<br>- 24 high, radius 6, border, card bg<br>- own: primary tint + primary border<br>- text 12 | `SL <3 files> && J src/sass src/components/post_view/reaction` |
| 3b.4.10 | RHS + thread viewer | M | - | 3 | `_post-right.scss`, `layout/_sidebar-right.scss`, `threading/thread_viewer/thread_viewer.scss` | **RHS:** bg panel<br>**Header:**<br>- 56, divider<br>- title 16/600, subtitle 12<br>**Root divider:** divider<br>**Reply count:** 12/600 link | `SL <3 files> && J src/sass src/components/threading/thread_viewer` |
| 3b.4.11 | Threads list | M | - | 3 | `global_threads/global_threads.scss`, `thread_item/thread_item.scss`, `thread_pane/thread_pane.scss` | **Row:**<br>- list-row bg, hover, selected<br>- divider, padding 12x16<br>**Text:** title 14/600, preview 14 secondary, meta 12 tertiary<br>**Header:** 56 | `SL src/components/threading/global_threads/**/*.scss && J src/sass src/components/threading/global_threads` |
| 3b.4.27 | Search + files | L | - | 3 | `_search.scss`, `search_results/search_results.scss`, `search_results/messages_or_files_selector.scss`, `file_search_results/file_search_result_item.scss`, `_files.scss` | **Input:** 32, hover bg, radius 4, focus border<br>**Tabs:** 32, active underline primary<br>**Rows:** hover<br>**File card/chip** (includes composer previews):<br>- card bg/border, radius 8<br>- name 14/500, meta 12 | `SL <5 files> && J src/sass src/components/search_results src/components/file_search_results` |
| 3b.4.12 | Composer box | M | (3b.4.1 for test) | 1 | `advanced_text_editor.scss`, `wysiwyg_editor/wysiwyg_editor.scss`, `send_button/send_button.scss`, `help_button/help_button.scss` | **Box:**<br>- panel bg, border, radius 8<br>- focus-within `--sp-focus`, padding 12x16<br>**Text:** 14 caption, placeholder token<br>**Toolbar buttons:** 32, radius 4, ghost<br>**Send button:**<br>- primary, hover `--sp-button-hover`<br>- disabled `--sp-text-disabled`<br>**Constraint:** don't edit `_post.scss` or `_files.scss` | `SL <4 files> && J src/sass src/components/advanced_text_editor` |
| 3b.4.13 | Composer extras | S | 3b.4.12 | 1 | `send_post_options/style.scss`, `priority_labels/priority_labels.scss`, `unified_labels_wrapper.scss`, `post_box_indicator/style.scss`, `scheduled_post_indicator/scheduled_post_indicator.scss` | **Pills:** radius 4, 11/600<br>**Indicators:** 12 secondary<br>**Options menu:** popup tokens | `SL <5 files> && J src/sass src/components/advanced_text_editor` |
| 3b.4.28 | Toasts | M | - | 1 | `toast/toast.scss`, `info_toast/info_toast.scss`, `hint-toast/hint_toast.scss`, `scroll_to_bottom_toast/scroll_to_bottom_toast.scss`, `feature_toast/feature_toast.scss` | **Toast:**<br>- popup, border, radius 8<br>- shadow popover, text 14<br>**Action:** 24, link/primary<br>**Enter motion:** duration-transform + ease | `SL <5 files> && J src/sass <5 dirs>` |
| 3b.4.14 | Menus + autocomplete | L | - | 4 | `menu/menu.scss`, `widgets/menu/menu.scss`, `widgets/menu/menu_items/menu_item.scss`, `_dropdown.scss`, `_suggestion-list.scss` | **Container:**<br>- popup, divider border, radius 8<br>- shadow popup, padding 4<br>**Item:**<br>- 32, radius 4, padding 0 8<br>- 14 caption, hover `--sp-popup-hover`<br>**Destructive item:** `--error-text`<br>**Separator:** divider<br>**Group header:** 12/600 tertiary | `SL <5 files> && J src/sass src/components/menu src/components/widgets/menu` |
| 3b.4.15 | Popovers + tooltips | M | 3b.4.1 | 4 | `_popover.scss`, `_tooltip.scss`, `../platform/shared/src/components/tooltip/with_tooltip.css`, `plugin_link_tooltip/plugin_link_tooltip.scss` | **Popover:** popup, radius 8, shadow popover, header popup-header<br>**Tooltip:**<br>- tooltip-bg/text, radius 4, 12/500<br>- padding 4x8, shadow popup<br>- shortcut chip as a color-mix of tooltip-text | `SL <4 files> && J src/sass` |
| 3b.4.16 | Base modals | L | 3b.4.1 | 4 | `_modal.scss`, `../platform/components/src/generic_modal/generic_modal.scss` | **Backdrop:** overlay<br>**Dialog:** popup, radius 8, shadow modal, divider border<br>**Header:** padding 20x24, title 18/600<br>**Body:** 14 content<br>**Footer:** gap 8, buttons 32<br>**Close button:** 32 ghost | `SL <2 files> && J src/sass` |
| 3b.4.17 | Settings + confirm modals | M | 3b.4.16 | 4 | `_settings-modal.scss`, `routes/_settings.scss`, `confirm_modal.scss` | **Settings nav:** nav values on popup<br>**Section rows:** divider, title 14/600, description 12<br>**Confirm modal:** follows 3b.4.16 | `SL <3 files> && J src/sass` |
| 3b.4.18 | Buttons | M | 3b.4.1 | 4 | `_buttons.scss`, `threading/common/button/button.scss` | **Sizes:**<br>- heights 24/32/40, radius 4<br>- text 14/500 (12 small)<br>**Primary:** button-hover / button-pressed<br>**Secondary:** border + ghost<br>**Tertiary:** primary tint<br>**Danger:** negative / negative-hover<br>**Focus:** 2px `--sp-focus`<br>**Disabled:** text-disabled | `SL <2 files> && J src/sass src/components/threading/common` |
| 3b.4.19 | Inputs + forms | M | - | 4 | `_inputs.scss`, `_forms.scss`, `widgets/inputs/input/input.scss`, `url_input/url_input.scss`, `password_input/password_input.scss` | **Input:**<br>- 32 (40 large), transparent bg<br>- border, radius 4<br>- hover border text-base .16, focus `--sp-focus`<br>**Text:**<br>- 14, placeholder token<br>- label 12/500, error `--error-text`<br>**Checked controls:** primary | `SL <files> && J src/sass src/components/widgets/inputs` |
| 3b.4.23 | Unthemed pages follow OS scheme | S | - | 5 | `theme_provider/theme_provider.tsx`, `theme_provider.test.tsx` | **Theme:** `prefers-color-scheme` dark → `sticky_pigeon_dark`, else light; live change; `data-sp-theme` set<br>**Unchanged:** themed pages | `J src/components/theme_provider` |
| 3b.4.24 | Login, signup, MFA | M | - | 5 | `login/login.scss`, `login/login_mfa.scss`, `signup/signup.scss`, `routes/_signup.scss` | **Page:** app bg<br>**Card:** panel, divider border, radius 8, shadow popup, padding 32<br>**Text:** title 20/600, subtitle 14<br>**Inputs and buttons:** 40, full width, radius 4<br>**Links:** link | `SL <4 files> && J src/sass src/components/login src/components/signup` |
| 3b.4.25 | Auth chrome + error page | M | - | 5 | `header_footer_route/header.scss`, `footer.scss`, `header_footer_route.scss`, `routes/_error-page.scss`, `external_login_button/external_login_button.scss` | **Header:** transparent over app bg<br>**Footer:** 12 tertiary<br>**Error page:** title 20/600, body 14<br>**SSO button:** 40, border, radius 4, hover | `SL <5 files> && J src/sass src/components/header_footer_route` |
| 3b.4.30 | Loader colours | S | - | 5 | `pigeon_loader/pigeon_loader.scss`, `pigeon_loader.tsx`, `pigeon_loader_edge.test.tsx` | **Colours:**<br>- body `var(--sp-text-content)`<br>- accent `var(--sp-primary, #205DC2)`; `--sp-loader-accent` removed<br>**Tests:**<br>- update L135<br>- `initial_loading_screen.css` bg hexes equal the light/dark `--sp-app-bg` | `SL src/components/pigeon_loader/pigeon_loader.scss && J src/components/pigeon_loader src/components/initial_loading_screen` |
| 3b.4.31-33 | Email templates, groups 1-3 | S each | - | 5 | **G1:** `invite_body.html/.mjml`, `reset_body.html`, `verify_body.html`, `welcome_body.html`<br>**G2:** `license_notification.html/.mjml`, `ip_filters_changed.html/.mjml`, `messages_notification.html`<br>**G3:** `cloud_welcome_email.html`, `email_change_verify_body.html`, `unsupported_browser.html` | **Colour map (ADR-044):**<br>- #1C58D9→#205DC2<br>- #145DBF→#1C52AB<br>- #2389D7→#205DC2<br>- #6DA4EB→#5190EC<br>- #3F4350/#3D3C40→#333333<br>**Files:** `.mjml` and `.html` edited identically | `cd server/templates && ! grep -liE "#1C58D9\|#145DBF\|#2389D7\|#6DA4EB\|#3F4350\|#3D3C40" <files>` |
| 3b.4.26 | Emoji picker | M | - | 2 | `_emoticons.scss`, `_emoji-picker-tabs.scss` | **Picker:** popup, radius 8, shadow popup<br>**Search:** as 3b.4.19<br>**Cells:** 32, radius 4, hover popup-hover<br>**Category header:** 12/600<br>**Tabs:** underline primary | `SL <2 files> && J src/sass` |
| 3b.4.29 | Banners | S | - | 2 | `_announcement-bar.scss`, `alert_banner/alert_banner.scss`, `_alerts.scss` | **Bar:** 32, 14/500<br>**States:** info/success/warning/danger use primary/positive/warning/negative (fills or color-mix tints)<br>**Alert banner:** radius 8, border | `SL <3 files> && J src/sass src/components/alert_banner` |
| 3b.5.2 | `style_tokens.ts` | S | - | 5 | `webapp/workbench/src/style_tokens.ts` | **Contents:**<br>- names only (ADR-050): `var(--sp-…)` for every value the 23 files need<br>- includes `--error-text`→`--sp-error`, `--away-indicator`→`--sp-away`, `--mention-bg`/`--sidebar-text-active-border`→`--sp-primary`<br>**Tests:**<br>- every value matches `^var\(--sp-[a-z0-9-]+\)$`<br>- every name exists in `_sp_tokens.scss`<br>**Ownership:** groups only import | `jest "style_tokens" && tsc` |
| 3b.5.3 | Calendar | M | 3b.5.2 | 1 | `calendar_main.tsx`, `event_dialog.tsx`, `month_grid.tsx`, `time_grid.tsx`, `planner_main.tsx` | **Values:** no `var(--` or hex left; all through `style_tokens`<br>**Default colour:** `DEFAULT_COLOR`→`--sp-text-tertiary`<br>**Tests:** existing stay green | jest regex `calendar_main\|event_dialog\|month_grid\|time_grid\|planner_main` + tsc |
| 3b.5.4 | Docs | M | 3b.5.2 | 2 | `docs_main.tsx`, `docs_nav.tsx`, `doc_aside.tsx`, `doc_editor.tsx`, `backlinks.tsx` | **Base:** same as 3b.5.3<br>**Nav:** nav hover/selected, radius 6 | regex `docs_main\|docs_nav\|doc_aside\|doc_editor\|backlinks` |
| 3b.5.5 | Misc workbench | M | 3b.5.2 | 2 | `doc_link_picker.tsx`, `inbox_main.tsx`, `create_project_modal.tsx`, `filter_bar.tsx`, `project_nav.tsx` | **Base:** same as 3b.5.3 | regex `doc_link_picker\|inbox_main\|create_project_modal\|filter_bar\|project_nav` |
| 3b.5.6 | Tracker list rows | M | 3b.5.2 | 3 | `issue_list.tsx`, `issue_table.tsx`, `issue_search.tsx`, `tracker_main.tsx` | **Row:**<br>- min 40, divider, hover, selected<br>- padding 0 12<br>**Text:** id 12 tertiary, title 14<br>**Table header:** 32, 12/500<br>**Priority:** error/warning/primary | regex `issue_list\|issue_table\|issue_search\|tracker_main` |
| 3b.5.7 | Tracker board + aside | M | 3b.5.2 | 4 | `issue_board.tsx`, `issue_aside.tsx` | **Card:**<br>- card bg/border, radius 8, padding 12<br>- hover border<br>**Columns:**<br>- gap 8<br>- header 14/600 + count 12<br>**Aside:** panel, divider | regex `issue_board\|issue_aside` |
| 3b.5.1 | Label palette tokens | S | 3b.4.1, Q3 | 5 | `sp_tokens.ts`, `_sp_tokens.scss` | **Tokens:** 24 shared `--sp-label-<name>`, values supplied in the brief<br>**Tests:** exactly 24, valid, unique | same as 3b.4.1 |
| 3b.5.8 | Tracker labels on palette | M | 3b.5.1, 3b.5.2 | 5 | `meta_manager.tsx`, `meta_pickers.tsx`, `style_tokens.ts` | **Palette:** 24 swatches via `var(--sp-label-*)`<br>**Pick:** stores the resolved hex via `getComputedStyle`<br>**Defaults:** label 1; native colour input stays<br>**Tests:**<br>- empty property → disabled, never stores `''`<br>- keyboard works | regex `meta_manager\|meta_pickers\|style_tokens` |

## 3. Balance and first wave
| Dev | Queue | Points |
|---|---|---|
| 1 | 4.3 → 4.4 → 4.5 → 4.2 (Q1) → 4.12 → 4.13 → 4.28 → 5.3 | 16 |
| 2 | 4.6 → 4.7 → 4.21 → 4.20 (Q2) → 4.22 → 4.26 → 4.29 → 5.4 → 5.5 | 16 |
| 3 | 4.8 → 4.9 → 4.10 → 4.11 → 4.27 → 5.6 | 14 |
| 4 | 4.14 → 4.15 → 4.16 → 4.17 → 4.18 → 4.19 → 5.7 | 16 |
| 5 | 4.0 → 4.1 → 5.2 → 4.23 → 4.30 → 4.24 → 4.25 → 4.31 → 4.32 → 4.33 → 5.1 (Q3) → 5.8 | 15 |

**First wave:** 3b.4.0 and 3b.4.1 (Dev 5, in order), 3b.4.3, 3b.4.6, 3b.4.8 and 3b.4.14. They share no files.

## 4. Visual audits (separate batch, blocked on disk)
| Audit | Covers |
|---|---|
| V1 | Shell and headers |
| V2 | Posts and composer |
| V3 | Overlays and controls |
| V4 | Console |
| V5 | Auth pages and loader |
| V6 | Emoji, search and files |
| V7 | Workbench |
| VE | Emails (not blocked: static HTML) |
| VF | Final audit; also closes 3b.3.6, including plugin screens and the favourite star |

A failure raises a fix sub-task on the developer who owns the files.

## 5. Shared files and sequencing
- **`_post.scss`:** Dev 3 only (4.8 then 4.9). Composer sub-tasks don't touch it.
- **`_headers.scss`:** Dev 2 only (4.6 → 4.7 → 4.21).
- **`_admin-console.scss`:** Dev 2 (4.21 → 4.22).
- **`_structure.scss`:** only 4.5.
- **`_files.scss`:** only 4.27.
- **`_post-right.scss` and `_sidebar-right.scss`:** only 4.10.
- **Token files** (`sp_tokens.ts`, `style_tokens.ts`): Dev 5 only.
- **Tests asserting old values:** `product_rail_huly.test.tsx` (Q1), `pigeon_loader_edge.test.tsx:135` (4.30), `theme_provider.test.tsx` (4.23).
- **Working tree:** use the main tree, not worktrees, because disk is short. No file appears in two queues, and commits stage by file name.
- **Heavy jobs:** one `jest src/sass` at a time.
- **Untouched legacy rules:** stay on the compass bridge (YAGNI).

## 6. ADR candidates
- **A.** Token-use rule (§1), enforced by the 3b.4.0 helper.
- **B.** Derived button states via `color-mix`.
- **C.** Labels picked from `--sp-label-*`, stored as resolved `#rrggbb`.
- **D.** Unthemed pages follow `prefers-color-scheme`.
- **E.** Console theming, after Q2.

## 7. Open questions
- **Q1:** app bar 56px or Huly 68px.
- **Q2:** console follows the user theme, or stays fixed light.
- **Q3:** source of the 24 label colours.
- **Q4:** disk space for the visual batch.

## 8. Review changes (independent Opus review, 2026-12-16; these override §0-§7)
1. **Frozen-diff tests.** `icon_fill_to_color_edge.test.ts` and `icon_fill_to_color_in_edge.test.ts` pin the 3b.3.7 diff through `__fixtures__/icon_fill_to_color_{a_h,i_n}.json`. 14 plan files are pinned: `_post`, `_headers`, `_team-sidebar`, `_admin-console`, `_search`, `_suggestion-list`, `_emoticons`, `_emoji-picker-tabs`, `menu_item`, `advanced_text_editor`, `send_button`, `left_controls`, `reaction`, `product_rail`. Rule (ADR-054): a sub-task that changes a pinned line updates that file's fixture entries in the same sub-task. The test writer does this, re-running the generator for that file only. The invariant checks stay unchanged: no unguarded svg `fill`, no unresolved `v()`, compile.
2. **Other existing assertions that change.**

   | Sub-task | Assertions |
   |---|---|
   | 3b.4.5 | `structure_panels.test.ts:88,121-122`, `structure_panels_edge.test.ts:469,546` |
   | 3b.4.2 | `product_rail_huly.test.tsx:207,211-217` (always), plus the 56px assertion (Q1 = 68) |
   | 3b.4.30 | `pigeon_loader_edge.test.tsx:137` |
   | 3b.5.8 | `workbench/src/components/meta_manager.test.tsx:107` |
   | 3b.4.1 | `sp_tokens_edges.test.ts:332-352` |
3. **3b.4.30.**
   - Keep `--sp-loader-accent`, because the pre-React page has no token CSS.
   - Change only `pigeon_loader.tsx:56` to `var(--sp-loader-accent, var(--sp-primary, #205DC2))`, plus `__fixtures__/pigeon.svg:9` and the edge test.
   - Drop the "bg hexes" AC, which `initial_loading_screen_edge.test.ts:547-558` already covers.
4. **Email verify.** Use unescaped `|`, from the repo root: `! grep -liE "#1C58D9|#145DBF|#2389D7|#6DA4EB|#3F4350|#3D3C40" server/templates/<files>`.
5. **Email scope.**
   - Add `email_info.html`, `unsupported_desktop_app.html` (extra hexes #1E325C, #1C6FBC, #2962FF, #1E53E6), and `partials/style.css`, `partials/message_attachment.css`, `partials/message_attachment.html`.
   - The `.mjml` sources and partials are the truth, because `server/templates/Makefile` rebuilds the `.html` files. Edit the source and its built `.html` identically.
   - Mapping (ADR-055):
     - #1C58D9 and #2389D7 → #205DC2
     - #145DBF → #1C52AB
     - #6DA4EB → #5190EC
     - #3F4350 and #3D3C40 → #333333
     - #1E325C → #1C52AB
     - #1C6FBC, #2962FF and #1E53E6 → #205DC2
   - Regroup into 4 groups of ≤5 files: 3b.4.31-34.
6. **Composer container.** 3b.4.9 (Dev 3) also owns `.textarea-wrapper` (`_post.scss` L37-134) and `.post-create__container` (L249+). It applies the 3b.4.12 box values there: panel bg, 1px `--sp-border`, radius 8, focus-within `--sp-focus`.
7. **`_headers.scss` ranges.**
   - 3b.4.7 covers L596-695.
   - 3b.4.21 covers L697-923. That block also styles `.sidebar--left` / `#SidebarContainer .team__header`. 3b.4.21 must reuse exactly the 3b.4.4 nav values and runs after 3b.4.4 has landed. V1 checks the main sidebar.
   - L590-595 has no colour rules and needs nothing.
8. **`_structure.scss`.** The 3b.4.5 range becomes L92-416, which includes the body bg (L92-94) and the `#channel_view` card (L403-416).
9. **Custom themes.**
   - 3b.4.1 makes `--sp-focus` per-theme: the built-in hex for built-in themes, `var(--button-bg)` for `custom-*`.
   - Danger uses the allowed `--error-text` and its `-rgb` tints, not `--sp-negative*`.
   - `--sidebar-text-hover-bg` moves to the allowed list, because it is a theme-editor slot.
   - 3b.4.1 adds alias tokens `--sp-error-text: var(--error-text)`, `--sp-mention-bg: var(--mention-bg)` and `--sp-nav-active: var(--sidebar-text-active-border)`. 3b.5.2 maps to these.
   - 3b.4.17 settings nav uses `--sp-hover`/`--sp-selected`, not nav tokens.
10. **Global header.** 3b.4.3 keeps the header bg on its current sidebar-header/teambar family, so `--global-header-text` stays readable. Only sizes, radii and hover states change.
11. **`color-mix`.** The targets are Chrome 110, Firefox 102 and Safari 16.4, and `color-mix` needs Chrome 111 / Firefox 113.
    - Follow ADR-043: fixed hexes in the `light`/`dark` blocks, `color-mix` only in `custom-*`.
    - `--sp-modal-overlay`, `--sp-button-hover` and `--sp-button-pressed` are declared in all four theme blocks, keeping identical key sets (`docs/design-system.md:14`).
    - Built-in values: light button-hover/pressed reuse the existing `--sp-primary-hover` #3575DE and `--sp-primary-pressed` #1C52AB. Dark is the same 12% white/black mix of #5190EC, precomputed to a literal hex by the generator. Overlay is light rgba(0,0,0,.4) / dark rgba(0,0,0,.6).
    - The 3b.4.15 tooltip chip uses `rgba(255,255,255,.1)` through a token `--sp-tooltip-chip`, added in 3b.4.1.
12. **Verify commands.**
    - Briefs spell out every file; no placeholders.
    - Globs are quoted so stylelint expands them.
    - `generic_modal.scss` already has 7 `order/properties-order` errors on master, so 3b.4.16 runs `stylelint --fix` on it first.
    - `platform/shared` has its own `.stylelintrc.json`, which corrects §0.
13. **Workbench chips.**
    - `DEFAULT_COLOR` becomes a solid neutral label token from 3b.5.1, not `--sp-text-tertiary`.
    - White chip text on user colours stays, via a token `chipText` that maps to `--sp-tooltip-text`.
    - 22 files carry `var(--`.
14. **Labels.**
    - 3b.5.1 declares 24 literal `#rrggbb` values in one theme-independent `:root` block, with no `var()` or `color-mix`.
    - 3b.5.8 trims and lowercases the resolved value, and checks it against `^#[0-9a-f]{6}$` before saving.
    - Tests inject the tokens with `documentElement.style.setProperty`.
15. **Missing areas: three new sub-tasks for Dev 3, after 3b.4.27.**

    | Sub-task | Area | Files |
    |---|---|---|
    | 3b.4.35 | Channel switcher + browse channels | `_channel-switcher.scss`, `browse_channels/browse_channels.scss` |
    | 3b.4.36 | Profile popover + channel members RHS | `profile_popover/profile_popover.scss`, `channel_members_rhs/*.scss` (≤3 files) |
    | 3b.4.37 | User settings modal + marketplace + drafts | `user_settings/modal/user_settings_modal.scss`, `plugin_marketplace/marketplace_modal.scss`, `drafts/drafts.scss` (≤5) |

    All three use the 3b.4.14/3b.4.16 values. `more_direct_channels` and `new_channel_modal` are checked in V3.
16. **Ordering.**
    - 3b.4.21 depends on 3b.4.4 and 3b.4.7. Q2 = follow theme, so the theme-following nav tokens are correct there.
    - The 3b.4.0 helper loads `sass.node.js` explicitly, as `structure_shell.test.ts:23-41` does, with `loadPaths: [src/sass]`.
