package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// People besides those of surveyPlugin: u3 is a team admin, gone has left.
const (
	svEdgeAuthor   = "authorauthorauthorauthorau"
	svEdgeMember   = "membermembermembermemberme"
	svEdgeRoot     = "rootrootrootrootrootrootro" // system admin
	svEdgeStranger = "strangerstrangerstrangerst"

	svEdgeSecret    = `pq: secret relation at C:\data\pg`
	svEdgeForbidden = `{"error":"forbidden"}`
	svEdgeInvalid   = `{"error":"invalid JSON body"}`
	svEdgeInternal  = `{"error":"internal error"}`
	svEdgeTitle     = "Is your manager fair?"
	svEdgeAnswer    = "He shouts at us"
	svEdgeCreate    = `{"title":"` + svEdgeTitle + `","anonymous":true,"questions":[{"text":"Why?","kind":"text"}]}`
	svEdgeAnswers   = `{"answers":{"q1":["` + svEdgeAnswer + `"]}}`
)

// svEdgeStore adds per-call failures and a call list to fakeSurveys, and fills
// in a created or closed survey as the real store does. Only handlers use it,
// never a background send, so it has no lock.
type svEdgeStore struct {
	*fakeSurveys
	errs     map[string]error // by call; "reget" is the read after closing
	list     []*store.Survey
	results  *store.SurveyResults
	none     bool // GetSurvey returns neither a survey nor an error
	calls    []string
	got      store.Survey // as CreateSurvey received it
	inCreate func()
	closing  bool
	clock    int64
}

func (f *svEdgeStore) note(op string, args ...string) error {
	f.calls = append(f.calls, strings.Join(append([]string{op}, args...), " "))
	return f.errs[op]
}

// wrote is every call but the reads that decide access.
func (f *svEdgeStore) wrote() []string {
	return slices.DeleteFunc(slices.Clone(f.calls), func(c string) bool { return strings.HasPrefix(c, "get ") })
}

func (f *svEdgeStore) ListSurveys(_ context.Context, team, user string) ([]*store.Survey, error) {
	return f.list, f.note("list", team, user)
}

func (f *svEdgeStore) GetSurvey(ctx context.Context, id, user string) (*store.Survey, error) {
	op := "get"
	if f.closing {
		op, f.closing = "reget", false
	}
	if err := f.note(op, id, user); err != nil {
		return nil, err
	}
	if f.none {
		return nil, nil
	}
	return f.fakeSurveys.GetSurvey(ctx, id, user)
}

func (f *svEdgeStore) CreateSurvey(ctx context.Context, v *store.Survey) error {
	f.got = *v
	f.got.Questions = slices.Clone(v.Questions)
	if f.inCreate != nil {
		f.inCreate()
	}
	if err := f.note("create", v.TeamID, v.CreatedBy); err != nil {
		return err
	}
	v.ID, v.CreateAt, v.Title = surveyID, 7, strings.TrimSpace(v.Title)
	for i := range v.Questions {
		q := &v.Questions[i]
		q.ID = fmt.Sprintf("q%d", i)
		if q.Options == nil {
			q.Options = []store.SurveyOption{}
		}
	}
	return f.fakeSurveys.CreateSurvey(ctx, v)
}

func (f *svEdgeStore) AnswerSurvey(ctx context.Context, id, user string, answers map[string][]string) error {
	if err := f.note("answer", id, user); err != nil {
		return err
	}
	return f.fakeSurveys.AnswerSurvey(ctx, id, user, answers)
}

func (f *svEdgeStore) SurveyResults(_ context.Context, id string) (*store.SurveyResults, error) {
	if err := f.note("results", id); err != nil {
		return nil, err
	}
	return f.results, nil
}

func (f *svEdgeStore) CloseSurvey(_ context.Context, id string) error {
	if err := f.note("close", id); err != nil {
		return err
	}
	f.closing = true
	f.clock++
	if f.survey.ClosedAt == 0 {
		f.survey.ClosedAt = f.clock
	}
	return nil
}

func (f *svEdgeStore) DeleteSurvey(_ context.Context, id string) error {
	if err := f.note("delete", id); err != nil {
		return err
	}
	f.survey.ID = ""
	return nil
}

type svEdgeEnv struct {
	p    *Plugin
	api  *plugintest.API
	st   *svEdgeStore
	logs func() []string // every LogError; another log level is not mocked and panics
}

