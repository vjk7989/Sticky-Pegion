// H17: retiring is for team admins.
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

const h = body(code(nl('workbench/server/api_doc_control.go')), 'func (p *Plugin) handleCloseDocRelease(');
expect(order(h, 'userID, status := requestUser(r), d.Release.Status', 'switch status {', 'case "review":\n\t\tif userID != d.Release.SubmittedBy && !p.isTeamAdmin(userID, d.Release.TeamID) {\n\t\t\twriteError(w, http.StatusForbidden, "forbidden")\n\t\t\treturn', 'case "effective":\n\t\tif !p.isTeamAdmin(userID, d.Release.TeamID) {\n\t\t\twriteError(w, http.StatusForbidden, "forbidden")\n\t\t\treturn', 'default:\n\t\twriteError(w, http.StatusConflict,', 'return\n', 'p.docControl.CloseDocRelease(r.Context(), d.Release.ID, userID, status)'), 'the close rights are not checked before the close');
const close = body(code(nl('workbench/server/store/doc_control.go')), 'func (s *Store) CloseDocRelease(');
expect(order(close, 'lockDocRelease(', 'if r.Status != expected || closed == "" {\n\t\treturn nil', 'UPDATE wb_doc_releases'), 'the store does not compare the status the rights were checked against');
expect(body(code(nl('workbench/server/permissions.go')), 'func (p *Plugin) isTeamAdmin(').includes('model.PermissionManageTeam'), 'isTeamAdmin does not ask for manage team');
expect(nl('webapp/workbench/src/components/doc_control.tsx').includes("{shown.status === 'effective' && data.can_admin && retireFor !== shown.id && button('Retire',"), 'Retire is offered to non-admins');
done('H17 retire admin only');
