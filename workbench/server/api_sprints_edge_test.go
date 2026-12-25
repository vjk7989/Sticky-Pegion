package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	sprintEdgeSecret = "pq: secret detail"
	sprintEdgeOnBody = `{"length_weeks":2,"first_day":"2026-01-05","timezone":"Europe/Berlin"}`
)

// sprintEdgeStore keeps the order of everything the routes ask of it.
type sprintEdgeStore struct {
	sprintStore
	log      *[]string
	state    store.Sprints
	writeErr error
	readErr  error
	now      int64
}

func (s *sprintEdgeStore) write(now int64, a ...any) error {
	*s.log = append(*s.log, strings.TrimSpace(fmtArgs(a...)))
	s.now = now
	return s.writeErr
}

func (s *sprintEdgeStore) GetSprints(_ context.Context, id string) (*store.Sprints, error) {
	*s.log = append(*s.log, "read "+id)
	if s.readErr != nil {
		return nil, s.readErr
	}
	return &s.state, nil
}

func (s *sprintEdgeStore) EnableSprints(_ context.Context, id, user string, weeks int, day, zone string, now int64) error {
	if weeks < 1 || weeks > 4 { // as the real one does
		return fmt.Errorf("%w: length_weeks must be 1-4", store.ErrInvalid)
	}
	return s.write(now, "on", id, user, weeks, day, zone)
}

func (s *sprintEdgeStore) SetSprintLength(_ context.Context, id string, weeks int, now int64) error {
	if weeks < 1 || weeks > 4 {
		return fmt.Errorf("%w: length_weeks must be 1-4", store.ErrInvalid)
	}
	return s.write(now, "length", id, weeks)
}

func (s *sprintEdgeStore) DisableSprints(_ context.Context, id string, now int64) error {
	return s.write(now, "off", id)
}

type sprintEdgeEnv struct {
	p   *Plugin
	st  *sprintEdgeStore
	log []string // store calls and events, in order
}

func sprintEdgeSetup(t *testing.T) *sprintEdgeEnv {
	t.Helper()
	p, api := apiPlugin(t)
	e := &sprintEdgeEnv{p: p}
	e.st = &sprintEdgeStore{log: &e.log, state: store.Sprints{Items: []*store.Sprint{}}}
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	p.sprints = e.st
	for user, can := range map[string][2]bool{ // in the team, manages the team
		"admin": {true, true}, "sysadmin": {true, true}, "member": {true, false}, "guest": {true, false}, "outsider": {false, false}, "left": {false, true},
	} {
		api.On("HasPermissionToTeam", user, teamID, model.PermissionViewTeam).Return(can[0]).Maybe()
		api.On("HasPermissionToTeam", user, teamID, model.PermissionManageTeam).Return(can[1]).Maybe()
	}
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		raw, err := json.Marshal(a.Get(1))
		require.NoError(t, err)
		to := a.Get(2).(*model.WebsocketBroadcast)
		assert.Equal(t, &model.WebsocketBroadcast{TeamId: teamID}, to, "to the project's team only")
		e.log = append(e.log, a.String(0)+" "+string(raw))
	}).Return().Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return e
}

func (e *sprintEdgeEnv) do(method, user, body string) (int, string) {
	w := projReq(e.p, method, sprintsPath, user, body)
	return w.Code, w.Body.String()
}

var sprintEdgeWrites = []struct {
	method, body, call string
	code               int
}{
	{"POST", sprintEdgeOnBody, "on " + projID + " admin 2 2026-01-05 Europe/Berlin", 201},
	{"PATCH", `{"length_weeks":3}`, "length " + projID + " 3", 200},
	{"DELETE", "", "off " + projID, 204},
}

const sprintEdgeEvent = `sprints_changed {"project_id":"` + projID + `"}`

// ---- who ----

func TestSprintRoutesEdgeRights(t *testing.T) {
	for _, c := range sprintEdgeWrites {
		for user, want := range map[string]int{"": 401, " ": 401, "outsider": 403, "left": 403, "member": 403, "guest": 403, "admin": c.code, "sysadmin": c.code} {
			e := sprintEdgeSetup(t)
			code, text := e.do(c.method, user, c.body)
			assert.Equal(t, want, code, "%s %q", c.method, user)
			if want >= 400 {
				assert.Empty(t, e.log, "%s %q: nothing written, nothing sent", c.method, user)
				assert.NotContains(t, text, teamID)
				// A bad body does not change the answer: rights come first.
				code, _ = e.do(c.method, user, "{")
				assert.Equal(t, want, code, "%s %q", c.method, user)
			}
		}
	}
}