// svEdgeSetup has a survey by svEdgeAuthor. Nothing listens for notices.
func svEdgeSetup(t *testing.T) *svEdgeEnv {
	t.Helper()
	p, fs := surveyPlugin(t)
	api := p.API.(*plugintest.API)
	fs.survey = store.Survey{ID: surveyID, TeamID: teamID, CreatedBy: svEdgeAuthor, Title: svEdgeTitle, CreateAt: 7,
		Questions: []store.SurveyQuestion{{ID: "q1", Text: "Why?", Kind: "text", Options: []store.SurveyOption{}}}}
	st := &svEdgeStore{fakeSurveys: fs, errs: map[string]error{}, results: &store.SurveyResults{Questions: []store.SurveyResultQuestion{}}}
	p.surveys = st
	for user, rights := range map[string][2]bool{svEdgeAuthor: {true, false}, svEdgeMember: {true, false}, svEdgeRoot: {true, true}} {
		api.On("HasPermissionToTeam", user, teamID, model.PermissionViewTeam).Return(rights[0]).Maybe()
		api.On("HasPermissionToTeam", user, teamID, model.PermissionManageTeam).Return(rights[1]).Maybe()
	}
	// No admin right is mocked for a stranger: asking for one panics.
	api.On("HasPermissionToTeam", svEdgeStranger, teamID, model.PermissionViewTeam).Return(false).Maybe()
	return &svEdgeEnv{p: p, api: api, st: st, logs: tgeLogs(api)}
}

type svEdgeRoute struct {
	name, method, path string
	user, body         string // someone allowed, and a good body
	want               int
	call               string // the store call after access was decided
}

func svEdgeRoutes() []svEdgeRoute {
	return []svEdgeRoute{
		{"list", "GET", surveysPath, svEdgeMember, "", 200, "list " + teamID + " " + svEdgeMember},
		{"create", "POST", surveysPath, svEdgeMember, svEdgeCreate, 201, "create " + teamID + " " + svEdgeMember},
		{"get", "GET", surveyPath, svEdgeMember, "", 200, ""},
		{"answer", "POST", surveyPath + "/answers", svEdgeMember, svEdgeAnswers, 204, "answer " + surveyID + " " + svEdgeMember},
		{"results", "GET", surveyPath + "/results", svEdgeAuthor, "", 200, "results " + surveyID},
		{"close", "POST", surveyPath + "/close", svEdgeAuthor, "", 200, "close " + surveyID},
		{"delete", "DELETE", surveyPath, svEdgeAuthor, "", 204, "delete " + surveyID},
	}
}

func (r svEdgeRoute) onTeam() bool { return r.path == surveysPath }

// svEdgeBody records whether a handler read it.
type svEdgeBody struct{ read bool }

func (b *svEdgeBody) Read([]byte) (int, error) {
	b.read = true
	return 0, io.EOF
}

func svEdgeDo(p *Plugin, method, path, user string, body io.Reader) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, body)
	if user != "" {
		r.Header.Set("Mattermost-User-ID", user)
	}
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, r)
	return w
}

// ---- access ----

func TestSurveyEdgeAPIAccessBeforeBody(t *testing.T) {
	loadErr := func(err error) func(*svEdgeEnv) {
		return func(e *svEdgeEnv) { e.st.errs["get"], e.st.errs["list"], e.st.errs["create"] = err, err, err }
	}
	noStore := func(e *svEdgeEnv) { e.p.surveys = nil }
	for _, c := range []struct {
		name, user string
		id         string // replaces the id in the path
		setup      func(*svEdgeEnv)
		want       int
		surveyOnly bool
	}{
		{"no user", "", "", nil, 401, false},
		{"blank user", " \t ", "", nil, 401, false},
		{"no user, bad id", "", "bad", nil, 401, false},
		{"no user, no store", "", "", noStore, 401, false},
		{"no survey store", svEdgeAuthor, "", noStore, 503, false},
		{"no store at all", svEdgeAuthor, "", func(e *svEdgeEnv) { e.p.store = nil }, 503, false},
		{"short id", svEdgeAuthor, strings.Repeat("a", 25), nil, 400, false},
		{"long id", svEdgeAuthor, strings.Repeat("a", 27), nil, 400, false},
		{"id with a dash", svEdgeAuthor, strings.Repeat("a", 25) + "-", nil, 400, false},
		{"id with a quote", svEdgeAuthor, strings.Repeat("a", 25) + "'", nil, 400, false},
		{"bad id, stranger", svEdgeStranger, "bad", nil, 400, false},
		{"missing", svEdgeAuthor, strings.Repeat("z", 26), nil, 404, true},
		{"missing, stranger", svEdgeStranger, strings.Repeat("z", 26), nil, 404, true},
		{"missing without an error", svEdgeAuthor, "", func(e *svEdgeEnv) { e.st.none = true }, 404, true},
		{"load error", svEdgeAuthor, "", loadErr(errors.New(svEdgeSecret)), 500, true},
		{"stranger", svEdgeStranger, "", nil, 403, false},
		{"former member", "gone", "", nil, 403, false},
		{"former author", "gone", "", func(e *svEdgeEnv) { e.st.survey.CreatedBy = "gone" }, 403, true},
	} {
		for _, rt := range svEdgeRoutes() {
			if c.surveyOnly && rt.onTeam() {
				continue
			}
			t.Run(c.name+"/"+rt.name, func(t *testing.T) {
				e := svEdgeSetup(t)
				if c.setup != nil {
					c.setup(e)
				}
				path := rt.path
				if c.id != "" {
					path = strings.NewReplacer(teamID, c.id, surveyID, c.id).Replace(path)
				}
				body := &svEdgeBody{}
				w := svEdgeDo(e.p, rt.method, path, c.user, body)
				assert.Equal(t, c.want, w.Code, w.Body.String())
				assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
				assert.NotContains(t, w.Body.String(), "secret")
				assert.NotContains(t, w.Body.String(), svEdgeTitle)
				assert.False(t, body.read, "the body was read before access was decided")
				assert.Empty(t, e.st.wrote())
				if c.want != 403 && c.want != 404 && c.want != 500 && c.name != "no store at all" {
					assert.Empty(t, e.st.calls, "the store is not reached")
				}
			})
		}
	}
}

