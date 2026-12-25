# Phase 3 H20: Tracker upgrade (plan)

Branch `ci/h20-tracker` from master f97c907f. Paths are relative to `workbench/server/` (Go) and `webapp/workbench/src/` (web) unless they start at the repo root. Line numbers were read on 2026-12-25 at f97c907f.

## Questions for the user

**None block the work.** These choices were made for you. Each is cheap to change before the pull request that builds it.

| Choice | What you get | Built in |
|---|---|---|
| Files | Files belong to the issue and have their own list. A comment holds text only. | PR 1 |
| Comments | Plain text, like comments on documents. You edit your own; you or a team admin can delete. | PR 1 |
| Saved views | Private by default, with a "Share with the team" tick box. | PR 2 |
| Bulk edit | All or nothing, up to 100 issues at once, one inbox notice per person. No bulk delete. | PR 2 |
| Sprints | One series per project, 1 to 4 weeks. A team admin turns them on or off and sets the length. Any member moves issues in and out. | PR 3 |

## User decisions (2026-12-25, fixed)

1. Comments and files on the issue itself. Inbox notice to people mentioned, the assignee and people already in the discussion, never the author.
2. Due dates.
3. "Blocked by" links.
4. Issue templates.
5. Saved views.
6. Bulk edit.
7. Repeating sprints: fixed length, start by themselves, unfinished issues move on.
8. No Linear import.

## 0. Scope

**Three pull requests, each useful alone:**

| PR | Contents | Migration |
|---|---|---|
| 1. The issue page | Comments, files, due dates, blocked-by, assignee picker | `000018_issue_talk` |
| 2. Many issues at once | Templates, saved views, bulk edit | `000019_tracker_views` |
| 3. Sprints | Sprints, rollover, sprint filter | `000020_sprints` |

One migration per PR, so no PR ships unused tables. The cost is moving the migration-number pins three times (two small tasks each).

**One addition:** an assignee picker. Today the issue panel offers only "Assign to me" and shows other people as a raw id (`components/issue_aside.tsx`, the Assignee block). Bulk edit can assign anyone, and "notify the assignee" means little if you can only assign yourself.

**Left out:**
- From the brief: Gantt, dependency scheduling, estimate changes, SLAs, triage, custom issue fields, Linear import.
- Comments: files inside a comment, Markdown, threads, reactions, copying to or from GitHub.
- Files: image previews.
- Due dates: reminders, a due-date filter (sort the table instead), showing them in Calendar or Planner.
- Blocked-by: a "blocked" badge in lists (§2.4).
- Templates: status, assignee, milestone, component, due date or sprint in a template.
- Saved views: editing one (delete and save again), table sort order, grouping by other fields.
- Bulk edit: delete, title, description, parent, selecting on the board.
- Sprints: burn-down charts, breaks between sprints, planning more than one ahead, inbox notices at rollover, auto-adding issues.
- AI assistant: the new fields.

## 1. Findings

**Reuse:**

| Need | Existing code |
|---|---|
| Comment rules and store shape | `store/doc_comments.go:36` (`commentMessage`, 1-4000), `:48-161` |
| Comment routes, author check | `api_doc_extras.go:77-170` |
| Comment screen | `components/doc_aside.tsx:181` (`CommentsTab`) |
| Mentions, snippet | `hooks.go:40,48`; `docs_notify.go:68` (`newMentions`) |
| Notice filter (active, not a bot, in the team) | `card_notify.go` (`notifyCardStage`) |
| Notice that cannot outlive its subject | `store/inbox.go:458` (`AddSurveyItems`), `store/surveys.go` (`DeleteSurvey`) |
| Channel-less upload | `api_drive_files.go:16-38` (`blobStore`), `:80-126`; web `client.ts:233` |
| Safe download headers | `api_drive_files.go:139-149` |
| File name rule | `store/drive.go:54` (`ValidDriveName`) |
| Calendar-day rule | `store/time_off.go:51` (`parseISODate`) |
| Issue access, diff, activity | `api_issues.go:166`, `:296`, `:328` |
| Issue patch | `store/issues.go:321-444`; meta check `:487` |
| Clear a reference on many issues, lock order | `store/meta.go:458` (`deleteScoped`), `:503` (`lockIssues`), `:492` (`retryable`) |
| Cap per owner under a lock | `store/surveys.go:135` |
| Time zones with bundled data | `store/rrule.go:8`, `ValidEventTZ` |
| Optimistic pickers | `components/issue_aside.tsx` (`savePicker`), `components/meta_pickers.tsx:31,59` |
| Issue search as a picker | `components/issue_search.tsx:10` |
| Team people | `client.ts:248` (`listTeamUsers`), `people_store.ts:88` (`displayName`) |
| Project button with dialog | `components/github_dialog.tsx:198` |
| Filters in the address | `filters.ts`, `components/tracker_main.tsx` (`changeFilters`) |

**Facts that shape the design:**
- Request bodies are capped at 64 KB (`decodeBody`).
- `POST` and `PATCH` for issues refuse unknown fields.
- The Tracker loads only the first 200 issues of a project.
- The host closes a browser connection when 256 events queue up and marks it slow at 128 (`server/channels/app/platform/web_conn.go:36-38`).
- Plugins cannot delete stored files (ADR-107).
- `ghPush` waits on a per-project lock while its 30-second limit already runs (`github_sync.go:14-46`).
- The GitHub webhook handles only `issues` events (`github_webhook.go:76`).
- `ListInbox` already joins an activity to its issue, so a comment notice gets its key and title without a query change.
- AI tools return their own `aiIssue` type (`ai_tools.go:25`), so new issue fields do not reach them.

## 2. Design, PR 1: the issue page

### 2.1 Migration `store/migrations/000018_issue_talk.up.sql`