func TestSprintRoutesEdgeProject(t *testing.T) {
	for _, c := range sprintEdgeWrites {
		e := sprintEdgeSetup(t)
		for _, id := range []string{"bad", projID[:25], projID + "a", projID[:25] + "%00", projID[:25] + "%20", "%2e%2e", strings.ToUpper(projID)[:25] + "!"} {
			assert.Equal(t, 400, projReq(e.p, c.method, strings.Replace(sprintsPath, projID, id, 1), "admin", c.body).Code, id)
		}
		for err, want := range map[error]int{store.ErrNotFound: 404, errors.New(sprintEdgeSecret): 500} {
			e.p.store = &fakeStore{getErr: err}
			code, text := e.do(c.method, "admin", c.body)
			assert.Equal(t, want, code)
			assert.NotContains(t, text, "secret")
		}
		e.p.store = &fakeStore{} // a store that answers with nothing
		code, _ := e.do(c.method, "admin", c.body)
		assert.Equal(t, 404, code)

		e.p.store = nil
		code, _ = e.do(c.method, "admin", c.body)
		assert.Equal(t, 503, code)
		e = sprintEdgeSetup(t)
		e.p.sprints = nil
		code, _ = e.do(c.method, "admin", c.body)
		assert.Equal(t, 503, code, "%s before the store is ready", c.method)
		assert.Empty(t, e.log)
	}
	e := sprintEdgeSetup(t)
	for _, m := range []string{"GET", "PUT", "HEAD", "OPTIONS", "TRACE", "post"} {
		code, _ := e.do(m, "admin", sprintEdgeOnBody)
		assert.Equal(t, 405, code, m)
	}
	for _, path := range []string{sprintsPath + "/", sprintsPath + "/" + projID, sprintsPath + "x"} {
		assert.Equal(t, 404, projReq(e.p, "POST", path, "admin", sprintEdgeOnBody).Code, path)
	}
	assert.Empty(t, e.log)
}

// ---- bodies ----

func TestSprintRoutesEdgeBodies(t *testing.T) {
	big := `"` + strings.Repeat("a", 64<<10) + `"`
	for method, bodies := range map[string]map[string]int{
		"POST": {
			`{"length_weeks":"2","first_day":"2026-01-05","timezone":"UTC"}`: 400, `{"length_weeks":2.5,"first_day":"2026-01-05","timezone":"UTC"}`: 400,
			`{"length_weeks":2,"first_day":20260105,"timezone":"UTC"}`: 400, `{"length_weeks":2,"first_day":"2026-01-05","timezone":{}}`: 400,
			`{"length_weeks":2,"first_day":"2026-01-05","timezone":"UTC","project_id":"x"}`: 400, `{"length_weeks":2,"first_day":"2026-01-05","timezone":"UTC","now":1}`: 400,
			`{"length_weeks":2,"first_day":"2026-01-05","timezone":"UTC","created_by":"x"}`: 400, `{"first_day":"2026-01-05","timezone":"UTC"}`: 400,
			`{"length_weeks":1e30,"first_day":"2026-01-05","timezone":"UTC"}`: 400, `{"length_weeks":2,"first_day":` + big + `,"timezone":"UTC"}`: 413,
			sprintEdgeOnBody + sprintEdgeOnBody: 400, sprintEdgeOnBody + "x": 400, sprintEdgeOnBody + strings.Repeat(" ", 64<<10): 413,
		},
		"PATCH": {
			`{"length_weeks":"2"}`: 400, `{"length_weeks":[2]}`: 400, `{"length_weeks":null}`: 400, `{"length_weeks":2,"first_day":"2026-01-05"}`: 400,
			`{"length_weeks":2,"timezone":"UTC"}`: 400, `{"length_weeks":2} {}`: 400, `{"length_weeks":2}]`: 400, `{"length_weeks":2,"x":` + big + `}`: 413,
			`{"length_weeks":2}` + strings.Repeat(" ", 64<<10): 413, `{"length_weeks":5}`: 400, `{"length_weeks":0}`: 400, `{"length_weeks":-1}`: 400,
		},
	} {
		for _, body := range []string{"", " ", "null", "[]", "[1]", `"a"`, "2", "true", "{", "{}", "{}{}", "{\"length_weeks\":2\x00}", "\x00", "<xml/>"} {
			bodies[body] = 400
		}
		for body, want := range bodies {
			e := sprintEdgeSetup(t)
			code, text := e.do(method, "admin", body)
			name := method + " " + body[:min(len(body), 90)]
			assert.Equal(t, want, code, name)
			assert.Empty(t, e.log, name)
			assert.NotContains(t, text, "json:", name)
			assert.NotContains(t, text, "struct", name)
		}
	}
	// A NUL inside a value reaches the store, which refuses it; what the user
	// sees is JSON.
	e := sprintEdgeSetup(t)
	e.st.writeErr = fmt.Errorf("%w: timezone unknown time zone", store.ErrInvalid)
	code, text := e.do("POST", "admin", `{"length_weeks":2,"first_day":"2026-01-05","timezone":"UTC\u0000"}`)
	assert.Equal(t, 400, code)
	assert.JSONEq(t, `{"error":"invalid: timezone unknown time zone"}`, text)
	assert.Equal(t, []string{"on " + projID + " admin 2 2026-01-05 UTC\x00"}, e.log)

	// Turning off needs no body and does not read one.
	e = sprintEdgeSetup(t)
	code, text = e.do("DELETE", "admin", "{not json")
	assert.Equal(t, 204, code)
	assert.Empty(t, text)
}