func TestSurveyEdgeAPIWrongMethods(t *testing.T) {
	allowed := map[string][]string{}
	for _, rt := range svEdgeRoutes() {
		allowed[rt.path] = append(allowed[rt.path], rt.method)
	}
	require.Len(t, allowed, 5)
	e := svEdgeSetup(t)
	for path, methods := range allowed {
		for _, m := range []string{"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"} {
			if slices.Contains(methods, m) {
				continue
			}
			for _, user := range []string{svEdgeAuthor, ""} {
				body := &svEdgeBody{}
				assert.Equal(t, 405, svEdgeDo(e.p, m, path, user, body).Code, "%s %s %q", m, path, user)
				assert.False(t, body.read)
			}
		}
	}
	assert.Empty(t, e.st.calls)
}

// Each route reaches its own store call once, for the caller and the ids in the path.
func TestSurveyEdgeAPIEachRouteOneCall(t *testing.T) {
	for _, rt := range svEdgeRoutes() {
		t.Run(rt.name, func(t *testing.T) {
			e := svEdgeSetup(t)
			w := projReq(e.p, rt.method, rt.path, "  "+rt.user+" ", rt.body)
			require.Equal(t, rt.want, w.Code, w.Body.String())
			var want []string
			if !rt.onTeam() {
				want = append(want, "get "+surveyID+" "+rt.user)
			}
			if rt.call != "" {
				want = append(want, rt.call)
			}
			if rt.name == "close" {
				want = append(want, "reget "+surveyID+" "+rt.user)
			}
			assert.Equal(t, want, e.st.calls)
			if rt.want == 204 {
				assert.Empty(t, w.Body.String())
			} else {
				assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
			}
			assert.Empty(t, e.logs())
		})
	}
}

// ---- results ----

// Whoever is refused gets one and the same answer, whatever the results are,
// and the results are not even computed.
func TestSurveyEdgeAPIResultsOnlyForTheAuthor(t *testing.T) {
	full := &store.SurveyResults{AnswerCount: 4, Questions: []store.SurveyResultQuestion{{ID: "q1", Texts: []store.SurveyResultText{{Text: svEdgeAnswer}}}}}
	states := map[string]func(*svEdgeEnv){
		"none":    func(e *svEdgeEnv) { e.st.results = nil },
		"full":    func(e *svEdgeEnv) { e.st.results, e.st.survey.AnswerCount = full, 4 },
		"failing": func(e *svEdgeEnv) { e.st.errs["results"] = errors.New(svEdgeSecret) },
		"deleted": func(e *svEdgeEnv) { e.st.errs["results"] = store.ErrNotFound },
	}
	for _, c := range []struct{ name, author, user string }{
		{"member", svEdgeAuthor, svEdgeMember},
		{"team admin", svEdgeAuthor, "u3"},
		{"system admin", svEdgeAuthor, svEdgeRoot},
		{"stranger", svEdgeAuthor, svEdgeStranger},
		{"author who left", "gone", "gone"},
		{"no author", "", svEdgeMember},
	} {
		for state, set := range states {
			for _, open := range []bool{true, false} {
				for _, anonymous := range []bool{true, false} {
					e := svEdgeSetup(t)
					e.st.survey.CreatedBy, e.st.survey.Anonymous = c.author, anonymous
					if !open {
						e.st.survey.ClosedAt = 9
					}
					set(e)
					w := projReq(e.p, "GET", surveyPath+"/results", c.user, "")
					at := fmt.Sprintf("%s, %s, open %v, anonymous %v", c.name, state, open, anonymous)
					assert.Equal(t, 403, w.Code, at)
					assert.JSONEq(t, svEdgeForbidden, w.Body.String(), at)
					assert.Equal(t, []string{"get " + surveyID + " " + c.user}, e.st.calls, at)
					assert.Empty(t, e.logs(), at)
				}
			}
		}
	}
	e := svEdgeSetup(t)
	states["full"](e)
	w := projReq(e.p, "GET", surveyPath+"/results", svEdgeAuthor, "")
	assert.Equal(t, 200, w.Code)
	assert.Contains(t, w.Body.String(), svEdgeAnswer, "the author does see them")
}

// ---- close and delete ----