```sql
ALTER TABLE wb_issues ADD COLUMN due_date DATE CHECK (due_date BETWEEN '2000-01-01' AND '2099-12-31');
CREATE TABLE wb_issue_comments (id VARCHAR(26) PRIMARY KEY, issue_id VARCHAR(26) NOT NULL REFERENCES wb_issues(id) ON DELETE CASCADE, user_id VARCHAR(26) NOT NULL, message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 4000), create_at BIGINT NOT NULL, update_at BIGINT NOT NULL, delete_at BIGINT NOT NULL DEFAULT 0);
CREATE INDEX idx_wb_issue_comments_issue ON wb_issue_comments (issue_id, create_at) WHERE delete_at = 0;
CREATE TABLE wb_issue_files (id VARCHAR(26) PRIMARY KEY, issue_id VARCHAR(26) NOT NULL REFERENCES wb_issues(id) ON DELETE CASCADE, name VARCHAR(255) NOT NULL, file_info_id VARCHAR(26) NOT NULL, mime_type VARCHAR(256) NOT NULL DEFAULT '', size BIGINT NOT NULL, created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, delete_at BIGINT NOT NULL DEFAULT 0);
CREATE INDEX idx_wb_issue_files_issue ON wb_issue_files (issue_id, create_at) WHERE delete_at = 0;
CREATE TABLE wb_issue_blocks (issue_id VARCHAR(26) NOT NULL REFERENCES wb_issues(id) ON DELETE CASCADE, blocked_by_id VARCHAR(26) NOT NULL REFERENCES wb_issues(id) ON DELETE CASCADE, created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, PRIMARY KEY (issue_id, blocked_by_id), CHECK (issue_id <> blocked_by_id));
CREATE INDEX idx_wb_issue_blocks_blocker ON wb_issue_blocks (blocked_by_id);
ALTER TABLE wb_activity DROP CONSTRAINT wb_activity_kind_check;
ALTER TABLE wb_activity ADD CONSTRAINT wb_activity_kind_check CHECK (kind IN ('created','updated','deleted','comment'));
ALTER TABLE wb_inbox ADD COLUMN comment_id VARCHAR(26) NOT NULL DEFAULT '';
CREATE UNIQUE INDEX wb_inbox_comment_user ON wb_inbox (comment_id, user_id) WHERE comment_id <> '';
```

- The activity kind is `comment`, not `commented`: `store/refs_edge_test.go:553` pins that `commented` is refused.
- `AddActivity` still refuses `comment` (`store/inbox_edge_test.go:635`). Only the comment notice function writes it.
- Issues are soft-deleted, so the cascades are only a safety net. Every read joins a live issue and project, so a deleted issue hides its comments, files and links.

**Issue JSON** gains `due_date` (`"YYYY-MM-DD"` or `""`), through `Issue`, `issueCols` and `scanIssue` (`store/issues.go:20,68,79`). List, search, assigned and by-key reads share these. `issueInsCols` and the create route stay unchanged.

### 2.2 Comments

| Route | Who | Result |
|---|---|---|
| GET `/issues/{issue_id}/comments` | team member | newest 200, oldest first |
| POST same, `{message}` | team member | 201 comment |
| PATCH `/issue_comments/{comment_id}`, `{message}` | author, still in the team | 200 |
| DELETE same | author or team admin, still in the team | 204 |

- **Format:** plain text shown as text, line breaks kept. No HTML or Markdown is interpreted, so nothing needs sanitising.
- **Who is told:** on create, people mentioned plus the assignee plus authors of live comments. Skipped: the writer, bots, deactivated users, people outside the team. The unique index gives one notice per person per comment.
- **On edit:** only newly mentioned people are told. The snippet in existing notices is updated in the same transaction, so removed text does not stay in inboxes.
- **`AddCommentNotices`** (`store/issue_comments.go`):
  - Takes `FOR SHARE` on the live comment. `FOR KEY SHARE`, used for surveys, would not block a soft delete.
  - Inserts inbox rows (`kind = 'issue'`, `comment_id`, snippet) with `ON CONFLICT DO NOTHING`, then one activity row if any were written.
- **`DeleteIssueComment`** soft-deletes, then removes that comment's inbox rows in the same transaction.
- **Inbox text:** `ABC-12 Title (commented: first words…)`. The live item carries the key and title too.
- **Telegram** gets the comment snippet, as it already does for document comments.
- **GitHub:** comments are not copied either way. A comment does not change the issue row and never calls `ghPush`.

### 2.3 Files

| Route | Who | Result |
|---|---|---|
| GET `/issues/{issue_id}/files` | team member | newest first |
| POST same`?name=`, raw body | team member | 201 |
| GET `/issue_files/{file_id}/download` | team member | the file |
| DELETE `/issue_files/{file_id}` | uploader or team admin | 204 |

- Every route loads the file row, its live issue, the project, then checks membership. `file_info_id` never leaves the server.
- Size limit: the server's `MaxFileSize`, as in Drive. Move the body reading (`api_drive_files.go:94-111`) into `readUpload(w, r) ([]byte, bool)` and use it twice.
- Leave Drive's download handler as it is; the check `h7_drive_attachment_only` pins its text. The new download handler repeats those header lines.
- 50 files per issue, checked before the body is read and again under the issue row lock. Duplicate names are allowed.
- Always downloaded, never opened in the page (ADR-106).
- Delete is soft and the bytes stay. If the row insert fails after the upload, the file id is logged with `LogWarn`. Same limits as ADR-107.

### 2.4 Blocked-by

