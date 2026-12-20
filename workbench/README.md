# Sticky Pigeon Workbench plugin

Server (Go) and webapp (React) halves of `com.stickypigeon.workbench`.

## Test

    cd workbench/server && go test ./...
    cd webapp/workbench && npx jest && npx tsc --noEmit
    cd webapp && npm run check -w workbench

## Build

    bash workbench/build.sh

Writes `workbench/dist/com.stickypigeon.workbench-<version>.tar.gz` (version from `plugin.json`).

## Deploy

The server needs `PluginSettings.Enable=true` and `PluginSettings.EnableUploads=true`.
The Tracker rail entry also needs the `ProductRail` feature flag.

    MM_ADMIN_TOKEN=... bash workbench/deploy.sh
    # or
    MM_ADMIN_USER=admin MM_ADMIN_PASSWORD=... bash workbench/deploy.sh

`MM_URL` defaults to `http://localhost:8065`.

## Telegram notifications

Optional. Each inbox item can also be sent to the user's own Telegram chat.

Admin setup:

1. Create a bot with @BotFather and copy its token.
2. Paste it in System Console > Plugins > Workbench > Telegram bot token (stored as a secret).
3. The Site URL must be a public https URL that Telegram can reach on port 443, 80, 88 or 8443 (Telegram's webhook rule). Otherwise Telegram stays off.

Each user connects their own chat from Inbox > Telegram > Connect, then Start in Telegram. Sending /stop in Telegram disconnects.

What leaves the server, to Telegram: the notification kind, up to 140 characters of the message text (which can come from private channels), and a link to the Inbox. Nothing else from the item is sent.

## GitHub issue sync

Optional. A Tracker project can sync its issues with one GitHub repository.

Setup (team admin only): open the project in Tracker, click GitHub, enter `owner/name` and a fine-grained personal access token with Issues and Webhooks read and write on that one repository, then Connect. The Site URL must be an https URL that GitHub can reach.

What syncs: title, description and open or closed. A closed issue marked not planned maps to Canceled, and reopening maps to Todo. Existing GitHub issues are not imported. An issue links when it is created or edited after connecting. Reconnecting can create duplicates of issues that were linked before. Deleting or transferring an issue on either side only unlinks it.

The token is encrypted at rest and never shown again. If a sync fails, the dialog shows one of three states:

- GitHub rejected the token: disconnect and connect again with a new token.
- The token lacks Issues or Webhooks permission: create a token with both on this repository and reconnect.
- The repository is gone or the token lost access: restore access, or disconnect.

Disconnect removes the GitHub webhook.

What leaves the server, to GitHub: issue titles and descriptions, including those of private projects.
