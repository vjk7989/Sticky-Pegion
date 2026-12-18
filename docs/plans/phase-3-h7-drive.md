# Phase 3 H7: Drive, plan (2026-12-18)

Base: master 01b3ac1a. A team-scoped Drive in the workbench: folders and files that can be created, uploaded, listed, renamed, moved, deleted and downloaded. No file belongs to a chat channel. Previews and sharing are deferred to H7b. Planned by lean-planner.

## 1. Facts (file:line)
**Workbench patterns to copy**
- **Routes:** one `newRouter`. Each route uses `route(map[method]handler)`, and each feature has a 503 guard (`d := p.withDocs`, `c := p.withCalendar`): `workbench/server/api.go:11-111`. `requireUser` checks the `Mattermost-User-ID` header (`api.go:132-140`).
- **Stores:** each feature is an interface field on `Plugin` (`plugin.go:15-54`). `migrateDB` assigns `st` to each field (`plugin.go:81`). Tests inject fakes, e.g. `fakeCalStore` (`api_calendar_test.go:34`).
- **Team gate:** `teamAccess` (`api_projects.go:50-61`) calls `requireTeamMember`, which checks `HasPermissionToTeam(PermissionViewTeam)`. A bad id gives 400 and a non-member 403 (`permissions.go:18-26`).
- **Load by id, then team check:** `docAccess` (`api_docs.go:62-79`) with `validPathID` (`api_meta.go:48`).
- **Errors:** `writeStoreError` (`api_projects.go:28-42`) maps ErrInvalid to 400, ErrConflict and ErrRetry to 409, ErrNotFound to 404, and anything else to 500 with a log.
- **Body decoding:** `decodeBody` and `decodeBodyLimit` (`api_issues.go:96,101`).
- **Storage is SQL:** `wb_*` tables via embedded migrations, `store/migrations/00000N_*.up.sql` (latest `000005_calendar.up.sql`). Each migration is one transaction, and migration files are immutable.
- **Tree precedent:** `wb_docs.parent_id` with `CHECK (parent_id <> id)` and a case-insensitive unique name index (`000004_documents.up.sql:1-5`).
  - `maxDocTreeDepth = 10` (`store/docs.go:18`)
  - `docDepth` CTE (`docs.go:308-314`)
  - `checkDocParent` (`docs.go:345-366`)
  - the subtree move check (`docs.go:544-553`)
  - `DeleteTeamspace` returns ErrConflict when the teamspace is not empty (`docs.go:201-217`).
- **Webapp registration:** `registerProduct('/x', Icon, 'Text', ..., isTeamScoped=true)` (`webapp/workbench/src/index.tsx:44-113`). The store uses `useSyncExternalStore` (`docs_store.ts:31-48`).
- **Webapp client:** `client.ts` sends JSON and adds `X-CSRF-Token` from the `MMCSRF` cookie on non-GET requests (`client.ts:27-50`). `pathSeg` rejects `.` and `..` (`client.ts:77-80`).
- **Icons:** every `icon-*` class must be mapped in `sp_icons/map_a_l.json` or `map_m_z.json`, enforced by the guard `used_classes_mapped.test.ts:15`. Available: `folder-outline`, `folder-plus-outline`, `folder-move-outline`, `upload-outline`, `download-outline`, `file-generic-outline`, `pencil-outline`, `trash-can-outline`, `dots-horizontal`, `chevron-right`.
- **Store tests need Postgres:** `newTestDB` doesn't skip (`store/testhelper_test.go:41-45`). CI: `.github/workflows/workbench-verify.yml:54-84` runs vet and `go test -race` on PG15, plus jest, tsc, eslint and webpack.

**Plugin file API (core)**
- **Available:** `server/public/plugin/api.go` has `ReadFile(path)` (:948), `GetFile(id)` (:902), `GetFileInfo` (:884) and `UploadFile(data, channelId, filename)` (:961).
- **Missing:** there is no `WriteFile` and no file delete.
- **An empty channel is accepted:**
  - `PluginAPI.UploadFile` calls `App.UploadFile` (`channels/app/plugin_api.go:1380`).
  - That calls `UploadFileForUserAndTeam(..., "", "")`. The channel lookup runs only when `channelID != ""` (`channels/app/file.go:619-623`).
  - The user becomes `"nouser"` and the team `"noteam"` (`:625-627`).
