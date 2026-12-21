// H14: the smoke test keeps its data-isolation proof: user B (a member of another team only) asks the bot, must get
// a reply, and that reply must carry neither the issue key nor its title; and user A's positive case stays.
import {expect, done, read} from './lib.mjs';

const src = read('e2e-tests/agents-smoke/smoke.mjs').replace(/\r\n/g, '\n');
expect(src.includes('const tokenB = await login(st.userB.username);'), 'smoke.mjs: user B does not log in');
expect(src.includes('const replyB = await askBot(tokenB, st.userB.id);'), 'smoke.mjs: user B does not ask the bot');
expect(src.includes("check('4 B: bot replied', replyB !== '',"), 'smoke.mjs: B must get a reply, or the no-data check passes on silence');
expect(src.includes("check('4 B: reply has neither issue key nor title', replyB !== '' && !replyB.includes(st.issueKey) && !replyB.includes(st.issueTitle));"),
    'smoke.mjs: the user-B no-issue-data check is gone or weakened');
expect(src.includes("check('3 A: bot reply contains the issue key', replyA.includes(st.issueKey)"), 'smoke.mjs: the user-A positive check is gone');
done('H14 the Agents smoke test checks user B sees no issue data');
