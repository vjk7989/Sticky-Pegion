# Phase 3b VF: final visual audit

- **Date:** 2026-12-17.
- **Build:** master `31499906`, no grid workaround injected.
- **New shots:** `G:/saas-run/preview/screens/3b7/` (137, plus `probe.json`). **Old shots:** `G:/saas-run/preview/screens/3b/`.
- **Baseline:** `VISUAL-AUDIT.md` (82 items: the grid P0, R1–R6, V1–V7, VE). Plan: `docs/plans/phase-3b7-visual-fixes.md`.
- **Method:** shots viewed at 1x, small details cropped at 3–4x, contrast and sizes measured from pixels. Pixel contrast of small text reads slightly low; values within about 0.3 of 4.5 are borderline.
- **Who looked:** V1, V2, V3, V5 and VE by the judge. V4+V6 and V7 by two forked judges, whose P0 and font claims the judge re-checked on crops.

## Verdict

**Phase 3b is not visually done.** Two dark-theme P0s remain in the console, and seven P1 groups remain. See "Must fix first" at the end.

| Verdict | Count |
|---|---|
| FIXED | 42 |
| PARTLY | 20 |
| NOT FIXED | 4 |
| DEFERRED (plan or ADR, not worse) | 16 |
| REGRESSED | 0 |

## Findings

File names are relative to `3b7/`; each exists as `-light.png` and `-dark.png` unless a theme is named. The same names exist in `3b/` for the old state.

### Grid and root causes

| ID | Verdict | Files | Evidence |
|---|---|---|---|
| 3b.V1.1 grid (P0) | FIXED | `V1/shell-as-is-*`, `probe.json` | Header row is 44px and content starts under it with no injected style. Rows: `0 0 0 44px 856px 0 0`. |
| R1 primary as text on dark | PARTLY | `V2/thread-rhs-dark`, `V3/members-rhs-dark`, `V1/search-box-focused-dark`, `V4/users-list-dark` | Links, reaction counts, settings tab, rail icon, header buttons and calendar "today" are `#6AA0F0`. Still `#205DC2` on dark: "Following" (2.77:1), "Manage" (2.77:1), the search "Messages" tab (2.77:1), console role links (2.91:1). |
| R2 controls without dark styling | PARTLY | `V4/users-list-dark`, `V4/user-detail-dark` | Auth, console inputs and workbench controls are themed. Two console widgets are still white (V4-1, V4-2). |
| R3 broken icons | FIXED | `V1/shell-as-is-*`, `V3/settings-display-*`, `V6/search-messages-*` | Documents icon, chevrons, settings tab icons and the search clear button all draw correctly. |
| R4 Metropolis | FIXED | all, `probe.json` | No Metropolis seen. Probed headings compute to IBM Plex Sans. |
| R5 legacy blues | FIXED | all | Sampled blue text is `#205DC2` (light) or `#6AA0F0` (dark). `#1C58D9` is left only as the fill of the existing seeded calendar (no migration, by plan). |
| R6 tertiary on meaningful labels | PARTLY | `V1/shell-as-is-*`, `V3/marketplace-*`, `V7/calendar-month-*` | Sidebar, emoji and console headers and issue IDs are at secondary. Left: marketplace description, other-month dates, members-panel section headers. |

### V1 Shell and headers