func TestSurveyEdgeAPICloseDeleteRights(t *testing.T) {
	for _, c := range []struct {
		name, author, user string
		ok                 bool
	}{
		{"author", svEdgeAuthor, svEdgeAuthor, true},
		{"team admin", svEdgeAuthor, "u3", true},
		{"system admin", svEdgeAuthor, svEdgeRoot, true},
		{"admin, after the author left", "gone", "u3", true},
		{"member", svEdgeAuthor, svEdgeMember, false},
		{"member, no author", "", svEdgeMember, false},
		{"stranger", svEdgeAuthor, svEdgeStranger, false},
		{"author who left", "gone", "gone", false},
	} {
		for _, rt := range svEdgeRoutes()[5:] {
			t.Run(rt.name+"/"+c.name, func(t *testing.T) {
				e := svEdgeSetup(t)
				e.st.survey.CreatedBy = c.author
				w := projReq(e.p, rt.method, rt.path, c.user, "")
				if c.ok {
					assert.Equal(t, rt.want, w.Code)
					assert.Contains(t, e.st.calls, rt.call)
					return
				}
				assert.Equal(t, 403, w.Code)
				assert.JSONEq(t, svEdgeForbidden, w.Body.String())
				assert.Empty(t, e.st.wrote())
			})
		}
	}
}

func TestSurveyEdgeAPICloseAndDeleteTwice(t *testing.T) {
	e := svEdgeSetup(t)
	for i, user := range []string{svEdgeAuthor, svEdgeAuthor, "u3"} {
		w := projReq(e.p, "POST", surveyPath+"/close", user, "")
		require.Equal(t, 200, w.Code)
		var v store.Survey
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &v))
		assert.EqualValues(t, 1, v.ClosedAt, "call %d answers with the first closing time", i)
		assert.Equal(t, surveyID, v.ID)
	}
	assert.Equal(t, 204, projReq(e.p, "DELETE", surveyPath, "u3", "").Code)
	w := projReq(e.p, "DELETE", surveyPath, "u3", "")
	assert.Equal(t, 404, w.Code)
	assert.JSONEq(t, `{"error":"not found"}`, w.Body.String())
}

func TestSurveyEdgeAPIDeletedWhileClosing(t *testing.T) {
	for _, op := range []string{"close", "reget"} {
		e := svEdgeSetup(t)
		e.st.errs[op] = fmt.Errorf("%w: %s", store.ErrNotFound, svEdgeSecret)
		w := projReq(e.p, "POST", surveyPath+"/close", svEdgeAuthor, "")
		assert.Equal(t, 404, w.Code, op)
		assert.JSONEq(t, `{"error":"not found"}`, w.Body.String(), op)
		assert.Empty(t, e.logs(), "a deleted survey is not a failure")
	}
}

// ---- bodies ----

func TestSurveyEdgeAPIRefusedBodies(t *testing.T) {
	bad := map[string][]string{
		"create": {
			`{"title":1}`, `{"title":["t"]}`, `{"title":"t","anonymous":"true"}`, `{"title":"t","anonymous":1}`,
			`{"questions":{}}`, `{"questions":"x"}`, `{"questions":["x"]}`, `{"questions":[{"text":1}]}`,
			`{"questions":[{"text":"q","kind":2}]}`, `{"questions":[{"options":["a"]}]}`, `{"questions":[{"options":[{"label":1}]}]}`,
			`{"questions":[{"id":1}]}`, `{"questions":[{"text":"q","required":true}]}`, `{"questions":[{"options":[{"label":"a","count":1}]}]}`,
			`{"questions":[{"options":[{"label":"a","user_ids":[]}]}]}`,
		},
		"answer": {
			`{"answers":[]}`, `{"answers":"x"}`, `{"answers":{"q1":"x"}}`, `{"answers":{"q1":[1]}}`, `{"answers":{"q1":[true]}}`,
			`{"answers":{"q1":{"a":"b"}}}`, `{"answers":{"q1":[["x"]]}}`,
		},
	}
	// Fields the server decides or that belong to neither body.
	for _, f := range []string{"team_id", "created_by", "user_id", "closed_at", "id", "ids", "survey_id", "create_at", "answer_count", "answered", "actor_id"} {
		for name, good := range map[string]string{"create": svEdgeCreate, "answer": svEdgeAnswers} {
			for _, v := range []string{`"` + svEdgeRoot + `"`, "null", "0"} {
				bad[name] = append(bad[name], `{"`+f+`":`+v+`,`+good[1:], good[:len(good)-1]+`,"`+f+`":`+v+`}`)
			}
		}
	}
	bad["create"] = append(bad["create"], svEdgeAnswers)
	bad["answer"] = append(bad["answer"], svEdgeCreate, `{"anonymous":false,`+svEdgeAnswers[1:])
	for _, rt := range svEdgeRoutes() {
		if rt.body == "" {
			continue
		}
		for _, b := range []string{"", " ", "x", "[]", `"x"`, "1", "true", rt.body[:len(rt.body)-1], rt.body + "x", rt.body + "}", rt.body + rt.body, rt.body + " null", "[" + rt.body + "]"} {
			bad[rt.name] = append(bad[rt.name], b)
		}
		require.Greater(t, len(bad[rt.name]), 80, rt.name)
		e := svEdgeSetup(t)
		for _, body := range bad[rt.name] {
			w := projReq(e.p, rt.method, rt.path, rt.user, body)
			assert.Equal(t, 400, w.Code, "%s %s", rt.name, body)
			assert.JSONEq(t, svEdgeInvalid, w.Body.String(), "%s %s", rt.name, body)
		}
		assert.Empty(t, e.st.wrote(), rt.name)
		assert.Empty(t, e.logs(), rt.name)
		assert.Equal(t, rt.want, projReq(e.p, rt.method, rt.path, rt.user, rt.body+" \n").Code, "the environment still works")
	}
}

