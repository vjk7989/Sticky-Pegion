# Phase 3 H18 — Custom cards

Base: master **after H17 is merged**, new branch `ci/h18-cards`. H18 edits `api.go`, `plugin.go`, `types.ts`, `client.ts` and the migration pins, and H17 has changed all of them. At my last check, Workbench verify, Server CI and Web App CI were green on `ci/h17-doc-control` and Fork verify was still running. docs-preview had failed, which the hand-off lists as a known failure.

Server paths are relative to `workbench/server/`. Web paths are relative to `webapp/workbench/src/`. ADRs start at 187. The migration is 000016. `plugin.json` does not change. Cards is a new product, so the product count goes from eleven to twelve.

## 0. Roadmap, Huly reference and the smallest slice

Roadmap (`docs/plans/phase-3-huly.md:86`): "Custom cards + processes, XL, depends on H1 and H5; goal: user-defined records and automation; entities: card type, card, process, step; define type and fields, simple workflow automation; decided at wave planning". ADR-051 says "user-defined record types, workflow automation" (`architecture-record-document.md:444`).

Huly (general knowledge, unverified, no code copied): card types with inheritance, typed attributes, relations between cards, rich-text card bodies, and processes whose steps can create to-dos and change fields.

**What a user can do that no existing product allows:** keep their own kind of record with their own fields, without a developer. Examples are contracts with an expiry date and an owner, company equipment, suppliers, a risk list, or permit requests moving through Requested, Checked and Approved, where the named people hear about each step. Every current product has fixed fields. H8 and H9 listed custom fields as a non-goal (`phase-3-h8-contacts.md:19`, `phase-3-h9-crm.md:18`).

Our slice:
- A **card type** has a name, up to 20 visible fields and, optionally, ordered stages.
- A **card** has a title, one value per field and, if the type has stages, a current stage.
- When a card enters a stage, the people named on it get an inbox notice that opens the card. This is the only automation.
- Each type shows its cards as a table with a text filter and column sort. Types with stages also get a board.

Out of scope:
- a notice when someone is named on a card without a stage change
- stage rules, approvals, stage history, automatic actions other than the notice
- required fields, default values, formulas, multi-choice, file fields
- links with backlinks between cards and other objects (a Link field holds the address of an issue, document, website or another card)
- rich-text body, comments, sub-types, templates, import and export
- live updates of the Cards screen, activity entries, global search, AI/MCP tools

## 1. User decisions (answered 2026-12-23: Q1 A, Q2 B, Q3 B, Q4 A)

| # | Question | Options | Answer |
|---|---|---|---|
| Q1 | Where should custom cards live? | **A** Their own "Cards" item in the left bar. **B** A tab inside Inventory. | **A** |
| Q2 | How much process should a card have? | **A** Your own stages, moved by hand. **B** As A, and the people named on a card get an inbox notice when it enters a new stage. **C** No stages. | **B** |
| Q3 | Who may create and change card types and their fields? | **A** Team admins only. **B** Any team member. | **B** |
| Q4 | What happens to the information already filled in when someone removes a field? | **A** Hidden and kept, can be brought back. **B** Deleted for good. **C** Refused while in use. | **A** |

**How Q2 = B works**
- Everyone in the card's visible Person fields gets one notice, each person once, never the person who made the change.
- **Alternative considered:** a "which field gets the notice" setting per type. It needs an extra control, storage, and rules for when that field is hidden, and a forgotten setting means silence. The simple rule needs none of that. Its cost is that a type with Owner, Requester and Approver fields tells all three.

| Situation | Notice |
|---|---|
| Card created in a stage, or moved to another stage | Yes, to the people named after the save |
| One save changes both the stage and a person | The new person gets it, the replaced one does not |
| Same stage saved again | No |
| Person named or changed without a stage change | **No.** Tell the user openly. |
| Moved away and back quickly | Two notices, one per real move. Nothing is merged. |
| Named person has left the team, is deactivated or is a bot | No, the others still get theirs |
| Stages added to a type, so its cards go to the first stage | No |
| Type without stages | Never |
| Person field is hidden | That field is ignored |

**How Q3 = B works**
- Any team member may create, change and delete types. There is no admin check and no `can_admin`.
- What protects against accidents:
  - a save based on an old version is refused
  - removing a field only hides it
  - options and stages in use cannot be removed
  - a type with cards cannot be deleted
- Any team member may delete a type that has no cards, after an inline confirmation.
- Nothing stops someone who deletes the cards one by one and then the type.

**Defaults taken without asking (tell the user):**
- Seven field kinds: text, number, date, choice, yes/no, person, link. The title is the only required value.
- A field's kind cannot change after it is created. Hide it and add a new one instead.
- Any team member may read, add, edit and delete every card in the team. Deleting a card is permanent and removes its inbox notices.
- Limits: 50 types per team, 20 visible and 40 total fields per type, 30 options per choice, 20 stages, 2,000 cards per type.

