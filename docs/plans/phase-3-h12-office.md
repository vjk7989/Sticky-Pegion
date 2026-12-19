# Phase 3 H12: Virtual office / video

Follows `docs/plans/phase-3-h11-inventory.md`. Branch `ci/h12-office` (from master after H11 lands). Server paths are relative to `workbench/server/`, web paths to `webapp/workbench/src/`.

## 1. Decisions (user, 2026-12-19)
- U1 Video engine: fork Mattermost Calls (ADR-020). H12.0 spike verifies it first.
- U2 Fork location: a new public repo on the vjk7989 account (e.g. `vjk7989/Sticky-Pegion-Calls`) with its own CI that builds the plugin tar. Nothing to the stickypigeon org.
- U5 ICE/STUN default: empty; an admin sets STUN/TURN. No third-party egress by default.
- U6 Rooms: any team member creates, moves and deletes rooms. Deleting a room removes it from the map and keeps the channel.

Defaults (no user call needed):
- U3 Install: manual admin upload of the plugin tar (or `mmctl --local plugin add`), documented. No prepackaging (P4.1.2, `check_no_prepackaged_plugins.sh`).
- U4 Plugin id stays `com.mattermost.calls` (core, desktop and mobile hard-code it); only user-visible strings are rebranded.

## 2. H12.0 spike (must answer before H12.9 and the C track)
1. Newest Calls tag compatible with our server (12.3) and `server/public`.
2. Every licence gate (group calls, host controls, recordings, transcription, captions, rtcd, max participants), server and webapp; smallest patch so group calls work unlicensed while deferred features stay off.
3. Enterprise/source-available code to strip.
4. Hosted endpoints and telemetry: default ICE servers, Rudder key, mattermost.com links, `mattermost/calls-*` images, update checks. Embedded rtcd needs no hosted service.
5. Build recipe on ubuntu GitHub Actions (no local builds).
6. Integration hooks for the workbench without editing Calls: REST for active calls/participants per channel, websocket events, Redux key, how to start/join a call in a channel.
7. Clients (desktop/mobile) keep their Calls integration.
8. Smoke: install on the local preview, 3-user group call, screen share.