// A null counts as left out. The store gets empty values, which it refuses.
func TestSurveyEdgeAPINullValues(t *testing.T) {
	empty := store.Survey{TeamID: teamID, CreatedBy: svEdgeMember}
	with := func(q ...store.SurveyQuestion) store.Survey {
		v := empty
		v.Questions = q
		return v
	}
	e := svEdgeSetup(t)
	e.st.errs["create"] = fmt.Errorf("%w: title must be 1-128 characters", store.ErrInvalid)
	for body, want := range map[string]store.Survey{
		`null`: empty,
		`{}`:   empty,
		`{"title":null,"anonymous":null,"questions":null}`: empty,
		`{"questions":[]}`:     with([]store.SurveyQuestion{}...),
		`{"questions":[null]}`: with(store.SurveyQuestion{}),
		`{"questions":[{"id":null,"text":null,"kind":null,"options":null}]}`: with(store.SurveyQuestion{}),
		`{"questions":[{"options":[null]}]}`:                                 with(store.SurveyQuestion{Options: []store.SurveyOption{{}}}),
	} {
		w := projReq(e.p, "POST", surveysPath, svEdgeMember, body)
		assert.Equal(t, 400, w.Code, body)
		assert.JSONEq(t, `{"error":"invalid: title must be 1-128 characters"}`, w.Body.String(), body)
		assert.Equal(t, len(want.Questions), len(e.st.got.Questions), body)
		if len(want.Questions) == 0 {
			e.st.got.Questions, want.Questions = nil, nil
		}
		assert.Equal(t, want, e.st.got, body)
	}
	for body, want := range map[string]map[string][]string{
		`null`:                     nil,
		`{}`:                       nil,
		`{"answers":null}`:         nil,
		`{"answers":{}}`:           {},
		`{"answers":{"q":null}}`:   {"q": nil},
		`{"answers":{"q":[]}}`:     {"q": {}},
		`{"answers":{"q":[null]}}`: {"q": {""}},
	} {
		assert.Equal(t, 204, projReq(e.p, "POST", surveyPath+"/answers", svEdgeMember, body).Code, body)
		assert.Equal(t, want, e.st.answers, body)
	}
}

// A sent question or option id reaches the store, which refuses it; the
// handler must not drop it silently.
func TestSurveyEdgeAPINestedIDsReachTheStore(t *testing.T) {
	e := svEdgeSetup(t)
	e.st.errs["create"] = fmt.Errorf("%w: questions id must be a distinct current one", store.ErrInvalid)
	w := projReq(e.p, "POST", surveysPath, svEdgeMember, `{"title":" t ","questions":[{"id":"q9","text":" a ","kind":"one","options":[{"id":"o9","label":"x"}]}]}`)
	assert.Equal(t, 400, w.Code)
	assert.Equal(t, store.Survey{TeamID: teamID, CreatedBy: svEdgeMember, Title: " t ", Questions: []store.SurveyQuestion{
		{ID: "q9", Text: " a ", Kind: "one", Options: []store.SurveyOption{{ID: "o9", Label: "x"}}}}}, e.st.got)
}

func TestSurveyEdgeAPIBodyLimit(t *testing.T) {
	const limit = 256 * 1024
	for _, rt := range svEdgeRoutes() {
		if rt.body == "" {
			continue
		}
		t.Run(rt.name, func(t *testing.T) {
			e := svEdgeSetup(t)
			at := strings.Index(rt.body, `["`+svEdgeAnswer) + 2
			if rt.name == "create" {
				at = strings.Index(rt.body, svEdgeTitle)
			}
			grow := func(n int) string { return rt.body[:at] + strings.Repeat("a", n-len(rt.body)) + rt.body[at:] }
			pad := func(n int) string { return rt.body + strings.Repeat(" ", n-len(rt.body)) }
			for name, make := range map[string]func(int) string{"long text": grow, "padded": pad} {
				require.Len(t, make(limit), limit)
				assert.Equal(t, rt.want, projReq(e.p, rt.method, rt.path, rt.user, make(limit)).Code, "%s, exactly at the limit", name)
				w := projReq(e.p, rt.method, rt.path, rt.user, make(limit+1))
				assert.Equal(t, 413, w.Code, "%s, one over", name)
				assert.JSONEq(t, `{"error":"request body too large"}`, w.Body.String(), name)
			}
			assert.Len(t, e.st.wrote(), 2, "only the two at the limit")
			assert.Empty(t, e.logs())
		})
	}
}

// ---- who ----

