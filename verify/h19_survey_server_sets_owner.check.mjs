// H19: A survey's team, author and ids and the answering user come from the server, never from the request body.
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
// order: every part is present and each comes after the one before it.
const order = (s, ...parts) => {
    let at = -1;
    return parts.every((p) => {
        at = s.indexOf(p, at + 1);
        return at >= 0;
    });
};
// fields lists the json names of a struct.
const fields = (src, name) => [...((new RegExp(`type ${name} struct \\{([^}]*)\\}`).exec(src) || [])[1] || '').matchAll(/json:"([^",]+)/g)].map((m) => m[1]).join(',');
const S = 'workbench/server';

const api = code(nl(`${S}/api_surveys.go`));
expect(order(body(api, 'func (p *Plugin) handleCreateSurvey('), 'teamID := mux.Vars(r)["team_id"]', 'if !p.teamAccess(w, r, teamID)', 'v := &store.Survey{TeamID: teamID, CreatedBy: requestUser(r), Title: body.Title, Anonymous: body.Anonymous, Questions: body.Questions}', 'p.surveys.CreateSurvey(r.Context(), v)'), 'handleCreateSurvey: the team or the author is not the server\'s');
expect(!(/\bv\.\w+ = /).test(api), 'api_surveys.go: a survey field is set after it was built');
expect(body(api, 'func (p *Plugin) handleAnswerSurvey(').includes('p.surveys.AnswerSurvey(r.Context(), v.ID, requestUser(r), body.Answers)'), 'handleAnswerSurvey: the answering user is not the caller');
expect(fields(api, 'surveyBody') === 'title,anonymous,questions' && fields(api, 'surveyAnswerBody') === 'answers', 'a body names an id, a team or a user');
expect(body(code(nl(`${S}/api_projects.go`)), 'func requestUser(').includes('return strings.TrimSpace(r.Header.Get("Mattermost-User-ID"))'), 'requestUser: not the host\'s user header');
const st = code(nl(`${S}/store/surveys.go`));
expect(order(body(st, 'func (s *Store) CreateSurvey('), 'if v.ID != "" {\n\t\treturn invalid("id"', 'normalizeSurvey(v)', 'v.ID, v.CreateAt = model.NewId(), model.GetMillis()', 'v.ClosedAt, v.AnswerCount, v.Answered = 0, 0, false', 'INSERT INTO wb_surveys '), 'CreateSurvey: takes the id, time or state of the caller');
expect(order(body(st, 'func normalizeSurvey('), 'none := map[string]bool{}', 'cardID("questions", &q.ID, none); err != nil {\n\t\t\treturn err', 'cardID("options", &o.ID, none); err != nil {\n\t\t\t\treturn err'), 'normalizeSurvey: a question or option id from the caller is taken');
expect(!(/none\[/).test(st), 'normalizeSurvey: none is filled, so a sent id could match');
expect(order(body(code(nl(`${S}/store/card_types.go`)), 'func cardID['), 'if *id == "" {\n\t\t*id = model.NewId()', 'if !ok {\n\t\treturn old, invalid(field'), 'cardID: an unknown id is not refused');
done('H19 survey server sets owner');
