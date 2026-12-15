# Webapp map (`webapp/`)

React + Redux + TypeScript. npm workspaces (see `webapp/package.json`).

## Workspaces
| Package | Path | Purpose |
|---|---|---|
| channels | `webapp/channels` | The web app itself |
| client | `webapp/platform/client` | `Client4` REST client (`src/client4.ts`), websocket client (`websocket.ts`, `websocket_events.ts`, `websocket_message.ts`) |
| types | `webapp/platform/types/src` | Shared TS types (`@mattermost/types`) |
| components | `webapp/platform/components` | Shared UI components |
| mattermost-redux | `webapp/platform/mattermost-redux` (code under `channels/src/packages/mattermost-redux/src`) | Redux core: `action_types`, `actions`, `client`, `constants`, `reducers`, `selectors`, `store`, `types`, `utils` |
| shared | `webapp/platform/shared` | `@mattermost/shared` (e.g. `Emoji`) |
| eslint-plugin | `webapp/platform/eslint-plugin` | Lint rules |

Always import by package name (`@mattermost/shared/...`), never by relative path into a package.

## `channels/src` top level
| Dir / file | Purpose |
|---|---|
| `entry.tsx` → `root.tsx` → `components/root/index.ts` | App entry and root component (`root.html` template) |
| `module_registry.ts` | Module registration |
| `actions/` | Webapp thunks; `actions/websocket_actions.ts` handles WS events |
| `components/` | All UI. Big areas: `admin_console`, `post_view`, `channel_view`, `sidebar`, `threading`, `root`, `channel_layout`, `*_rhs` (e.g. `channel_info_rhs`, `channel_members_rhs`) |
| `reducers/` | `reducers/views/*` = UI state |
| `selectors/` | Webapp selectors (entity selectors live in mattermost-redux) |
| `store/` | `store/index.ts` store setup |
| `plugins/` | `plugins/registry.ts` plugin registry API |
| `i18n/` | `en.json` (only file you edit) |
| `hooks/`, `utils/`, `types/`, `sass/`, `stores/`, `client/`, `tests/` | Helpers, styles, test utils |

## Data flow
component → thunk (`channels/src/actions` or `mattermost-redux/src/actions`) → `Client4` → server `/api/v4`.
Redux state: `entities` (mattermost-redux reducers, server data) and `views` (`channels/src/reducers/views`, UI state).
Server push: websocket → `actions/websocket_actions.ts` → dispatch.

## Routing
No `src/routes` dir. Routes are in `components/root/` and `components/channel_layout/channel_controller.tsx`.

## Recipes
- **New API call**: method in `platform/client/src/client4.ts` → types in `platform/types/src` → action type in `mattermost-redux/src/action_types` → thunk in `mattermost-redux/src/actions` → reducer/selector.
- **New System Console setting**: `components/admin_console/admin_definition.tsx` (+ `admin_definition_constants.tsx`, `admin_definition_helpers.tsx`; per-feature tests `admin_definition_*.test.tsx`). Server side: see `server.md` "new config setting".
- **New string**: `channels/src/i18n/en.json` only, then `npm run i18n-extract` (in `webapp/channels`).
- **New component**: own folder under `components/`, test file beside it.

## Commands (`webapp/package.json`, `webapp/channels/package.json`)
`npm run build` · `npm run run` · `npm run dev-server` · `npm test` (jest, `TZ=Etc/UTC`) · `npm run check` (eslint + stylelint) · `npm run fix` · `npm run check-types` (`tsc -b`) · `npm run i18n-extract`

## Gotchas
- Follow `webapp/STYLE_GUIDE.md`; see `webapp/AGENTS.md`, `webapp/CLAUDE.OPTIONAL.md`.
- Compass UI for new UI; icons `@mattermost/compass-icons`; emoji via `Emoji` from `@mattermost/shared`; modals via `GenericModal`.
- No `isMounted` refs; adjust state during render rather than `useEffect`.
- A small wording fix to a `defaultMessage` keeps its id.
- `components/menu` copies children into a modal on mobile; later renders don't update them.
- `window.WebappUtils` is a plugin-facing surface (see `webapp/AGENTS.md`).
- Icons (ADR-046): `src/sp_icons/` holds the Lucide/Tabler sources, the two glyph maps and generated `icons.css` (mask classes) and `components/` (drop-in for `@mattermost/compass-icons/components`). Font Awesome `fa fa-*` glyphs get `.fa.fa-<name>::before` masks from `map_fa.json` in the same file. Regenerate with `node scripts/build_sp_icons.mjs` (`--check` in CI). Wired in by a webpack `resolve.alias` and a jest `moduleNameMapper` for `@mattermost/compass-icons/components`, plus `import './sp_icons/icons.css'` in `entry.tsx` after the compass CSS (kept for plugins). Icon colour uses `color`, never `fill` on the svg; solid targets that may be mixed use `svg:not([fill="none"])`.
- Loading (ADR-047): `components/pigeon_loader` is the animated pigeon (`role=status`, reduced-motion aware). `LoadingScreen` shows it at 48px; `LoadingSpinner` shows it for sizes ≥24 and the compass-ui ring below; `legacy` keeps Font Awesome.
- Design tokens (ADR-043): `sass/tokens/sp_tokens.ts` is the source; `scripts/build_sp_tokens.mjs` generates `sass/base/_sp_tokens.scss` (`--sp-*`: aliases of theme slots, alpha ramp, Huly surfaces per `html[data-sp-theme]`, shared scales); `--check` fails on drift. `sass/tokens/_compass_bridge.scss`, imported in `entry.tsx` after compass-ui styles, points compass-ui and app `--radius-*`/`--elevation-*` vars at `--sp-*`. New SCSS uses `--sp-*` only.
- The product rail (`components/product_rail`) is the Huly-style app bar: icon-only, 56px, full height beside the team sidebar; with it shown (`#root:has(> .ProductRail)` in `sass/base/_structure.scss`) the global header spans only the main and app-sidebar columns; while the rail is shown (`useProductRailShown()`), the product switcher and user account menus sit at its bottom (`product_rail_bottom.tsx`) and are hidden from the header. On desktop the same `#root:has(> .ProductRail):not(.console__root)` block in `_structure.scss` turns the sidebar, center and RHS into 8px-radius cards with 28px sidebar rows.

See also: [design system](../design-system.md) (tokens, themes, fonts, icons).