- **`DoUploadFileExpectModification` (`file.go:1058-1133`):**
  - it does NOT check `MaxFileSize`; only `UploadFileX` does (`:793`);
  - the empty channel becomes the path segment `"."`, giving `…/teams/noteam/channels/./users/nouser/<id>/<name>`;
  - images get thumbnail and preview paths (`:1090-1099`, generated at `file.go:634-639`);
  - other plugins' `FileWillBeUploaded` hooks run.
- **Validation:** `FileInfo.IsValid` accepts `nouser` and an empty channel and post (`public/model/file_info.go:120-143`).
- **Not searchable:** file search excludes unattached files with `PostId != ""` (`channels/store/sqlstore/file_info_store.go:590`).
- **Only the plugin can serve the bytes:** core `GET /api/v4/files/{id}` fails on an empty channel (`channels/api4/file.go:794-798`).
- **Plugin requests:** `Mattermost-User-Id` is set after the session and CSRF checks (`channels/app/plugin_requests.go:300-301`). A cookie request without an `X-CSRF-Token` header gets its whole body read (`:319-330`), so uploads must send the header.

## 2. Upload decision
- **Recommended: option (c), `UploadFile(data, "", name)` with no channel.**
  - The plugin enforces `MaxFileSize` itself.
  - The plugin's `teamAccess` is the only access gate.
  - The files are hidden from search.
  - Deletes are soft deletes of the metadata row. The bytes stay, because the plugin API has no delete (ADR).
  - Thumbnails are possible later.
  - Downloads use `GetFile` and the plugin's ServeHTTP.
- **Rejected:**
  - (a) `WriteFile`: it doesn't exist.
  - (b) a hidden channel: its files show in search for its members, and every team member would have to be added to it.
- **Spike H7.0 confirms (c).** If it fails, fall back to (d): a `wb_drive_blobs BYTEA` table, with a new ADR. Only the `blobStore` adapter in H7.4 would change.

