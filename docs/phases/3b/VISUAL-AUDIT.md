# Phase 3b visual audit (V1–V7, VE)

- **Date:** 2026-12-16.
- **Build:** preview built from master 2069fec1.
- **Screenshots:** 129, at 1440x900, in light and dark. They are in `G:/saas-run/preview/screens/3b/` (`MANIFEST.md`).
- **Reviewer:** Fable (visual role). Read-only.
- **Contrast figures:** measured from pixels, so small text reads slightly low. Treat values within about 0.3 of a threshold as borderline.

**Owner files:**
- **(traced):** confirmed by grep.
- **No tag:** inferred.

## P0 found in capture (outside the Fable table)
**3b.V1.1 shell grid.** In `_structure.scss`, under `#root:has(> .ProductRail)`, the main row has no size. The spanning rail and team sidebar push the min-content header row to about 420px, so all content starts at y≈452.

Every other shot was captured with an injected workaround:
```css
grid-template-rows: ... minmax(0, 1fr) ...
```
See `V1/shell-as-is-*`.

## Verdicts
| Audit | Verdict |
|---|---|
| V1 Shell and headers | pass with fixes |
| V2 Posts and composer | pass with fixes |
| V3 Overlays and controls | pass with fixes; members RHS not captured |
| V4 Console | **fail**: dark fields unreadable |
| V5 Auth pages and loader | **fail** |
| V6 Emoji, search, files | pass with fixes |
| V7 Workbench | **fail** |
| VE Emails | pass with fixes; needs a rendered sample |

## Cross-cutting root causes
- **R1: primary blue as text on dark.**
  - `#205DC2` on dark surfaces measures 2.1–2.9:1.
  - Affected: Following button, reaction counts, settings active tab, search tabs, rail active icon, calendar today label.
  - Fix: dark themes need a lighter text/icon blue, such as `#5190EC`.
- **R2: controls that never get dark styling.** White inputs, selects and buttons appear in the console, the auth pages and every workbench form. The workbench ones are browser-default controls.
- **R3: broken icons.**
  - Shown solid: the Documents rail icon and the search clear button.
  - Collapsed to about 4–8px:
    - settings tab icons
    - profile-popover "more" icon
    - team-name chevron
    - search "Clear" icon
    - console role chevrons
  - Possible fallout from 3b.3.7 (fill→color); not confirmed.
- **R4: Metropolis is still the heading font.** `_typography.scss:47-50` sets `h1,h2,h3` to Metropolis (traced). The target is IBM Plex.
- **R5: legacy colour variables are still live** in `_css_variables.scss` (traced):
  - `--denim-button-bg: #1c58d9` (line 33), used by console links
  - `--title-color-indigo-500: #1e325c` (line 34), used by auth headlines
  - `--button-bg: #166de0` (line 8), the unthemed default
- **R6: tertiary or placeholder text used for meaningful labels.**
  - Measured: about 2.85:1 for tertiary text, about 2.24:1 for placeholders.
  - Affected:
    - sidebar category headers
    - emoji category headers
    - issue IDs
    - file meta
    - channel purposes
    - console section headers

## V1 Shell and headers
- **V1-1 (P1):** the Documents rail icon is a solid 18px square in every state (R3). Owner: workbench product registration and `product_rail.tsx:315-320`.
- **V1-2 (P1):** team initials "PI" render in a serif fallback font. Fix: `var(--sp-font-sans)` at weight 600.
- **V1-3 (P1):** in the drafts badge, the pencil icon and the count overlap. Dark glyph on blue; the count is unreadable.
- **V1-4 (P1):** category headers measure 2.86:1 (light) and 3.82:1 (dark) (R6). Fix: nav text at alpha 0.72.
- **V1-5 (P1):** unselected sidebar text is about 4.1:1. The "Find channel" placeholder is 3.87:1.
- **V1-6 (P2):** the team-name chevron is about 4px (R3).
- **V1-7 (P2):** the sidebar card is 262px wide; `--sp-navigator-width` is 280px.
- **V1-8 (P2):** in dark, the system bot avatar has an opaque white square behind it.
- **V1-9 (P2):** the global search fill is `#D9D9DD`, heavier than other surfaces. Fix: `--sp-hover` fill with a `--sp-border` outline.
- **V1-10 (P1):** the active "Messages" search tab in dark is `#205DC2` on a blue tint (R1).