| ID | Verdict | Files | Evidence |
|---|---|---|---|
| V1-1 | FIXED | `V1/shell-as-is-*`, `V7/docs-page-*` | Outlined file icon in idle and active states. |
| V1-2 | NOT FIXED | `V1/shell-as-is-*` (rail, top left) | Team initials "PI" still render in a serif fallback face. |
| V1-3 | FIXED | `V1/shell-as-is-*` | Pencil and count sit side by side, no blue pill. |
| V1-4 | FIXED | `V1/shell-as-is-*` | Category headers 5.23:1 light, 6.74:1 dark. |
| V1-5 | PARTLY | `V1/shell-as-is-*` | Unselected rows 6.67:1 and 8.07:1. The light "Find channel" placeholder is unchanged at 3.87:1 (dark 5.16:1). |
| V1-6 | FIXED | `V1/shell-as-is-*` | Team-name chevron is full size. |
| V1-7 | DEFERRED | `V1/shell-full-light` | Sidebar card is still 262px. |
| V1-8 | DEFERRED | `V1/shell-full-dark` | System bot avatar still has a white square. |
| V1-9 | DEFERRED | `V1/shell-full-*`, `V6/search-messages-*` | Idle fill unchanged (`#DEDEE1`). With a value typed the fill is darker (`#CACACD` light, `#3B3C3E` dark, fork measurement); see new issue N15. |
| V1-10 | NOT FIXED | `V1/search-box-focused-dark`, `V6/search-typing-dark` | Active "Messages" tab is still `#205DC2` on `#171C26`, 2.77:1. |

### V2 Posts and composer

| ID | Verdict | Files | Evidence |
|---|---|---|---|
| V2-1 | PARTLY | `V2/composer-tour-dot-*`, `V2/composer-formatting-bar-dark`, `V1/mobile600-fixed-light` | The dot is now the tokenised tour dot (blue) and no longer covers the "+" glyph. It sits on the button's top-right corner, and its pulse halo overlaps the first letters of the placeholder and of typed text. |
| V2-2 | FIXED | `V2/channel-posts-mid-*` | One rounded surface (`#F2F2F2` light, `#262F40` dark), a light syntax theme in light, no bands. |
| V2-3 | PARTLY | `V1/shell-as-is-dark`, `V2/thread-rhs-dark` | Reaction counts are `#6AA0F0` (6.42:1). "Following" is still `#205DC2`, 2.77:1. |
| V2-4 | FIXED | `V2/channel-posts-mid-light` | Light links `#205DC2`, 6.17:1. |
| V2-5 | FIXED | `V1/shell-full-light` | Separator `#C43E26`, 5.17:1. |
| V2-6 | DEFERRED | `V1/shell-as-is-*` | File meta 2.8:1 and 3.69:1, unchanged. |
| V2-7 | FIXED | `V1/shell-as-is-*` | Composer placeholder 4.54:1 light, 5.9:1 dark. |
| V2-8 | DEFERRED | `V2/thread-rhs-dark` | Root post still sits at the bottom of the panel. |
| V2-9 | DEFERRED | `V1/shell-full-*` | "Invite others" label unchanged. |

### V3 Overlays and controls

| ID | Verdict | Files | Evidence |
|---|---|---|---|
| V3-1 | FIXED | `V3/settings-display-*`, `V3/profile-popover-dark` | Tab icons full size; popover action is a real icon. |
| V3-2 | FIXED | `V3/browse-channels-light` | No empty footer, last row whole, 1px dividers. |
| V3-3 | FIXED | `V3/create-channel-modal-*` | Category dropdown border is closed on all four sides. |
| V3-4 | FIXED | `V3/tooltip-*`, `probe.json` | Tooltip is `#444248` (light) and `#2C3139` (dark), white text. |
| V3-5 | FIXED | `V3/product-menu-dark` | No edition item. |
| V3-6 | PARTLY | `V3/marketplace-*` | Banner and external link are gone. Plugin description is still 2.38:1 light, 2.95:1 dark. |
| V3-7 | PARTLY | `V3/settings-display-dark`, `V3/settings-notifications-*` | Active tab is `#6AA0F0`, 4.98:1. "Permission requi…" is still truncated and `#D24B4E`: 3.9:1 light, 3.41:1 dark. |
| V3-8 | FIXED | `V3/channel-header-menu-*` | Destructive items `#B34139` (5.63:1) and `#F47171` (5.6:1). |
| V3-9 | FIXED | `V3/browse-channels-*` | "Joined" 4.92:1 and 5.25:1; purpose 5.25:1 and 6.09:1. |
| V3-10 | FIXED | `V3/channel-header-menu-dark`, `V3/product-menu-dark` | Rows on a 32px pitch. |
| V3-11 | PARTLY | `V3/create-channel-modal-*`, `V3/settings-display-theme-edit-dark` | Modal footer buttons are 32px. Settings Save and Cancel are 40px. Modal inputs are 36–38px. |
| V3-12 | DEFERRED | `V3/emoji-picker-dark` | GIFs tab, preview and skin-tone boxes still mismatch. |
| V3-13 | FIXED | `V3/drafts-page-*` | "In: …" 4.85:1 light, 5.76:1 dark. |
| V3-14 | FIXED | `V3/members-rhs-*` | Panel captured and themed in both themes. Two leftovers are listed as N1 and N9. |

