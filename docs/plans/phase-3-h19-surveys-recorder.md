# Phase 3 H19: Surveys + screen recorder (plan)

## User decisions (answered 2026-12-23: Q1 A, Q2 C, Q3 A, Q4 A)

| # | Question | Options | Answer |
|---|---|---|---|
| Q1 | Should answers be anonymous? | **A** The author chooses for each survey. **B** Always with names. **C** Always anonymous. | **A** |
| Q2 | How do people hear about a new survey? | **A** A message in a channel the author picks. **B** An Inbox notice to everyone in the team. **C** Both. | **C** |
| Q3 | Who can see the results? | **A** Only the author. **B** The author and team admins. **C** Everyone in the team, after closing. | **A** |
| Q4 | What does "recorder" mean? | **A** Record your own screen and send it to a channel. **B** Skip it. **C** A, plus call recording as a later phase. | **A** |

**How Q2 = C works**
- **Inbox notice: always, at the moment of publishing.** It does not wait for the channel message. Otherwise an author who skips or fails that step would silently notify nobody, and one who shares twice would raise the question of a second notice.
- **Channel message: offered straight after publishing.** The author picks a channel and presses Send, or skips. The app cannot choose the channel, so this half depends on the author.

**Defaults taken without asking (tell the user):**
- Surveys gets its own left-bar item, the thirteenth.
- Any team member, guests included, can publish a survey and so notify the whole team. There is no limit on how often.
- One answer per person, and it cannot be changed. A published survey cannot be edited.
- The author or a team admin can close or delete a survey. Deleting is permanent and removes its Inbox notices.
- Anonymous results appear only after closing, and only with at least 3 answers.
- Telegram says only "New survey in Sticky Pigeon" with a link to the Inbox, never the title.
- A recording stops at about 95 MB, very roughly 12 minutes.

"Anonymous" means nobody can see who wrote what in the app. Someone with direct access to the server's database or logs might still work it out.

---

