# Phase 3b.8.R: visual re-audit of the VF fix wave

- **Date:** 2026-12-17. **Build:** master `82865061`; Workbench plugin rebuilt 12:23 (includes 3b.8.14/15).
- **Shots:** `G:/saas-run/preview/screens/3b8/` (162, `probe.json`). Compared with `screens/3b7/`.
- **Method:** all 28 V8 shots opened at 1x. Every 3b8 shot pixel-diffed against its 3b7 twin; every changed region was opened as a crop or on a contact sheet (about 45 more shots). Contrast is computed (WCAG) from sampled text and background pixels; probe values are quoted where they exist.
- **Not judged from pixels:** the channel members panel (both captures show the Invite modal), the licence "Remove" link (no licence), VE emails (Docker). `V7/label-manager-*`, `issue-aside-*`, `tracker-*`, `planner-*`, `inbox-*` and `project-modal-*` still come from the old plugin bundle (11:50–11:57); only docs and calendar were recaptured.

## Summary

**FIXED 63 · PARTLY 8 · NOT FIXED 0 · DEFERRED-with-ADR 1 · DEFERRED (plan only, no ADR; all P2) 21 · DEFERRED (3b.8.17, Docker) 2 · PENDING-RECAPTURE 1** (96 rows). Both dark P0s are fixed. No P0 or P1 is left NOT FIXED. No P0/P1 regression found.

## Findings

Severity is the VF audit's where it gave one (P0 marks, "Must fix first" P1s, N-table); other rows are P2. Ratios are light / dark.