// ---- what comes back, and who hears of it ----

func TestSprintRoutesEdgeSuccess(t *testing.T) {
	for _, c := range sprintEdgeWrites {
		e := sprintEdgeSetup(t)
		e.st.state = store.Sprints{Settings: &store.SprintSettings{ProjectID: projID, LengthWeeks: 2, Timezone: "Europe/Berlin", CreatedBy: "admin", CreateAt: 1, UpdateAt: 2},
			Items: []*store.Sprint{{ID: "s2", ProjectID: projID, Number: 2, StartAt: 20, EndAt: 30}, {ID: "s1", ProjectID: projID, Number: 1, StartAt: 10, EndAt: 20, ClosedAt: 21}}}
		before := model.GetMillis()
		w := projReq(e.p, c.method, sprintsPath, "admin", c.body)
		assert.Equal(t, c.code, w.Code)
		assert.True(t, before <= e.st.now && e.st.now <= model.GetMillis(), "%s uses the server's clock", c.method)
		if c.method == "DELETE" {
			assert.Empty(t, w.Body.String())
			assert.Equal(t, []string{c.call, sprintEdgeEvent}, e.log)
			continue
		}
		assert.Contains(t, w.Header().Get("Content-Type"), "application/json")
		assert.JSONEq(t, `{"settings":{"project_id":"`+projID+`","length_weeks":2,"timezone":"Europe/Berlin","created_by":"admin","create_at":1,"update_at":2},
			"items":[{"id":"s2","project_id":"`+projID+`","number":2,"start_at":20,"end_at":30,"closed_at":0},{"id":"s1","project_id":"`+projID+`","number":1,"start_at":10,"end_at":20,"closed_at":21}]}`, w.Body.String())
		assert.Equal(t, []string{c.call, sprintEdgeEvent, "read " + projID}, e.log, "one event, sent before the read")

		// The write is done, so the others are told even if the answer fails.
		for err, want := range map[error]int{errors.New(sprintEdgeSecret): 500, context.Canceled: 500, store.ErrNotFound: 404} {
			e = sprintEdgeSetup(t)
			e.st.readErr = err
			code, text := e.do(c.method, "admin", c.body)
			assert.Equal(t, want, code)
			assert.NotContains(t, text, "secret")
			assert.Equal(t, []string{c.call, sprintEdgeEvent, "read " + projID}, e.log)
		}
	}
}