## 2. Findings

**What existing building blocks offer**
- **Custom fields: none in the workbench.** A search for custom fields, attributes and properties found only the two non-goal notes above.
- **The host has a property system** (`server/public/model/property_field.go:26-51`, plugin API from `server/public/plugin/api.go:1633`). Do not use it. Its values would live outside the workbench tables and could not change in the same transaction as a card.
- **Contacts, customers, inventory, recruiting:** fixed columns, so nothing generic to extend.
- **Child lists with stable ids:** `PutVacancy` keeps ids, adds new entries and refuses to remove one in use (`store/vacancies.go:218-289`). Reuse the idea.
- **Boards:** `leads_board.tsx` and `pipeline_board.tsx` are tied to their own types. Copy the drag pattern. A shared board would be a refactor outside this wave.
- **References:** `wb_refs` always points to an issue, and its source kind is limited to post, issue and doc (`000004_documents.up.sql:15`). Real card links would need more schema.
- **Pasted links work today:** issues open at `/{team}/tracker?issue=KEY` (`linkify.ts`), documents at `/{team}/docs?doc=ID` (`components/backlinks.tsx:136`).
- **Forms:** `FormDialog` supports text, date, textarea and select, holds `Record<string, string>`, and keeps input after an error (`components/hr_form_dialog.tsx`). Storing card values as strings lets it work unchanged.
- **Reorderable rows:** `components/vacancies_tab.tsx` is the pattern for the field and stage editors.

**Inbox: why a new `card` kind**
- `wb_inbox.kind` has a CHECK for mention, reply, issue, doc and event (`000005_calendar.up.sql:12`). Doc and event each brought their own id column and index (`000004:18-19`, `000005:13-14`).
- Reusing `doc` or `event` would show the wrong label, title and link, and Telegram would say "document mention". There is no column for a card id either. A new kind is the smaller and more honest change.

Every file the new kind touches:

| File | Today | Change |
|---|---|---|
| `000016_cards.up.sql` | — | widen the CHECK, add `card_id` and its index |
| `store/inbox.go` | `InboxItem` struct; `ListInbox` select, joins and scan; `AddDocItems` | `CardID` and `CardTitle`, join `wb_cards`, new `AddCardItems` |
| `api_inbox.go:35` | `teamScopedKinds` has issue, doc, event | add `card`. **Without this the item is hidden from the list but still counted in the badge.** |
| `telegram_notify.go:15-28` | `tgKindLabel` | `"card update"` |
| `types.ts:113` | kind union | add `card`, `card_id`, `card_title` |
| `components/inbox_main.tsx:16`, `hrefFor`, row text | `KIND_LABEL` lists every kind | label "Card", link, text |

- **No change needed:**
  - The unread count counts every item of the user, whatever its kind (`UnreadCount` in `store/inbox.go`).
  - `inbox_store.ts` does not look at the kind.
  - The websocket handler passes any item with an id (`store.ts:369-374`).
- **Tests that list kinds stay green:**
  - `TestCeSchemaInboxKind` accepts the five old kinds and rejects only invented ones (`store/calendars_edge_test.go:500-508`).
  - `TestIxKindVariants` (`api_inbox_doc_edge_test.go`) and `TestForwardKindLabels` (`telegram_notify_test.go:84`) do not mention `card`. A search found no quoted `card` in the Go or SQL files.
- **`KIND_LABEL` is a `Record` over the union**, so `types.ts` and `inbox_main.tsx` must change in one sub-task or the type check fails.
- **100x:** only `h13-tg-text-bounded` covers an inbox file touched here (`ledger.tsv:56`). It goes stale but should still hold: it allows any lower-case label and only the fields Kind, Snippet and TeamID. The stage name may therefore reach Telegram, but the card title may not.
- **Deleting documents and events also deletes their inbox items** in the same transaction (`store/docs.go:676`, `store/events.go:509`). Cards do the same.
- **Notice pattern:** `notifyEventParticipants` (`calendar_notify.go`) runs after the save, skips the actor, deactivated users, bots and non-members, logs failures and sends one `inbox_item` event per row. H17's `notifyDocUsers` (`docs_notify.go`) is the same idea.
- **Link pattern:** `docs_main.tsx` reads `?doc=`, follows back and forward, and drops the id on a team switch (`listenNavigation`, `replaceUrl`, `withDoc`).

**Server helpers**
- `writeStoreError` `api_projects.go:28`, `requestUser` `:44`, `teamAccess` `:50`, `maxBodyBytes` 64 KB `:24`.
- `requireTeamUser` `api_departments.go:55`. `GetUsersByIds` `server/public/plugin/api.go:145`.
- `decodeBodyLimit` with strict mode is in `api_issues.go`. `contactText` is `store/contacts.go:54`, `validText` `store/projects.go:69`, `invalid` `:76`, `maxStages = 20` `store/funnels.go:16`.
- Entity-access, 503 wrapper and handler pattern: all of `api_product_categories.go`.
- Wiring: fields beside `docControl` and assignments after `p.docControl = st` in `plugin.go`; routes after the `dc` block in `api.go`.