| Finding ID | Severity | Verdict | Evidence | Note |
|---|---|---|---|---|
| 3b.V1.1 grid | P0 | FIXED | `V1/shell-as-is-*` | Header 44px, content under it; unchanged from 3b7. |
| R1 primary as text on dark | P1 | FIXED | `V2/thread-rhs-dark` Following `#6AA0F0` on `#171C26` 6.42; `V1/search-box-focused-dark` Messages tab 6.42; `V8/users-list-top-dark` role links 6.75 | "Manage" judged from code only (`channel_members_rhs/action_bar.tsx:44` `var(--sp-link)`); see V3-14. |
| R2 controls without dark styling | P0 | FIXED | `V8/users-list-top-dark`, `V8/user-detail-no-manage-settings-dark` | See V4-1, V4-2. |
| R3 broken icons | P2 | FIXED | `V1/shell-as-is-*`, `V8/settings-theme-edit-*` | No change. |
| R4 Metropolis | P2 | FIXED | all | None seen. |
| R5 legacy blues | P2 | FIXED | all sampled links `#205DC2` / `#6AA0F0` | Calendar event fill still `#1C58D9` (seeded data). |
| R6 tertiary on meaningful labels | P2 | PARTLY | marketplace 5.05 / 5.47; other-month dates 5.25 / 6.60; `V3/channel-switcher-light` helper line `#828282` 3.84 | Switcher and members-panel labels (N9) are still tertiary. |
| V1-1 | P2 | FIXED | `V1/shell-as-is-*` | |
| V1-2 team initials "serif" | P1 | FIXED (not a defect) | 10x crops of `V1/shell-as-is-light` rail "PI" and `V8/console-teams-list-light` "PI"/"Pigeon Loft" | Same face as the sidebar team name: IBM Plex Sans (capital I and lower-case i have slab bars; P and L have no serifs). `team_icon.scss:19` is `var(--sp-font-sans)`. The probe does not record `fontFamily`, and no ADR records "by design". |
| V1-3 | P2 | FIXED | `V1/shell-as-is-*` | |
| V1-4 | P2 | FIXED | `V1/shell-as-is-*` | |
| V1-5 | P2 | FIXED (3b.8.18) | `_sidebar-left.scss:211` alpha 0.72; `find_channel_contrast_edge.test.ts`: light 4.83, dark 6.17 (was 3.89 / 5.17) | Verified by jsdom cascade tests, no recapture (ADR-081). |
| V1-6 | P2 | FIXED | `V1/shell-as-is-*` | |
| V1-7 | P2 | DEFERRED (plan) | `V1/shell-full-light` | Unchanged. |
| V1-8 | P2 | DEFERRED (plan) | `V1/shell-full-dark` | Unchanged. |
| V1-9 | P2 | DEFERRED (plan) | `V1/shell-full-*` | Unchanged. |
| V1-10 | P1 | FIXED | `V1/search-box-focused-dark`, `V6/search-typing-dark`: `#6AA0F0` on `#171C26`, 6.42 | Was 2.77. |
| V2-1 | P2 | PARTLY | `V2/composer-tour-dot-*`, `V1/shell-as-is-*` | Halo still overlaps "Write to…" (N6). |
| V2-2 | P2 | FIXED | `V2/channel-posts-mid-dark` | |
| V2-3 | P1 | FIXED | `V2/thread-rhs-dark` Following 6.42; "2 replies" 6.75 | |
| V2-4 | P2 | FIXED | `V2/post-hover-actions-light` | |
| V2-5 | P2 | FIXED | `V3/banner-notification-permission-light` | |
| V2-6 | P2 | DEFERRED (plan) | `V2/thread-rhs-dark` file meta `#787A7B` on `#212225` 3.69 | Unchanged. |
| V2-7 | P2 | FIXED | `V1/shell-as-is-*` | |
| V2-8 | P2 | DEFERRED (plan) | `V2/thread-rhs-dark` | Root post still at the bottom. |
| V2-9 | P2 | DEFERRED (plan) | `V1/search-box-focused-dark` | Unchanged. |
| V3-1 | P2 | FIXED | `V8/settings-theme-edit-*`, `V3/profile-popover-*` | |
| V3-2 | P2 | FIXED | `V3/browse-channels-light` | |
| V3-3 | P2 | FIXED | `V8/input-error-focused-*` | |
| V3-4 | P2 | FIXED | `V3/tooltip-*` | Diff is channel content only. |
| V3-5 | P2 | FIXED | `V3/product-menu-dark` | |
| V3-6 | P1 | FIXED | `V8/marketplace-descriptions-*`: `#6A6A6A` on `#F7F7F7` 5.05; `#A1A3A5` on `#292D33` 5.47. Probe: opacity 1, alpha 0.72 | Was 2.38 / 2.95. Error banner still shows (N10). |
| V3-7 | P1 | PARTLY | `V3/settings-notifications-*` tag `#B34139` on `#FBF1F1` 5.08; `#F47171` on `#2D262B` 5.23 (3b7: 3.90 / 3.41) | Colour fixed. "Permission requi…" still truncated; plan defers it as layout, no ADR. Remainder is P2. |
| V3-8 | P2 | FIXED | `V3/channel-header-menu-*` 5.63 / 5.60 | |
| V3-9 | P2 | FIXED | `V3/browse-channels-light` | |
| V3-10 | P2 | FIXED | `V3/channel-header-menu-dark` | |
| V3-11 | P2 | PARTLY | Probe `settingsSave` 32px; crop of `V3/settings-display-theme-edit-dark` 40 → 32. `V8/revoke-all-modal-*` Cancel/Revoke are 40px (y 480–520) | Settings footer fixed. Floating-label inputs keep their height (ADR-077). The console confirm modal is still 40px although ADR-077 lists modal footer buttons as 32px. |
| V3-12 | P2 | DEFERRED (plan) | `V3/emoji-picker-dark` | Unchanged. |
| V3-13 | P2 | FIXED | `V3/drafts-page-dark` | |
| V3-14 members panel | P2 | FIXED | `V3/members-rhs-*`, `V3/channel-members-rhs-*` recaptured (part 1c): panel with Manage `rgb(32,93,194)` light / `rgb(106,160,240)` dark | Regression 1 was a capture-script selector bug (`x.js` now `#member_rhs`), not an app bug. |
| V4-1 | P0 | FIXED | `V8/users-list-top-dark`: Columns/Duration value `#D0D1D1` on `#1D1E20`, 10.90; labels 6.60 | Was white, 1.53. |
| V4-2 | P0 | FIXED | `V8/user-detail-no-manage-settings-dark`: Team Membership row `#D0D1D1` on `#161719`, 11.72; subtitle 7.01 | Was `#F4F4F6`, 1.39. |
| V4-3 | P2 | FIXED | `V4/settings-customization-dark` | |
| V4-4 | P1 | FIXED | `V8/users-list-top-*` role links 6.17 / 6.75 | Was 2.91 on dark. |
| V4-5 | P2 | FIXED | `V4/settings-customization-*` | |
| V4-6 | P1 | FIXED | `V4/settings-roles-*`, `V8/system-roles-redirect-*` land on Edition and License (probe `systemRolesFinalUrl`); `V8/user-detail-no-manage-settings-*` has no Manage User Settings (probe `false`) | By ADR-075. Export badge cannot show without a licence. |
| V4-7 | P1 | FIXED | "Revoke All Sessions" `#B34139` on `#FBF1F0` 5.08; `#F47171` on `#241B1C` 5.96 (probe label colours match). Deactivate 5.63 / 6.36 | Was 4.1 / 3.7. |
| V4-8 | P2 | FIXED | Probe: `consoleCompassMedium` 32, `rowsPerPage` 32, `consoleTextInput` 32, `revokeButton` 32 | ADR-077. |
| V5 known (white inputs, headline, logo) | P2 | FIXED | `V8/login-error-focused-dark`, `V5/signup-dark` | |
| V5-1 | P0 | FIXED | `V8/login-error-focused-dark` | |
| V5-2 | P0 | FIXED | `V5/password-reset-dark` | |
| V5-3 | P0 | FIXED | `V5/signup-dark` | |
| V5-4 | P2 | FIXED | `V8/login-error-focused-*` | |
| V5-5 | P2 | FIXED | `V5/password-reset-dark`, `V8/login-error-focused-*` | |
| V5-6 | P2 | FIXED | `V8/login-error-focused-*` | |
| V5-7 | P2 | PARTLY | `V5/error-page-dark`, `V5/error-page-generic-dark` now `#161719`; body 5.25 / 6.60, link 6.17 / 6.75 | Theme fixed (N2). Left-anchored layout still deferred by plan, no ADR. |
| V5-8 | P2 | FIXED | forgot link 6.17 / 6.75 | |
| V5-9 | P2 | FIXED | all V5 | |
| V5-10 | P2 | FIXED | `V8/login-error-focused-*`, `V8/input-error-focused-*` | Notch closed with focus and error together. |
| Pigeon loader | P2 | FIXED | `V5/pigeon-loader-*` (byte-identical to 3b7) | |
| V6-1 | P2 | FIXED | `V6/search-typing-dark` | |
| V6-2 | P2 | FIXED | `V6/search-typing-dark` | |
| V6-3 | P2 | DEFERRED (plan) | `V6/search-messages-*` | Unchanged. |
| V6-4 | P2 | DEFERRED (plan) | `V6/search-files-query-dark` | Unchanged. |
| V6-5 | P2 | FIXED | `V3/emoji-picker-dark` | |
| Recapture `search-files-query` | P2 | FIXED | `V6/search-files-query-dark` | Real result card. |
| V7-1 | P0 | FIXED | `V7/issue-aside-list-dark` | Old bundle shot; unchanged. |
| V7-2 | P0 | FIXED | `V7/label-manager-dark`, `V7/calendar-event-dialog-dark` | |
| V7-3 | P2 | FIXED | `V7/calendar-event-dialog-light` | |
| V7-4 | P2 | FIXED | `V7/tracker-list-light` | |
| V7-5 | P2 | DEFERRED (plan) | `V8/calendar-month-other-dates-*` | Fill still `#1C58D9` (seeded calendar). |
| V7-6 | P2 | FIXED | `V8/docs-title-crumbs-*` | |
| V7-7 | P2 | PARTLY | `V7/tracker-list-*` byte-identical to 3b7 | Navigator 282 vs 280px not addressed. |
| V7-8 docs title | P1 | FIXED | Probe `docsTitle` 20px / 600; `V8/docs-title-crumbs-*` title ink is 19px tall, 6.69 / 7.88 | The larger "Design tokens" under the toolbar is the document's own H1 (about 28px), not the page title. |
| V7-9 crumbs and other-month dates | P1 | FIXED | Crumbs `#6C6C6C` on white 5.25, `#9C9D9E` on `#161719` 6.60 (probe opacity 1, alpha 0.72). Other-month "30" and January dates 5.25 / 6.60; in-month 6.69 / 7.88 | Were 3.32 and 2.22 / 2.89. |
| V7-10 … V7-14 | P2 | DEFERRED (plan) | `V7/tracker-table-*`, `V7/inbox-*` | Unchanged (old bundle shots). |
| Known: empty global header | P2 | DEFERRED (plan) | all V7 | Unchanged. |
| Known: 12h/24h mix | P2 | PARTLY | `V7/docs-aside-history-light` still "10:30:26 pm"; `V7/calendar-week-dark` 24-hour | Not in the 3b.8 plan. |
| VE-1 | P2 | DEFERRED (3b.8.17, Docker) | none | No ADR. |
| VE-2 | P2 | DEFERRED (3b.8.17, Docker) | none | No ADR. |
| N1 accent text on dark | P1 | FIXED | Following 6.42, Messages tab 6.42, role links 6.75, Filters 6.01, settings Cancel 4.80, active tab 4.98 | "Manage" from code only. |
| N2 error pages ignore dark | P1 | FIXED | `V5/error-page-dark` (signed in) and `V8/error-logged-out-os-dark` are `#161719`; probe `errorPageLoggedOut` os-dark `rgb(22,23,25)`, os-light white | ADR-076. |
| N3 licence page upsell | P1 | FIXED | `V8/licence-unlicensed-*`, `V1/console-fixed-light`: only the legal card; probe `rightPanel` and `comparePlans` false | "Team Edition", "Mattermost MIT Compiled License" and the "Enterprise Edition" sentence stay verbatim under ADR-075. |
| N4 danger text | P1 | FIXED | Revoke 5.08 / 5.96; Deactivate 5.63 / 6.36; tag 5.08 / 5.23; login error label `#B34139` 5.63, `#F47171` 6.36; input error message 5.63 / 5.60; workbench `V7/calendar-event-dialog-*` Delete 5.63 / 6.36 | `V7/label-manager-*` still shows `#CB4B42` (4.54 / 3.95) because that shot is from the old bundle; same token (`webapp/workbench/src/style_tokens.ts:34`). Licence "Remove": code only (compass `destructive` + `emphasis='link'`, covered by `_buttons.scss:480`); no pixel and no test names it. |
| N5 serif on initials and console team row | P1 | FIXED (not a defect) | See V1-2 | Needs a one-line ADR if "by design" is the decision. |
| N6 tour-dot halo | P2 | DEFERRED (plan) | `V2/composer-tour-dot-*` | Unchanged. |
| N7 focused label colour | P2 | FIXED | Probe `focusedLegendNoError` `rgb(32,93,194)` on white 6.17; dark `rgb(106,160,240)` on `#1F2328` 5.9 | Was `#5190EC`, 3.21. |
| N8 category placeholder | P2 | DEFERRED (plan) | `V8/input-error-focused-*`: `#808080`, 3.95 / 4.00 | Unchanged. |
| N9 members and switcher labels | P2 | DEFERRED (plan) | `V3/channel-switcher-light` helper 3.84 | Members half not capturable. |
| N10 marketplace error banner | P2 | DEFERRED (plan) | `V8/marketplace-descriptions-*` | Product decision pending; no ADR. |
| N11 mobile badge square | P2 | DEFERRED (plan) | `V1/mobile600-fixed-light` | Unchanged. |
| N12 reset page layout | P2 | DEFERRED (plan) | `V5/password-reset-dark` | Unchanged. |
| N13 label manager layout | P2 | DEFERRED (plan) | `V7/label-manager-dark` | Unchanged. |
| N14 workbench control heights | P2 | DEFERRED-with-ADR | ADR-077 | |
| N15 search fill, console filter | P2 | DEFERRED (plan) | `V8/users-list-top-light` "Find settings" 3.87; focus ring on load in `users-list-*`, `console-teams-list-*`, `licence-*` | Unchanged. |
| N16 workbench tertiary text | P2 | DEFERRED (plan) | `V7/tracker-list-*` description 3.32 / 4.47; `V7/calendar-event-dialog-*` Calendar value 3.32 / 4.47 | Unchanged. |

