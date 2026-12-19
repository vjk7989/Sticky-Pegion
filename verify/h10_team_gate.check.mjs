// H10: every vacancy and application handler checks team membership (teamAccess, directly or
// through vacancyAccess/applicationAccess) before any store call; no team-admin gate (ADR-126).
import {expect, done, read} from './lib.mjs';

const files = {
    'workbench/server/api_vacancies.go': ['vacancyAccess', 'GetVacancy', 'vacancy_id', 'vacancies'],
    'workbench/server/api_applications.go': ['applicationAccess', 'GetApplication', 'application_id', 'applications'],
};
let n = 0;
for (const [f, [helperName, getter, idVar, field]] of Object.entries(files)) {
    const src = read(f);
    expect(!(/\bisTeamAdmin\(/).test(src), `${f}: calls isTeamAdmin; any team member may write (ADR-126)`);
    const gate = new RegExp(`\\bp\\.(teamAccess|${helperName})\\(`);
    const storeCall = new RegExp(`\\bp\\.${field}\\.\\w+\\(`);
    const parts = src.split(/^func /m).slice(1);
    for (const part of parts) {
        const m = (/^\(p \*Plugin\) (handle\w+)\(/).exec(part);
        if (!m) {
            continue;
        }
        n++;
        const g = part.search(gate);
        const s = part.search(storeCall);
        expect(g >= 0, `${f}: ${m[1]} has no team-membership check`);
        expect(s < 0 || (g >= 0 && g < s), `${f}: ${m[1]} touches the store before its team check`);
        if (part.includes(`mux.Vars(r)["${idVar}"]`)) {
            expect(new RegExp(`\\bp\\.${helperName}\\(w, r, id\\)`).test(part), `${f}: ${m[1]} does not go through ${helperName}`);
        }
    }
    const helper = parts.find((x) => x.startsWith(`(p *Plugin) ${helperName}(`));
    const ok = helper && new RegExp(`p\\.${field}\\.${getter}\\([\\s\\S]*\\bp\\.teamAccess\\(w, r, \\w\\.TeamID\\)`).test(helper);
    expect(ok, `${helperName} does not call teamAccess on the loaded row's team`);
}
expect(n >= 8, `found ${n} H10 handlers, expected at least 8`);
done('H10 recruiting team gate');