**Web**
- `usePeople` and `loadPeople` give team users (`people_store.ts:61`); `displayName` is `:88`.
- Product shell pattern: `components/crm_main.tsx`. Current team: `components/tracker_main.tsx:66`.
- `ErrorBanner` is in `components/hr_form_dialog.tsx`. The 26/25 `sp.errorText` pin is `danger_text_edge.test.tsx:292-297`.
- The left rail scrolls when it is full (`product_rail.scss:29`). I did not check how twelve items look.
- `icon-layers-outline` exists in the installed icon font. I found no use of it in `webapp/workbench/src` or in `.tsx` files under `webapp/channels/src`.

**Migration pins at 15 (10 files, all under `store/`)**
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

**Product-count pins (eleven → twelve)**

Register Cards **last**, after Office, so no existing index moves inside one `initialize` call.

| File | Change |
|---|---|
| `index.test.tsx:28` | 11 → 12 |
| `index_contacts_edge.test.tsx:43` | 11 → 12 |
| `index_crm_edge.test.tsx:46` | 11 → 12 |
| `index_edge.test.tsx:114,134,301` | 11 → 12 |
| `index_edge.test.tsx:219,220` | 22 → 24; `calls[11]` → `calls[12]` (start of the second run) |
| `index_recruiting_edge.test.tsx:46,48` | title "eleven" → "twelve"; 11 → 12 |
| `index_recruiting_edge.test.tsx:117,120` | 22 → 24; `bases[19]` → `bases[20]` |
| `verify/h15_time_view_not_a_product.check.mjs:1,17` | comment; 11 → 12 |
| `verify/h16_qa_view_not_a_product.check.mjs:1,17` | comment; 11 → 12 |
| `verify/h17_doc_control_not_a_product.check.mjs:16` | 11 → 12 |
| `verify/edits/h17-doc-control-not-a-product.json` | "twelfth" → "thirteenth" in `why`; the mutation still fails as it should |
| `verify/ledger.tsv:88,103,125` | row texts say eleven; update through the 100x tool, not by hand |
| `docs/codebase-map/workbench.md:116` | "registers eleven products" → twelve, plus Cards `/cards` |

- The three rows still prove their point: Time, Tests and document control are not products.
- Do not edit `history.tsv` or the H17 plan; they are history.
- I found no 100x run in the CI workflows, so these checks change in V100, as after H16.
- The only icon tests in the `index*` files check the CRM and Recruiting icons (`index_crm_edge.test.tsx:106`, `index_recruiting_edge.test.tsx:135`). They do not change.

## 3. Design

### 3.1 Migration `store/migrations/000016_cards.up.sql`
```sql
CREATE TABLE wb_card_types (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, name VARCHAR(64) NOT NULL, fields JSONB NOT NULL DEFAULT '[]', stages JSONB NOT NULL DEFAULT '[]', version INTEGER NOT NULL DEFAULT 1, created_by VARCHAR(26) NOT NULL, updated_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE UNIQUE INDEX wb_card_types_name ON wb_card_types (team_id, lower(name));
CREATE TABLE wb_cards (id VARCHAR(26) PRIMARY KEY, type_id VARCHAR(26) NOT NULL REFERENCES wb_card_types(id), team_id VARCHAR(26) NOT NULL, title VARCHAR(255) NOT NULL, stage_id VARCHAR(26) NOT NULL DEFAULT '', field_values JSONB NOT NULL DEFAULT '{}', created_by VARCHAR(26) NOT NULL, updated_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_cards_type ON wb_cards (type_id, create_at);
CREATE INDEX wb_cards_stage ON wb_cards (type_id, stage_id);
ALTER TABLE wb_inbox DROP CONSTRAINT wb_inbox_kind_check;
ALTER TABLE wb_inbox ADD CONSTRAINT wb_inbox_kind_check CHECK (kind IN ('mention','reply','issue','doc','event','card'));
ALTER TABLE wb_inbox ADD COLUMN card_id VARCHAR(26) NOT NULL DEFAULT '';
CREATE INDEX idx_wb_inbox_card ON wb_inbox (card_id) WHERE card_id <> '';
```
The `type_id` foreign key has no cascade, so the database also refuses to delete a type that has cards.