| Route | Body | Result |
|---|---|---|
| GET `/issues/{issue_id}/blocks` | — | `{blocked_by: [...], blocking: [...]}` with id, key, title, status name and category |
| POST same | `{blocked_by_id}` | 201; an existing link also succeeds |
| DELETE `/issues/{issue_id}/blocks/{blocked_by_id}` | — | 204 |

- **Across projects: yes. Across teams: refused (400).** Everyone who sees one issue can then see the other, so nothing needs hiding.
- **Loops are refused**, at any length. The check walks live links in a recursive query, using `UNION` so it always ends. It runs under `pg_advisory_xact_lock(hashtext('wb_issue_blocks:' || team_id))`, so two simultaneous adds cannot close a loop.
- At most 20 blockers per issue. The "blocking" list shows up to 100.
- Links to deleted issues are filtered out on read and ignored by the loop check and the cap.
- A link blocks nothing: a blocked issue can still be closed.
- **No badge in lists.** Whether an issue is blocked depends on other issues' statuses. Closing a blocker would have to update every issue it blocks, or the badge would be wrong.

### 2.5 Due dates

- A calendar day without a time zone. `IssuePatch.DueDate *string`; `""` clears it. Validated with `parseISODate`, years 2000-2099.
- Treated like the milestone in `PatchIssue`: an unchanged value writes nothing.
- `issueDiff` gains `due_date`; the inbox phrase is "due date changed". It is not sent to GitHub.
- "Overdue" means before today in the viewer's time zone (`tz.ts`), and the status is neither completed nor canceled. Shown as the word "Overdue" in `sp.warning`; new uses of `sp.errorText` break pins.
- List and board show the date only on issues that have one. The table's Due column appears only when some issue in the project has a date, which keeps the nine-column pins valid.

### 2.6 Live updates

One event for comments, files and links: `issue_detail_changed {issue_id}`, sent to the team. It carries no text. An open panel for that issue refetches; others ignore it. Adding or removing a link sends it for both issues. The panel also refetches after a reconnect.

`issue_events.ts` holds the listener list and the handler. `index.tsx` registers it beside the others (`:269`) and calls it on reconnect (`:299`).

## 3. Design, PR 2: many issues at once

### 3.1 Migration `store/migrations/000019_tracker_views.up.sql`

```sql
CREATE TABLE wb_issue_templates (id VARCHAR(26) PRIMARY KEY, project_id VARCHAR(26) NOT NULL REFERENCES wb_projects(id) ON DELETE CASCADE, name VARCHAR(64) NOT NULL, title VARCHAR(256) NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 20000), priority SMALLINT NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 4), label_ids VARCHAR(26)[] NOT NULL DEFAULT '{}', created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE UNIQUE INDEX wb_issue_templates_project_name ON wb_issue_templates (project_id, lower(name));
CREATE TABLE wb_tracker_views (id VARCHAR(26) PRIMARY KEY, project_id VARCHAR(26) NOT NULL REFERENCES wb_projects(id) ON DELETE CASCADE, user_id VARCHAR(26) NOT NULL, name VARCHAR(64) NOT NULL, query VARCHAR(1000) NOT NULL DEFAULT '', view VARCHAR(8) NOT NULL CHECK (view IN ('list','board','table')), shared BOOLEAN NOT NULL DEFAULT FALSE, create_at BIGINT NOT NULL);
CREATE INDEX idx_wb_tracker_views_project ON wb_tracker_views (project_id, user_id);
```

The Issue JSON does not change in this PR.

### 3.2 Templates

- Routes: GET and POST `/projects/{project_id}/issue-templates`; PATCH and DELETE `/issue_templates/{template_id}`. Any team member, like milestones and labels.
- Holds name, title, description, priority and up to 20 labels. 50 per project, under an advisory lock.
- Labels are checked against the team on write. Reads return only labels that still exist, so deleting a label needs no clean-up.
- Managed from a "Templates" button beside the GitHub button.
- The "New issue" row gets a Template list, shown only when the project has templates. Choosing one fills the title and sends the rest through the existing `createIssue` route.
- If templates fail to load, the row works as today. That keeps the current list and board tests valid.

### 3.3 Saved views

- Routes: GET and POST `/projects/{project_id}/views`; DELETE `/tracker_views/{view_id}`.
- GET returns your own views and shared ones. Delete is for the owner, or a team admin when the view is shared. For anyone else a private view answers 404.
- Stores the filter part of the address (`query`), the layout (list, board or table), the name and `shared`. The server does not interpret `query`. The browser reads it only through `parseFilters`, which ignores anything unknown, so PR 3's sprint filter works without a change here.
- Save is off while Time or Tests is showing. 50 views per person per project.

### 3.4 Bulk edit

`POST /projects/{project_id}/issues/bulk`

`{issue_ids: [1..100], status_id?, priority?, assignee_id?, milestone_id?, component_id?, due_date?, add_label_ids?, remove_label_ids?}` returns `{issues: [...]}`

- **One project, one transaction, all or nothing.** A missing, deleted or foreign issue answers 404 and changes nothing. An issue that would pass 20 labels answers 400 and changes nothing.
- **Locks:** all chosen issues first, in id order, then milestone, component and labels. This keeps the existing order (`store/issues.go:482`, `store/meta.go:503`). A lost race answers 409.
- Split the body of `PatchIssue` into `patchIssueTx(ctx, tx, id, p)` and use it for both paths. `BulkPatchIssues` returns before and after for each issue.
- **Live updates:** one existing `issue_updated` event per changed issue. The cap of 100 stays below the host's slow mark of 128.
- **Inbox:** one activity row per changed issue, but one notice per person. It names the first issue and adds "and 49 more issues". Telegram therefore gets one message.
- **GitHub:** only status changes are sent. `ghPushManyAsync` uses one goroutine, one issue at a time, each with a fresh 30-second limit and a 1-second pause. One goroutine per issue would time out waiting for the project lock. The echo guard (`github_webhook.go:173`) is unchanged.
- **Screen:** a "Select issues" button in List and Table turns on tick boxes. They are absent otherwise, so row and column pins hold. "Select all shown" takes at most 100. Changing project, view or filters clears the selection.
- Use a new `issueBulkStore` interface and plugin field. Extending `issueStore` would break its test fakes.

