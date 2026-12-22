// H15: PATCH and DELETE of a time entry go through timeReportAccess: valid id, load, project access, then owner or team admin, else 403.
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

const api = nl('workbench/server/api_time.go');
const a = body(api, 'func (p *Plugin) timeReportAccess');
const order = ['model.IsValidId(id)', 'p.time.GetTimeReport(', 'p.projectAccess(w, r, rep.ProjectID)', 'rep.UserID != me && !p.isTeamAdmin(me, proj.TeamID)'].map((s) => a.indexOf(s));
expect(order.every((i) => i >= 0) && order.every((v, i) => i === 0 || v > order[i - 1]), 'api_time.go: timeReportAccess checks are missing or out of order (id, load, project, owner-or-admin)');
expect((/rep\.UserID != me && !p\.isTeamAdmin\(me, proj\.TeamID\) \{\n\t\twriteError\(w, http\.StatusForbidden/).test(a), 'api_time.go: a non-owner non-admin does not get 403');
for (const h of ['handlePatchTimeReport', 'handleDeleteTimeReport']) {
    const b = body(api, `func (p *Plugin) ${h}`);
    expect(b.includes('rep := p.timeReportAccess(w, r)\n\tif rep == nil {\n\t\treturn\n\t}'), `api_time.go: ${h} does not start with timeReportAccess`);
    expect(b.indexOf('timeReportAccess') < b.indexOf('p.time.'), `api_time.go: ${h} touches the store before the access check`);
}
expect(body(api, 'func (p *Plugin) handleGetIssueTime').includes('CanEdit: admin || rep.UserID == me'), 'api_time.go: can_edit is not owner or admin');
done('H15 only the owner or a team admin edits or deletes an entry');