### 3.2 Store: types (`store/card_types.go`)
- `CardOption{ID, Label}`; `CardField{ID, Label, Kind, Options, Hidden}`; `CardStage{ID, Name}`; `CardType{ID, TeamID, Name, Fields, Stages, Version, CreatedBy, UpdatedBy, CreateAt, UpdateAt}`. Array order is display order.
- `Kind` is one of `text`, `number`, `date`, `choice`, `yesno`, `person`, `link`.
- Validation:
  - Names and labels are trimmed, 1-64 characters.
  - Visible field labels, option labels within a field, and stage names are unique ignoring case.
  - `choice` needs 1-30 options; other kinds have none.
  - At most 20 visible fields, 40 in total, 20 stages.
- `ListCardTypes(ctx, teamID)` (sorted `lower(name) COLLATE "C", id`), `GetCardType`, `DeleteCardType` (`ErrConflict` while cards exist).
- `CreateCardType`: the server assigns every id and refuses ids sent by the client. The 50-per-team count check runs under a team advisory transaction lock. A duplicate name → `ErrConflict`.
- `PutCardType(ctx, id, version, in)` is a full replace in one transaction:
  1. Lock the row `FOR UPDATE`. A different `version` → `ErrConflict`, so two people cannot silently undo each other.
  2. Every current field id must be present, visible or hidden, else `ErrInvalid`. An unknown or repeated id, or a changed `Kind` → `ErrInvalid`.
  3. A removed option or stage that any card uses → `ErrConflict` naming it. This also applies to options of hidden fields.
  4. If the type had no stages and now has some, its cards move to the first stage. This creates no notices.
  5. Save and raise `version` by one.

| Change after values exist | Result |
|---|---|
| Rename or reorder a field, option or stage | Allowed. Cards refer to ids, so nothing is rewritten. |
| Hide a field | Values stay stored, are not returned by the API and cannot be edited |
| Show it again | Old values reappear |
| Change the kind | 400 |
| Remove a used option or stage | 409 |
| Remove all stages while cards exist | 409 |
| Add stages to a type with cards | Cards go to the first stage, no notices |

### 3.3 Store: cards (`store/cards.go`)
- `Card{ID, TypeID, TeamID, Title, StageID, Values map[string]string, CreatedBy, UpdatedBy, CreateAt, UpdateAt}`. JSON name `values`; keys are field ids.
- `StageEntry{StageName string, Created bool, UserIDs []string}` says that a card entered a stage. `UserIDs` are the distinct people in visible Person fields after the save.
- Rules per kind. An empty string clears the value and removes the key:

| Kind | Stored value |
|---|---|
| text | 1-1,000 characters, line breaks allowed |
| number | `^-?[0-9]{1,15}(\.[0-9]{1,6})?$`; sorted as a number |
| date | a real `YYYY-MM-DD` date |
| choice | an option id of that field |
| yesno | `yes` or `no` |
| person | a user id; team membership is checked in the handler |
| link | `http` or `https` address with a host, up to 1,000 characters |

- An unknown or hidden field id in a write → `ErrInvalid`.
- One card's stored values, hidden ones included, are at most 16 KB in total, else `ErrInvalid` with a clear message.
- `CreateCard(ctx, c) (*StageEntry, error)`: locks the type row `FOR UPDATE`, refuses card 2,001 with `ErrConflict`, and uses the first stage when none is given. A stage on a type without stages → `ErrInvalid`.
- `PatchCard(ctx, id, patch) (*Card, *StageEntry, error)`:
  - It locks the type `FOR SHARE`, then the card `FOR UPDATE`.
  - It changes only the keys sent, so two people editing different fields do not overwrite each other. On the same field, the last save wins.
- Both build the entry inside the transaction from the locked rows. It is nil when the stage did not change or the type has no stages. The handler never has to guess the old stage.
- `ListCards(ctx, typeID)`: `create_at DESC, id`. The create cap means it never needs to cut the list short.
- `GetCard`. `DeleteCard` removes the card and its `wb_inbox` rows in one transaction. Every read removes hidden values before returning.

### 3.4 API `api_cards.go`

| Route | Body | Result |
|---|---|---|
| GET `/teams/{team_id}/card-types` | — | 200 `[]CardType` |
| POST `/teams/{team_id}/card-types` | `{name, fields, stages}` | 201 type |
| PUT `/card-types/{type_id}` | `{version, name, fields, stages}` | 200 type |
| DELETE `/card-types/{type_id}` | — | 204, or 409 with cards |
| GET `/card-types/{type_id}/cards` | — | 200 `[]Card` |
| POST `/card-types/{type_id}/cards` | `{title, stage_id?, values?}` | 201 card |
| GET `/cards/{card_id}` | — | 200 card (needed by the inbox link) |
| PATCH `/cards/{card_id}` | `{title?, stage_id?, values?}` | 200 card |
| DELETE `/cards/{card_id}` | — | 204 |