### V4 Console (fork, re-checked)

| ID | Verdict | Files | Evidence |
|---|---|---|---|
| V4-1 (P0) | PARTLY | `V4/users-list-dark` | Search input is themed and 32px. The Columns and Duration value boxes are still solid white with `#D0D1D1` text, 1.53:1. |
| V4-2 (P0) | PARTLY | `V4/user-detail-dark` | Inputs are dark and the shield icon shows. The Team Membership row is still `#F4F4F6` with light text, 1.39:1. |
| V4-3 | FIXED | `V4/settings-customization-dark` | Inputs transparent with a border, text 11.7:1. |
| V4-4 | PARTLY | `V4/users-list-*` | Name links are `#205DC2` and `#6AA0F0`. Role links in the Actions column are still `#205DC2` on dark, 2.91:1. |
| V4-5 | FIXED | `V4/settings-customization-*` | No "Mattermost Community" in any shot. |
| V4-6 | PARTLY | `V4/settings-roles-*`, `V4/user-detail-*` | Key icons and gated sidebar items are gone. The roles page still shows "…with Sticky Pigeon Enterprise", "Contact sales" and "Learn more". "Manage User Settings" still has a key icon. The Export badge is in no shot. |
| V4-7 | PARTLY | `V4/users-list-*`, `V4/user-detail-*` | Section headers 5.23:1 and 6.74:1. "Revoke All Sessions" is unchanged at `#CB4B42`: 4.1:1 light, 3.7:1 dark. |
| V4-8 | PARTLY | all V4 | Inputs and selects 32px, chevrons about 12px. Buttons are still 40px and the rows-per-page select 36px. |

### V5 Auth pages and loader

| ID | Verdict | Files | Evidence |
|---|---|---|---|
| Known: white inputs, navy headline, dark logo | FIXED | `V5/login-dark`, `V5/signup-light` | Transparent inputs, headline `#D0D1D1` (11.7:1), white logo in dark. |
| V5-1 (P0) | FIXED | `V5/login-error-dark` | Typed text is light on `#161719`. |
| V5-2 (P0) | FIXED | `V5/password-reset-dark` | Page is dark (`#161719`). The older layout stays (deferred). |
| V5-3 (P0) | FIXED | `V5/signup-*` | "Already have an account?" 4.94:1 light, 6.6:1 dark. |
| V5-4 | FIXED | `V5/login-*` | Headline is IBM Plex Sans in `--sp-text-caption`. |
| V5-5 | FIXED | `V5/login-*`, `V5/password-reset-dark` | "© 2026 Sticky Pigeon" on both layouts. |
| V5-6 | FIXED | `V5/login-*` | No edition badge. |
| V5-7 | PARTLY | `V5/error-page-*`, `V5/error-page-generic-*` | Copy is clean (no "Google+ API", no forum link). Layout is deferred. The page is white in dark; see N2. |
| V5-8 | FIXED | `V5/login-error-light` | Links 5.47–6.17:1. Footer text 2.76:1 was dropped by the plan (meta). |
| V5-9 | FIXED | all V5 | No `#166DE0`. |
| V5-10 | FIXED | `V5/login-error-*` | Judged live: the notch is closed in the error state in both themes, with the label on the border line. Inputs stay 40px (auth height). |
| Pigeon loader | OK | `V5/pigeon-loader-*` | No Mattermost mark. |

