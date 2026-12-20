// H13: a forwarded Telegram notice holds only the kind label, the snippet cut to 140 runes, and the
// Inbox link. No title, change list or actor field of the inbox item leaves the server.
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/telegram_notify.go').replace(/\r\n/g, '\n');
const cap = (/\nconst tgSnippetRunes = (\d+)\n/).exec(src);
expect(cap && Number(cap[1]) === 140, `tgSnippetRunes is ${cap ? cap[1] : 'missing'}, want 140`);
expect(src.split('tgSnippetRunes').length === 4, 'tgSnippetRunes is not used exactly in the cap test and the cut');

const kl = (/\nfunc tgKindLabel\(kind string\) string \{([\s\S]*?)\n\}/).exec(src);
expect(kl, 'tgKindLabel not found');
const rets = kl ? [...kl[1].matchAll(/return ([^\n]*)/g)].map((x) => x[1]) : [];
expect(rets.length >= 2, 'tgKindLabel has no returns');
for (const r of rets) {
    expect((/^"[a-z ]+"$/).test(r), `tgKindLabel returns ${r}, not a fixed label`);
}

const fw = (/\nfunc \(p \*Plugin\) forwardTelegram\(userID string, it \*store\.InboxItem\) \{([\s\S]*?)\n\}/).exec(src);
expect(fw, 'forwardTelegram not found');
const b = fw ? fw[1] : '';
const fields = new Set([...b.matchAll(/\bit\.(\w+)/g)].map((x) => x[1]));
for (const f of fields) {
    expect(['Kind', 'Snippet', 'TeamID'].includes(f), `forwardTelegram reads it.${f}`);
}
expect(b.includes('\tlines := []string{"New " + tgKindLabel(it.Kind) + " in Sticky Pigeon"}\n'), 'the first line is not the kind label line');
expect(b.includes('\tif sn := strings.TrimSpace(it.Snippet); sn != "" {\n\t\tif r := []rune(sn); len(r) > tgSnippetRunes {\n\t\t\tsn = string(r[:tgSnippetRunes]) + "…"\n\t\t}\n\t\tlines = append(lines, sn)\n\t}\n'),
    'the snippet is not cut to tgSnippetRunes runes before it is added');
const apps = [...b.matchAll(/lines = append\(lines, ([^)\n]*)\)/g)].map((x) => x[1]);
expect(apps.length === 2 && apps[0] === 'sn' && apps[1] === 'link', `lines gets ${apps.join(', ')}, want sn, link`);
expect(!(/lines\[|lines = \[\]|lines = lines/).test(b.replace('lines := []string{', '')), 'lines is changed other than by the two appends');
expect((/\t\tlink := siteURL\n/).test(b) && b.includes('link = siteURL + "/" + team.Name + "/inbox"'), 'the link is not siteURL or the team Inbox URL');
expect(!(/\blink \+?= /).test(b.replace('link = siteURL + "/" + team.Name + "/inbox"', '')), 'the link is built from something else');
const sends = [...b.matchAll(/sendMessage\(([^\n]*)\)\n/g)].map((x) => x[1]);
expect(sends.length === 1 && sends[0] === 'ctx, chat, strings.Join(lines, "\\n")', `forwardTelegram sends ${sends.join(' | ')}, want strings.Join(lines, "\\n")`);

const ws = read('workbench/server/websocket.go');
const calls = [...ws.matchAll(/p\.forwardTelegram\(([^)]*)\)/g)].map((x) => x[1]);
expect(calls.length === 1 && calls[0] === 'userID, it', `websocket.go calls forwardTelegram ${calls.length} times, want once with (userID, it)`);
done('H13 Telegram text bounded');