func TestSurveyEdgeAPIUserComesFromTheServer(t *testing.T) {
	query := "?user_id=" + svEdgeRoot + "&created_by=" + svEdgeRoot + "&team_id=" + strings.Repeat("z", 26)
	for _, user := range []string{svEdgeAuthor, svEdgeMember, "u3", svEdgeRoot} {
		e := svEdgeSetup(t)
		w := projReq(e.p, "POST", surveysPath+query, user, svEdgeCreate)
		require.Equal(t, 201, w.Code)
		var v store.Survey
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &v))
		assert.Equal(t, store.Survey{ID: surveyID, TeamID: teamID, CreatedBy: user, Title: svEdgeTitle, Anonymous: true, CreateAt: 7,
			Questions: []store.SurveyQuestion{{ID: "q0", Text: "Why?", Kind: "text", Options: []store.SurveyOption{}}}}, v, "the saved survey")
		assert.Equal(t, 204, projReq(e.p, "POST", surveyPath+"/answers"+query, user, svEdgeAnswers).Code)
		assert.Equal(t, user, e.st.answered)
		assert.Equal(t, map[string][]string{"q1": {svEdgeAnswer}}, e.st.answers)
		assert.Equal(t, 200, projReq(e.p, "GET", surveysPath+query, user, "").Code)
		assert.Equal(t, []string{"create " + teamID + " " + user, "get " + surveyID + " " + user, "answer " + surveyID + " " + user, "list " + teamID + " " + user}, e.st.calls)
	}
}

// ---- store errors and logs ----

func TestSurveyEdgeAPIStoreErrors(t *testing.T) {
	routes := map[string]svEdgeRoute{}
	for _, rt := range svEdgeRoutes() {
		routes[rt.name] = rt
	}
	routes["reget"] = routes["close"]
	require.Len(t, routes, 8)
	for _, c := range []struct {
		name string
		err  error
		want int
		msg  string
		logs int
	}{
		{"invalid", fmt.Errorf("%w: questions must hold 1-20 entries", store.ErrInvalid), 400, "invalid: questions must hold 1-20 entries", 0},
		{"conflict", fmt.Errorf("%w: you have already answered", store.ErrConflict), 409, "conflict: you have already answered", 0},
		{"retry", fmt.Errorf("%w: %s", store.ErrRetry, svEdgeSecret), 409, "please retry", 0},
		{"not found", fmt.Errorf("%w: %s", store.ErrNotFound, svEdgeSecret), 404, "not found", 0},
		{"unknown", errors.New(svEdgeSecret), 500, "internal error", 1},
		{"cancelled", context.Canceled, 500, "internal error", 1},
	} {
		for op, rt := range routes {
			t.Run(c.name+"/"+op, func(t *testing.T) {
				e := svEdgeSetup(t)
				e.st.errs[op] = c.err
				w := projReq(e.p, rt.method, rt.path, rt.user, rt.body)
				assert.Equal(t, c.want, w.Code)
				want, err := json.Marshal(map[string]string{"error": c.msg})
				require.NoError(t, err)
				assert.JSONEq(t, string(want), w.Body.String())
				assert.Len(t, e.logs(), c.logs)
			})
		}
	}
}

// Nobody can find in the log who answered, what they wrote, or a title.
func TestSurveyEdgeAPINothingPrivateInLogs(t *testing.T) {
	private := []string{svEdgeTitle, svEdgeAnswer, svEdgeMember, svEdgeAuthor, "Why?"}
	bodies := func(rt svEdgeRoute) []string {
		if rt.body == "" {
			return []string{""}
		}
		return []string{rt.body, rt.body + "x", rt.body[:len(rt.body)-1] + `,"user_id":"` + svEdgeMember + `"}`, rt.body + strings.Repeat(" ", maxSurveyBody)}
	}
	total := 0
	for _, anonymous := range []bool{true, false} {
		for _, err := range []error{nil, store.ErrInvalid, store.ErrConflict, store.ErrRetry, store.ErrNotFound, errors.New("db down")} {
			for _, op := range []string{"list", "create", "get", "answer", "results", "close", "reget", "delete"} {
				e := svEdgeSetup(t)
				e.st.survey.Anonymous, e.st.errs[op] = anonymous, err
				for _, rt := range svEdgeRoutes() {
					for _, body := range bodies(rt) {
						if rt.name == "create" && !anonymous {
							body = strings.Replace(body, `"anonymous":true`, `"anonymous":false`, 1)
						}
						projReq(e.p, rt.method, rt.path, rt.user, body)
					}
				}
				for _, line := range e.logs() {
					total++
					assert.Equal(t, "workbench: store error error db down", line)
					for _, s := range private {
						assert.NotContains(t, line, s)
					}
				}
			}
		}
	}
	assert.NotZero(t, total, "the failures were logged")
}

// ---- JSON shape ----

type svEdgeField struct {
	optional bool
	ts       string
}

func svEdgeFields(t *testing.T, re, body string) map[string]svEdgeField {
	t.Helper()
	out := map[string]svEdgeField{}
	for _, m := range regexp.MustCompile(re).FindAllStringSubmatch(body, -1) {
		out[m[1]] = svEdgeField{m[2] == "?", strings.TrimSpace(m[3])}
	}
	require.NotEmpty(t, out, body)
	return out
}

const svEdgeInline = `(\w+)(\??): ([^;{}]+)`