func TestSprintRoutesEdgeStoreErrors(t *testing.T) {
	for _, c := range sprintEdgeWrites {
		for _, bad := range []struct {
			err  error
			want int
			text string
		}{
			{fmt.Errorf("%w: first_day must be from today to 28 days ahead", store.ErrInvalid), 400, "invalid: first_day must be from today to 28 days ahead"},
			{fmt.Errorf("%w: sprints are already on", store.ErrConflict), 409, "sprints are already on"},
			{fmt.Errorf("%w: conflicting update, try again", store.ErrRetry), 409, "please retry"},
			{store.ErrNotFound, 404, "not found"},
			{errors.New(sprintEdgeSecret), 500, "internal error"},
			{context.DeadlineExceeded, 500, "internal error"},
		} {
			e := sprintEdgeSetup(t)
			e.st.writeErr = bad.err
			code, text := e.do(c.method, "admin", c.body)
			assert.Equal(t, bad.want, code, "%s %v", c.method, bad.err)
			assert.Contains(t, text, bad.text)
			assert.NotContains(t, text, "secret")
			assert.NotContains(t, text, "deadline")
			assert.Equal(t, []string{c.call}, e.log, "%s %v: tried once, not read, nobody told", c.method, bad.err)
		}
	}
}

// ---- project detail ----

func TestProjectDetailEdgeSprints(t *testing.T) {
	path := "/api/v1/projects/" + projID
	detail := func(e *sprintEdgeEnv, user string) (int, map[string]json.RawMessage) {
		w := projReq(e.p, "GET", path, user, "")
		out := map[string]json.RawMessage{}
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
		return w.Code, out
	}
	for _, user := range []string{"admin", "member", "guest"} {
		e := sprintEdgeSetup(t)
		code, out := detail(e, user)
		assert.Equal(t, 200, code)
		assert.JSONEq(t, `{"settings":null,"items":[]}`, string(out["sprints"]), "off")
		assert.Len(t, out, 5)
		e.st.state = store.Sprints{Settings: &store.SprintSettings{LengthWeeks: 4}, Items: []*store.Sprint{{ID: "s1", Number: 7}}}
		_, out = detail(e, user)
		assert.Contains(t, string(out["sprints"]), `"length_weeks":4`, "%s sees them too", user)
		assert.Contains(t, string(out["sprints"]), `"number":7`)
		assert.Equal(t, []string{"read " + projID, "read " + projID}, e.log)
	}
	for user, want := range map[string]int{"": 401, "outsider": 403} {
		e := sprintEdgeSetup(t)
		code, out := detail(e, user)
		assert.Equal(t, want, code)
		assert.NotContains(t, out, "sprints")
		assert.Empty(t, e.log)
	}
	for err, want := range map[error]int{errors.New(sprintEdgeSecret): 500, store.ErrNotFound: 404} {
		e := sprintEdgeSetup(t)
		e.st.readErr = err
		w := projReq(e.p, "GET", path, "member", "")
		assert.Equal(t, want, w.Code)
		assert.NotContains(t, w.Body.String(), "secret")
		assert.NotContains(t, w.Body.String(), "statuses", "no half answer")
	}
	// Without the sprint store the answer is what it was before H20.
	e := sprintEdgeSetup(t)
	e.p.sprints = nil
	code, out := detail(e, "member")
	assert.Equal(t, 200, code)
	assert.Len(t, out, 4)
	assert.NotContains(t, out, "sprints")
}

// ---- sprint_id on an issue ----

// sprintEdgeIssues applies a patch to the current issue as the store does.
type sprintEdgeIssues struct{ *metaIssues }

func (f sprintEdgeIssues) PatchIssue(_ context.Context, _ string, p store.IssuePatch) (*store.Issue, error) {
	f.patchCalls++
	f.patch = p
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	n := *f.cur
	for _, c := range []struct{ to, field *string }{{p.SprintID, &n.SprintID}, {p.MilestoneID, &n.MilestoneID}, {p.Title, &n.Title}, {p.StatusID, &n.StatusID}, {p.AssigneeID, &n.AssigneeID}} {
		if c.to != nil && *c.to != *c.field {
			*c.field, n.UpdateAt = *c.to, f.cur.UpdateAt+1
		}
	}
	return &n, nil
}

// sprintEdgeGithub is a connected project; each issue pushed is looked up once.
type sprintEdgeGithub struct {
	githubStore
	issueStore
	pushed chan string
}

func (g sprintEdgeGithub) GetGithubRepo(context.Context, string) (*store.GithubRepo, error) {
	return &store.GithubRepo{ProjectID: projID}, nil
}

// GetIssue is called by a push only: the bulk route reads no single issue.
func (g sprintEdgeGithub) GetIssue(_ context.Context, id string) (*store.Issue, error) {
	g.pushed <- id
	return nil, store.ErrNotFound
}

func (e *metaEnv) sprintEdgeEvents() (out []string) {
	for _, p := range *e.pubs {
		out = append(out, fmt.Sprint(p["event"]))
	}
	return out
}

