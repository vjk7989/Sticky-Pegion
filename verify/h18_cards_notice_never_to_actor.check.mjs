// H18: the person who made the change gets no notice.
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

const n = body(code(nl(`${S}/card_notify.go`)), 'func (p *Plugin) notifyCardStage(');
expect(order(n, 'actor := requestUser(r)', 'ids := slices.DeleteFunc(slices.Clone(entry.UserIDs), func(id string) bool { return id == actor })', 'len(ids) == 0 {\n\t\treturn', 'p.API.GetUsersByIds(ids)', 'for _, u := range users {', 'UserID: u.Id', 'p.cardInbox.AddCardItems('), 'notifyCardStage: the actor is not removed before the items are built');
expect(count(n, /entry\.UserIDs/g) === 1, 'notifyCardStage: the unfiltered people are used again');
done('H18 notice never to actor');