### V6 Emoji, search, files (fork)

| ID | Verdict | Files | Evidence |
|---|---|---|---|
| V6-1 | FIXED | `V6/search-messages-*` | Clear button is a disc with a cut-out x. |
| V6-2 | FIXED | `V6/search-typing-*` | Icon before "Clear" is about 14px. |
| V6-3 | DEFERRED | `V6/search-messages-*` | Highlight colours unchanged. |
| V6-4 | DEFERRED | `V6/search-messages-*`, `V6/search-files-*` | "Jump" and timestamps unchanged. |
| V6-5 | FIXED | `V3/emoji-picker-*` | Category headers 5.25:1 and 6.09:1; search placeholder 4.54:1 and 5.45:1. |
| Recapture `search-files-query` | Done | `V6/search-files-query-*` | Real file results for "png" (one card with thumbnail), clean in both themes. |

### V7 Workbench (fork, spot-checked)

| ID | Verdict | Files | Evidence |
|---|---|---|---|
| V7-1 (P0) | FIXED | `V7/issue-aside-list-dark`, `V7/issue-aside-board-dark` | Selects transparent with a border, light text, 32px. |
| V7-2 (P0) | FIXED | `V7/label-manager-dark`, `V7/project-modal-dark`, `V7/calendar-event-dialog-dark` | No white buttons; picker icons visible. |
| V7-3 | FIXED | same, `-light` | Themed 32px controls, 14px text, "Add label" on one line. |
| V7-4 | FIXED | `V7/tracker-list-*` | Six 32px themed selects at 14px. |
| V7-5 | DEFERRED | `V7/calendar-month-*` | Event fill is `#1C58D9`: the existing seeded calendar. The new default cannot be judged here. |
| V7-6 | FIXED | `V7/docs-nav-*` | Real 16px icons and chevron carets. |
| V7-7 | PARTLY | `V7/tracker-list-*`, `V7/docs-page-*`, `V7/calendar-month-*`, `V7/planner-*` | Two cards with an 8px gap everywhere. Navigator is 282px on tracker and docs, 280px on calendar and planner. |
| V7-8 | PARTLY | `V7/tracker-list-*`, `V7/docs-page-*` | Page and modal titles are about 20px semibold Plex. The docs page title is still about 28–30px. |
| V7-9 | PARTLY | `V7/tracker-list-*`, `V7/calendar-month-*` | Issue IDs 5.25:1 and 6.6:1. Breadcrumbs are 3.32:1 light. Other-month dates are 2.22:1 light, 2.89:1 dark. |
| V7-10 … V7-14 | DEFERRED | `V7/tracker-table-*`, `V7/docs-page-*`, `V7/inbox-*` | Unchanged, not worse. |
| Known: empty global header | DEFERRED | all V7 | Unchanged. |
| Known: 12h/24h mix | PARTLY | `V7/calendar-week-*`, `V7/docs-aside-history-light` | Calendar is all 24-hour. The docs history row still reads "10:30:26 pm". |

### VE Emails

| ID | Verdict | Files | Evidence |
|---|---|---|---|
| VE-1 | NOT FIXED | `VE/reset_body-light` | Still no grey page and no card. No sub-task covered it. |
| VE-2 | NOT FIXED | all VE | Not judgeable: the three shots are byte-identical to the old ones and still show raw `{{.Props…}}` templates with broken images. The rendered-sample recapture was not done. |

## New issues

