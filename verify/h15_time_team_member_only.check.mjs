// H15: every time endpoint checks team membership (issueAccess, projectAccess) before it reads or writes, and the routes use withTime.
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
const first = {
    handleGetIssueTime: 'issue, proj := p.issueAccess(w, r)\n\tif issue == nil {\n\t\treturn\n\t}',
    handleSetIssueEstimate: 'issue, _ := p.issueAccess(w, r)\n\tif issue == nil {\n\t\treturn\n\t}',
    handleCreateTimeReport: 'issue, proj := p.issueAccess(w, r)\n\tif issue == nil {\n\t\treturn\n\t}',
    handleProjectTime: 'proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])\n\tif proj == nil {\n\t\treturn\n\t}',
};
for (const [h, g] of Object.entries(first)) {
    const b = body(api, `func (p *Plugin) ${h}`);
    expect(b.includes(`{\n\t${g}`), `api_time.go: ${h} does not start with its team-access check`);
    expect(b.indexOf('p.time.') > b.indexOf('return'), `api_time.go: ${h} reaches the store before the access check`);
}
expect(body(api, 'func (p *Plugin) timeReportAccess').includes('p.projectAccess(w, r, rep.ProjectID)'), 'api_time.go: timeReportAccess skips projectAccess');
expect(body(api, 'func (p *Plugin) handleProjectTime').includes('ListProjectTime(r.Context(), proj.ID,'), 'api_time.go: the report is not scoped to the checked project');
const routes = nl('workbench/server/api.go');
for (const path of ['/issues/{issue_id}/time"', '/issues/{issue_id}/estimate"', '/time/{report_id}"', '/projects/{project_id}/time"']) {
    const l = routes.split('\n').find((x) => x.includes(`HandleFunc("${path}`)) || '';
    expect(l.includes('withTime') || l.includes('tm('), `api.go: route ${path} is not wrapped in withTime`);
}
done('H15 time endpoints are for team members only');
