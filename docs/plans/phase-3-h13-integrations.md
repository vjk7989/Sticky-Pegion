# Phase 3 H13 Integrations

Base: master 4786b14c (H12 closed). Branch `ci/h13a-telegram`, later `ci/h13b-github`. Server paths are relative to `workbench/server/`, web paths to `webapp/workbench/src/`. ADRs start at 144. Migrations end at 000011.

## 1. User decisions (2026-12-20)
- **D1:** Telegram first (H13a); GitHub two-way sync is H13b.
- **D2:** Google/Outlook calendar sync goes to the backlog.
- **T1:** each user links their own private Telegram chat.
- **T3:** a forwarded message includes the message snippet (up to 140 characters, can come from private channels).
- Defaults taken (recommended, not asked): T2 system admin sets the bot token as a secret plugin setting; T4 every inbox item is forwarded; T5 webhook (needs a public https SiteURL on port 443/80/88/8443).
- GitHub decisions G1-G8 are asked after H13a is in CI.

## 2. Findings
- The workbench has no plugin settings, `OnConfigurationChange`, KV use, bot, outbound HTTP client or unauthenticated route yet. H13a adds the shared scaffolding: a secret setting, a signed webhook route, a fakeable outbound client.
- Every `/api/v1` route goes through `route()` → `requireUser` (`api.go:72-90`). Core strips client `Mattermost-User-Id` on plugin requests (`server/channels/app/plugin_requests.go:205`), so a route outside `route()` is anonymous and must check its own secret.
- Every inbox notification ends in `p.publishToUser("inbox_item", ...)` (`websocket.go:78-84`); callers `hooks.go:182`, `calendar_notify.go:99`, `docs_notify.go:113`, `api_issues.go:348`. Forwarding hooks there.
- `store.InboxItem` (`store/inbox.go:37-59`) has `Snippet` (mentions/replies). Issue items carry no title when published.
- A `secret: true` plugin setting is replaced with FakeSetting when config is sanitized; only system admins see plugin settings.
- Independence: the `egress` rule (`branding/check_independence.py:19-29`) matches only `api.github.com/repos/mattermost/`; `api.telegram.org` and `t.me` don't match, so no allowlist entry (the allowlist fails on unused entries). Shipped code must never hardcode a mattermost repo owner.

## 3. H13a Telegram design
- **Setting** (`plugin.json`): `"settings_schema": {"settings": [{"key": "TelegramBotToken", "display_name": "Telegram bot token", "type": "text", "secret": true, "help_text": "Token from @BotFather. Needs an https Site URL reachable on port 443."}]}`.
- **OnConfigurationChange** (`configuration.go`): load config; if token set and SiteURL starts with `https://`, a goroutine calls `getMe` then `setWebhook(<SiteURL>/plugins/com.stickypigeon.workbench/webhooks/telegram, secret=webhookSecret(token), allowed_updates=["message"])`, then stores `p.tg` (`atomic.Pointer[telegramState]{client, username}`). Empty token, non-https SiteURL or API error → nil, logged without the token. Always returns nil.
- **KV:** `tgcode_<code>` → user id (expiry 600 s, `code = model.NewId()`, single use via `KVCompareAndDelete`); `tgchat_<userID>` → chat id; `tguser_<chatID>` → user id. One chat ↔ one user; linking replaces old pairs.
- **Webhook secret:** `hex(HMAC-SHA256(key=token, msg="workbench-telegram-webhook"))`, compared with `subtle.ConstantTimeCompare`.
- **Routes:**

| Method, path | Auth | Success | Errors |
|---|---|---|---|
| GET `/api/v1/telegram` | requireUser | 200 `{enabled, connected}` | 401 |
| POST `/api/v1/telegram/link` | requireUser | 201 `{url:"https://t.me/<username>?start=<code>"}` | 401; 503 "telegram is not configured" |
| DELETE `/api/v1/telegram` | requireUser | 204 (also when not linked) | 401 |
| POST `/webhooks/telegram` (root router) | `X-Telegram-Bot-Api-Secret-Token` | 200 once the secret matches | 401 bad/missing secret; 503 disabled; 413 body > 64 KiB; 405 non-POST |