| # | Sev | File and area | What is wrong | Likely CSS area |
|---|---|---|---|---|
| N1 | P1 | `V1/shell-as-is-dark` "Following"; `V3/members-rhs-dark` "Manage"; `V1/search-box-focused-dark` "Messages" tab; `V4/users-list-dark` role links | Accent text is still `#205DC2` on dark, 2.77–2.91:1. Other tertiary buttons (Cancel, Custom Emoji, Create New Channel) are correct, so these are separate rules. | Colour set outside the 3b.7.29 SCSS sweep: TSX or styled components, or `platform/components`. |
| N2 | P1 | `V5/error-page-dark`, `V5/error-page-generic-dark` (whole page) | Error pages are white in dark. `error-page-dark.png` is byte-identical to the light shot, while login, signup and reset follow the theme. | Error page route is missing the bare-route theme hook from 3b.7.4. |
| N3 | P1 | `V1/console-fixed-light` (Edition and License page) | "Team Edition", "Upgrade to Enterprise Edition", "Learn more", "Compare Plans", "Enterprise Edition Terms of Use" and "Mattermost MIT Compiled License". Upsell under ADR-069; the licence name may have to stay for legal reasons. | Console about/licence page components and `en.json`. |
| N4 | P1 | `V4/users-list-*` "Revoke All Sessions"; `V4/user-detail-dark` "Deactivate"; `V7/label-manager-dark` "Delete"; `V3/settings-notifications-*` permission tag; `V5/login-error-dark` field labels | Destructive and error text is `#CB4B42` or `#D24B4E`, not `--sp-danger-text`: 3.41–3.95:1 on dark, 3.9–4.54:1 on light. | Rules still on `--error-text`; workbench danger token in `style_tokens.ts`. |
| N5 | P1 | `V1/shell-as-is-*` rail "PI"; `V4/user-detail-*` Team Membership "PI" tile and team name | Serif fallback face. The chat team name and channel title are IBM Plex Sans (checked at 4x). | Team icon initials and the console team row have no valid font family. |
| N6 | P2 | `V2/composer-formatting-bar-dark`, `V2/post-hover-actions-light`, `V1/mobile600-fixed-light` (composer, bottom left) | Tour dot halo overlaps the placeholder and typed text. | `pulsating_dot.scss` offset. |
| N7 | P2 | `V3/create-channel-modal-light` (focused "Channel name" label) | Floating label is `#5190EC`, 3.21:1 on white. | Input widget focus label colour should be `--sp-link`. |
| N8 | P2 | `V3/create-channel-modal-*` (category select) | Placeholder is a fixed `#808080`, 3.95:1 and 4.0:1, not the placeholder token. | `category_selector.scss`, react-select placeholder. |
| N9 | P2 | `V3/members-rhs-*` "CHANNEL ADMINS"/"MEMBERS"; `V3/channel-switcher-*` helper line and "CHANNELS" | Section labels and a helper sentence at tertiary: 2.85:1 light, 3.67–3.83:1 dark. | Members panel and switcher label rules; use secondary. |
| N10 | P2 | `V3/marketplace-*` (top of modal) | "Error connecting to the marketplace server" always shows when the marketplace is enabled, since the external one was removed. | Marketplace modal remote fetch. |
| N11 | P2 | `V1/mobile600-fixed-light` (header, top left) | The unread badge sits on a black square next to the menu icon. Also in the old shot; not listed before. | Mobile header menu button. |
| N12 | P2 | `V5/password-reset-*` | Input is 32px beside a 40px button; no logo. | Old reset layout (layout deferred). |
| N13 | P2 | `V7/label-manager-*` (every row) | Swatch palette wraps into a ragged second line; the new-label colour input is an 8px slit. | Label manager row layout. |
| N14 | P2 | `V7/tracker-list-*`, `V7/calendar-*`, `V7/planner-*`, `V7/docs-page-*` | Control heights mix 26, 30, 33 and 34px with 32px; search inputs are 16px text; prev/next are text glyphs; four always-on tree icons truncate "Engineerin…". | Buttons not on `control.button`; docs tree row. |
| N15 | P2 | `V6/search-messages-*` (global search with a value); `V4/*` "Find settings" | Filled search box is darker than idle. Console filter shows a focus ring on load, and its light placeholder is 3.87:1. | Global search filled state; console sidebar filter. |
| N16 | P2 | `V7/tracker-list-light` project description; `V7/calendar-event-dialog-*` Calendar value | Descriptive text at tertiary, 3.32:1 light. | `sp.textTertiary` should be `sp.textSecondary`. |