- Order in every handler: bad id 400 → missing 404 → non-member 403 → strict body → store. Team membership is the only right needed.
- Type bodies are capped at 256 KB and card bodies at 64 KB. Unknown JSON fields → 400. Nil store → 503.
- For each non-empty person value in a card write, call `requireTeamUser`. An existing value stays when that person leaves the team.
- `team_id`, `created_by` and `updated_by` always come from the server.

### 3.5 Notices
- `AddCardItems(ctx, items)` in `store/inbox.go`, modelled on `AddDocItems`: kind `card`, valid card, team, user and actor ids, one transaction, nothing written if any item is invalid.
- `ListInbox` joins `wb_cards` for the current title, so a renamed card shows its new name.
- `notifyCardStage(r, card, entry)` in `card_notify.go`:
  - Called by the create and patch handlers after the store has committed, and only when `entry` is not nil.
  - Skips the actor. One `GetUsersByIds` call drops deactivated users and bots; `HasPermissionToTeam` drops people who left.
  - Text: "Moved to <stage>" or "Created in <stage>", stored as it was at that moment.
  - One `AddCardItems` call, then one `inbox_item` event per row with the card title filled in. `publishToUser` also forwards to Telegram.
  - Runs inside the request, because at most 20 people are named. `recoverHook` protects it. Every failure is only logged and the response stays 200 or 201. No retry.
- No other websocket event and no activity entry.

Opening `/{team}/cards?card=ID`:

| Case | What the user sees |
|---|---|
| Card exists | Its type is selected and the card opens. Closing it removes `card` from the address. |
| Card deleted | Its notice is normally gone too. An old link or an inbox still open shows "This card no longer exists." above the normal Cards screen. |
| Type deleted | Same message. A type can only be deleted once it has no cards. |
| Card in another team the user belongs to | "This card belongs to another team." The inbox link already uses the card's own team, so this needs an edited address. |
| Card in a team the user is not in | 403, shown as "You cannot open this card." The inbox list already hides items of such teams. |
| Notice whose card is gone (deleted during the send) | Row text "Deleted card", no link |

### 3.6 Webapp
- `types.ts`: `CardFieldKind`, `CardOption`, `CardField`, `CardStage`, `CardType`, `CardTypeInput`, `Card`; in H18.11 the inbox additions.
- `client.ts`: `listCardTypes`, `createCardType`, `putCardType`, `deleteCardType`, `listCards`, `getCard`, `createCard`, `patchCard`, `deleteCard`.
- `components/card_fields.ts`, pure helpers:
  - `cardFormFields` builds `FormField[]`: text → textarea; number and link → text; date → date; choice, yes/no and person → select with an empty first entry.
  - A stored person who is no longer in the team stays in the select as "Former member".
  - `cardValueText` gives display text, `changedCardValues` the changed keys, `compareCardValues` the sort order with empty values last.
- `components/card_table.tsx`: title, stage and visible fields as columns; click a header to sort; text filter over the shown text. A link renders as an anchor only when it starts with `http://` or `https://`, with `target='_blank' rel='noopener noreferrer'`.
- `components/card_board.tsx`: one column per stage, drag to move, click to open. The Stage select in the edit form is the keyboard route.
- `components/card_type_form.tsx`:
  - Name, field rows (label, kind for new rows only, options, up, down, hide or show) and stage rows. A row that was never saved can simply be removed.
  - Fixed line under the stages: "People named in Person fields get an inbox notice when a card enters a stage."
- `components/card_link.ts`: read and write `?card=` and follow navigation, copied from the `docs_main.tsx` pattern.
- `components/cards_main.tsx`:
  - Type selector; "New card", "New type", "Edit type" and "Delete type" for everyone; Table and Board tabs when the type has stages.
  - Opening a card sets `?card=`, so its address can be copied. A team switch drops it.
  - Local state, no new store file. Results for an old team or type are dropped. Refetch after every action.
  - A failed drag puts the card back and shows the server message in `ErrorBanner`.
  - Empty state: "No card types yet. Create the first one."
- `components/inbox_main.tsx`: label "Card", link as above, text "title — Moved to Checked".
- `index.tsx`: twelfth product `/cards`, "Cards", icon `icon-layers-outline`, same arguments as Office.

## 4. Verify commands