## 4. Design, PR 3: sprints

### 4.1 Migration `store/migrations/000020_sprints.up.sql`

```sql
CREATE TABLE wb_sprint_settings (project_id VARCHAR(26) PRIMARY KEY REFERENCES wb_projects(id) ON DELETE CASCADE, length_weeks SMALLINT NOT NULL CHECK (length_weeks BETWEEN 1 AND 4), timezone VARCHAR(64) NOT NULL, created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE TABLE wb_sprints (id VARCHAR(26) PRIMARY KEY, project_id VARCHAR(26) NOT NULL REFERENCES wb_projects(id) ON DELETE CASCADE, number INT NOT NULL CHECK (number > 0), start_at BIGINT NOT NULL, end_at BIGINT NOT NULL, closed_at BIGINT NOT NULL DEFAULT 0, UNIQUE (project_id, number), CHECK (end_at > start_at));
CREATE INDEX idx_wb_sprints_due ON wb_sprints (end_at) WHERE closed_at = 0;
ALTER TABLE wb_issues ADD COLUMN sprint_id VARCHAR(26) NOT NULL DEFAULT '';
CREATE INDEX idx_wb_issues_sprint ON wb_issues (sprint_id) WHERE sprint_id <> '';
```

**Issue JSON** gains `sprint_id`.

### 4.2 How sprints start by themselves

**Choice:** each server node checks once a minute, and once at start, for open sprints whose end has passed. It rolls each project over in its own transaction.

| Option | Verdict |
|---|---|
| Compute on read, never write | No job, but history shifts when the length changes, and server and browser must share the rule |
| Write on first read | No job, but reads would write, and an open tab would never learn of the new sprint |
| Cluster-wide scheduled job | Correct, but adds a second lock where the row lock is enough |
| **Per-node check plus row lock** | Chosen: safe to repeat, catches up after downtime, open tabs are told |

**`RollSprints` for one project:**
1. Lock the settings row `FOR UPDATE`. A second node waits, then finds nothing to do.
2. While the first open sprint has `end_at <= now`: lock its issues in id order, lock the sprint, move unfinished issues to the next sprint, set `closed_at`, create the sprint after that.
3. After commit, send `sprints_changed {project_id}` to the team.

- Lock order is settings, issues, sprints. It matches `deleteScoped`. A deadlock rolls back and the next minute retries.
- The move covers unfinished issues in the closing sprint and in any earlier one. An issue reopened from an old sprint is therefore picked up at the next rollover.
- After a long outage every missed sprint is still created in order.
- `PatchIssue` checks a changed sprint with `FOR SHARE` and `closed_at = 0`, so nobody can add to a sprint that just closed.

### 4.3 Rules

- **Always two open sprints:** the current one and the next. The current sprint is the lowest-numbered open one that has started.
- **Time zone:** the admin's zone when sprints are turned on, stored with the project. A sprint starts at local midnight. Boundaries are computed from calendar days, so clock changes do not shift them.
- **Unfinished** means the status is neither completed nor canceled. Finished and canceled issues stay with the sprint they ended in.
- Rollover raises `update_at` but writes no activity, inbox notice or GitHub push. No person made the change.
- **Turning on** (admin): length and first day, from today to 28 days ahead. Numbering continues after earlier sprints.
- **Changing the length:** re-dates sprints that have not started. The current one keeps its end.
- **Turning off:** the current sprint closes now, the next is deleted, unfinished issues leave their sprint, finished ones keep it as history.
- **Milestones are untouched.** A milestone is a goal, a sprint is a period. An issue can have one of each.

### 4.4 Routes and screen

- POST, PATCH and DELETE `/projects/{project_id}/sprints`, team admin only. POST answers 409 when already on.
- GET `/projects/{project_id}` gains `sprints: {settings, items}` with the newest 100. A new nil-safe plugin field serves it, so existing fakes and responses hold.
- Issue PATCH and bulk accept `sprint_id`. `issueDiff` gains it.
- A "Sprints" button beside Templates opens the dialog: turn on, change length, turn off, list of sprints. Members who are not admins see the list only.
- The filter bar gets a Sprint list only when the project has sprints: Current, Next, None and the last 10 closed. `current` and `next` are stored as words, so a saved view follows the sprints.
- `tracker_main.tsx` turns those words into an id before filtering. With sprints off they match nothing.
- With a sprint filter on, a line shows the sprint's dates and "3 of 8 done". The count is hidden when 200 issues are loaded, because it could be wrong.
- On `sprints_changed`, a browser that has the project loaded refetches the project and its issues.
- No new Tracker view, so `h15-time-view-not-a-product` and `h16-qa-view-not-a-product` hold.

## 5. Verify commands

One heavy command at a time across all agents. No whole suites locally.

Go environment: `export GOCACHE=G:/gocache GOTMPDIR=G:/gotmp GOFLAGS=-p=1 TMP=G:/gotmp TEMP=G:/gotmp`. Start the throwaway Postgres on 5455 first (hand-off Gotchas). **Never 5432.**

