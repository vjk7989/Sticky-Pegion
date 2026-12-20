// H13: a Telegram link code is a fresh id stored for 600 seconds, and /start redeems it once: it is
// consumed with KVCompareAndDelete and the chat is linked only when that delete succeeded.
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const api = nl('workbench/server/api_telegram.go');
const link = (/\nfunc \(p \*Plugin\) handleTelegramLink\([\s\S]*?\n\}/).exec(api);
expect(link, 'handleTelegramLink not found');
const lb = link ? link[0] : '';
expect(lb.includes('\tcode := model.NewId()\n'), 'handleTelegramLink does not make the code with model.NewId()');
const set = (/p\.API\.KVSetWithExpiry\(tgCodeKey\(code\), \[\]byte\(requestUser\(r\)\), (\d+)\)/).exec(lb);
expect(set, 'handleTelegramLink does not store the code with KVSetWithExpiry(tgCodeKey(code), user, n)');
expect(set && Number(set[1]) === 600, `the link code expiry is ${set ? set[1] : 'missing'}, want 600`);

const wh = nl('workbench/server/telegram_webhook.go');
const st = (/\nfunc \(p \*Plugin\) tgStart\([\s\S]*?\n\}/).exec(wh);
expect(st, 'tgStart not found');
const sb = st ? st[0] : '';
const get = sb.indexOf('val, appErr := p.API.KVGet(tgCodeKey(code))');
const cad = sb.search(/\tok, appErr := p\.API\.KVCompareAndDelete\(tgCodeKey\(code\), val\)\n\tif appErr != nil \|\| !ok \{\n\t\treturn tgExpiredReply\n\t\}/);
const lk = sb.indexOf('p.tgLink(string(val), chatID)');
expect(get >= 0, 'tgStart does not read the code');
expect(cad >= 0, 'tgStart does not consume the code with KVCompareAndDelete and stop when it fails');
expect(lk > cad && cad > get, 'tgStart links the chat before consuming the code');
expect(sb.split('p.tgLink(').length === 2, 'tgStart links more than once');
expect((/if code == "" \{\n\t\treturn tgExpiredReply/).test(sb), 'tgStart does not refuse an empty code');

const files = walk('workbench/server', (p) => p.endsWith('.go') && !isTest(p));
for (const f of files) {
    const s = read(f);
    const n = f.replace(/\\/g, '/');
    expect(!(/KV(Set|SetWithOptions|Delete|SetWithExpiry)\(tgCodeKey/).test(s) || (n.endsWith('api_telegram.go') && s.split('tgCodeKey(').length === 2),
        `${n}: writes or deletes a link code outside handleTelegramLink`);
}
done('H13 Telegram link code single use');