- **Webhook actions** (private chats only, non-strict decode): `/start <code>` valid → link, reply "Connected to Sticky Pigeon."; unknown/expired/replayed → "This link has expired. Open Sticky Pigeon and connect again."; `/stop` → unlink, "Disconnected."; else ignore. Send errors are logged; webhook still 200.
- **Forwarding** (`telegram_notify.go`): `publishToUser` with `event=="inbox_item"` and a `*store.InboxItem` starts `go p.forwardTelegram(userID, item)` (with `recoverHook`). Disabled or unlinked → no call. Text (T3, user's choice):
  - line 1: `New <label> in Sticky Pigeon` (mention→"mention", reply→"reply", issue→"issue update", doc→"document mention", event→"event update");
  - line 2, only when `item.Snippet` is non-empty: the snippet, trimmed and capped at 140 runes (cut at a rune boundary, `…` appended when cut);
  - last line: `<SiteURL>/<team.Name>/inbox` (just `<SiteURL>` if `GetTeam` fails).
  - Plain text (no parse_mode), `link_preview_options.is_disabled=true`. No titles, changes or names beyond the snippet. 403 → unlink; other errors logged without the token, dropped, no retry.
- **Client** (`telegram.go`): `tgClient{base, token string; hc *http.Client}`, 10 s timeout, base `https://api.telegram.org` (tests swap via `Plugin.telegramBase`), reads capped at 1 MiB. Errors `fmt.Errorf("telegram %s: status %d", method, code)` / `"telegram %s: request failed"` — never wrap `*url.Error` (its URL has `/bot<token>/`).
- **UI:** Inbox header "Telegram" button (`icon-send-outline`), status fetched on open only. States: disabled ("Telegram is not set up. Ask your system admin."), not linked (Connect → open `url` in a new tab, "Press Start in Telegram, then Check again"), linked ("Connected" + Disconnect, `icon-link-variant-off`). Errors via `ErrorBanner`.

## 4. Verify commands
- **V-GO-RUN `<re>`:** `cd /g/saas-run/mattermost/workbench/server && export GOCACHE=G:/gocache GOTMPDIR=G:/gotmp GOFLAGS=-p=1 TMP=G:/gotmp TEMP=G:/gotmp && go vet ./... && test -z "$(gofmt -l .)" && go test . -count=1 -run '<re>'`
- **V-GO-API:** same without `-run`.
- **V-JEST `<pattern>`:** `cd /g/saas-run/mattermost/webapp && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC; npm run check-types -w workbench && npm run test -w workbench -- --ci <pattern>`
- **V-WEB** (heavy): `npm run check-types -w workbench && npm run check -w workbench && npm run test -w workbench -- --ci`
- **V-ICON** (heavy): `cd /g/saas-run/mattermost/webapp/channels && npx jest --ci src/sp_icons/used_classes_mapped.test.ts`
- **V-IND:** `cd /g/saas-run/mattermost && python -m pytest branding/tests -q && python branding/check_independence.py`
- **V-MAP-A:** `for f in telegram.go configuration.go api_telegram.go telegram_webhook.go telegram_notify.go telegram_dialog.tsx TelegramBotToken; do grep -q "$f" docs/codebase-map/workbench.md || echo "MISSING $f"; done; grep -q "registers eleven products" docs/codebase-map/workbench.md && echo MAP-OK`

## 5. H13a tasks

| ID | Dev | Files (≤5) | Deps | Size | Verify |
|---|---|---|---|---|---|
| H13a.1 | A | `telegram.go`, `telegram_test.go` | — | L | V-GO-RUN `Telegram\|TG` |
| H13a.2 | A | `plugin.json`, `configuration.go`, `configuration_test.go`, `plugin.go` | .1 | M | V-GO-RUN `Config\|Manifest` |
| H13a.3 | B | `api_telegram.go`, `api_telegram_test.go`, `api.go` | .1, .2 | M | V-GO-RUN `TelegramAPI` |
| H13a.4 | B | `telegram_webhook.go`, `telegram_webhook_test.go`, `api.go` | .3 | M | V-GO-RUN `TelegramWebhook` |
| H13a.5 | A | `telegram_notify.go`, `telegram_notify_test.go`, `websocket.go` | .1, .2 | M | V-GO-RUN `Forward\|Websocket\|Wire` |
| H13a.6 | B | `types.ts`, `client.ts`, `client_telegram.test.ts` | — | S | V-JEST `client_telegram` |
| H13a.7 | B | `components/telegram_dialog.tsx`, `components/telegram_dialog.test.tsx`, `components/inbox_main.tsx` | .6 | M | V-JEST `telegram_dialog\|inbox_main` + V-ICON |
| H13a.8 | A | `docs/codebase-map/workbench.md`, `workbench/README.md` | .4, .5, .7 | S | V-MAP-A |
| H13a.R | orch. | whole suites, push, draft PR | all | — | V-GO-API, V-WEB, V-ICON, V-IND, V-MAP-A |
| H13a.V100 | 1 agent | `verify/h13_*.check.mjs` | .R | M | `100x verify run` |

Waves: 1) A .1, B .6 · 2) A .2, B .7 · 3) A .5, B .3 · 4) A .8, B .4 · then one test writer per wave, .R, .V100. Dev A owns `plugin.go`, `websocket.go`, docs; Dev B owns `api.go`.