- **V-GO-RUN `<re>`:** `cd /g/saas-run/mattermost/workbench/server && go vet ./... && go test . -count=1 -run '<re>'`; `gofmt -l` on touched files prints nothing.
- **V-STORE-RUN `<re>`:** `cd /g/saas-run/mattermost/workbench/server && CI_POSTGRES_HOST=localhost CI_POSTGRES_PORT=5455 go test ./store -count=1 -run '<re>'`
- **V-JEST `<pattern>`:** `cd /g/saas-run/mattermost/webapp && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC TMP=G:/gotmp TEMP=G:/gotmp TMPDIR=G:/gotmp; npm run check-types -w workbench && npm run test -w workbench -- --ci --maxWorkers=2 --cacheDirectory=G:/gotmp/jestcache '<pattern>'`
- **V-LINT:** `cd /g/saas-run/mattermost/webapp/workbench && npx eslint --rule '@stylistic/linebreak-style: off' src`
- **V-STORE and V-WEB:** whole suites, in CI.
- **V-IND:** `cd /g/saas-run/mattermost && python -m pytest branding/tests -q && python branding/check_independence.py`
- **V-MAP `<names>`:** `cd /g/saas-run/mattermost && for f in <names>; do grep -q "$f" docs/codebase-map/workbench.md || echo "MISSING $f"; done` prints nothing.

**Migration pins**
- Group P1: `store/` `calendars_edge`, `contacts_hr_migration`, `docs_edge`, `funnels_edge`, `inventory_migration` `_test.go`
- Group P2: `store/` `meta_edge`, `meta`, `recruiting_migration`, `refs_edge`, `rooms_migration` `_test.go`

## 6. Tasks

Developers A, B, C are Sonnet. Sizes: S=1, M=2, L=3.

### PR 1

| ID | Dev | Files | Deps | Size | Verify |
|---|---|---|---|---|---|
| H20.1 | A | `store/migrations/000018_issue_talk.up.sql`, `store/issue_comments.go`, `store/issue_comments_test.go` | — | L | V-STORE-RUN `IssueComment\|CommentNotice` |
| H20.2 | A | `store/issue_files.go`, `store/issue_files_test.go`, `store/issue_blocks.go`, `store/issue_blocks_test.go` | .1 | L | V-STORE-RUN `IssueFile\|IssueBlock` |
| H20.3 | A | `store/issues.go`, `store/issue_due_test.go`, `api_issues.go`, `api_issues_due_test.go` | .2 | M | V-STORE-RUN `Issue`, then V-GO-RUN `Issue` |
| H20.4 | B | pins 17→18, group P1 | .1 | S | V-STORE-RUN `Migrat\|Version\|Schema` |
| H20.5 | B | pins 17→18, group P2 | .4 | S | same as .4 |
| H20.6 | B | `api_issue_comments.go`, `api_issue_comments_test.go`, `issue_comment_notify.go`, `api.go`, `plugin.go` | .1, .5 | L | V-GO-RUN `IssueComment` |
| H20.7 | B | `api_issue_files.go`, `api_issue_files_test.go`, `api_drive_files.go`, `api.go`, `plugin.go` | .2, .6 | M | V-GO-RUN `IssueFile\|Drive` |
| H20.8 | B | `api_issue_blocks.go`, `api_issue_blocks_test.go`, `api.go`, `plugin.go` | .7 | S | V-GO-RUN `IssueBlock` |
| H20.9 | C | `types.ts`, `client.ts`, `client_issue_talk.test.ts`, `issue_events.ts`, `issue_events.test.ts` | — | M | V-JEST `client\|issue_events` |
| H20.10 | C | `components/issue_comments.tsx`, `components/issue_files.tsx` and their `.test.tsx` | .9 | L | V-JEST `issue_comments\|issue_files\|danger_text\|style_tokens` |
| H20.11 | C | `components/issue_blocks.tsx`, `components/assignee_picker.tsx` and their `.test.tsx` | .10 | M | V-JEST `issue_blocks\|assignee_picker\|danger_text` |
| H20.12 | C | `components/issue_aside.tsx`, `index.tsx`, `components/inbox_main.tsx`, `components/inbox_main_edge.test.tsx`, `components/issue_aside_talk.test.tsx` | .11 | M | V-JEST `issue_aside\|inbox\|src/index\|backlinks\|controls_edge\|meta_pickers\|tracker` |
| H20.13 | A | `due_date.ts`, `due_date.test.ts`, `components/issue_list.tsx`, `components/issue_board.tsx`, `components/issue_table.tsx` | .3, .9 | M | V-JEST `due_date\|issue_list\|issue_board\|issue_table\|tracker` |
| H20.14 | B | `docs/codebase-map/workbench.md` | .8 | S | V-MAP `000018_issue_talk issue_comments.go issue_files.go issue_blocks.go api_issue_comments.go issue_comment_notify.go api_issue_files.go api_issue_blocks.go issue_events.ts issue_comments.tsx issue_files.tsx issue_blocks.tsx assignee_picker.tsx due_date.ts` |
| H20.T1 | test writer | `store/issue_comments_edge_test.go`, `store/issue_files_edge_test.go`, `store/issue_blocks_edge_test.go`, `store/issue_due_edge_test.go` | .3 | M | V-STORE-RUN `Issue\|CommentNotice` |
| H20.T2 | test writer | `api_issue_comments_edge_test.go`, `api_issue_files_edge_test.go`, `api_issue_blocks_edge_test.go`, `api_issues_due_edge_test.go` | .8 | M | V-GO-RUN `Issue` |
| H20.T3 | test writer | `client_issue_talk_edge.test.ts`, `components/issue_comments_edge.test.tsx`, `components/issue_files_edge.test.tsx`, `components/issue_blocks_edge.test.tsx`, `due_date_edge.test.tsx` | .12, .13 | M | V-JEST `client_issue_talk\|issue_comments\|issue_files\|issue_blocks\|due_date` |
| H20.G1 | runner (Haiku) | run every PR 1 verify line, V-LINT, V-IND | T1-T3 | — | summary report |
| H20.R1 | orchestrator | push, PR 1, CI, merge on the user's word | G1 | — | CI |

