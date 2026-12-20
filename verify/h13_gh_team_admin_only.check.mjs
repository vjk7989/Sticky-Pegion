// H13b: only a team admin connects or disconnects a project's GitHub repo. PUT (connect) and DELETE
// (disconnect) first run ghAdminAccess, which answers 403 unless isTeamAdmin (PermissionManageTeam on
// the project's team), before any body decode, GitHub client call, seal or store read/write. GET
// (status) writes nothing and calls no GitHub client.
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const fn = (src, name) => {
    const m = new RegExp(`\\nfunc (?:\\([a-z] \\*?[A-Za-z]+\\) )?${name}\\([\\s\\S]*?\\n\\}`).exec(src);
    return m ? m[0] : '';
};
const api = nl('workbench/server/api_github.go');
const acc = fn(api, 'ghAdminAccess');
expect(acc, 'ghAdminAccess not found');
const pa = acc.indexOf('proj := p.projectAccess(w, r, id)\n\tif proj == nil {\n\t\treturn ""\n\t}');
const adm = acc.indexOf('\tif !p.isTeamAdmin(requestUser(r), proj.TeamID) {\n\t\twriteError(w, http.StatusForbidden, "forbidden")\n\t\treturn ""\n\t}');
const ret = acc.lastIndexOf('\treturn id\n}');
expect(pa >= 0, 'ghAdminAccess does not resolve the project with projectAccess and stop on nil');
expect(adm >= 0, 'ghAdminAccess does not answer 403 when the user is not a team admin');
expect(pa >= 0 && adm > pa && ret > adm, 'ghAdminAccess checks out of order');
expect(acc.split('return id').length === 2 && acc.split('isTeamAdmin(').length === 2, 'ghAdminAccess has another way to return the id');

const first = '\tid := p.ghAdminAccess(w, r)\n\tif id == "" {\n\t\treturn\n\t}\n';
const work = /p\.github\.|newGHClient|\bc\.|p\.ghSeal|p\.ghOpen|decodeBody|p\.ghLock|rand\.Read/;
for (const h of ['handleGithubConnect', 'handleGithubDisconnect']) {
    const b = fn(api, h);
    expect(b, `${h} not found`);
    const i = b.indexOf(first);
    expect(i >= 0, `${h} does not start with ghAdminAccess and return on ""`);
    const head = b.slice(0, i < 0 ? b.length : i);
    expect(!work.test(head), `${h} does GitHub or store work before ghAdminAccess`);
    expect(b.split('ghAdminAccess(').length === 2, `${h} calls ghAdminAccess more than once`);
}
const perm = nl('workbench/server/permissions.go');
expect(fn(perm, 'isTeamAdmin').includes('\treturn p.API.HasPermissionToTeam(userID, teamID, model.PermissionManageTeam)\n}'),
    'permissions.go: isTeamAdmin is not PermissionManageTeam on the team');
const st = fn(api, 'handleGithubStatus');
expect(st && !(/CreateGithubRepo|DeleteGithubRepo|SetGithubRepoError|newGHClient|p\.ghSeal|p\.ghOpen/).test(st), 'handleGithubStatus writes or calls GitHub');
// Only the two admin handlers (and the outbound sync's error flag) write a repo row or connect a client.
for (const f of walk('workbench/server', (p) => p.endsWith('.go') && !isTest(p))) {
    const s = nl(f);
    const name = f.replace(/\\/g, '/').split('/').pop();
    for (const w of ['CreateGithubRepo(', 'DeleteGithubRepo(', 'createHook(', 'deleteHook(']) {
        const n = s.split(`.${w}`).length - 1;
        const want = name === 'api_github.go' ? {'CreateGithubRepo(': 1, 'DeleteGithubRepo(': 1, 'createHook(': 1, 'deleteHook(': 2}[w] : 0;
        expect(n === want, `${name}: calls ${w} ${n} times, want ${want}`);
    }
}
const routes = nl('workbench/server/api.go');
expect(routes.includes('http.MethodPut: p.handleGithubConnect, http.MethodDelete: p.handleGithubDisconnect}'), 'api.go: PUT/DELETE are not connect/disconnect');
done('H13b GitHub connect and disconnect are team-admin only');
