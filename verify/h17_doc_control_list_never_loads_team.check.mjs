// H17: the list and detail routes never load the team.
import {expect, done, read, walk, isTest} from './lib.mjs';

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
const gosrc = () => walk('workbench/server', (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');

const all = gosrc();
const api = code(nl('workbench/server/api_doc_control.go'));
for (const h of ['handleListDocReleases', 'handleSubmitDocRelease', 'handleGetDocRelease', 'releaseAccess', 'addUsernames']) {
    const b = body(api, `func (p *Plugin) ${h}(`);
    expect(b !== '' && !(/eachTeamMemberPage|GetUsersInTeam|GetTeamMembers|GetUsers\(|notifyTeamToRead|notifySurvey/).test(b), `${h} loads the team`);
}
expect((api.match(/GetUsersInTeam\(/g) || []).length === 1, 'the team is paged outside eachTeamMemberPage');
expect((all.match(/p\.eachTeamMemberPage\(/g) || []).length === 3, 'eachTeamMemberPage has another caller');
expect(body(api, 'func (p *Plugin) handleListDocReaders(').includes('p.eachTeamMemberPage(') && body(code(nl('workbench/server/docs_notify.go')), 'func (p *Plugin) notifyTeamToRead(').includes('p.eachTeamMemberPage(') && body(code(nl('workbench/server/survey_notify.go')), 'func (p *Plugin) notifySurvey(').includes('p.eachTeamMemberPage('), 'the three callers are not the readers route, the team notice and the survey notice (H19)');
const bar = nl('webapp/workbench/src/components/doc_control.tsx');
expect(bar.includes("const readersId = open && readersFor === shownId ? shownId : '';"), 'readers are fetched without the toggle');
expect((bar.match(/getDocReaders\(/g) || []).length === 1 && order(bar, 'if (readersId) {', 'getDocReaders(readersId)'), 'getDocReaders is called elsewhere');
done('H17 list never loads team');