Points: A 10, B 9, C 9.

### PR 2

| ID | Dev | Files | Deps | Size | Verify |
|---|---|---|---|---|---|
| H20.15 | A | `store/migrations/000019_tracker_views.up.sql`, `store/issue_templates.go`, `store/issue_templates_test.go`, `store/tracker_views.go`, `store/tracker_views_test.go` | R1 | L | V-STORE-RUN `IssueTemplate\|TrackerView` |
| H20.16 | A | `store/issue_bulk.go`, `store/issue_bulk_test.go`, `store/issues.go` | .15 | L | V-STORE-RUN `Issue\|Bulk` |
| H20.17 | B | pins 18→19, group P1 | .15 | S | V-STORE-RUN `Migrat\|Version\|Schema` |
| H20.18 | B | pins 18→19, group P2 | .17 | S | same as .17 |
| H20.19 | B | `api_tracker_views.go` (templates and views), `api_tracker_views_test.go`, `api.go`, `plugin.go` | .15, .18 | M | V-GO-RUN `IssueTemplate\|TrackerView` |
| H20.20 | B | `api_issue_bulk.go`, `api_issue_bulk_test.go`, `github_sync.go`, `api.go`, `plugin.go` | .16, .19 | L | V-GO-RUN `Bulk\|Github\|Sync` |
| H20.21 | C | `types.ts`, `client.ts`, `client_tracker_views.test.ts` | R1 | M | V-JEST `client` |
| H20.22 | C | `components/templates_dialog.tsx`, `components/template_select.tsx` and their `.test.tsx` | .21 | M | V-JEST `template\|danger_text` |
| H20.23 | C | `components/saved_views.tsx`, `components/saved_views.test.tsx` | .22 | S | V-JEST `saved_views\|danger_text` |
| H20.24 | A | `components/bulk_bar.tsx`, `components/bulk_bar.test.tsx` | .16, .21 | M | V-JEST `bulk_bar\|danger_text` |
| H20.25 | C | `components/tracker_main.tsx`, `components/issue_list.tsx`, `components/issue_table.tsx`, `components/tracker_bulk.test.tsx` | .23, .24 | L | V-JEST `tracker\|issue_list\|issue_table\|issue_board\|filters` |
| H20.26 | B | `docs/codebase-map/workbench.md` | .20 | S | V-MAP `000019_tracker_views issue_templates.go tracker_views.go issue_bulk.go api_tracker_views.go api_issue_bulk.go templates_dialog.tsx template_select.tsx saved_views.tsx bulk_bar.tsx` |
| H20.T4 | test writer | `store/issue_templates_edge_test.go`, `store/tracker_views_edge_test.go`, `store/issue_bulk_edge_test.go` | .16 | M | V-STORE-RUN `IssueTemplate\|TrackerView\|Bulk` |
| H20.T5 | test writer | `api_tracker_views_edge_test.go`, `api_issue_bulk_edge_test.go`, `github_bulk_edge_test.go` | .20 | M | V-GO-RUN `IssueTemplate\|TrackerView\|Bulk` |
| H20.T6 | test writer | `components/templates_edge.test.tsx`, `components/saved_views_edge.test.tsx`, `components/bulk_bar_edge.test.tsx`, `components/tracker_bulk_edge.test.tsx` | .25 | M | V-JEST `templates\|saved_views\|bulk` |
| H20.G2 | runner (Haiku) | as G1, PR 2 lines | T4-T6 | — | summary report |
| H20.R2 | orchestrator | push, PR 2, CI, merge on the user's word | G2 | — | CI |

Points: A 8, B 8, C 8.

### PR 3

| ID | Dev | Files | Deps | Size | Verify |
|---|---|---|---|---|---|
| H20.27 | A | `store/migrations/000020_sprints.up.sql`, `store/sprints.go`, `store/sprints_test.go` | R2 | L | V-STORE-RUN `Sprint` |
| H20.28 | B | pins 19→20, group P1 | .27 | S | V-STORE-RUN `Migrat\|Version\|Schema` |
| H20.29 | B | pins 19→20, group P2 | .28 | S | same as .28 |
| H20.30 | A | `store/issues.go`, `store/issue_bulk.go`, `store/issue_sprint_test.go` | .27 | M | V-STORE-RUN `Issue\|Bulk\|Sprint` |
| H20.31 | B | `api_sprints.go`, `api_sprints_test.go`, `api_projects.go`, `api.go`, `plugin.go` | .27, .29 | L | V-GO-RUN `Sprint\|Project\|Meta` |
| H20.32 | B | `sprint_tick.go`, `sprint_tick_test.go`, `plugin.go` | .31 | M | V-GO-RUN `Sprint\|Activate\|Plugin` |
| H20.33 | B | `api_issues.go`, `api_issue_bulk.go`, `api_issues_sprint_test.go` | .30, .32 | S | V-GO-RUN `Issue\|Bulk\|Sprint` |
| H20.34 | C | `types.ts`, `client.ts`, `store.ts`, `store_sprints.test.ts`, `store_edge.test.ts` | R2 | M | V-JEST `src/store\|client` |
| H20.35 | C | `sprints.ts`, `filters.ts`, `components/filter_bar.tsx`, `sprints.test.ts`, `components/filter_sprint.test.tsx` | .34 | M | V-JEST `sprint\|filter` |
| H20.36 | A | `components/sprint_dialog.tsx`, `components/sprint_dialog.test.tsx` | .30, .35 | M | V-JEST `sprint_dialog\|danger_text` |
| H20.37 | C | `components/tracker_main.tsx`, `components/issue_aside.tsx`, `components/bulk_bar.tsx`, `components/issue_table.tsx`, `components/tracker_sprints.test.tsx` | .35, .36 | L | V-JEST `tracker\|issue_aside\|bulk\|issue_table\|sprint` |
| H20.38 | B | `docs/codebase-map/workbench.md` | .33 | S | V-MAP `000020_sprints store/sprints.go api_sprints.go sprint_tick.go sprints.ts sprint_dialog.tsx` |
| H20.T7 | test writer | `store/sprints_edge_test.go`, `store/issue_sprint_edge_test.go` | .30 | M | V-STORE-RUN `Sprint` |
| H20.T8 | test writer | `api_sprints_edge_test.go`, `sprint_tick_edge_test.go` | .33 | M | V-GO-RUN `Sprint` |
| H20.T9 | test writer | `sprints_edge.test.ts`, `store_sprints_edge.test.ts`, `components/sprint_dialog_edge.test.tsx`, `components/tracker_sprints_edge.test.tsx` | .37 | M | V-JEST `sprint` |
| H20.G3 | runner (Haiku) | as G1, PR 3 lines | T7-T9 | — | summary report |
| H20.R3 | orchestrator | push, PR 3, CI, manual test in §10, merge on the user's word | G3 | — | CI |
| H20.V100 | 1 agent | rows in §8 | R3 | L | `100x verify run`, then mutate, one at a time |

