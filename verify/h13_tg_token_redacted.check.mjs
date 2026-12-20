// H13: the bot token is part of every Bot API URL, so tgClient errors are fixed text: they never wrap
// the transport error (a *url.Error that prints the URL), the token or Telegram's description. No
// log call in the Telegram code passes the token.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const tg = nl('workbench/server/telegram.go');
const call = (/\nfunc \(c \*tgClient\) call\([\s\S]*?\n\}/).exec(tg);
expect(call, 'telegram.go: tgClient.call not found');
const body = call ? call[0] : '';
expect(body.includes('c.base+"/bot"+c.token+"/"+method'), 'telegram.go: call does not build the token URL as expected');
const rets = [...body.matchAll(/^\t+return ([^\n]*)$/gm)].map((m) => m[1]);
expect(rets.length >= 7, `telegram.go: call has ${rets.length} returns, want at least 7`);
const okRet = /^(0|code), (nil|fmt\.Errorf\("telegram %s: [a-z ]+", method\)|fmt\.Errorf\("telegram %s: status %d", method, code\))$/;
for (const r of rets) {
    expect(okRet.test(r), `telegram.go: call returns "${r}", not a fixed-text error`);
}
expect(!(/%w|errors\.(Join|Unwrap)/).test(body), 'telegram.go: call wraps an error');
expect(!(/Description[^`\n]*[,)]/).test(body.replace(/Description\s+string\s+`json:"description"`/, '')),
    'telegram.go: call uses Telegram\'s description text');
for (const fn of ['getMe', 'setWebhook', 'sendMessage']) {
    const m = new RegExp(`\\nfunc \\(c \\*tgClient\\) ${fn}\\([\\s\\S]*?\\n\\}`).exec(tg);
    expect(m, `telegram.go: ${fn} not found`);
    if (m) {
        expect(!(/fmt\.|errors\.|c\.token/).test(m[0]), `telegram.go: ${fn} builds its own error or reads the token`);
    }
}
const files = ['telegram.go', 'telegram_webhook.go', 'telegram_notify.go', 'api_telegram.go', 'configuration.go'];
let logs = 0;
for (const f of files) {
    const s = nl(`workbench/server/${f}`);
    for (const m of s.matchAll(/\bp\.API\.Log\w+\(("[^"]*")([^\n]*)\)\n/g)) {
        logs++;
        expect(!(/token|Token|Description|siteURL|\burl\b/).test(m[2]), `${f}: log call passes ${m[2].trim()}`);
        expect((/^(, "\w+", \w+\.Error\(\))*$/).test(m[2]), `${f}: log call passes something other than error text: ${m[2].trim()}`);
    }
    expect(!(/fmt\.Print|log\.Print|println\(/).test(s), `${f}: prints outside the plugin logger`);
}
expect(logs >= 8, `only ${logs} Telegram log calls seen, want at least 8`);
done('H13 Telegram token never in errors or logs');
