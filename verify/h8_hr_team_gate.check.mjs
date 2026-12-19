// H8: every Departments/People/Contacts/Time off handler checks team membership
// (teamAccess, directly or through departmentAccess/contactAccess/timeOffAccess) before any store call.
import {expect, done, read} from './lib.mjs';

const files = {
    'workbench/server/api_departments.go': ['departmentAccess', 'GetDepartment'],
    'workbench/server/api_people.go': [null, null],
    'workbench/server/api_contacts.go': ['contactAccess', 'GetContact'],
    'workbench/server/api_time_off.go': ['timeOffAccess', 'GetTimeOff'],
};
const gate = /\bp\.(teamAccess|departmentAccess|contactAccess|timeOffAccess)\(/;
const storeCall = /\bp\.(departments|people|contacts|timeOff)\.\w+\(/;
let n = 0;
for (const [f, [helperName, getter]] of Object.entries(files)) {
    const parts = read(f).split(/^func /m).slice(1);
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
    }
    if (helperName) {
        const helper = parts.find((x) => x.startsWith(`(p *Plugin) ${helperName}(`));
        const ok = helper && new RegExp(`p\\.\\w+\\.${getter}\\([\\s\\S]*\\bp\\.teamAccess\\(w, r, \\w\\.TeamID\\)`).test(helper);
        expect(ok, `${helperName} does not call teamAccess on the loaded row's team`);
    }
}
expect(n >= 14, `found ${n} H8 handlers, expected at least 14`);
done('H8 HR team gate');