## V2 Posts and composer
- **V2-1 (P1):** a stray 14px green status dot sits at the composer's bottom-left, over the "+" button.
- **V2-2 (P1):** code blocks use a Monokai olive background in both themes. Bands of `--sp-code-bg` show above and below, and the inner corners are square. Owner: `_markdown.scss` (traced). Fix: a single `--sp-code-bg` surface with radius 4, and a light syntax theme in light.
- **V2-3 (P1):** reaction counts and the "Following" button measure 2.77:1 in dark (R1).
- **V2-4 (P1):** the light link colour `#377AE6` measures 4.13:1. Fix: aim for at least 4.5:1, for example `#205DC2`.
- **V2-5 (P1):** the light "New Messages" separator `#F47758` measures 2.75:1.
- **V2-6 (P2):** file-card meta measures 2.8:1 (light) and 3.7:1 (dark).
- **V2-7 (P2):** the composer placeholder measures 2.24:1 (light) and 2.89:1 (dark).
- **V2-8 (P2):** a short thread's root post sits at the bottom of the RHS. Row hover stops 10px short of the edge.
- **V2-9 (P2):** the "Invite others" label is 12px bold. Fix: 14px at weight 600.

## V3 Overlays and controls
- **V3-1 (P1):** settings tab icons are about 8px, and the profile-popover "more" icon shows as a dot (R3).
- **V3-2 (P1):** in browse channels, the last row is clipped by an empty 48px footer, and the dividers are 2px.
- **V3-3 (P1):** the create-channel category dropdown's bottom border is clipped.
- **V3-4 (P1):** the tooltip background is `#000`. It should use `--sp-tooltip-bg`.
- **V3-5 (P1):** the product menu shows "TEAM EDITION / free unsupported edition … See pricing". Owner: `i18n/en.json:25203` (traced).
- **V3-6 (P1):** the marketplace footer banner uses Mattermost navy artwork and third-party logos, and links to an external marketplace (ADR-057). Plugin descriptions measure 2.38:1.
- **V3-7 (P1):** in dark, the settings active tab measures 2.15:1 (R1). The "Permission required" tag measures 3.41:1 and is truncated.
- **V3-8 (P1):** dark destructive menu items `#CB4B42` measure 3.48:1.
- **V3-9 (P1):** "Joined" `#05A05C` measures 2.95:1 (light). The channel purpose text measures 2.85:1.
- **V3-10 (P2):** menu rows are 36px; they should be 32px.
- **V3-11 (P2):** modal footer buttons are 40px and inputs 36–40px; they should be 32px.
- **V3-12 (P2):** in the dark emoji picker, the GIFs tab, the preview and the skin-tone control have mismatched background boxes.
- **V3-13 (P2):** the drafts "In: …" label measures 2.74:1.
- **V3-14:** the members RHS was not captured (the shot shows the Invite modal instead). Recapture.

## V4 Console
- **V4-1 (P0):** in dark, the users-list search, Columns and Duration fields are white, with near-white text (1.17–1.53:1). Owner: console inputs and the `--sys-*` bridge.
- **V4-2 (P0):** in dark, the user-detail Team Membership row is white with light text. The inputs are white, and the shield icon is dark on dark.
- **V4-3 (P1):** in dark, the customization Site Name and Description inputs are white.
- **V4-4 (P1):** user-name links use `#1C58D9`. Owner: `system_users.scss:69` and `_css_variables.scss:33` (traced). Fix: `--sp-link`.
- **V4-5 (P1):** "join the Mattermost Community" at `i18n/en.json:16119` (traced).
- **V4-6 (P1):** enterprise upsell ("Contact sales"), key icons on six sidebar items, and a green key badge on Export.
- **V4-7 (P1):** section headers measure 2.86:1 and 3.82:1. "Revoke All Sessions" measures 4.1:1 and 3.7:1.
- **V4-8 (P2):** controls are 40px; they should be 32px. The role chevrons are about 4px (R3).