Base: master **after H18 (PR #19) is merged**. Two branches and two PRs: `ci/h19-surveys`, then `ci/h19-recorder`.

Server paths are relative to `workbench/server/`. Web paths are relative to `webapp/workbench/src/`. ADRs start at 196. The migration is 000017. `plugin.json` does not change. Products go from twelve to thirteen.

## 0. Roadmap, Huly reference and the smallest slice

**Roadmap** (`docs/plans/phase-3-huly.md:87`): "collect feedback and capture screens; survey, question, response; recorder rides on H12 video office". ADR-051 (`architecture-record-document.md:445-446`) put recording in H12, but H12 did not build it. ADR-137 has the Calls fork report recordings, transcriptions and rtcd as unavailable.

**Huly** (general knowledge, unverified, no code copied):
- Surveys: reusable question lists with single choice, multiple choice and free text, attached to other records such as candidates.
- Recorder: Loom-style screen recording with camera and microphone, stored on its own media service.

**What this app already has**

| Existing | Covers | Missing |
|---|---|---|
| Channels | Informal questions, emoji votes | Counted, private or anonymous answers. No built-in poll found; Matterpoll appears only in upstream tests. |
| Cards, Recruiting | Records the whole team can read | One answer per person, private results |
| Calls fork | Live screen sharing | Recording and transcription are off |
| Drive | Stores any file | Downloads only, no playback (ADR-106) |
| Channel files | Upload rights, limits, video types including mp4 and webm | A way to make the recording. No `MediaRecorder` or `getDisplayMedia` use found in the host. |

**Our slice**
- **Survey:** a title, 1 to 20 questions (pick one, pick several, free text), named or anonymous, open until closed, with totals per question.
- **Recorder:** a channel header button that records the screen with an optional microphone, shows a preview, then sends the file to that channel or saves it.

**Should one half be split or dropped?**
- The halves share only the "post to a channel" call. Keep both in H19 but ship two PRs, so a recorder problem cannot hold up surveys.
- The recorder needs no server code, table or migration, so it is too small for its own phase.
- **Drop call recording and transcription from H19.** They need a separate recorder service, which breaks the "nothing new to install" rule.

**Out of scope**
- Surveys: drafts, editing, reopening, end dates, reminders, required questions, ratings, branching, templates, quizzes, export, charts beyond simple bars, changing an answer, audiences smaller than a team, live updates, search, AI tools, polls inside a message
- Recorder: camera, system or tab sound, voice-only messages, pause, trimming, threads, saving to Drive, transcription, call recording

## 1. Rules that follow from the answers

| Situation | Result |
|---|---|
| Survey is open, person has not answered | They can answer |
| Same person answers twice, even at the same moment | One is saved, the other gets 409 |
| Answer arrives after closing | 409 |
| Named survey | Author sees totals and names at any time |
| Anonymous, still open | Author sees only the number of answers |
| Anonymous, closed, fewer than 3 answers | "Too few answers to show without revealing who wrote them." |
| Anonymous, closed, 3 or more | Totals and texts, texts sorted alphabetically, no names, no per-person view |
| Team admin who is not the author | Can close and delete, cannot open results |
| Author leaves the team | Results cannot be opened; an admin can only close or delete |

Everyone in the team sees the number of answers. Nobody is told who has answered.

| Notice situation | Result |
|---|---|
| Survey published | One Inbox notice to every active, non-bot team member, guests included, except the author |
| Author skips the channel message, or it fails | Inbox notices still go out |
| Author shares again later | Another channel message, no new Inbox notice |
| Publishing fails | No notices |
| Someone answers, or the survey is closed | No new notice. The old one stays and opens the survey. |
| Survey deleted | Its notices are removed, read ones too. Telegram and channel messages stay. |
| Survey deleted while notices are still going out | Later batches write nothing, so none are left behind |
| Person joins the team later | No notice; they find it in the list |
| Ten surveys in a row | Ten notices for each person, and ten Telegram messages for those connected |

A notice carries the title, the author and the time. It never says whether the survey is anonymous, how many people answered, or who did.

## 2. Findings

**Server patterns to copy**
- Entity access, 503 wrapper and handlers: `api_cards.go:14-75`.
- Create with a team cap under an advisory lock: `CreateCardType`, `store/card_types.go:194-256`.
- `decodeBodyLimit` `api_issues.go:102`; `isTeamAdmin` `permissions.go:18`.
- Wiring: routes after `api.go:186-189`; field after `plugin.go:104-108`; assignment at `plugin.go:177`.

**Web patterns**
- `useCardLink` (`components/card_link.ts`) is fixed to `?card=`. Add an optional second argument `param = 'card'` instead of a third copy. No 100x check mentions this file today.
- `ErrorBanner` is in `components/hr_form_dialog.tsx`. `usePeople` and `loadPeople` are in `people_store.ts`. `useHostSelector` and `useCurrentTeamId` are in `components/tracker_main.tsx`.
- `client.ts` already calls host routes (`:212`, `:257`). `readResponse` reads only `data.error`, while host errors use `message`. Do not change it; the new screens show their own text by status code.
- `uploadDriveFile` (`client.ts:233`) is the raw-body upload pattern. The host accepts the same at `POST /api/v4/files?channel_id=&filename=` (`server/channels/api4/file.go:155`) and checks upload rights there.

**Recorder entry point: channel header button, not the composer's + menu**
- `registerFileUploadMethod` (`registry.ts:960`) would add a + menu item, but its upload function reads the channel when called (`file_upload.tsx:303`). After switching channels, the video could attach to the wrong conversation.
- `registerChannelHeaderButtonAction` (`registry.ts:314`) passes the exact channel. Buttons collapse into a menu only above 15.
- `registerRootComponent` (`registry.ts:179`) renders inside the Channels area (`channel_controller.tsx:91`), not on workbench screens. So the recording lives in a module and the panel only displays it. The browser's own "Stop sharing" control must also end it.
- The server sends an empty `Permissions-Policy` (`handlers.go:249`) and no media restriction in the CSP, so nothing found there blocks recording.
- Default file limit is 100 MB (`config.go:2039`).

**Migration pins 16 → 17 (10 files under `store/`)**
- `calendars_edge_test.go:585,609`
- `contacts_hr_migration_test.go:35,42`
- `docs_edge_test.go:1142`
- `funnels_edge_test.go:79,82`
- `inventory_migration_test.go:21`
- `meta_edge_test.go:836`
- `meta_test.go:31,33`
- `recruiting_migration_test.go:21`
- `refs_edge_test.go:511,522`
- `rooms_migration_test.go:21`

`card_types_edge_test.go:141,162` names version 16 on purpose. **Leave it.**

**Product pins twelve → thirteen.** Register Surveys last. I searched literal counts, route lists and number words.

| File | Change |
|---|---|
| `index.test.tsx:28` | 12 → 13 |
| `index_contacts_edge.test.tsx:43` | 12 → 13 |
| `index_crm_edge.test.tsx:46` | 12 → 13 |
| `index_edge.test.tsx:114,134,301` | 12 → 13 |
| `index_edge.test.tsx:219,220` | 24 → 26; `calls[12]` → `calls[13]` |
| `index_recruiting_edge.test.tsx:46,48` | title word; 12 → 13 |
| `index_recruiting_edge.test.tsx:117,120` | 24 → 26; `bases[20]` → `bases[21]` |
| `index_cards_edge.test.tsx:28,30` | title ("Cards twelfth, not last"); add `/surveys` to the list |
| `index_cards_edge.test.tsx`, icon test | icon set size 12 → 13 |
| `index_cards_edge.test.tsx:59,60` | 24 → 26; `calls[23]` → `calls[24]` |
| `components/qa_view_edge.test.tsx:291,299` | title; 12 → 13 |
| `components/docs_main_edge.test.tsx:461` | add `/surveys` to the list |
| `components/inbox_main.test.tsx:179` | add `/surveys` to the list |
| `components/inbox_main_edge.test.tsx:533,538` | title; 12 → 13 |
| `store_resync_edge.test.ts:384` | 12 → 13 |
| `docs/codebase-map/workbench.md:121` | "registers thirteen products", plus Surveys `/surveys` |
| `verify/h15_time_view_not_a_product.check.mjs:17` | 12 → 13 |
| `verify/h16_qa_view_not_a_product.check.mjs:17` | 12 → 13 |
| `verify/h17_doc_control_not_a_product.check.mjs:16` | 12 → 13 |
| `verify/h18_cards_twelve_products.check.mjs:27-30` | It requires exactly 12 **and Cards last**. Change to 13 and "the twelfth call is Cards". |
| matching `verify/edits/*.json` and ledger rows | update through the 100x tool in V100 |

**Do not change** `index_edge.test.tsx:144` or `docs_main_edge.test.tsx:467`. Their 12 is the number of arguments in one call.

**Re-check after H18 closes:** Before .10, repeat the search with `toHaveBeenCalledTimes\((12|24)\)|toHaveLength\((12|24)\)|'/cards'|twelve|twelfth`.

**Inbox kind `survey`**

`wb_inbox.kind` is `VARCHAR(8)` with a CHECK, so `survey` fits.

| File | Today | Change |
|---|---|---|
| `000017_surveys.up.sql` | CHECK last set in `000016_cards.up.sql:6-9` | allow `survey`, add `survey_id` and its index |
| `store/inbox.go:40-64` | `InboxItem` | add `SurveyID` and `SurveyTitle`, both `omitempty` |
| `store/inbox.go:240-263` | `ListInbox` select, joins, scan | join `wb_surveys` for the title |
| `store/inbox.go:404` | `AddCardItems` | new `AddSurveyItems` beside it |
| `api_inbox.go:35` | `teamScopedKinds` | add `survey`. **Without it the item is hidden but still counted in the badge.** |
| `telegram_notify.go:14-30` | `tgKindLabel` | `"survey"` |
| `types.ts:113,132-133` | kind union and card fields | add `survey`, `survey_id?`, `survey_title?` |
| `components/inbox_main.tsx:16,107-109,160-163` | `KIND_LABEL`, `hrefFor`, row text | label "Survey", link, title |

**Tests**
- **Must change:** `TestCardEdgeAPIInboxJSONKeys` (`api_cards_edge_test.go:677-697`) sets every inbox field and compares the keys with `types.ts`. Add `SurveyID` and `SurveyTitle` to its first item.
- **Should stay green, because the new fields are left out when empty:**
  - the exact JSON in `store/inbox_card_edge_test.go:236-265`
  - `TestCardEdgeNotifyEventKeys` (`card_notify_edge_test.go:181`)
- **Should stay green, because they only list older kinds or reject invented ones:**
  - `TestCeSchemaInboxKind` (`store/calendars_edge_test.go:500`)
  - `TestCardTypeEdgeMigration` (`store/card_types_edge_test.go:134`)
  - `TestForwardKindLabels` (`telegram_notify_test.go:84`)
  - "the other five kinds" in `components/inbox_card_edge.test.tsx:107`

**Team notice pattern**
- `eachTeamMemberPage` (`api_doc_control.go:62`) pages `GetUsersInTeam` and drops deactivated users and bots. Reuse it unchanged.
- `notifyTeamToReadAsync` (`docs_notify.go:163`) runs in a goroutine with its own 5-minute context. Copy the shape into a new `survey_notify.go`. Leave `docs_notify.go` alone, because three H17 checks pin its text.

**100x checks (rechecked; the ledger has 149 rows)**

| Check | Line | Change |
|---|---|---|
| `h15_time_view_not_a_product` | 17 | 12 → 13 |
| `h16_qa_view_not_a_product` | 17 | 12 → 13 |
| `h17_doc_control_not_a_product` | 16 | 12 → 13 |
| `h18_cards_twelve_products` | 27, 28-30 | 12 → 13; test the twelfth call instead of the last |
| `verify/edits/h18-cards-twelve-products.json` | 2 | `why`: "a thirteenth product" → "a fourteenth product" |
| `h17_doc_control_list_never_loads_team` | the two `eachTeamMemberPage` lines | 2 → 3 callers; name `notifySurvey` as the third. The row's real promise, that the list and detail routes never load the team, stays. |

- Ledger rows on lines 88, 103, 125 and 149 say "twelve" or "twelfth"; update them through the 100x tool.
- **Do not touch** the 12 in `h12_grid_bounds` or `h16_qa_team_member_only`; they count other things.
- `h13-tg-text-bounded` and `h18-cards-inbox-kind-team-scoped` go stale but should still hold.

## 3. Design

### 3.1 Migration `store/migrations/000017_surveys.up.sql`
```sql
CREATE TABLE wb_surveys (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, title VARCHAR(128) NOT NULL, questions JSONB NOT NULL, anonymous BOOLEAN NOT NULL, created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, closed_at BIGINT NOT NULL DEFAULT 0);
CREATE INDEX wb_surveys_team ON wb_surveys (team_id, create_at);
CREATE TABLE wb_survey_voters (survey_id VARCHAR(26) NOT NULL REFERENCES wb_surveys(id) ON DELETE CASCADE, user_id VARCHAR(26) NOT NULL, PRIMARY KEY (survey_id, user_id));
CREATE TABLE wb_survey_answers (id VARCHAR(26) PRIMARY KEY, survey_id VARCHAR(26) NOT NULL REFERENCES wb_surveys(id) ON DELETE CASCADE, user_id VARCHAR(26) NOT NULL DEFAULT '', answers JSONB NOT NULL);
CREATE INDEX wb_survey_answers_survey ON wb_survey_answers (survey_id);
ALTER TABLE wb_inbox DROP CONSTRAINT wb_inbox_kind_check;
ALTER TABLE wb_inbox ADD CONSTRAINT wb_inbox_kind_check CHECK (kind IN ('mention','reply','issue','doc','event','card','survey'));
ALTER TABLE wb_inbox ADD COLUMN survey_id VARCHAR(26) NOT NULL DEFAULT '';
CREATE INDEX idx_wb_inbox_survey ON wb_inbox (survey_id) WHERE survey_id <> '';
```
`voters` enforces one answer per person. For anonymous surveys, `answers.user_id` stays empty. Neither table stores a time, because a time would link the two.

### 3.2 Store: `store/surveys.go`
- `SurveyOption{ID, Label}`; `SurveyQuestion{ID, Text, Kind, Options}`; `Survey{ID, TeamID, Title, Questions, Anonymous, CreatedBy, CreateAt, ClosedAt, AnswerCount, Answered}`.
- `Kind` is `one`, `many` or `text`.
- Limits:
  - title 1-128 characters
  - 1-20 questions of 1-255 characters
  - 2-20 options of 1-128 characters, unique ignoring case within a question; none for `text`
  - 100 surveys per team
- `CreateSurvey` assigns every id and refuses ids from the client.
- `ListSurveys(teamID, userID)`: newest first, without questions. `GetSurvey(id, userID)`: with questions. Both fill `AnswerCount` and the caller's own `Answered`.
- `CloseSurvey`: closing twice keeps the first time and succeeds. `DeleteSurvey`, one transaction: delete the survey row first (the cascade removes voters and answers), then its `wb_inbox` rows. This order matters for the race in §3.5.

### 3.3 Store: `store/survey_answers.go`
- Answers are `map[questionID][]string`: one option id, several distinct option ids, or one text of 1-1,000 characters.
- Every question may be skipped, but at least one needs an answer. Total at most 16 KB. Unknown question or option ids → `ErrInvalid`.
- `AnswerSurvey(ctx, surveyID, userID, answers)`, one transaction:
  1. Lock the survey row `FOR UPDATE`. Closed → `ErrConflict`.
  2. Refuse answer 1,001 with `ErrConflict`.
  3. Insert the voter. Already there → `ErrConflict` "you have already answered".
  4. Insert the answers, with `user_id` only for a named survey.
- `SurveyResults(ctx, id)` returns `{answer_count, hidden, questions}`:
  - `hidden` is `""`, `"open"` or `"few"`; `questions` is empty when hidden.
  - Each question has options with a count and `user_ids`, and texts with `user_id`. Anonymous results carry no user ids.

### 3.4 API `api_surveys.go`

| Route | Who | Body | Result |
|---|---|---|---|
| GET `/teams/{team_id}/surveys` | member | — | 200 list |
| POST `/teams/{team_id}/surveys` | member | `{title, anonymous, questions}` | 201 survey |
| GET `/surveys/{survey_id}` | member | — | 200 survey |
| POST `/surveys/{survey_id}/answers` | member | `{answers}` | 204 |
| GET `/surveys/{survey_id}/results` | author who is still a member | — | 200 results |
| POST `/surveys/{survey_id}/close` | author or team admin | — | 200 survey |
| DELETE `/surveys/{survey_id}` | author or team admin | — | 204 |

- Order: bad id 400 → missing 404 → non-member 403 → right 403 → strict body → store.
- Create and answer bodies are capped at 256 KB. Nil store → 503. Unknown fields → 400.
- `team_id`, `created_by` and the answering user always come from the server.
- Never log who answered an anonymous survey, or any answer text.
- The create handler calls `notifySurveyAsync` only after `CreateSurvey` succeeds, then answers 201 without waiting. A notice failure never changes the response.
- No new route.

### 3.5 Notices

**Inbox notice**
- `notifySurveyAsync(survey, actorID)` in `survey_notify.go` starts a goroutine with `recoverHook` and its own 5-minute context. It calls `notifySurvey`, which pages the team with `eachTeamMemberPage` and skips the author.
- `AddSurveyItems(ctx, items)` in `store/inbox.go`: one transaction per page of up to 200 members.
  - Modelled on `AddCardItems`, but for one survey per call and without a snippet.
  - It first locks the survey row with `FOR KEY SHARE`. No row → `ErrNotFound`, and nothing is written.
  - A delete therefore either waits and then removes the new rows, or wins and the batch writes nothing. The notifier ignores `ErrNotFound`; other errors are logged with the survey id only.
- Each saved row is sent as one `inbox_item` event with the title filled in. `publishToUser` also forwards it to Telegram.
- No retry and no other event. If the server stops while sending, some people get no notice.

**Telegram:** the snippet stays empty, so the message is "New survey in Sticky Pigeon" and the Inbox link. The title is withheld as for cards (ADR-194): a title such as "Is your manager treating you fairly?" should not leave the server.

**Brake against spam: none.** What limits it today:
- One notice per person for each survey, sent only by publishing.
- The author's name is on every notice.
- A double click publishes once.
- Deleting a survey clears its Inbox notices.
- A team can hold 100 surveys at a time. This does not stop someone who publishes and deletes repeatedly.

Ten in a row means ten notices each. If it becomes a problem, the smallest fix is to refuse a new survey from the same author within a few minutes; that needs no new table.

**Channel message**
- After publishing, a "Share in a channel" dialog lists the user's live public and private channels in this team. It shows the message first: `New survey: <title>` and the full address `/{team}/surveys?survey=ID`.
- The browser sends it as the user through `POST /api/v4/posts`, so host posting rights apply.
- If it fails, the survey and the Inbox notices stay, and the dialog shows the error.

Opening `/{team}/surveys?survey=ID`:

| Case | Screen |
|---|---|
| Open, not answered | Answer form, with "Anonymous" or "<author> will see your name" above it |
| Open, answered | "You have answered this survey." |
| Closed | "This survey is closed." |
| Author | Also Results, Share (while open), Close and Delete |
| Deleted | "This survey no longer exists." above the list |
| Not in that team | "You cannot open this survey." |
| Notice of a deleted survey in an Inbox that was already open | The old row stays until reload; its link shows "This survey no longer exists." |

### 3.6 Webapp: surveys
- `types.ts`, `client.ts`:
  - seven survey calls: `listSurveys`, `createSurvey`, `getSurvey`, `answerSurvey`, `getSurveyResults`, `closeSurvey`, `deleteSurvey`
  - three host calls: `listMyChannels`, `createPost`, `uploadChannelFile`
- `components/survey_form.tsx`: title, question rows (text, kind, options, up, down, remove), the named or anonymous choice, and the lines "Only you will see the results" and "A published survey cannot be edited". Input survives a failed save.
- `survey_form.tsx`:
  - The button reads **"Publish and notify team"**.
  - Directly above it: **"Everyone in this team gets an Inbox notice when you publish. You can also share it in a channel next."**
  - No extra confirmation; the button already says what happens.
- `components/survey_answer.tsx`: radio buttons, checkboxes and text areas with real labels.
- `components/survey_results.tsx`: count, percentage and bar per option; texts; names for named surveys, with "Former member" for people who left.
- `components/survey_share.tsx` and `components/surveys_main.tsx`: list with open or closed, answer count and "Answered". Local state, refetch after each action, late results of another team or survey dropped.
- `survey_share.tsx`: its heading area says "Survey published. The team is being notified." Buttons: "Send to channel" and "Skip".
- `components/inbox_main.tsx`: label "Survey", text is the title, link `/{team}/surveys?survey=ID` using the item's own team. Without a title: "Deleted survey" and no link.
- `index.tsx`: thirteenth product `/surveys`, "Surveys", icon `icon-chart-bar` (in the icon font), same arguments as Cards.

### 3.7 Webapp: recorder
- `recorder.ts` holds one recording: idle → ready → recording → review → sending.
  - `getDisplayMedia` runs first, inside the click, then the microphone if ticked.
  - Uses the first supported format, MP4 before WebM, at about 1 Mbit/s video and 15 frames per second.
  - Collects data every second and stops at 95% of the smaller of the server's `MaxFileSize` and 100 MB.
  - Stops when the user presses Stop or the browser ends the sharing. All tracks are always released.
- `components/recorder_panel.tsx`:
  - names the target channel; microphone box, timer, Stop, preview
  - Send, Save to my computer, Discard
  - a second click on the header button during a recording shows the running one and does not change its channel
- Sending uploads the file, then posts it. If the post fails, Retry reuses the uploaded file. The recording is kept until it is sent or discarded.
- A page-leave warning is active while recording or holding an unsent video.
- The button is registered only when the browser supports recording, so it is absent on phones and on plain `http` addresses other than localhost.

## 4. Verify commands

Same environment, throwaway Postgres and one-heavy-command rule as H18 §4. V-GO-RUN, V-STORE-RUN, V-STORE, V-JEST, V-WEB and V-IND are unchanged.
- V-MAP-H19: `cd /g/saas-run/mattermost && for f in 000017_surveys store/surveys.go store/survey_answers.go api_surveys.go survey_notify.go survey_form.tsx survey_answer.tsx survey_results.tsx survey_share.tsx surveys_main.tsx; do grep -q "$f" docs/codebase-map/workbench.md || echo "MISSING $f"; done; grep -c "registers thirteen products" docs/codebase-map/workbench.md` prints no MISSING and `1`.
- V-MAP-H19R: `cd /g/saas-run/mattermost && for f in recorder.ts recorder_panel.tsx; do grep -q "$f" docs/codebase-map/workbench.md || echo "MISSING $f"; done` prints nothing.

## 5. Tasks

| ID | Dev | Files (≤5) | Deps | Size | Verify |
|---|---|---|---|---|---|
| H19.1 | A | `store/migrations/000017_surveys.up.sql`, `store/surveys.go`, `store/surveys_test.go` | — | L | V-STORE-RUN `Survey` |
| H19.2 | A | `store/survey_answers.go`, `store/survey_answers_test.go` | .1 | L | V-STORE-RUN `Survey` |
| H19.3 | C | pins 16→17: `calendars_edge`, `contacts_hr_migration`, `docs_edge`, `funnels_edge`, `inventory_migration` `_test.go` | .1 | S | V-STORE-RUN `Migrat\|Version\|Schema` |
| H19.4 | C | pins 16→17: `meta_edge`, `meta`, `recruiting_migration`, `refs_edge`, `rooms_migration` `_test.go` | .3 | S | V-STORE-RUN `Migrat\|Version\|Schema`; V-STORE in CI |
| H19.5 | B | `api_surveys.go`, `api_surveys_test.go`, `api.go`, `plugin.go` | .2 | L | V-GO-RUN `Survey` |
| H19.6 | C | `types.ts`, `client.ts`, `client_surveys.test.ts` | — | M | V-JEST `client` |
| H19.7 | C | `components/survey_form.tsx`, `components/survey_form.test.tsx` | .6 | M | V-JEST `survey_form\|danger_text\|style_tokens` |
| H19.8 | A | `components/survey_answer.tsx`, `components/survey_results.tsx` and their two `.test.tsx` | .6 | L | V-JEST `survey_answer\|survey_results\|danger_text\|style_tokens` |
| H19.9 | C | `components/surveys_main.tsx`, `components/survey_share.tsx`, `components/card_link.ts`, `components/surveys_main.test.tsx`, `components/survey_share.test.tsx` | .7, .8 | L | V-JEST `surveys_main\|survey_share\|card_link\|cards_main\|danger_text\|style_tokens` |
| H19.10 | B | `index.tsx`, `index.test.tsx`, `index_edge.test.tsx`, `index_contacts_edge.test.tsx`, `index_crm_edge.test.tsx` | .9, .18 | M | V-JEST `src/index.test\|index_edge\|index_contacts\|index_crm` |
| H19.11 | B | `index_recruiting_edge.test.tsx`, `index_cards_edge.test.tsx`, `components/qa_view_edge.test.tsx`, `components/docs_main_edge.test.tsx`, `components/inbox_main.test.tsx` | .10 | S | V-JEST `src/index\|qa_view_edge\|docs_main_edge\|inbox_main` |
| H19.12 | B | `components/inbox_main_edge.test.tsx`, `store_resync_edge.test.ts`, `docs/codebase-map/workbench.md` | .11 | S | V-JEST `inbox_main_edge\|store_resync_edge`; V-MAP-H19 |
| H19.16 | B | `store/inbox.go`, `store/inbox_survey_test.go`, `api_inbox.go`, `telegram_notify.go`, `api_cards_edge_test.go` | .1, .17 | M | V-STORE-RUN `Inbox\|Ib\|Ik\|CardEdge\|Survey`, then V-GO-RUN `Inbox\|Ix\|Forward\|CardEdge` |
| H19.17 | C | `types.ts`, `components/inbox_main.tsx`, `components/inbox_survey.test.tsx` | .6 | M | V-JEST `inbox\|doc_kind\|danger_text` |
| H19.18 | B | `survey_notify.go`, `survey_notify_test.go`, `api_surveys.go`, `plugin.go` | .5, .16 | M | V-GO-RUN `Survey` |
| H19.T1 | test-writer | `store/surveys_edge_test.go`, `store/survey_answers_edge_test.go`, `store/inbox_survey_edge_test.go` | .2, .16 | M | V-STORE-RUN `Survey` |
| H19.T2 | test-writer | `api_surveys_edge_test.go`, `survey_notify_edge_test.go` | .18 | M | V-GO-RUN `Survey` |
| H19.T3 | test-writer | `client_surveys_edge.test.ts`, `components/survey_form_edge.test.tsx`, `components/survey_answer_edge.test.tsx`, `components/survey_results_edge.test.tsx` | .8 | M | V-JEST `client_surveys\|survey_` |
| H19.T4 | test-writer | `components/surveys_main_edge.test.tsx`, `components/survey_share_edge.test.tsx`, `components/inbox_survey_edge.test.tsx`, `index_surveys_edge.test.tsx` | .12, .17 | M | V-JEST `surveys_main\|survey_share\|inbox_survey\|index_surveys` |
| H19.R1 | orchestrator | whole suites, PR 1, CI | T1-T4 | — | V-STORE (CI), V-GO-RUN `.`, V-WEB, V-IND, V-MAP-H19 |
| H19.13 | A | `recorder.ts`, `recorder.test.ts` | .6 | L | V-JEST `src/recorder` |
| H19.14 | C | `components/recorder_panel.tsx`, `components/recorder_panel.test.tsx` | .13 | M | V-JEST `recorder\|danger_text\|style_tokens` |
| H19.15 | B | `index.tsx`, `index_recorder.test.tsx`, `docs/codebase-map/workbench.md` | .12, .14 | S | V-JEST `src/index`; V-MAP-H19R |
| H19.T5 | test-writer | `recorder_edge.test.ts`, `components/recorder_panel_edge.test.tsx`, `index_recorder_edge.test.tsx` | .15 | M | V-JEST `recorder` |
| H19.R2 | orchestrator | whole web suite, PR 2, CI, manual check in §8 | R1, T5 | — | V-WEB, V-IND, V-MAP-H19R |
| H19.V100 | 1 agent | `verify/h19_*.check.mjs`, `verify/edits/h19-*.json`, `verify/edits/h18-cards-twelve-products.json`, the four product checks, `h17_doc_control_list_never_loads_team.check.mjs` | R2 | M | `100x verify run` |

**Points:**
- A 12: .1 → .2 → .8 → .13
- B 12: .16 → .5 → .18 → .10 → .11 → .12 → .15
- C 13: .6 → .17 → .3 → .4 → .7 → .9 → .14

No file is in two queues. A owns `store/surveys.go`, including the notice clean-up in `DeleteSurvey`. B owns `store/inbox.go`, `api_inbox.go`, `telegram_notify.go` and `survey_notify.go`. C owns `types.ts` and `inbox_main.tsx`.

**Waves:**
1. A.1, C.6 → C.17
2. A.2, C.3 → C.4 → C.7, B.16
3. A.8, B.5 → B.18 (T1 after .2 and .16, T2 after .18)
4. C.9 (T3 after .8); A.13 can start here
5. B.10 → .11 → .12 → T4 → R1
6. C.14 → B.15 → T5 → R2 → V100

**Commit together, because each group is red until complete:** .1, .3 and .4; .16 and .17; .10 to .12. Keep .13 to .15 off the survey branch.

**Guard ACs (every task):**
- Existing products, routes, inbox kinds and `?card=` behaviour unchanged. Pins move only in .3, .4, .10 to .12, .16 (`TestCardEdgeAPIInboxJSONKeys`) and V100 (the 100x checks).
- `danger_text_edge` stays 26/25: use `ErrorBanner`, no new `sp.errorText`. `sp` tokens only. LF endings.
- No `toLocale*String` or `toISOString` in new files. No new dependency, no `go mod tidy`, no outside address.
- **Guard:** "Existing products, routes, inbox kinds and `?card=` behaviour unchanged" still holds; `survey` is only added. `docs_notify.go` and `eachTeamMemberPage` are not edited.

**Task ACs:**
- **.1** Every limit accepts the maximum and refuses one more. Two creates at once cannot pass 100 surveys. The list has no questions. Closing twice keeps the first time. The seven inbox kinds are accepted and others refused. Rows from before the migration keep an empty `survey_id`. Deleting a survey removes its read and unread notices and no others.
- **.2**
  - Every store-level row in §1.
  - Two simultaneous answers by one person leave one voter and one answer.
  - A failed insert leaves neither.
  - An anonymous survey stores and returns no user id.
- **.3, .4** Only the listed numbers change, and all ten files pass.
- **.5** Routes, order, codes and rights as in §3.4. An admin who is not the author gets 403 on results. An author who left the team gets 403. Bodies with `team_id`, `created_by` or `user_id` → 400.
- **.6** Exact methods and addresses for all ten calls. Bad ids fail before any request. The upload sends the raw file and the CSRF token.
- **.7** Cannot publish with an incomplete question. Switching a question to text drops its options. Input stays after an error. Both fixed lines are visible. The button text and notice sentence are exactly as in §3.6 and visible before publishing.
- **.8** Named or anonymous is stated before the first question. Submit stays off until something is answered. A double click sends once. Both hidden states show their text. Zero answers never show NaN.
- **.9** Every row of the link table. Share lists only live public and private channels. A failed post keeps the survey and shows the error. A team switch drops late results. Delete asks first. Skip closes the dialog and sends no post. A failed post does not publish or notify again.
- **.10 to .12** Surveys is last and Cards keeps index 11. The two argument-count pins are untouched.
- **.13** Correct state order. Denied screen or microphone, sharing ended by the browser, size limit, no supported format, zero-byte result: each ends with all tracks released and a clear message. The channel never changes during a recording.
- **.14** Send, Save, Discard and Retry as in §3.7. Retry after a failed post does not upload again. Leaving and returning to Channels shows the same recording. Object URLs are released.
- **.15** Button and panel registered once when supported, not at all otherwise. Product count stays 13.
- **.16**
  - `AddSurveyItems` writes all or nothing and refuses bad ids, another kind, or items for two surveys.
  - A deleted survey → `ErrNotFound` and no rows. A concurrent delete leaves no rows in either order.
  - The list shows the current title. The item is hidden from people outside the team.
  - Existing kinds' JSON is byte-for-byte unchanged.
  - Telegram's text is exactly the fixed line plus the link.
- **.17** Label, title, link by the item's own team, and "Deleted survey" without a link. Opening it marks it read. The other six kinds are unchanged.
- **.18**
  - Every server row of the §1 notice table. The author, bots and deactivated users never get one.
  - Teams of 199, 200, 201 and 401 members each get exactly one notice per person.
  - The response does not wait for the notices, and they survive a cancelled request.
  - A failed page lookup, a failed insert or a panic is only logged, and publishing still returns 201.
  - No answer route sends a notice. No log line contains the title.
- **T1 and T2 must also cover:** delete racing with a batch, one failed page among several, and a member who left between lookup and insert (the row may exist, but the list hides it).

## 6. ADR candidates
- **196** H19 scope and the user's answers. Two PRs. Call recording and transcription are excluded. Supersedes the "recording joins H12" line of ADR-051.
- **197** Surveys is the thirteenth product, registered last.
- **198** A survey is published at once and never edited. Questions are JSONB with server-made ids.
- **199** Who answered and what was answered are separate tables without times. Anonymous answers store no user. This hides authors in the app, not from a database administrator.
- **200** Anonymous results need a closed survey and 3 answers, because live totals would reveal the latest person's answer.
- **201** Results are for the author only. An admin can close or delete, not read.
- **202** A new survey is announced twice. The Inbox notice goes to the whole team at publishing. The channel message is a separate, skippable step sent as an ordinary post by the user through the host API. Neither depends on the other.
- **203** The recorder runs entirely in the browser and starts from the channel header, because the composer hook can change channel mid-recording. Videos are ordinary channel files.
- **204** Inbox kind `survey` with its own `survey_id`. The title is joined live and is never stored in the notice or sent to Telegram. Deleting a survey deletes its notices, and the insert locks the survey row so a delete during sending leaves none behind.
- **205** The team notice uses the H17 pattern: background goroutine, pages of 200 from `GetUsersInTeam`, no retry. `eachTeamMemberPage` now has a third caller. There is deliberately no rate limit. Notices never contain anything about answers.

## 7. 100x rows (H19.V100)
- **Surveys:** h19-survey-team-member-only, h19-survey-strict-bodies, h19-survey-server-sets-owner, h19-survey-limits, h19-survey-one-answer-per-person, h19-survey-closed-refuses-answers, h19-survey-anonymous-stores-no-user, h19-survey-no-answer-times, h19-survey-anonymous-hidden-until-closed-and-three, h19-survey-results-author-only, h19-survey-close-delete-author-or-admin, h19-survey-answers-never-logged, h19-survey-no-edit-route, h19-thirteen-products, h19-survey-notice-on-publish-only, h19-survey-notice-never-to-author, h19-survey-notice-paged-in-background, h19-survey-notice-best-effort, h19-survey-notice-reveals-no-answers, h19-survey-telegram-no-title, h19-survey-inbox-kind-team-scoped, h19-survey-delete-clears-inbox, h19-survey-notice-locks-survey.
- **Recorder:** h19-recorder-channel-fixed-at-start, h19-recorder-releases-tracks, h19-recorder-size-capped, h19-recorder-only-when-supported, h19-recorder-no-server-code, h19-no-new-errortext.
- **Update:** the four product checks and `h17-doc-control-list-never-loads-team`, then mutate and sync. From .10 and .18 until V100 these five are expected to be red; no others should be.

## 8. Risks
- **Anonymity has limits.** Both rows are written in one transaction, so a database administrator could match them, and web server logs show who called the answer address and when. Writing style and small teams also give people away.
- **Author leaves.** Under Q3 A the results become unreachable. Q3 B avoids this.
- **Too many notices.** Any member can notify the whole team, with no brake. Ten surveys in a row give everyone ten notices.
- **Missed notices.** There is no retry. A server restart while sending, or a team too large for 5 minutes, leaves some people without one. The channel message and the survey list are the fallback.
- **Telegram bursts.** Every connected member is messaged at almost the same time. Telegram may refuse some; those are logged and not resent. H17 already has this risk.
- **Titles are visible.** Everyone in the team sees the title in the Inbox, so it should not contain anything confidential.
- **Telegram and channel messages outlive a deleted survey.** The channel link then says the survey no longer exists.
- **Recorder privacy.** The browser asks what to share each time, but a whole-screen recording can catch private messages. The preview before Send is the safeguard.
- **Browser differences.** Formats vary, and an older browser may not play another one's file. WebM recordings often lack a length, so skipping ahead may not work. The 12 minutes is arithmetic at about 1 Mbit/s; real encoders vary.
- **Storage.** Each video can take up to about 95 MB on the server and follows the normal file rules. A post that fails for good leaves an unused uploaded file.
- **Lost recordings.** It lives in the browser tab; a crash or a confirmed reload loses it.

**Cannot be tested on this machine by automated tests:** real screen capture, the browser's permission windows, real encoding and playback. Jest only sees stand-ins. Mac, Safari and the desktop app are also out of reach.

**Short manual check on the local preview for the user:** record with and without microphone, stop from the browser's own bar, switch channel while recording, send, then play the video in the channel.

## 9. Not verified
- Everything about Huly.
- That a full survey address in a message opens inside the app without a reload. The host's link rules (`url.tsx:246`) suggest it does.
- Recording support in the desktop app, and format support per browser version.
- How thirteen left-bar items look, and where the recorder button appears when the app bar is shown.
- Line numbers in `api.go`, `plugin.go`, `index.tsx` and `verify/` after H18 merges.
- That Telegram accepts a burst for a large team.
- That the listed inbox tests stay green; I read them but did not run them.