## 3. Data model: `store/migrations/000006_drive.up.sql`
```sql
CREATE TABLE wb_drive_folders (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, parent_id VARCHAR(26) NOT NULL DEFAULT '', name VARCHAR(255) NOT NULL, created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL, delete_at BIGINT NOT NULL DEFAULT 0, CHECK (parent_id <> id));
CREATE UNIQUE INDEX wb_drive_folders_name ON wb_drive_folders (team_id, parent_id, lower(name)) WHERE delete_at = 0;
CREATE TABLE wb_drive_files (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, folder_id VARCHAR(26) NOT NULL DEFAULT '', name VARCHAR(255) NOT NULL, file_info_id VARCHAR(26) NOT NULL, mime_type VARCHAR(256) NOT NULL DEFAULT '', size BIGINT NOT NULL, created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL, delete_at BIGINT NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX wb_drive_files_name ON wb_drive_files (team_id, folder_id, lower(name)) WHERE delete_at = 0;
```
- An empty `parent_id` or `folder_id` means the team root.
- A folder and a file may share a name.
- Maximum depth is 10.
- **`validDriveName` (store):** trim the name. It must be 1-255 characters. Reject `/`, `\`, NUL, control characters (< 0x20 and 0x7f), `.` and `..`; these return ErrInvalid. Names are not normalized.

## 4. API contract (fixed)
Base path: `/plugins/com.stickypigeon.workbench/api/v1`. All JSON, snake_case.
- **`Folder`:** `{id, team_id, parent_id, name, created_by, create_at, update_at}`
- **`File`:** `{id, team_id, folder_id, name, mime_type, size, created_by, create_at, update_at}`. `file_info_id` is never sent.
- **`Listing`:** `{folder: Folder|null, path: Folder[] /*root→current, excl. root*/, folders: Folder[], files: File[]}`, sorted by `lower(name)`.

| Method, path | Body / query | Success | Errors |
|---|---|---|---|
| GET `/teams/{team_id}/drive` | `?folder_id=` (empty = root) | 200 Listing | 400 bad id, 403, 404 folder gone or in another team |
| POST `/teams/{team_id}/drive/folders` | `{name, parent_id}` | 201 Folder | 400 name, parent or depth; 409 name taken |
| PATCH `/drive/folders/{folder_id}` | `{name?, parent_id?}` | 200 Folder | 400 cycle or depth, 409, 404 |
| DELETE `/drive/folders/{folder_id}` | none | 204 | 409 "folder is not empty", 404 |
| POST `/teams/{team_id}/drive/files` | `?folder_id=&name=`, raw body, `Content-Type: application/octet-stream` | 201 File | 400 empty or bad name, 413 over `MaxFileSize`, 409, 404 folder |
| PATCH `/drive/files/{file_id}` | `{name?, folder_id?}` | 200 File | 400, 409, 404 |
| DELETE `/drive/files/{file_id}` | none | 204 | 404 |
| GET `/drive/files/{file_id}/download` | none | 200 bytes | 404, 403 |

- **Download headers:** always `Content-Disposition: attachment` (built with `mime.FormatMediaType`, so `filename*` uses RFC 2231), `X-Content-Type-Options: nosniff` and `Content-Type: application/octet-stream`. Serving inline from the same origin would allow stored XSS.
- **No websocket events:** the client reloads after its own changes.
- **Permissions:** any team member may do everything, including delete (ADR-017). Every by-id route loads the row first, then calls `teamAccess(row.TeamID)`. Files of a deactivated user stay visible.

## 5. Webapp
- **Product:** `/drive`, icon `icon-folder-outline`, text "Drive", registered in `index.tsx` after Documents.
- **`drive_main.tsx`:** a list with a breadcrumb (`chevron-right`).
  - **Header:** a "New folder" button (`folder-plus-outline`) and an "Upload" button (`upload-outline`, hidden `<input type=file multiple>`, uploads run in sequence).
  - **Table:** icon, name, size, modified, creator.
  - **Row menu (`dots-horizontal`):** rename (inline), move (dialog), delete (confirm), download (`<a href download>`).
  - **Navigation:** clicking a folder opens it.
  - **Drag and drop:** dropping files on the table reuses the upload path.
  - **States:** loading, empty ("This folder is empty"), and an error banner (`style_tokens.errorText`). Use only `style_tokens` and `controls` (ADR-050).
- **`drive_move_dialog.tsx`:** browses folders level by level and disables the folder being moved. The server enforces the cycle rule.

## 6. Sub-tasks
Common rules:
- Go commands run from `/g/saas-run/mattermost/workbench/server`.
- Web commands run from `/g/saas-run/mattermost/webapp` with `export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC`.
- No local webpack, and only one Go build at a time.

| ID | Dev | Files | Deps |
|---|---|---|---|
| H7.0 | B | `server/channels/app/file_no_channel_test.go` (new) | none |
| H7.1 | A | `store/migrations/000006_drive.up.sql` (new), `store/drive.go` (new) | none |
| H7.2 | A | `store/drive_files.go` (new), `store/drive.go` | H7.1 |
| H7.3 | B | `api_drive.go` (new), `api.go`, `plugin.go` | H7.1; H7.0 green before merge |
| H7.4 | B | `api_drive_files.go` (new), `api.go`, `plugin.go` | H7.2, H7.3 |
| H7.5 | C | `webapp/workbench/src/types.ts`, `client.ts` | none |
| H7.6 | C | `webapp/workbench/src/drive_store.ts` (new) | H7.5 |
| H7.7 | D | `components/drive_main.tsx` (new), `index.tsx` | H7.5; merge after H7.6 |
| H7.8 | D | `components/drive_move_dialog.tsx` (new), `components/drive_main.tsx` | H7.7 |
| H7.9 | A | `docs/codebase-map/workbench.md` | H7.4, H7.8 |

**Store signatures (fixed):** `useDrive(): {teamId, folderId, listing: Listing|null, loading, error: string}`; `openFolder(teamId, folderId)`; `createFolder(name)`; `uploadFiles(files: File[])`; `renameItem(kind: 'folder'|'file', id, name)`; `moveItem(kind, id, targetFolderId)`; `deleteItem(kind, id)`. Mutations reject with an `ApiError` and reload on success.

**H7.0 spike (B):**
- Setup: `th := Setup(t).InitBasic()`, then `info, err := th.App.UploadFile(th.Context, []byte("drive spike"), "", "spike.txt")`.
- AC:
  1. no error;
  2. `ChannelId == "" && PostId == "" && CreatorId == "nouser"`;
  3. `GetFile` returns the same bytes;
  4. `SearchFilesInTeamForUser` for "spike" doesn't return the file (check the exact signature in `channels/app/file.go`);
  5. a 2x2 PNG upload gets a non-empty `ThumbnailPath`, and `ReadFile(ThumbnailPath)` succeeds.
- Verify: gofmt locally. Server CI runs the package; don't run `go test ./channels/app` locally.

**H7.1 store, folders (A):**
- The migration from §3.
- `drive.go` holds:
  - the `DriveFolder` and `DriveListing` types, with JSON tags as in §4;
  - `CreateDriveFolder`, `GetDriveFolder` (ErrNotFound when deleted), `PatchDriveFolder(ctx, id, DriveFolderPatch{Name, ParentID *string})`, `DeleteDriveFolder` and `ListDrive(ctx, teamID, folderID)`.
- Copy from `docs.go:308-366,544-553`: `driveDepth` and `checkDriveParent` (same team, live, `depth+height <= 10`) and the subtree move check.
- 23505 maps to ErrConflict.
- Delete runs in one transaction: `SELECT … FOR UPDATE`, and ErrConflict "folder is not empty" if the folder has live children.
- Verify: `go vet ./store/ && go build ./...`. Store tests run in CI.

**H7.2 store, files (A):**
- `drive_files.go`: `DriveFile` (with `FileInfoID string \`json:"-"\``), `CreateDriveFile` (one transaction, checks the folder is live with `FOR SHARE`), `GetDriveFile`, `PatchDriveFile(ctx, id, DriveFilePatch{Name, FolderID *string})` (target folder must be in the same team) and `DeleteDriveFile` (soft).
- `ListDrive` also fills in files.

