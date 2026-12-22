// H15: only a team admin logs time for another person; the target must be a team member; created_by is the caller; user_id is not patchable.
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
const c = body(api, 'func (p *Plugin) handleCreateTimeReport');
const g = 'if body.UserID != me && !p.isTeamAdmin(me, proj.TeamID) {\n\t\twriteError(w, http.StatusForbidden, "forbidden")\n\t\treturn\n\t}';
const gi = c.indexOf(g);
expect(gi >= 0, 'api_time.go: create has no 403 guard for a non-admin logging for another user');
expect(c.includes('if body.UserID == "" {\n\t\tbody.UserID = me\n\t}'), 'api_time.go: an empty user_id does not default to the caller');
const rt = c.indexOf('p.requireTeamUser(w, proj.TeamID, body.UserID, "user")');
expect(rt > gi && gi >= 0, 'api_time.go: requireTeamUser does not run after the admin guard');
expect(c.indexOf('p.time.CreateTimeReport') > rt && rt > 0, 'api_time.go: the entry is created before the target-member check');
expect(c.includes('CreatedBy: me}'), 'api_time.go: created_by is not the caller');
expect(!(/UserID/).test(body(api, 'func (p *Plugin) handlePatchTimeReport').replace(/rep\.UserID/g, '')), 'api_time.go: the patch body takes a user id');
expect(!(/UserID|CreatedBy/).test(body(nl('workbench/server/store/time.go'), 'type TimeReportPatch')), 'store/time.go: TimeReportPatch can change the user');
expect(body(api, 'func (p *Plugin) handleGetIssueTime').includes('"can_log_for_others": admin'), 'api_time.go: can_log_for_others is not the admin flag');
done('H15 only a team admin logs time for others');
