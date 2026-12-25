// H20: Only a team admin turns a project's sprints on or off or changes their length; members see them only.
import {expect, done, goFn, goFiles, code, nl, order, count, uses, FORBID, W} from './lib.mjs';

const F = 'api_sprints.go';
expect(order(goFn(F, 'sprintAdmin'), 'proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])\n\tif proj == nil || !p.requireTeamAdmin(w, r, proj.TeamID) {\n\t\treturn nil\n', 'return proj'), 'sprintAdmin: does not require a team admin');
const req = goFiles().map(([, s]) => (/\nfunc \(p \*Plugin\) requireTeamAdmin\([\s\S]*?\n\}\n/).exec(s)).find(Boolean);
expect(req && order(req[0], '!p.isTeamAdmin(requestUser(r), ', FORBID.replace('return\n', 'return false\n'), 'return true'), 'requireTeamAdmin: lets others through');
expect(goFn('permissions.go', 'isTeamAdmin').includes('HasPermissionToTeam(userID, teamID, model.PermissionManageTeam)'), 'isTeamAdmin: not the right to manage the team');
for (const [h, call] of [['handleEnableSprints', 'EnableSprints'], ['handlePatchSprints', 'SetSprintLength'], ['handleDisableSprints', 'DisableSprints']]) {
    expect((/^\nfunc [^\n]+\{\n\tproj := p\.sprintAdmin\(w, r\)\n\tif proj == nil \{\n\t\treturn\n/).test(goFn(F, h)) && goFn(F, h).includes(`p.sprints.${call}(r.Context(), proj.ID,`), `${h}: does not start with the admin check`);
    expect(uses(goFiles(), new RegExp(`\\.${call}\\(`, 'g')) === F, `${call}: called outside ${h}`);
}
const web = code(nl(`${W}/components/sprint_dialog.tsx`));
const on = web.indexOf('{sprints && !settings && isTeamAdmin && (');
const off = web.indexOf('{settings && isTeamAdmin && (');
expect(on > 0 && off > on && count(web.slice(on), /<form\b/g) === count(web, /<form\b/g), 'sprint_dialog.tsx: a member is offered the settings');
done('H20 sprint admin only');