Same environment as H17 (`GOCACHE=G:/gocache GOTMPDIR=G:/gotmp GOFLAGS=-p=1 TMP=G:/gotmp TEMP=G:/gotmp`) and a throwaway Postgres. One heavy command at a time across all agents. No whole suites locally.
- V-GO-RUN `<re>`: `cd /g/saas-run/mattermost/workbench/server && go vet ./... && go test . -count=1 -run '<re>'`; `gofmt -l` on touched files prints nothing.
- V-STORE-RUN `<re>`: `cd /g/saas-run/mattermost/workbench/server && go test ./store -count=1 -run '<re>'`.
- V-STORE (CI): `go vet ./... && go test ./store -count=1 -timeout 20m`.
- V-JEST `<pattern>`: `cd /g/saas-run/mattermost/webapp && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC TMP=G:/gotmp TEMP=G:/gotmp TMPDIR=G:/gotmp; npm run check-types -w workbench && npm run test -w workbench -- --ci --maxWorkers=2 --cacheDirectory=G:/gotmp/jestcache <pattern>`.
- V-WEB (CI): check-types, check and the whole workbench jest.
- V-IND: `python -m pytest branding/tests -q && python branding/check_independence.py`.
- V-MAP-H18: `cd /g/saas-run/mattermost && for f in 000016_cards store/card_types.go store/cards.go api_cards.go card_notify.go cards_main.tsx card_type_form.tsx card_table.tsx card_board.tsx card_fields.ts card_link.ts; do grep -q "$f" docs/codebase-map/workbench.md || echo "MISSING $f"; done; grep -c "registers twelve products" docs/codebase-map/workbench.md` prints no MISSING and `1`.

## 5. Tasks

| ID | Dev | Files (≤5) | Deps | Size | Verify |
|---|---|---|---|---|---|
| H18.1 | A | `store/migrations/000016_cards.up.sql`, `store/card_types.go`, `store/card_types_test.go` | — | L | V-STORE-RUN `CardType` |
| H18.2 | A | `store/cards.go`, `store/cards_test.go` | .1 | L | V-STORE-RUN `Card` |
| H18.3 | B | pins 15→16: `calendars_edge`, `contacts_hr_migration`, `docs_edge`, `funnels_edge`, `inventory_migration` `_test.go` | .1 | S | V-STORE-RUN `Migrat\|Version\|Schema` |
| H18.4 | B | pins 15→16: `meta_edge`, `meta`, `recruiting_migration`, `refs_edge`, `rooms_migration` `_test.go` | .3 | S | V-STORE-RUN `Migrat\|Version\|Schema`; V-STORE in CI |
| H18.5 | B | `store/inbox.go`, `store/inbox_card_test.go`, `api_inbox.go`, `telegram_notify.go`, `api_inbox_card_test.go` | .1 | M | V-STORE-RUN `Inbox\|Ib\|Ik\|CardItem`, then V-GO-RUN `Inbox\|Ix\|Forward\|CardItem` |
| H18.6 | B | `api_cards.go`, `api_cards_test.go`, `api.go`, `plugin.go` | .2 | L | V-GO-RUN `Card` |
| H18.7 | B | `card_notify.go`, `card_notify_test.go`, `api_cards.go`, `plugin.go` | .5, .6 | M | V-GO-RUN `Card` |
| H18.8 | C | `types.ts`, `client.ts`, `client_cards.test.ts` | — | M | V-JEST `client_cards` |
| H18.9 | A | `components/card_fields.ts`, `components/card_fields.test.ts` | .8 | S | V-JEST `card_fields` |
| H18.10 | C | `components/card_type_form.tsx`, `components/card_type_form.test.tsx` | .8 | L | V-JEST `card_type_form\|danger_text\|style_tokens` |
| H18.11 | C | `types.ts`, `components/inbox_main.tsx`, `components/inbox_card.test.tsx` | .8 | M | V-JEST `inbox\|doc_kind\|danger_text` |
| H18.12 | A | `components/card_table.tsx`, `components/card_board.tsx`, `components/card_table.test.tsx`, `components/card_board.test.tsx` | .9 | L | V-JEST `card_table\|card_board\|danger_text\|style_tokens` |
| H18.13 | C | `components/cards_main.tsx`, `components/card_link.ts`, `components/cards_main.test.tsx`, `components/card_link.test.ts` | .10, .12 | L | V-JEST `cards_main\|card_link\|danger_text\|style_tokens` |
| H18.14 | B | `index.tsx`, `index.test.tsx`, `index_edge.test.tsx`, `index_contacts_edge.test.tsx`, `index_crm_edge.test.tsx` | .13 | M | V-JEST `src/index.test\|index_edge\|index_contacts\|index_crm` |
| H18.15 | B | `index_recruiting_edge.test.tsx`, `docs/codebase-map/workbench.md` | .7, .14 | S | V-JEST `src/index`; V-MAP-H18 |
| H18.T1 | test-writer | `store/card_types_edge_test.go`, `store/cards_edge_test.go`, `store/inbox_card_edge_test.go` | .2, .5 | M | V-STORE-RUN `Card` |
| H18.T2 | test-writer | `api_cards_edge_test.go`, `card_notify_edge_test.go` | .7 | M | V-GO-RUN `Card` |
| H18.T3 | test-writer | `client_cards_edge.test.ts`, `components/card_fields_edge.test.ts`, `components/card_type_form_edge.test.tsx`, `components/card_table_edge.test.tsx`, `components/card_board_edge.test.tsx` | .12 | M | V-JEST `client_cards\|card_` |
| H18.T4 | test-writer | `components/cards_main_edge.test.tsx`, `components/inbox_card_edge.test.tsx`, `index_cards_edge.test.tsx` | .15 | M | V-JEST `cards_main\|inbox_card\|index_cards` |
| H18.R | orchestrator | whole suites, push, draft PR, CI | all | — | V-STORE (CI), V-GO-RUN `.`, V-WEB, V-IND, V-MAP-H18 |
| H18.V100 | 1 agent | `verify/h18_cards_*.check.mjs`, `verify/edits/h18-cards-*.json`, and the three product-count checks and edit file in §2 | .R | M | `100x verify run` |