**H7.3 API, folders (B):**
- `api_drive.go`: the `driveStore` interface, `withDrive`, `driveFolderAccess`, and the listing and folder handlers.
- Routes go in `api.go` under `v := p.withDrive`.
- In `plugin.go`, add the `drive driveStore` field and include `st` at line 81.
- Tests run against a fake store, so no DB is needed.
- Verify: `go vet . && go test . -run 'Drive' -count=1`.

**H7.4 API, files (B):**
- `api_drive_files.go`: `type blobStore interface { Put(data []byte, name string) (fileInfoID, mime string, err error); Get(fileInfoID string) ([]byte, error) }`. The production adapter calls `p.API.UploadFile(data, "", name)` and `p.API.GetFile`.
- Upload steps:
  1. `teamAccess`, then the name and folder checks.
  2. `max := *p.API.GetConfig().FileSettings.MaxFileSize`.
  3. Read the body with `io.ReadAll(http.MaxBytesReader(w, r.Body, max))`, so exactly max is accepted and max+1 gives 413 (`*http.MaxBytesError`).
  4. A zero-byte body gives 400 "file is empty".
  5. `Put`, then `CreateDriveFile`. If the create fails, log the orphaned FileInfo id.
- Download uses the headers from §4.
- Also PATCH and DELETE for files.
- Verify: `go vet . && go test . -run 'Drive' -count=1 && GOOS=linux go build -o /dev/null .`