## 3. Rooms model (independent of the spike)
- Migration `000011_rooms.up.sql` (no FKs, no BEGIN/COMMIT, LF): `wb_rooms(id VARCHAR(26) PK, team_id VARCHAR(26) NOT NULL, channel_id VARCHAR(26) NOT NULL, x, y, w, h INTEGER NOT NULL CHECK (x>=0 AND y>=0 AND w>=1 AND h>=1), create_at BIGINT, update_at BIGINT)`, `UNIQUE (channel_id)`, index on `team_id`. Room name = the channel display name (not stored).
- Grid 12 columns × 24 rows, w,h ≤ 6, bounds checked in the store (ErrInvalid → 400); overlap rejected in a transaction (`FOR UPDATE` on the team's rooms) → 409 "room overlaps"; sort `y, x, id`.
- API (`teamAccess`, pattern of `api_vacancies.go`): `GET /teams/{team_id}/rooms`; `POST /teams/{team_id}/rooms {name,x,y,w,h}` creates a public channel (`p.API.CreateChannel`, name `room-<id>`) then inserts the row, deleting the channel if the insert fails; `PATCH /rooms/{room_id} {x,y,w,h}`; `DELETE /rooms/{room_id}` removes the map row only. Each write publishes `rooms_changed` to the team (`websocket.go`).
- UI: product `/office` "Office", 11th after Inventory, icon `icon-video-outline` (mapped in `sp_icons/map_m_z.json`). Room map = CSS grid of tiles (channel name, occupant avatars, Join, Open channel). "Edit map" toggle drags a tile to a free cell (Planner drop pattern) and sets its size. Create dialog auto-places in the first free cell.
- Occupants come from the Calls state via the spike #6 hook. No presence table.

## 4. Verify commands
As H11 §4 (V-GO-STORE, V-GO-API, V-GO, V-JEST, V-WEB, V-ICON, V-MAP with the new file names and "registers eleven products"), plus V-IND: `cd /g/saas-run/mattermost && python -m pytest branding/tests -q && python branding/check_independence.py`.

## 5. Sub-tasks
| ID | Dev | Files | Deps | Size | AC |
|---|---|---|---|---|---|
| H12.0 | explorer | spike note | — | M | §2 answered |
| H12.1 | A | `store/migrations/000011_rooms.up.sql` + version pins (10→11, same list as H11.1 plus `inventory_migration_test.go`) | — | S | migrates to 11 |
| H12.2 | A | `store/rooms.go` | H12.1 | M | List/Get/Create/Move/Delete; bounds 400; overlap 409; unique channel 409 |
| H12.3 | C | `api_rooms.go`, `api.go`, `plugin.go` | H12.2 | M | routes; channel created and rolled back on failure; `rooms_changed`; `team_id` in body 400 |
| H12.4 | D | `types.ts`, `client.ts` | — | S | Room type and calls; CSRF; pathSeg |
| H12.5 | D | `rooms_store.ts` | H12.4 | M | stale-team guard; reload on `rooms_changed`; pure `freeCell(rooms,w,h)` |
| H12.6 | B | `components/room_map.tsx` | H12.5 | L | grid; edit-mode drag to free cell; occupants prop; Join callback |
| H12.7 | B | `components/office_main.tsx` | H12.6 | M | loads on team change; empty state; 409 in ErrorBanner |
| H12.8 | D | `index.tsx` + product pins | H12.7 | M | 11 products; Office index 10; 22 when called twice |
| H12.9 | B | `calls_presence.ts` + `office_main.tsx` wiring | H12.0, H12.7 | M | occupants from Calls; Join starts/joins the call in the room channel |
| H12.10 | C | `branding/check_independence.py` egress term + test | H12.0 | S | `calls.mattermost.com` is a hit |
| H12.11 | C | `docs/codebase-map/workbench.md` | H12.3, H12.8 | S | rows |
| H12.C1 | orch. | new vjk7989 repo, pinned tag, enterprise code removed | H12.0 | S | fork CI checkout green |
| H12.C2 | A | fork licence-gate patch (server + webapp) + tests | H12.C1 | M | group calls unlicensed; deferred features off |
| H12.C3 | C | fork ICE default empty, telemetry key blank, recorder refs removed, checker + allowlist copied | H12.C1 | M | fork checker 0 hits |
| H12.C4 | A | fork build workflow | H12.C2 | S | Linux CI artifact `*.tar.gz` |
| H12.C5 | runner | install on preview, 3-user call from the map | C3, C4, H12.9 | S | Join from map works; occupants update |
| H12.R | orch. | whole suites, push, draft PR | all | — | CI green |
| H12.V100 | 1 agent | `verify/h12_*.check.mjs` | H12.R | M | ledger green |

## 6. ADR candidates (from ADR-136)
136 video engine = Calls fork · 137 fork repo on vjk7989 + manual install · 138 keep plugin id `com.mattermost.calls` · 139 licence gate patched in the AGPL fork, recordings/rtcd/transcription off · 140 empty ICE default, no telemetry, checker in fork + `calls.mattermost.com` term · 141 room = public channel + grid cell, delete keeps channel · 142 occupancy read from Calls state · 143 one migration 000011.

## 7. Risks
A compatible Calls tag may need a newer `server/public`; AGPL source must stay public (repo is public); remote users need TURN (admin step).

## 8. H12.0 spike result (2026-12-19)
- Tag **v1.12.7** (embedded pion RTC server, no external service; `min_server_version` 12.0.0; `server/public` v0.4.2, compatible with ours via go.work). v2.x is rejected: it is rebuilt on LiveKit and needs an external LiveKit server.
- Licence gates all go through `server/enterprise/license.go` (Source Available licence, must not be redistributed). Patch: delete `server/enterprise/` and add our own AGPL `LicenseChecker` with the same API: `GroupCallsAllowed`/`HostControlsAllowed` true; `RecordingsAllowed`/`TranscriptionsAllowed`/`RTCDAllowed` false (forces the embedded RTC server). Webapp gates only read the server's `callsConfig`; no webapp patch needed. Max participants is not gated on-prem. Dev mode must stay off.
- Hosted endpoints: `plugin.json:201` ICE default `stun:stun.global.calls.mattermost.com:3478` → `[]`; help text :184; `mattermost.com/pl/...` links in plugin.json:21, `server/limits.go:88`, and webapp admin/upsell files (list in the spike note). No telemetry key. Recorder/transcriber images unused while recordings are off.
- Build-time dependency to resolve in H12.C3: npm installs `@mattermost/calls-common` from GitHub (git dep). Pin to a vjk7989 copy or a published tarball so the fork's build doesn't pull from a Mattermost git host.
- Build: `make dist-linux-amd64` on ubuntu-latest, Go ≥1.26.10, Node 24.14 → `dist/com.mattermost.calls-1.12.7.tar.gz`.
- Hooks for the office map: `GET /plugins/com.mattermost.calls/calls/{channel_id}/active` (participants), `GET /plugins/com.mattermost.calls/channels` (all calls the user can see); websocket `custom_com.mattermost.calls_user_joined|user_left|call_start|call_end`; Redux `state['plugins-com.mattermost.calls']`. Join a call: `window.postMessage({type:'connectCall', channelID}, window.origin)`.
- Core hard-codes `com.mattermost.calls` (plugin_constants.go, config.go PluginStates, usage.go, webapp constants and call buttons): keep the id.
- Fork effort: M (2 points).