## New regressions

No P0 or P1 regression. The pixel diff against 3b7 shows changes only where this wave intended them, plus channel content and clock drift.

| # | Sev | Where | What |
|---|---|---|---|
| 1 | P2 (verify) | `V3/members-rhs-*`, `V3/channel-members-rhs-*` | Both captures show the Invite modal, not the members panel. In 3b7 the same selector in `pw/x.js` (`#channelMember, button[aria-label*="member" i]:visible`) opened the panel. Most likely the script now hits "Invite Members" first; confirm by hand that the header members button still opens the panel. If it does not, this is P1. Until then "Manage" and the panel's labels have no 3b8 pixels. |
| 2 | P2 | `V8/console-teams-list-dark` search box | The inner input is a solid `#3B3B3B` block that does not fill its bordered `#161719` wrapper (dark strips left and right); placeholder `#9FA0A0` on it is 4.27. Light is fine. First captured this round, so it may predate the wave. |
| 3 | P2 | `V8/revoke-all-modal-*` | Confirm modal buttons are 40px, against ADR-077 (modal footer 32px). Filled Revoke is white on `#CB4B42`, 4.54: passes, with no margin. |
| 4 | P2 | `V8/licence-unlicensed-*` | Kept legal text reads "See here for “Enterprise Edition License” for details" and names a "Sticky Pigeon Enterprise Edition". Verbatim by ADR-075; flagged for a copy decision, not a regression. |
| 5 | P2 | `V8/system-roles-redirect-*` | A typed System Roles URL lands on the licence page with no message. By design (ADR-075). |