**H7.5 client and types (C):**
- `types.ts`: the types from §4.
- `client.ts`: `getDrive`, `createDriveFolder`, `patchDriveFolder`, `deleteDriveFolder`, `patchDriveFile`, `deleteDriveFile`, `driveDownloadUrl(id)` and `uploadDriveFile(teamId, folderId, file)`.
  - `uploadDriveFile` makes a raw `fetch` POST with `body: file`, the octet-stream content type, `X-CSRF-Token` and `X-Requested-With`. It shares error parsing with `send`.
  - `pathSeg` wraps ids, and `encodeURIComponent` wraps the name.
- Verify: `npm run check-types -w workbench && npm run check -w workbench && npm run test -w workbench -- --ci src/client`.

**H7.6 drive store (C):**
- `drive_store.ts` follows the shape of `docs_store.ts:10-63` and the fixed signatures above.
- A stale-response guard drops results for an old team or folder.

**H7.7 view (D):** as in §5. **H7.8 move dialog (D).** **H7.9 map (A):** rows for the Drive files in `docs/codebase-map/workbench.md`.

## 7. Edge cases (test writer)
- **Names:**
  - Case-insensitive collisions give 409 on create, rename and move. A folder and a file may share a name. A deleted name can be reused.
  - `../x`, `a/b`, `a\b`, NUL, `.`, `..`, blank, 256 characters and 0x7f each give 400.
  - `résumé 文件.pdf` round-trips, with `filename*=utf-8''`.
- **Depth and moves:** depth 10 is allowed and depth 11 gives 400. Moving a folder into itself, its child or its grandchild gives 400, as does moving a subtree that would exceed the depth. Moving into another team's folder or a deleted folder gives 400 or 404.
- **Upload size:** an empty upload gives 400 and `Put` is never called. Exactly `MaxFileSize` gives 201. `MaxFileSize`+1 gives 413 and nothing is stored.
- **Access:**
  - A deactivated user's files still list and download.
  - A non-member gets 403 on every route.
  - A missing user header gives 401.
  - A malformed id gives 400 before any store call.
- **Concurrency (run under `-race`):**
  - Two concurrent renames to the same name: one 200 and one 409, never a 500.
  - A non-empty folder delete gives 409.
  - An upload racing a folder delete gives a 404 (or, in the narrow race window, 400) upload or a 409 delete, never an orphan row.
  - Decision 2026-12-19: H7.4 handlers load the target folder first (`GetDriveFolder` + `teamAccess`), so a gone folder answers 404. The store's ErrInvalid (400) remains only for the race window.
- **Download safety:** `x.html` is served as octet-stream with `attachment` and `nosniff`. A deleted file gives 404.
- **Webapp:** a stale listing is ignored. An upload error shows the banner and leaves the list unchanged. The empty state renders. The move dialog disables the source folder.

## 8. Heavy steps (CI)
- Server CI runs H7.0.
- workbench-verify runs the store tests (Postgres), `-race`, webpack and the Windows cross-build.
- Run locally, one at a time: the API tests against fakes, tsc, eslint and targeted jest.

## 9. Risks
- Deleted bytes are orphaned, because the plugin API has no delete.
- Uploads and `GetFile` hold the whole file in memory, roughly twice over across RPC.
- The `channels/./` path is checked on local storage only; S3 is unverified.
- Other plugins' upload hooks see Drive files.
- Without NFC normalisation, NFC and NFD forms of a name can both exist.
- A folder must be emptied before it can be deleted.

## 10. ADR candidates
- 104: bytes stored through `UploadFile` with no channel; the plugin is the only gate.
- 105: team-scoped permissions; a non-empty folder delete gives 409.
- 106: downloads are always attachments, served as octet-stream with nosniff.
- 107: deletes are soft, and the bytes are orphaned.
- 108: the naming and depth rules.

## 11. Deferred (H7b)
Previews and thumbnails, sharing and public links, websocket updates, recursive delete, a bytes cleanup job and a plugin `DeleteFile`, Drive search, versions, quotas, links to issues and docs, and folder upload.

## 12. 100x candidates
- `drive-team-gate`
- `drive-attachment-only`
- `drive-no-channel`
- `drive-name-rule`