func sprintEdgeIssueEnv(t *testing.T) *metaEnv {
	t.Helper()
	e := newMetaEnv(t)
	e.iss.cur.SprintID, e.iss.cur.MilestoneID, e.iss.cur.AssigneeID = "sp1", "sp1", acTarget
	e.p.issues = sprintEdgeIssues{e.iss}
	return e
}

func TestPatchIssueEdgeSprintLikeMilestone(t *testing.T) {
	for _, to := range []string{"sp2", ""} {
		seen := [][]string{}
		for _, field := range []string{"sprint_id", "milestone_id"} {
			e := sprintEdgeIssueEnv(t)
			w := projReq(e.p, "PATCH", issuePath, "u1", `{"`+field+`":"`+to+`"}`)
			require.Equal(t, 200, w.Code, w.Body.String())
			assert.Contains(t, w.Body.String(), `"`+field+`":"`+to+`"`)
			assert.Equal(t, map[string]any{field: map[string]any{"from": "sp1", "to": to}}, e.changes(t))
			assert.Equal(t, to, e.event("issue_updated")["issue"].(map[string]any)[field])
			require.Len(t, e.act.recipients, 1)
			act := e.act.acts[0]
			seen = append(seen, append(e.sprintEdgeEvents(), act.Kind, act.IssueID, act.ActorID, act.TeamID, strings.Join(e.act.recipients[0], ",")))
		}
		assert.Equal(t, seen[1], seen[0], "told to the same people as a milestone")
		assert.Contains(t, seen[0], "inbox_item")
	}
}

func TestPatchIssueEdgeSprintValues(t *testing.T) {
	for _, body := range []string{`{"sprint_id":1}`, `{"sprint_id":["sp2"]}`, `{"sprint_id":{}}`, `{"sprint_id":true}`, `{"sprint":"sp2"}`, `{"sprintId":"sp2"}`, `{"sprint_id":"sp2"}{}`} {
		e := sprintEdgeIssueEnv(t)
		assert.Equal(t, 400, projReq(e.p, "PATCH", issuePath, "u1", body).Code, body)
		assert.Zero(t, e.iss.patchCalls, body)
		assert.Empty(t, *e.pubs)
	}
	// null and absent leave the sprint alone; the same value writes nothing.
	for body, want := range map[string]*string{`{"sprint_id":null}`: nil, `{}`: nil, `{"sprint_id":"sp1"}`: model.NewPointer("sp1")} {
		e := sprintEdgeIssueEnv(t)
		w := projReq(e.p, "PATCH", issuePath, "u1", body)
		assert.Equal(t, 200, w.Code, body)
		assert.Contains(t, w.Body.String(), `"sprint_id":"sp1"`)
		assert.Equal(t, store.IssuePatch{SprintID: want}, e.iss.patch, body)
		assert.Empty(t, *e.pubs, body)
		assert.Empty(t, e.act.acts, body)
	}
	for err, want := range map[error]int{fmt.Errorf("%w: sprint not an open sprint of this project", store.ErrInvalid): 400, store.ErrRetry: 409, store.ErrNotFound: 404} {
		e := sprintEdgeIssueEnv(t)
		e.iss.patchErr = err
		assert.Equal(t, want, projReq(e.p, "PATCH", issuePath, "u1", `{"sprint_id":"sp2","title":"new"}`).Code)
		assert.Empty(t, *e.pubs)
		assert.Empty(t, e.act.acts)
	}
	for _, v := range []string{`"sp1"`, `""`, "null"} {
		e := sprintEdgeIssueEnv(t)
		assert.Equal(t, 400, projReq(e.p, "POST", projIssues, "u1", `{"title":"T","status_id":"s","sprint_id":`+v+`}`).Code, "a new issue takes no sprint: %s", v)
		assert.Nil(t, e.iss.created)
		assert.Empty(t, *e.pubs)
	}
}