## V5 Auth pages and loader
- **Known (confirmed):** dark login and signup show white inputs with white placeholders. The headline `#1E325C` on `#161719` measures 1.42:1, and the logo is dark on dark.
- **V5-1 (P0):** typed text in the white inputs measures 1.53:1 in dark.
- **V5-2 (P0):** the password reset page stays white in dark and uses an older layout.
- **V5-3 (P0):** "Already have an account?" is `#333` on dark, 1.42:1.
- **V5-4 (P1):** the headline uses Metropolis in navy `#1E325C` (R4, R5). Owners: `login.scss`, `signup.scss` and `content_layouts/column.scss` (traced).
- **V5-5 (P1):** the footer reads "© 2026 Mattermost Inc." and the password reset page reads "© 2015-2026 Mattermost, Inc.". Owners: `footer.tsx:33` and `i18n/en.json:11` (traced).
- **V5-6 (P1):** a "TEAM EDITION" badge next to the logo.
- **V5-7 (P1):** the error page copy is Mattermost's ("Google+ API", "Troubleshooting forum"), and the layout is old.
- **V5-8 (P1):** in light, links measure 4.13:1 and footer text 2.76:1.
- **V5-9 (P2):** the unthemed default `#166DE0` appears in links and icons (R5).
- **V5-10 (P2):** the floating-label notch breaks in the error state. Inputs are 40px.
- **Pigeon loader:** OK in both themes.

## V6 Emoji, search, files
- **V6-1 (P1):** the search clear button is a solid disc (R3).
- **V6-2 (P2):** the icon before "Clear" is a 4px dot (R3).
- **V6-3 (P2):** the light hit highlight is saturated orange, but in dark it is a faint olive.
- **V6-4 (P2):** "Jump" and the timestamps measure about 2.85:1.
- **V6-5 (P2):** emoji category headers measure 2.85:1, and the search placeholder 2.24:1.

## V7 Workbench
- **V7-1 (P0):** in dark, the issue aside selects are white with near-white text, 1.4:1.
- **V7-2 (P0):** in dark, the label manager, project modal and event dialog buttons are browser-default white with 1.25:1 text. The date/time picker icons are invisible.
- **V7-3 (P1):** in light, the same dialogs use native bevel buttons, a hard 1px input border, 16px text, and an "Add label" button that wraps.
- **V7-4 (P1):** the tracker filter row is 6 native selects, 16px and about 26px high.
- **V7-5 (P1):** events use `#1C58D9`. Owner: `workbench/server/store/calendars.go:16` `defaultCalendarColor` (traced).
- **V7-6 (P1):** docs tree actions are text and emoji glyphs at about 10px, and the carets are text triangles.
- **V7-7 (P1):** the navigator and content share one card with no 8px gap. Navigator width is 240/260/220/320 depending on the page; the token is 280.
- **V7-8 (P1):** page titles are 30px Metropolis light and modal titles 24px light. The scale should top out at 20px (R4).
- **V7-9 (P1):** issue IDs measure 2.85:1 and 3.83:1. Meta text and breadcrumbs measure 3.32:1, and other-month dates 2.22:1.
- **V7-10 (P2):** table titles use underlined links, and dates show as `15/12/2026`.
- **V7-11 (P2):** priority shows as text glyphs at about 8px. The avatar shows "ZR" for admin, unlike the app avatar.
- **V7-12 (P2):** the docs toolbar has 13 text buttons at about 26px. "New teamspace" is bare text.
- **V7-13 (P2):** the selected project row stops before the gear icon.
- **V7-14 (P2):** the inbox author shows as "Someone:" (data, not styling).
- **Known (confirmed):** the workbench global header is empty. Calendar times mix `11:00 pm` and 24-hour formats.

## VE Emails
- **VE-1 (P2):** `reset_body` has no grey page and no card wrapper.
- **VE-2 (P2):** subtitle and footer grey is likely below 4.5:1.
- **Old blues:** none found.

## Console errors seen during capture
- **Admin user page:** `querySelector('#user_management/system_roles')`, an invalid selector.
- **403s:** repeated 403 responses on most logged-in pages (not yet traced).

## Recapture needed
- The members RHS.
- `V6/search-files-query`.
- `VE`, with rendered sample data.