**Points:** A 10 (.1 → .2 → .9 → .12), B 12 (.3 → .4 → .5 → .6 → .7 → .14 → .15), C 10 (.8 → .10 → .11 → .13).

**File ownership:** no file is in two queues.
- **A:** the migration, `store/card_types.go`, `store/cards.go`, `card_fields.ts`, table and board.
- **B:** every server inbox file (`store/inbox.go`, `api_inbox.go`, `telegram_notify.go`, `card_notify.go`), `api_cards.go`, `api.go`, `plugin.go`, all pins, the `index*` files and the map.
- **C:** `types.ts`, `client.ts`, the only web inbox file (`inbox_main.tsx`), the type form, the link helper and the main view.

**Waves:**
1. A.1, C.8
2. A.2, B.3-.5, C.10-.11
3. A.9 → A.12, B.6 → B.7 (T1 after .2 and .5, T2 after .7)
4. C.13 (T3 after .12) → B.14 → B.15 → T4 → R → V100

`.9` and `.12` go to A and `.14` to B for balance, although they depend on C's work. Commit .1, .3 and .4 together, and .14 with .15, because each group is red until complete.

**Guard ACs (every task):**
- Existing products, routes, `FormDialog` and the other inbox kinds unchanged. Pins move only in .3, .4, .14 and .15. `plugin.json` unchanged.
- `danger_text_edge` stays 26/25. No `toLocale*String` or `toISOString` in new files. `sp` tokens only. LF endings. No new dependency.
- Existing 100x rows stay true, except the three product-count rows between .14 and V100.

**Task ACs:**
- **.1**
  - Every row of the change table in §3.2 behaves as written, except the parts that need card reads (tested in .2). Usage checks may use cards inserted with SQL.
  - Each limit accepts the maximum and refuses one more.
  - A stale `version` → conflict and nothing changes. Two saves at once with the same version → one success, one conflict.
  - Names differing only in case → conflict in one team, allowed in two teams.
  - Migrating twice is safe. Existing inbox rows survive with `card_id` empty.
- **.2**
  - Each kind accepts its valid values and refuses invalid ones: `2026-02-30`, `1,5`, `javascript:` and relative links, and another field's option id.
  - An empty string clears a value. A patch of one field leaves the others alone.
  - Hidden values are never returned, cannot be written, and return after unhiding.
  - Card 2,001 → conflict, also with two creates at once. Values over 16 KB → invalid.
  - Removing an option while another person saves a card with it never leaves a card with a missing option. The same holds for stages.
  - `StageEntry`: set on create in a stage and on a real move. Nil for the same stage, for other edits and for types without stages. A person in two fields appears once; hidden fields are ignored; it uses the values after the save.
  - Deleting a card removes its inbox rows and no others.
- **.5** `AddCardItems` writes all or nothing. `ListInbox` returns `card_id` and the current title, and an empty title when the card is gone. Card items are listed for team members and hidden from others. Telegram says "New card update". All existing inbox and Telegram tests stay untouched and green.
- **.6** Routes, status codes and rights exactly as §3.4. Any member can write types. A person from outside the team → 400. Sending `team_id` or `created_by` → 400. Nil store → 503.
- **.7** Every row of the notice table in §1 that a request can trigger. Never the actor. The store write comes before the notice. A failing user lookup, a failing insert and a panic all still give 200 or 201. One event per inserted row, each carrying the card title.
- **.8** Nine calls with exact method, path and body. Ids go through `pathSeg`.
- **.9** All seven kinds map to a form field and to display text. Numbers sort 2 before 10. Empty values sort last in both directions. A former member shows as such.
- **.10** An existing field's kind cannot be edited. A saved field can be hidden or shown, not removed. The request carries every field id and `version`. A 409 shows the server message and keeps the input. The notice line is shown.
- **.11** A card item shows "Card", the title and the text, and links to `/{team}/cards?card=ID`. Without a title it shows "Deleted card" and no link. The other five kinds render as before.
- **.12** Hidden fields never appear. The filter matches shown text, not ids. A non-http link shows as plain text. Dropping a card on its own column sends nothing.
- **.13** Every case in the link table of §3.5. Clicking a second notice while Cards is open opens the second card. The Board tab only with stages. An edit sends only changed keys. A late answer for a previous type, team or link is ignored. A failed move restores the card and shows the message. Deleting a type asks first.
- **.14, .15** Exactly twelve products, Cards last, all other indexes unchanged. The map also names the `card` kind in its `api_inbox.go` and `inbox.go` rows.