## Checks (both themes)

| Check | Result |
|---|---|
| Mattermost branding or logo, including the loader | No Mattermost logo anywhere; the loader is the pigeon. Wording left: "Mattermost MIT Compiled License" plus edition and enterprise upsell on the console licence page (N3), and enterprise upsell on the roles page (V4-6). The seed post linking to the upstream repo is data. |
| Old blue as text (`#166DE0`, `#1C58D9`, `#2389D7`) | None. `#1C58D9` only as the fill of the existing calendar. |
| Text under about 4.5:1 that is not meta | Dark console Columns/Duration (1.53) and Team Membership row (1.39); dark accent leftovers (N1, 2.77–2.91); danger text (N4); marketplace description (2.38, 2.95); other-month dates (2.22, 2.89); light "Find channel" placeholder (3.87); N7, N8, N9, N16. Timestamps, file meta and auth footer are tertiary by design. |
| Metropolis-looking headings | None. The only wrong face is the serif fallback in N5. |
| Black tooltips | None. `#444248` light, `#2C3139` dark. |
| Header row stretched | No. 44px in chat, console and workbench shots. |
| Control heights | 32px: menu rows, modal footer buttons, console inputs and selects, workbench selects and dialog buttons. Off: console buttons 40px, settings Save/Cancel 40px, rows-per-page 36px, modal inputs 36–38px, workbench buttons 26–34px (N14). Composer and auth inputs keep their own heights. |

## Shots not opened

Every area was covered, but these files were not opened as images; several were still pixel-measured: `V1/sidebar-crop-*`, `V1/channel-header-favourite-*`, `V1/shell-fixed-*` (same layout as `shell-as-is`), `V2/channel-posts-bottom-*`, `V2/composer-focused-*`, `V3/add-channels-menu-*`, `V5/password-reset-light`, `V5/signup-dark`, `V5/error-page-light`, `V5/pigeon-loader-light`, and the second theme of most V2 and V3 overlays. In V7 the forked judge viewed `tracker-board`, `tracker-filtered`, `tracker-search`, `docs-nav`, `docs-aside`, `inbox` and `planner` in one theme only.

## Must fix first (ranked)

| Rank | Sev | Item | Where |
|---|---|---|---|
| 1 | P0 | V4-1: white Columns and Duration value boxes in dark, 1.53:1 | `V4/users-list-dark` |
| 2 | P0 | V4-2: white Team Membership row in dark, 1.39:1 | `V4/user-detail-dark` |
| 3 | P1 | N1 (R1, V1-10, V2-3, V4-4): `#205DC2` accent text on dark | Following, Manage, search tab, console role links |
| 4 | P1 | N4 (V4-7, V3-7): destructive and error text not on `--sp-danger-text` | Console, workbench, settings tag, auth labels |
| 5 | P1 | N3 and V4-6: enterprise upsell and edition wording in the console | Licence page, roles page, key icon |
| 6 | P1 | N2: error pages ignore the dark theme | `V5/error-page*-dark` |
| 7 | P1 | N5 (V1-2): serif fallback on team initials and the console team row | Rail, console |
| 8 | P1 | V3-6: marketplace description 2.38:1 and 2.95:1 | `V3/marketplace-*` |
| 9 | P1 | V7-8 and V7-9: docs title still about 28–30px; other-month dates and breadcrumbs low | `V7/docs-page-*`, `V7/calendar-month-*` |

Also outstanding, not blocking: VE needs a rendered-sample capture before VE-1 and VE-2 can be closed.