Checked and clean: unfilled destructive buttons (Revoke, Deactivate, menu items, tag) in both themes; filled destructive stays white on red; 32px console buttons, selects and settings footer with no clipped labels; link blue on tints (lowest 4.80, settings Cancel on dark); input error plus focus states with the notch closed; error pages signed in and out; console sidebar with no gated items.

## Open P0/P1 needing a fix or an ADR

No P0 or P1 is NOT FIXED. These still need a small action before 3b.8 closes:

1. **V1-2 / N5 (P1):** closed as "not a defect" on glyph evidence. No ADR says so and the probe has no `fontFamily`. Add the ADR line, or a probe value, so it is closed on record.
2. **V3-14 and "Manage" (N1, P1 part):** recapture the members panel (New regressions 1). "Manage" is fixed in code but unseen.
3. **N4 licence "Remove" (P1 part):** code only. Acceptable if the AC allows a code judgement; otherwise add a test that names it.
4. **VE-1 / VE-2:** deferred on Docker with no ADR. Write one, or run 3b.8.17 when Docker works.
5. **P2 deferrals (21 rows) are in the plan only.** The 3b.8.R acceptance line says "deferred with an ADR" for P0/P1, so this is not blocking, but V1-5 (light placeholder 3.87 against ADR-072) and V3-11 (confirm modal 40px against ADR-077) contradict accepted ADRs and should be fixed or the ADRs amended.
6. **Stale shots:** `V7/label-manager-*`, `issue-aside-*`, `tracker-*`, `planner-*`, `inbox-*`, `project-modal-*` predate the plugin rebuild. Recapture them so the folder matches one build.

## Orchestrator follow-up (2026-12-17)
- New regression 1: script bug, not app bug. Fixed in `pw/x.js`; members panel recaptured; N1 "Manage" now has pixels (see V3-14).
- New regression 3 / V3-11: ADR-079 corrects ADR-077 (modal footers keep 40px).
- Stale Workbench shots (label manager, tracker, planner, inbox, issue aside, project modal) recaptured on the rebuilt plugin; label-manager Delete `rgb(179,65,57)` / `rgb(244,113,113)`.
- V1-5: fixed by 3b.8.18 (ADR-081). The filter-button typo it exposed is 3b.8.19 (P2, deferred).
- Plan-only P2 deferrals, V3-7 truncation, V1-2/N5 and VE-1/VE-2 are recorded in ADR-080.