**Guard ACs (check, don't edit):** product count stays eleven; no new websocket handler; `danger_text_edge` stays 26/25; no `toLocale*String`; migration pins stay `[1..11]`; V-IND passes with no allowlist change; 48 100x rows stay green; run the whole workbench jest suite and `go test .` before pushing.

**Test-writer focus:** token never in errors, logs or responses; constant-time secret, disabled → 503 before the header is read; code replay/expiry; one chat ↔ one user; group chats ignored; body cap; 403 unlinks; snippet capped at 140 runes on a rune boundary and omitted when empty; async forwarding via `require.Eventually` against httptest; no fetch on mount.

**V100 rows:** `h13-tg-token-secret`, `h13-tg-token-redacted`, `h13-tg-webhook-constant-time`, `h13-webhooks-outside-api-v1`, `h13-tg-code-single-use`, `h13-tg-private-only`, `h13-tg-text-bounded` (forward text is only label + capped snippet + link).

## 6. H13b GitHub (draft; re-plan after the user's G1-G8 answers)
- Recommended: two-way on title, description, open/closed ↔ status category; one Tracker project ↔ one repo; team admin connects with a fine-grained PAT; no backfill; deletes not propagated; token AES-GCM encrypted under a generated setting key.
- Migration 000012 (`wb_github_repos`, `wb_github_issue_links`); webhook `/webhooks/github/{project_id}` with HMAC-SHA256 `X-Hub-Signature-256`; inbound never triggers an outbound push; inbound ignores events with `updated_at <= pushed_at`; outbound pushes a fresh snapshot after create/patch in `api_issues.go`.
- About 20 points across 4 devs (tasks H13b.1-.9 in the planner's draft).

## 7. ADR candidates
144 H13 split + calendar backlog · 145 integration secrets (secret setting, KV, no token in responses/logs, no `url.Error`) · 146 unauthenticated webhooks under `/webhooks/` on the root router · 147 webhook secret derived from the token; webhook mode needs https SiteURL · 148 forwarding via `publishToUser`; text = label + capped snippet + Inbox link (user's choice); private chats; one chat ↔ one user; 403 unlinks · 149 independence: third-party hosts not matched by the egress rule, no allowlist entry.

## 8. Risks
- Webhooks need a public https SiteURL (ports 443/80/88/8443); local preview can't receive them; CI uses httptest fakes only; live check is a manual admin step.
- Snippets from private channels leave the server to Telegram (user's choice, ADR-148); the README must say so.
- Async goroutines bounded by the 10 s timeout and `recoverHook`.
- Every cluster node calls `setWebhook` (idempotent). Telegram rate limit (~30 msg/s) not handled. Removing the token does not call `deleteWebhook`.
