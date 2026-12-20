// H13: the Telegram webhook first refuses when the bot is off, then compares the secret header with
// subtle.ConstantTimeCompare and returns 401 on a mismatch, before it reads the body or touches KV.
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/telegram_webhook.go').replace(/\r\n/g, '\n');
const m = (/\nfunc \(p \*Plugin\) handleTelegramWebhook\([\s\S]*?\n\}/).exec(src);
expect(m, 'handleTelegramWebhook not found');
const b = m ? m[0] : '';
const off = b.search(/\tst := p\.tg\.Load\(\)\n\tif st == nil \{\n\t\twriteError\(w, http\.StatusServiceUnavailable, [^\n]*\n\t\treturn\n\t\}/);
const hdr = b.indexOf('got := r.Header.Get("X-Telegram-Bot-Api-Secret-Token")');
const cmp = b.search(/\tif subtle\.ConstantTimeCompare\(\[\]byte\(got\), \[\]byte\(webhookSecret\(st\.client\.token\)\)\) != 1 \{\n\t\twriteError\(w, http\.StatusUnauthorized, "unauthorized"\)\n\t\treturn\n\t\}/);
expect(off >= 0, 'the webhook has no disabled check that returns 503');
expect(hdr >= 0, 'the webhook does not read the X-Telegram-Bot-Api-Secret-Token header');
expect(cmp >= 0, 'the webhook does not compare the secret with ConstantTimeCompare(...) != 1 and return 401');
expect(off >= 0 && hdr > off && cmp > hdr, 'the disabled check, header read and compare are out of order');
const after = (re) => {
    const i = b.search(re);
    return i < 0 || i > cmp;
};
expect(after(/r\.Body|io\.Read|ParseForm|FormValue/), 'the webhook reads the body before the secret compare');
expect(after(/p\.API\.KV|p\.tgHandleMessage|p\.tgStart|p\.tgLink|p\.tgUnlink/), 'the webhook reaches KV before the secret compare');
expect(cmp < 0 || after(/up\.Message/), 'the webhook acts on the update before the secret compare');
expect(!(/\bgot\s*[!=]=|==\s*got\b|hmac\.Equal|strings\.EqualFold\(got/).test(b), 'the webhook compares the secret another way');
expect(b.split('ConstantTimeCompare(').length === 2, 'the webhook compares the secret more than once');
const tg = read('workbench/server/telegram.go').replace(/\r\n/g, '\n');
expect((/func webhookSecret\(token string\) string \{\n\tm := hmac\.New\(sha256\.New, \[\]byte\(token\)\)/).test(tg),
    'telegram.go: webhookSecret is not an HMAC-SHA256 keyed by the token');
done('H13 Telegram webhook constant-time secret');