// svEdgeType returns the body and the fields of a type in the web app.
func svEdgeType(t *testing.T, name string) (string, map[string]svEdgeField) {
	t.Helper()
	raw, err := os.ReadFile("../../webapp/workbench/src/types.ts")
	require.NoError(t, err)
	src := strings.ReplaceAll(string(raw), "\r\n", "\n")
	if m := regexp.MustCompile(`(?m)^export type ` + name + ` = \{(.+)\};$`).FindStringSubmatch(src); m != nil {
		return m[1], svEdgeFields(t, svEdgeInline, m[1])
	}
	m := regexp.MustCompile(`(?s)export type ` + name + ` = \{\n(.*?)\n\};`).FindStringSubmatch(src)
	require.NotNil(t, m, name)
	return m[1], svEdgeFields(t, `(?m)^    (\w+)(\??): (.+?);?$`, m[1])
}

// svEdgeShape checks an object against a type: no unknown key, no missing
// required key, and a value of the right kind, never null.
func svEdgeShape(t *testing.T, name string, fields map[string]svEdgeField, v any) map[string]any {
	t.Helper()
	obj, ok := v.(map[string]any)
	require.True(t, ok, "%s is %T", name, v)
	for key, f := range fields {
		if _, ok := obj[key]; !ok {
			assert.True(t, f.optional, "%s.%s is missing", name, key)
		}
	}
	for key, val := range obj {
		f, known := fields[key]
		if !assert.True(t, known, "%s.%s is not in types.ts", name, key) {
			continue
		}
		good := false
		switch val := val.(type) {
		case string:
			good = f.ts == "string" || strings.Contains(f.ts, "'"+val+"'")
		case float64:
			good = f.ts == "number"
		case bool:
			good = f.ts == "boolean"
		case []any:
			good = strings.HasPrefix(f.ts, "Array<") || strings.HasSuffix(f.ts, "[]")
		}
		assert.True(t, good, "%s.%s is %T %v, types.ts has %s", name, key, val, val, f.ts)
	}
	return obj
}

func svEdgeJSON(t *testing.T, w *httptest.ResponseRecorder) any {
	t.Helper()
	var v any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &v), w.Body.String())
	return v
}