Points: A 7, B 9, C 7.

**File ownership**
- B owns `api.go`, `plugin.go`, the pins and the map throughout. C owns `types.ts`, `client.ts`, `tracker_main.tsx` and `issue_aside.tsx`.
- `issue_list.tsx`, `issue_table.tsx`, `bulk_bar.tsx`, `store/issues.go` and `api_issues.go` change hands only between PRs, or stay with one developer inside a PR. No file is in two queues of the same PR.

**Commit together, because each group is red until complete:** .1 .4 .5; .15 .17 .18; .27 .28 .29.

**Guard ACs, every task**
- Existing routes, events, inbox kinds and AI tool output are unchanged, apart from what this plan adds.
- No `sp.errorText` in new code: use `ErrorBanner` (`components/hr_form_dialog.tsx:42`). `sp` tokens only. LF endings.
- No `toLocale*String` or `toISOString` in new files. No new dependency, no `go mod tidy`.
- A failed first load in the issue panel shows plain text with Retry, not `role='alert'`. `issue_aside_edge.test.tsx:131,162` and `issue_aside_meta.test.tsx:196` expect no alert.
- `store/issues.go` and `api_issues.go` must not contain the word "estimate" (100x `h15-time-estimate-not-in-issue-json`).

**Task ACs**
- **.1** 4000 characters pass and 4001 fail. A deleted issue answers not found. Notice and delete at the same moment leave no notice. The same person is never told twice about one comment. Editing updates the snippet in existing notices.
- **.2** File 50 passes and 51 fails, also with two at once. Loops of length 2 and 3 are refused, also when two adds race. Cross-project works, cross-team fails. Deleted issues vanish from both lists and from the cap.
- **.3** Set, change, clear and unchanged; the last writes nothing. 2024-02-30, 1999 and 2100 are refused. All issue reads return the field. No GitHub push.
- **.4, .5, .17, .18, .28, .29** Only the listed numbers change.
- **.6** Codes and rights as in §2.2. The writer, bots and people outside the team get nothing. A notice failure does not change the response.
- **.7** Someone outside the team gets 403 on every route, including download. Too large is 413, empty is 400. The three download headers are set. Drive tests are untouched and green.
- **.8** Both issues get the event. An add that already exists succeeds and sends nothing.
- **.9** Exact methods and addresses. Bad ids fail before any request. Uploads carry the CSRF token.
- **.10** `<script>` appears as text. A failed send keeps the draft. Edit shows only on your own comment. An event for another issue causes no fetch.
- **.11** Search appears only after "Add blocker". A refused loop shows the server's message. The picker is hidden if people cannot load.
- **.12** "Assign to me" and "Unassign" still work. A colleague is shown by name. `inbox_main_edge.test.tsx:328` uses `due_date` as its unknown key: change the key to `bogus` and keep every assertion.
- **.13** Overdue follows the viewer's day, not UTC. No dates means no extra column or row child.
- **.15** Item 50 passes and 51 fails. Deleted labels vanish from templates. Private views are visible only to their owner.
- **.16** One bad id changes nothing. Two overlapping bulk edits both finish or one gets a retry error. Existing `PatchIssue` tests pass unedited.
- **.19** Codes and rights as in §3.2 and §3.3.
- **.20** 100 issues assigned to one person give one notice. Only status changes reach GitHub, one at a time. No connected repo means no goroutine work beyond one lookup.
- **.21** Exact methods and addresses for the new calls.
- **.22** A template fills the title and creates with its labels and priority. A failed load leaves "New issue" working.
- **.23** Saving stores the address filters and the layout. Applying one sets both.
- **.24** Apply sends only the fields you touched. A double click sends once.
- **.25** Tick boxes appear only in selection mode. Filter, view and project changes clear the selection. An issue deleted by someone else leaves the selection.
- **.27** Rolling twice changes nothing the second time. Two nodes at once roll once. Three missed periods create three sprints. Finished issues stay, unfinished move. A daylight-saving change keeps local midnight. Turning off and on continues the numbering.
- **.30** A closed sprint is refused. An issue already in one can still be edited.
- **.31** Only a team admin changes settings. Turning on twice is 409. `GET /projects/{id}` is unchanged when the store field is nil.
- **.32** Runs at start and every minute, stops on deactivate, and one failing project does not stop the others.
- **.33** The diff and response carry `sprint_id`. No GitHub push.
- **.34** The event refetches only a loaded project. `store_edge.test.ts:222,230` gain `sprints: {}` and nothing else.
- **.35** `current` and `next` resolve correctly and match nothing when sprints are off. The six-filter pin holds without sprints.
- **.36** Non-admins see the list only. Turning off asks first and says what happens.
- **.37** The aside offers open sprints plus the issue's own closed one. The count is hidden at 200 loaded issues.

