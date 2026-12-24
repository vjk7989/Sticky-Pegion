// H19: A published survey cannot be edited: its routes are list, create, read, answer, results, close and delete, and the only update sets closed_at.
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\/.*$/gm, '');
const S = 'workbench/server';

const routes = code(nl(`${S}/api.go`)).split('\n').filter((l) => (/HandleFunc\("[^"]*survey/i).test(l)).map((l) => (/HandleFunc\("([^"]+)"/).exec(l)[1] + ' ' + [...l.matchAll(/http\.Method(\w+): sv\(p\.(\w+)\)/g)].map((m) => `${m[1]}=${m[2]}`).join(' ') + (/MethodP(ut|atch)/.test(l) ? ' EDIT' : ''));
const known = [
    '/teams/{team_id}/surveys Get=handleListSurveys Post=handleCreateSurvey',
    '/surveys/{survey_id} Get=handleGetSurvey Delete=handleDeleteSurvey',
    '/surveys/{survey_id}/answers Post=handleAnswerSurvey',
    '/surveys/{survey_id}/results Get=handleSurveyResults',
    '/surveys/{survey_id}/close Post=handleCloseSurvey',
];
expect(routes.join('\n') === known.join('\n'), `api.go: the survey routes are\n${routes.join('\n')}`);
const methods = [...((/type surveyStore interface \{([\s\S]*?)\n\}/).exec(code(nl(`${S}/api_surveys.go`))) || ['', ''])[1].matchAll(/^\t(\w+)\(/gm)].map((m) => m[1]).join(',');
expect(methods === 'ListSurveys,GetSurvey,CreateSurvey,AnswerSurvey,SurveyResults,CloseSurvey,DeleteSurvey', `surveyStore offers ${methods}`);
const all = walk(S, (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');
const updates = all.match(/UPDATE wb_surveys[^`]*/g) || [];
expect(updates.length === 1 && updates[0].startsWith('UPDATE wb_surveys SET closed_at = CASE WHEN closed_at = 0 THEN $2 ELSE closed_at END WHERE'), 'a stored survey is changed other than by closing it');
expect(!(/'(PUT|PATCH)'[^\n]*\/surveys/).test(nl('webapp/workbench/src/client.ts')), 'client.ts: sends an edit of a survey');
done('H19 survey no edit route');