func TestSurveyEdgeAPIJSONShape(t *testing.T) {
	_, survey := svEdgeType(t, "Survey")
	_, question := svEdgeType(t, "SurveyQuestion")
	_, option := svEdgeType(t, "SurveyOption")
	require.Len(t, survey, 10)
	require.Len(t, question, 4)
	check := func(t *testing.T, v any) map[string]any {
		t.Helper()
		obj := svEdgeShape(t, "Survey", survey, v)
		for _, q := range obj["questions"].([]any) {
			for _, o := range svEdgeShape(t, "SurveyQuestion", question, q)["options"].([]any) {
				svEdgeShape(t, "SurveyOption", option, o)
			}
		}
		return obj
	}
	e := svEdgeSetup(t)

	t.Run("survey", func(t *testing.T) {
		// Zero values are kept, so an omitted one would show.
		check(t, svEdgeJSON(t, projReq(e.p, "POST", surveysPath, svEdgeMember, `{"title":"t","questions":[{"text":"q","kind":"text"},{"text":"q","kind":"one","options":[{"label":"a"},{"label":"b"}]}]}`)))
		e.st.survey.Questions = append(e.st.survey.Questions, store.SurveyQuestion{ID: "q2", Text: "Which?", Kind: "many", Options: []store.SurveyOption{{ID: "o1", Label: "a"}, {ID: "o2", Label: "b"}}})
		check(t, svEdgeJSON(t, projReq(e.p, "GET", surveyPath, svEdgeMember, "")))
		e.st.survey.AnswerCount, e.st.survey.Answered, e.st.survey.Anonymous = 3, true, true
		obj := check(t, svEdgeJSON(t, projReq(e.p, "POST", surveyPath+"/close", svEdgeAuthor, "")))
		assert.Equal(t, []any{surveyID, teamID, svEdgeTitle, true, svEdgeAuthor, 7.0, 1.0, 3.0, true},
			[]any{obj["id"], obj["team_id"], obj["title"], obj["anonymous"], obj["created_by"], obj["create_at"], obj["closed_at"], obj["answer_count"], obj["answered"]})
	})

	t.Run("list", func(t *testing.T) {
		for _, empty := range [][]*store.Survey{nil, {}} {
			e.st.list = empty
			assert.Equal(t, "[]\n", projReq(e.p, "GET", surveysPath, svEdgeMember, "").Body.String())
		}
		e.st.list = []*store.Survey{{ID: "s2", Title: "b"}, {ID: "s1", Title: "a", Anonymous: true}}
		item := map[string]svEdgeField{}
		for k, f := range survey {
			item[k] = svEdgeField{k == "questions", f.ts}
		}
		list := svEdgeJSON(t, projReq(e.p, "GET", surveysPath, svEdgeMember, "")).([]any)
		require.Len(t, list, 2)
		for i, id := range []string{"s2", "s1"} {
			obj := svEdgeShape(t, "SurveyListItem", item, list[i])
			assert.Equal(t, id, obj["id"], "the store's order is kept")
			assert.NotContains(t, obj, "questions")
		}
	})

	t.Run("results", func(t *testing.T) {
		body, results := svEdgeType(t, "SurveyResults")
		require.Len(t, results, 3)
		nested := func(re string) map[string]svEdgeField {
			m := regexp.MustCompile(re).FindStringSubmatch(body)
			require.NotNil(t, m, re)
			return svEdgeFields(t, svEdgeInline, m[1])
		}
		counted, text := nested(`options: Array<SurveyOption & \{(.*?)\}>`), nested(`texts: Array<\{(.*?)\}>`)
		for k, f := range option {
			counted[k] = f
		}
		rq := map[string]svEdgeField{"texts": {false, "Array<"}}
		for k, f := range question {
			rq[k] = f
		}
		get := func() map[string]any {
			return svEdgeShape(t, "SurveyResults", results, svEdgeJSON(t, projReq(e.p, "GET", surveyPath+"/results", svEdgeAuthor, "")))
		}
		for _, hidden := range []string{"open", "few"} {
			e.st.results = &store.SurveyResults{AnswerCount: 2, Hidden: hidden, Questions: []store.SurveyResultQuestion{}}
			assert.Equal(t, map[string]any{"answer_count": 2.0, "hidden": hidden, "questions": []any{}}, get())
		}
		for _, user := range []string{svEdgeMember, ""} {
			var ids []string
			if user != "" {
				ids = []string{user}
			}
			e.st.results = &store.SurveyResults{AnswerCount: 1, Questions: []store.SurveyResultQuestion{
				{ID: "q1", Text: "Why?", Kind: "text", Options: []store.SurveyResultOption{}, Texts: []store.SurveyResultText{{Text: "x", UserID: user}}},
				{ID: "q2", Text: "Which?", Kind: "one", Options: []store.SurveyResultOption{{ID: "o1", Label: "a", Count: 1, UserIDs: ids}, {ID: "o2", Label: "b"}}, Texts: []store.SurveyResultText{}},
			}}
			n := 0
			for _, q := range get()["questions"].([]any) {
				obj := svEdgeShape(t, "SurveyResults.questions", rq, q)
				for _, o := range obj["options"].([]any) {
					n++
					if svEdgeShape(t, "option", counted, o)["user_ids"] != nil {
						assert.NotEmpty(t, user)
					}
				}
				for _, x := range obj["texts"].([]any) {
					n++
					_, named := svEdgeShape(t, "text", text, x)["user_id"]
					assert.Equal(t, user != "", named, "an anonymous text has no user key")
				}
			}
			assert.Equal(t, 3, n)
		}
	})

	t.Run("input", func(t *testing.T) {
		_, input := svEdgeType(t, "SurveyInput")
		assert.Len(t, input, 3)
		for key := range input {
			assert.Equal(t, 201, projReq(e.p, "POST", surveysPath, svEdgeMember, `{"`+key+`":null}`).Code, "%s is accepted", key)
		}
	})
}

// ---- inbox ----

func TestSurveyEdgeAPIInboxHidesOtherTeams(t *testing.T) {
	const otherTeam = "zzzzzzzzzzzzzzzzzzzzzzzzzz"
	e := svEdgeSetup(t)
	e.api.On("HasPermissionToTeam", mock.Anything, otherTeam, model.PermissionViewTeam).Return(false).Maybe()
	item := func(id, team, channel string) *store.InboxItem {
		return &store.InboxItem{ID: id, UserID: "x", Kind: "survey", TeamID: team, ChannelID: channel, SurveyID: surveyID, SurveyTitle: svEdgeTitle, ActorID: svEdgeAuthor}
	}
	// No channel right is mocked: a survey item must not ask for one.
	e.p.inboxAPI = &fakeInboxAPI{unread: 6, items: []*store.InboxItem{
		item("other", otherTeam, ""), item("mine", teamID, ""), item("no team", "", ""), item("no team, a channel", "", otherTeam),
		item("bad team", "bad", ""), item("mine, a channel", teamID, otherTeam),
	}}
	_, fields := svEdgeType(t, "InboxItem")
	for user, want := range map[string][]string{svEdgeMember: {"mine", "mine, a channel"}, svEdgeStranger: {}, "gone": {}} {
		w := projReq(e.p, http.MethodGet, "/api/v1/inbox", user, "")
		require.Equal(t, 200, w.Code)
		page := svEdgeJSON(t, w).(map[string]any)
		items, ok := page["items"].([]any)
		require.True(t, ok, "the list is never null: %s", w.Body.String())
		got := []string{}
		for _, it := range items {
			obj := svEdgeShape(t, "InboxItem", fields, it)
			assert.Equal(t, []any{"survey", surveyID, svEdgeTitle}, []any{obj["kind"], obj["survey_id"], obj["survey_title"]})
			got = append(got, obj["id"].(string))
		}
		assert.Equal(t, want, got, user)
		if len(want) == 0 {
			assert.NotContains(t, w.Body.String(), svEdgeTitle)
		}
	}
}