**Test-writer focus:** permission matrix per route, both sides of every limit, races named above, bodies with unknown fields, users who left the team, deleted issue and project, names with `..` or slashes.

## 7. ADR candidates

- **206** H20 scope, three PRs, user decisions of 2026-12-25.
- **207** Issue comments are plain text in the plugin and are not copied to or from GitHub.
- **208** A comment notice reuses inbox kind `issue` with activity kind `comment`; `comment_id` lets a delete remove its notices.
- **209** Issue files follow Drive (ADR-104, 106, 107), belong to the issue rather than a comment, and stop at 50.
- **210** One event without content, `issue_detail_changed`, for comments, files and links.
- **211** A due date is a day without a time zone; "overdue" is decided by the viewer's day.
- **212** Blocked-by links stay in one team, refuse loops, block nothing, and are not shown in lists.
- **213** Templates belong to a project and carry only title, description, priority and labels.
- **214** A saved view stores the address filter text, which the server does not interpret.
- **215** Bulk edit is one transaction for up to 100 issues, one notice per person, sequential GitHub pushes.
- **216** Sprints roll over by a per-node minute check and a row lock, not a cluster job.
- **217** Sprints belong to a project; only a team admin changes settings; rollover has no actor, so it writes no activity, notice or push.

## 8. Existing checks that go red, and 100x rows

**Expected red, fixed inside a task**

| Check | When | Task |
|---|---|---|
| Ten migration pin files | each PR | .4 .5 .17 .18 .28 .29 |
| `components/inbox_main_edge.test.tsx:328` | PR 1 | .12 |
| `store_edge.test.ts:222,230` | PR 3 | .34 |

**Expected red until V100:** `h13_gh_no_echo_loop` pins the only callers of the GitHub push, and `ghPushManyAsync` adds one. Extend it to allow that single function, and keep the rule that the webhook file reaches no push. Ledger rows for other touched files may also turn stale; edits in `verify/edits` whose find text moved need the same mutation at its new place.

**New rows**
- PR 1: h20-comment-rights, h20-comment-notice-recipients, h20-comment-delete-clears-inbox, h20-comment-no-github, h20-issue-file-team-gate, h20-issue-file-attachment-only, h20-issue-file-id-hidden, h20-blocks-same-team, h20-blocks-no-loop, h20-detail-event-no-content
- PR 2: h20-template-labels-live, h20-view-private, h20-bulk-atomic, h20-bulk-cap-100, h20-bulk-one-notice, h20-bulk-github-sequential
- PR 3: h20-sprint-admin-only, h20-sprint-roll-locked, h20-sprint-roll-silent, h20-sprint-closed-refused, h20-sprint-off-clears-open
- All: h20-strict-bodies

## 9. Risks

- **200-issue limit.** Filters, saved views and the sprint count see only the first 200 issues of a project. This exists today but matters more now. Raising it is the first follow-up I would suggest.
- **GitHub.** A bulk status change on a connected project creates GitHub issues for any that were never linked, as single edits do today. A failed push is not retried, and a server restart loses the rest of a batch.
- **Storage.** Deleted files keep their bytes on the server, as in Drive. An upload is held in memory in full.
- **Rollover load.** Every open browser with the project loaded refetches once when a sprint ends.
- **Blocker status** in an open panel updates only when the panel reloads.
- **Memory.** One heavy command at a time. Leave whole suites to CI.

## 10. Manual test script

Use two people in one team, in two browsers.

**PR 1**
1. Open an issue. Write a comment that mentions the other person. They get one inbox notice, and it opens the issue.
2. Have them answer. You get a notice, and their comment appears without a reload.
3. Edit and delete your comment. The notice disappears when the comment is deleted and the inbox is reloaded.
4. Add a file, download it, delete it.
5. Set a due date of yesterday: "Overdue" appears. Move the issue to Done: it goes away.
6. Mark issue 1 as blocked by issue 2. Try the reverse: it is refused.
7. Assign the issue to the other person by name.

**PR 2**
1. Create a template with a description and a label. Use it for a new issue.
2. Set filters, save them as a view, clear them, open the view.
3. Share a view. The other person sees it after a reload.
4. Select five issues, assign them and change the status. The other person gets one notice, not five.
5. If GitHub is connected, check that the five issues change there once each.

**PR 3**
1. As a team admin, turn on one-week sprints starting today.
2. Add three issues to the current sprint and finish one.
3. Filter by "Current" and check the dates and the count.
4. Automatic rollover cannot be seen without waiting for the end of the week. Automated tests cover it. Check the real one after the first week: the finished issue stays, the other two are in the next sprint.
5. Turn sprints off. Unfinished issues leave the sprint; the finished one keeps it.

## 11. Not verified

- Nothing was built or run for this plan. It comes from reading the code.
- I did not read every edge test, so more pins may go red than §8 lists. I searched the tests for clashes only on due dates, sprints and the `commented` kind.
- That `wb_activity_kind_check` is the constraint's real name. It is Postgres's default for the unnamed check in `000002`, the same pattern as `wb_inbox_kind_check`, which earlier migrations did drop by that name.
- How the longer issue panel looks at 480 pixels wide.
- GitHub's behaviour under 100 updates with 1-second pauses.
- The minute check on several server nodes; tests can only simulate it with parallel calls.
- Line numbers after PR 1 and PR 2 merge. Refresh them before briefing the next PR.