func TestPatchIssueEdgeSprintPush(t *testing.T) {
	for body, pushes := range map[string]bool{
		`{"sprint_id":"sp2"}`: false, `{"sprint_id":""}`: false, `{"sprint_id":"sp2","assignee_id":""}`: false,
		`{"sprint_id":"sp2","title":"new"}`: true, `{"sprint_id":"sp2","status_id":"done"}`: true,
	} {
		e := sprintEdgeIssueEnv(t)
		gh := dueGithub{pushed: make(chan struct{}, 4)}
		e.p.github = gh
		require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", body).Code, body)
		if pushes {
			select {
			case <-gh.pushed:
			case <-time.After(10 * time.Second):
				t.Fatalf("%s: not pushed", body)
			}
			assert.Contains(t, e.changes(t), "sprint_id", "one activity holds both")
			assert.Len(t, e.changes(t), 2)
			continue
		}
		select {
		case <-gh.pushed:
			t.Errorf("%s reached GitHub", body)
		case <-time.After(50 * time.Millisecond):
		}
	}
}

// ---- sprint_id in bulk ----

func TestBulkIssuesEdgeSprint(t *testing.T) {
	for _, body := range []string{`{"issue_ids":["a"],"sprint_id":1}`, `{"issue_ids":["a"],"sprint_id":["s"]}`, `{"issue_ids":["a"],"sprint_id":{}}`, `{"issue_ids":["a"],"sprints":"s"}`} {
		e := bulkEdgeSetup(t)
		code, _ := e.post("u1", body)
		assert.Equal(t, 400, code, body)
		assert.Zero(t, e.st.patches, body)
	}
	for body, want := range map[string]*string{`{"issue_ids":["a"],"sprint_id":null}`: nil, `{"issue_ids":["a"]}`: nil, `{"issue_ids":["a"],"sprint_id":""}`: model.NewPointer(""), `{"issue_ids":["a"],"sprint_id":"s"}`: model.NewPointer("s")} {
		e := bulkEdgeSetup(t)
		code, _ := e.post("u1", body)
		assert.Equal(t, 200, code, body)
		assert.Equal(t, store.BulkIssuePatch{SprintID: want}, e.st.patch, body)
	}

	sprint := func(id, from, to, user string) *store.BulkIssueChange {
		c := bulkChange(id, user, user)
		c.Before.SprintID, c.After.SprintID, c.Changed = from, to, from != to
		return c
	}
	both := sprint("i2", "sp1", "sp2", "bob")
	both.After.StatusID = "s-done"
	e := bulkEdgeSetup(t, sprint("i1", "", "sp2", "bob"), both, sprint("i3", "sp2", "sp2", "ann"), sprint("i4", "sp1", "sp2", "u1"))
	gh := sprintEdgeGithub{pushed: make(chan string, 8)}
	e.p.github, e.p.issues, e.p.ghPause = gh, gh, time.Millisecond
	code, text := e.post("u1", `{"issue_ids":["i1","i2","i3","i4"],"sprint_id":"sp2"}`)
	require.Equal(t, 200, code)
	assert.Equal(t, 4, strings.Count(text, `"sprint_id":"sp2"`))
	assert.Equal(t, []string{"issue_updated i1=s-openbob team true", "issue_updated i2=s-donebob team true", "issue_updated i4=s-openu1 team true", "inbox_item bob private true"}, e.events)
	changes := []string{}
	for _, a := range e.st.acts {
		changes = append(changes, a.IssueID+string(a.Changes))
	}
	assert.Equal(t, []string{`i1{"sprint_id":{"from":"","to":"sp2"}}`, `i2{"sprint_id":{"from":"sp1","to":"sp2"},"status_id":{"from":"s-open","to":"s-done"}}`, `i4{"sprint_id":{"from":"sp1","to":"sp2"}}`}, changes)
	assert.Equal(t, []string{"i1:bob and 1 more issue"}, e.notes(), "one notice for bob, none for the actor or an unchanged issue")
	select {
	case id := <-gh.pushed:
		assert.Equal(t, "i2", id, "only the one whose status changed too")
	case <-time.After(10 * time.Second):
		t.Fatal("the status change was not pushed")
	}
	select {
	case id := <-gh.pushed:
		t.Errorf("%s reached GitHub for its sprint", id)
	case <-time.After(50 * time.Millisecond):
	}

	// Refused as a whole: nobody hears of the ones before the bad one.
	e = bulkEdgeSetup(t, sprint("i1", "", "sp2", "bob"))
	e.st.err = fmt.Errorf("%w: sprint not an open sprint of this project", store.ErrInvalid)
	code, text = e.post("u1", `{"issue_ids":["i1","i2"],"sprint_id":"old"}`)
	assert.Equal(t, 400, code)
	assert.Contains(t, text, "not an open sprint")
	assert.Empty(t, e.events)
	assert.Zero(t, e.st.notices)
}
