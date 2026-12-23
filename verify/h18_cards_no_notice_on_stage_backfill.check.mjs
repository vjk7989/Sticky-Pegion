// H18: adding stages to a type moves its cards to the first stage without notices.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const body = (src, head) => {
    const i = src.indexOf(head);
    if (i < 0) {
        return '';
    }
    const j = src.indexOf('\n}\n', i);
    return src.slice(i, j < 0 ? src.length : j);
};
const code = (s) => s.replace(/\/\/.*$/gm, '');
// order: every part is present and each comes after the one before it.
const order = (s, ...parts) => {
    let at = -1;
    return parts.every((p) => {
        at = s.indexOf(p, at + 1);
        return at >= 0;
    });
};
const count = (s, re) => (s.match(re) || []).length;
const S = 'workbench/server';

const types = code(nl(`${S}/store/card_types.go`));
const put = body(types, 'func (s *Store) PutCardType(');
expect(put.includes('if len(t.Stages) == 0 && len(in.Stages) > 0 {') && put.includes('UPDATE wb_cards SET stage_id = $2 WHERE type_id = $1`, id, in.Stages[0].ID'), 'PutCardType: cards are not put in the first stage');
expect(!(/StageEntry|stageEntry|AddCardItems|wb_inbox/).test(types), 'card_types.go makes notices');
expect(!(/notifyCardStage|cardInbox/).test(body(code(nl(`${S}/api_cards.go`)), 'func (p *Plugin) handlePutCardType(')), 'handlePutCardType sends notices');
done('H18 no notice on stage backfill');