## 6. ADR candidates
- **187** H18 scope: Q1 A, Q2 B, Q3 B, Q4 A, the defaults and the out-of-scope list. The stage notice is the only automation.
- **188** Cards is the twelfth product, registered last so existing positions stay. The three "not a product" checks move to twelve and keep their meaning.
- **189** Field and stage definitions are JSONB on `wb_card_types`; values are a JSONB map of strings keyed by field id on `wb_cards`. The server validates each kind. The host property system is not used, because its values could not change in one transaction with a card.
- **190** Field life cycle: the kind is fixed, removing means hiding, used options and stages cannot be removed, and definition saves are version-checked.
- **191** Lock order is type row, then card row. Card writes share-lock the type, so a definition change cannot leave a card with a missing option or stage. Creating a card takes the exclusive lock to keep the 2,000 cap exact.
- **192** Rights are plain team membership for types and cards, matching ADR-177. The version check, hiding, and the refusal to delete used parts replace an admin gate. Person values are checked when written, not when the person later leaves.
- **193** Stage notices go to everyone in the visible Person fields, not to a configured field. The store reports the stage entry from inside its transaction. The bulk move to a first stage sends nothing, and repeated moves are not merged.
- **194** Inbox kind `card` with its own `card_id` column. Deleting a card deletes its items. The title is joined live, the stage name is stored as text. Telegram gets the stage name, not the title.
- **195** `/cards?card=ID` is the card's address, backed by `GET /cards/{id}`. Cards create no references. A Link field accepts only http and https addresses.

## 7. 100x rows (H18.V100)
h18-cards-team-member-only, h18-cards-strict-bodies, h18-cards-server-sets-owner-fields, h18-cards-limits, h18-cards-kind-immutable, h18-cards-hidden-values-kept, h18-cards-hidden-values-not-returned, h18-cards-used-option-not-removed, h18-cards-used-stage-not-removed, h18-cards-definition-version-checked, h18-cards-values-validated-by-kind, h18-cards-link-http-only, h18-cards-person-is-team-member, h18-cards-patch-keeps-other-fields, h18-cards-type-with-cards-not-deleted, h18-cards-lock-order, h18-cards-notice-only-on-stage-entry, h18-cards-notice-never-to-actor, h18-cards-notice-best-effort-after-commit, h18-cards-no-notice-on-stage-backfill, h18-cards-inbox-kind-team-scoped, h18-cards-delete-clears-inbox, h18-cards-twelve-products, h18-cards-no-new-errortext.

Also update h15-time-view-not-a-product, h16-qa-view-not-a-product and h17-doc-control-not-a-product, then mutate and sync. `h13-tg-text-bounded` and older rows on `api.go`, `plugin.go`, `client.ts` and `types.ts` go stale (hand-off note): re-run their checks, then sync.

## 8. Risks
- **Silent naming.** People may expect a notice when they are put on a card. They get one only at the next stage change. The line in the type form says so.
- **Too many notices.** Dragging a card across five columns sends five notices to each named person, and Telegram users get five messages. If this annoys people, merging unread notices is the first follow-up.
- **Lost notices.** There is no retry. If the browser disconnects right after saving, the notice may be missed, as with calendar invitations.
- **Open editing.** Any member can rename or hide fields for everybody. Nothing is lost, but it can confuse. `updated_by` records the last person, although no screen shows it yet.
- **Large lists.** 2,000 cards at 16 KB each would be a 32 MB response. That needs deliberate abuse, but there is no paging, so check a type with 2,000 normal cards once.
- **Last save wins** on the same field of the same card, and other people's changes appear only after a refetch.
- **Not for secrets.** Every team member sees every card, and stage names can reach Telegram.
- **Hidden information stays stored** for as long as the card exists. Someone who needs real erasure must show the field, clear the values and hide it again.
- **Open inbox after a delete.** Someone with the inbox already open sees the old notice and count until they reload. The link then shows the "no longer exists" message.

## 9. Not verified
- All Huly behaviour, including card types, inheritance and processes.
- That the `-run` patterns in .3, .4 and .5 reach every relevant test. V-STORE in CI is the real gate.
- That a browser drag works in jsdom for the new board; I assumed the leads and pipeline board tests show how.
- How twelve items look in the left bar.
- That `h13-tg-text-bounded` still passes with the new label; I read the check but did not run it.
- Exact line numbers in `api.go` and `plugin.go` after H17 merges.
- No tests or builds were run; this was read-only planning.
