// H8: department create/patch/delete need a team admin; a non-admin edits only their own
// profile and cannot change department, manager or start date.
import {expect, done, read} from './lib.mjs';

const perm = read('workbench/server/permissions.go');
expect((/func \(p \*Plugin\) isTeamAdmin\(userID, teamID string\) bool \{\s*return p\.API\.HasPermissionToTeam\(userID, teamID, model\.PermissionManageTeam\)/).test(perm),
    'isTeamAdmin does not check PermissionManageTeam');

const dept = read('workbench/server/api_departments.go').split(/^func /m);
const fn = (parts, name) => parts.find((x) => x.startsWith(`(p *Plugin) ${name}(`)) || '';
expect((/if !p\.isTeamAdmin\(requestUser\(r\), teamID\) \{\s*writeError\(w, http\.StatusForbidden/).test(fn(dept, 'requireTeamAdmin')),
    'requireTeamAdmin does not write 403 for non-admins');
expect((/!p\.teamAccess\(w, r, teamID\) \|\| !p\.requireTeamAdmin\(w, r, teamID\)/).test(fn(dept, 'handleCreateDepartment')), 'handleCreateDepartment has no admin check');
for (const h of ['handlePatchDepartment', 'handleDeleteDepartment']) {
    expect((/d == nil \|\| !p\.requireTeamAdmin\(w, r, d\.TeamID\)/).test(fn(dept, h)), `${h} has no admin check`);
}

const put = fn(read('workbench/server/api_people.go').split(/^func /m), 'handlePutPerson');
expect((/admin := p\.isTeamAdmin\(me, teamID\)\s*if me != target && !admin \{\s*writeError\(w, http\.StatusForbidden/).test(put),
    'handlePutPerson lets a non-admin edit another person');
expect((/if !admin \{[\s\S]*body\.DepartmentID != cur\.DepartmentID \|\| body\.ManagerID != cur\.ManagerID \|\| body\.StartDate != cur\.StartDate \{\s*writeError\(w, http\.StatusForbidden/).test(put),
    'handlePutPerson lets a non-admin change department, manager or start date');
done('H8 admin-only paths');
