// H13: the webhook acts only on messages from a private chat: the one call to tgHandleMessage is
// guarded by m.Chat.Type == "private", read from Telegram's chat.type field.
import {expect, done, read, walk, isTest} from './lib.mjs';

const src = read('workbench/server/telegram_webhook.go').replace(/\r\n/g, '\n');
expect((/\tChat struct \{\n\t\t\tID +int64 +`json:"id"`\n\t\t\tType string +`json:"type"`\n\t\t\} `json:"chat"`/).test(src),
    'tgUpdate does not read chat.type into Chat.Type');
const m = (/\nfunc \(p \*Plugin\) handleTelegramWebhook\([\s\S]*?\n\}/).exec(src);
expect(m, 'handleTelegramWebhook not found');
const b = m ? m[0] : '';
expect(b.includes('\tif m := up.Message; m != nil && m.Chat.Type == "private" {\n\t\tp.tgHandleMessage(st, m.Chat.ID, m.Text)\n\t}\n'),
    'the webhook does not call tgHandleMessage only inside if m != nil && m.Chat.Type == "private"');
expect(b.split('tgHandleMessage(').length === 2, 'the webhook calls tgHandleMessage more than once');
const files = walk('workbench/server', (p) => p.endsWith('.go') && !isTest(p));
let calls = 0;
for (const f of files) {
    const s = read(f);
    calls += [...s.matchAll(/p\.(tgHandleMessage|tgStart)\(/g)].length;
}
expect(calls === 2, `tgHandleMessage/tgStart are called ${calls} times in the server, want 2 (webhook, /start)`);
done('H13 Telegram webhook private chats only');
