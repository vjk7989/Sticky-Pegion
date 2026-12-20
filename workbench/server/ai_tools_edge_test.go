package main

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"unicode/utf8"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	aiEdgeTeamB = "bbbbbbbbbbbbbbbbbbbbbbbbbb"
	aiEdgeTeamC = "cccccccccccccccccccccccccc"
)

// aiEdgeStore backs projectStore, issueStore and searchStore for the AI tool
// tests. Any write, and any read the tools have no business making, fails the
// test.
type aiEdgeStore struct {
	t        *testing.T
	mu       sync.Mutex
	calls    []string
	search   map[string][]*store.Issue // by team
	byKey    map[string]*store.Issue   // team + "/" + key
	projects map[string]*store.Project
	statuses map[string][]*store.Status
	err      error // returned by SearchIssues and GetIssueByKey
	projErr  error
}

func newAIEdgeStore(t *testing.T) *aiEdgeStore {
	return &aiEdgeStore{
		t:        t,
		search:   map[string][]*store.Issue{},
		byKey:    map[string]*store.Issue{},
		projects: map[string]*store.Project{"p1": {ID: "p1", Identifier: "ABC", Name: "Alpha"}, "p2": {ID: "p2", Identifier: "XYZ", Name: "Beta"}},
		statuses: map[string][]*store.Status{"p1": {{ID: "s1", Name: "Todo"}, {ID: "s2", Name: "Done"}}, "p2": {{ID: "s9", Name: "Open"}}},
	}
}

func (f *aiEdgeStore) record(s string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, s)
}

func (f *aiEdgeStore) callList() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.calls...)
}

func (f *aiEdgeStore) write(name string) { f.t.Errorf("AI tool called store write %s", name) }
func (f *aiEdgeStore) badRead(name string) {
	f.t.Errorf("AI tool called unexpected store read %s", name)
}

func (f *aiEdgeStore) CreateProject(context.Context, *store.Project) error {
	f.write("CreateProject")
	return nil
}
func (f *aiEdgeStore) GetProject(_ context.Context, id string) (*store.Project, error) {
	f.record("project " + id)
	if f.projErr != nil {
		return nil, f.projErr
	}
	if p, ok := f.projects[id]; ok {
		return p, nil
	}
	return nil, store.ErrNotFound
}
func (f *aiEdgeStore) ListProjectsByTeam(context.Context, string) ([]*store.Project, error) {
	f.badRead("ListProjectsByTeam")
	return nil, nil
}
func (f *aiEdgeStore) ListStatuses(_ context.Context, id string) ([]*store.Status, error) {
	f.record("statuses " + id)
	return f.statuses[id], nil
}
func (f *aiEdgeStore) CreateIssue(context.Context, *store.Issue) error {
	f.write("CreateIssue")
	return nil
}
func (f *aiEdgeStore) GetIssue(context.Context, string) (*store.Issue, error) {
	f.badRead("GetIssue")
	return nil, store.ErrNotFound
}
func (f *aiEdgeStore) GetIssueByKey(_ context.Context, team, key string) (*store.Issue, error) {
	f.record("key " + team + " " + key)
	if f.err != nil {
		return nil, f.err
	}
	if i, ok := f.byKey[team+"/"+key]; ok {
		return i, nil
	}
	return nil, store.ErrNotFound
}
func (f *aiEdgeStore) ListIssues(context.Context, string, store.IssueFilter) ([]*store.Issue, error) {
	f.badRead("ListIssues")
	return nil, nil
}
func (f *aiEdgeStore) PatchIssue(context.Context, string, store.IssuePatch) (*store.Issue, error) {
	f.write("PatchIssue")
	return nil, nil
}
func (f *aiEdgeStore) DeleteIssue(context.Context, string) error {
	f.write("DeleteIssue")
	return nil
}
func (f *aiEdgeStore) SearchIssues(_ context.Context, team, q string, page, perPage int) ([]*store.Issue, error) {
	f.record(fmt.Sprintf("search %s %q page=%d per=%d", team, q, page, perPage))
	if f.err != nil {
		return nil, f.err
	}
	return f.search[team], nil
}

func aiEdgeCtx(user string) context.Context {
	return context.WithValue(context.Background(), agentsMCPUserKey{}, user)
}

// aiEdgePlugin wires the fake store into a plugin with a strict API mock.
func aiEdgePlugin(t *testing.T) (*Plugin, *plugintest.API, *aiEdgeStore) {
	p, api := apiPlugin(t)
	st := newAIEdgeStore(t)
	p.store, p.issues, p.search = st, st, st
	return p, api, st
}

func aiEdgeSiteURL(api *plugintest.API, url *string) {
	api.On("GetConfig").Return(&model.Config{ServiceSettings: model.ServiceSettings{SiteURL: url}}).Maybe()
}

// aiEdgeTeams makes GetTeamsForUser("u1") return the given teams; member lists
// the team ids for which u1 passes requireTeamMember.
func aiEdgeTeams(api *plugintest.API, teams []*model.Team, member ...string) {
	api.On("GetTeamsForUser", "u1").Return(teams, nil)
	in := map[string]bool{}
	for _, m := range member {
		in[m] = true
	}
	for _, t := range teams {
		if t != nil && model.IsValidId(t.Id) {
			api.On("HasPermissionToTeam", "u1", t.Id, model.PermissionViewTeam).Return(in[t.Id]).Maybe()
		}
	}
}

func aiEdgeIssues(n int, project string, from int) []*store.Issue {
	out := make([]*store.Issue, n)
	for k := range out {
		out[k] = &store.Issue{ID: fmt.Sprintf("i%d", from+k), ProjectID: project, Number: int64(from + k), Title: fmt.Sprintf("t%d", from+k), StatusID: "s1"}
	}
	return out
}

func TestAIToolsNoUserNoStoreCall(t *testing.T) {
	for _, user := range []string{"", " ", "\t\n "} {
		p, _, st := aiEdgePlugin(t) // no API expectations: any API call fails the mock
		_, err := p.aiSearchIssues(aiEdgeCtx(user), "login")
		require.Error(t, err, "%q", user)
		_, err = p.aiGetIssue(aiEdgeCtx(user), "ABC-1")
		require.Error(t, err, "%q", user)
		assert.Empty(t, st.callList(), "%q", user)
	}
	// No value at all, and a value of the wrong type.
	p, _, st := aiEdgePlugin(t)
	_, err := p.aiSearchIssues(context.Background(), "login")
	require.Error(t, err)
	_, err = p.aiGetIssue(context.WithValue(context.Background(), agentsMCPUserKey{}, 42), "ABC-1")
	require.Error(t, err)
	assert.Empty(t, st.callList())

	// The user check runs before the readiness check.
	p, _ = apiPlugin(t)
	_, err = p.aiSearchIssues(aiEdgeCtx(""), "login")
	require.Error(t, err)
	assert.NotEqual(t, errAINotReady.Error(), err.Error())
}

func TestAIToolsSearchEmptyQuery(t *testing.T) {
	for _, q := range []string{"", " ", "\t\n", "\u00a0", "\u2003 \r\n"} {
		p, _, st := aiEdgePlugin(t)
		_, err := p.aiSearchIssues(aiEdgeCtx("u1"), q)
		require.EqualError(t, err, "query is required", "%q", q)
		assert.Empty(t, st.callList())
	}
}

func TestAIToolsGetIssueEmptyKey(t *testing.T) {
	for _, k := range []string{"", "   ", "\t"} {
		p, _, st := aiEdgePlugin(t)
		_, err := p.aiGetIssue(aiEdgeCtx("u1"), k)
		require.EqualError(t, err, "key is required", "%q", k)
		assert.Empty(t, st.callList())
	}
}

func TestAIToolsNotReady(t *testing.T) {
	st := newAIEdgeStore(t)
	for name, set := range map[string]func(p *Plugin){
		"no search": func(p *Plugin) { p.store = st },
		"no store":  func(p *Plugin) { p.search, p.issues = st, st },
		"none":      func(*Plugin) {},
	} {
		p, _ := apiPlugin(t)
		set(p)
		_, err := p.aiSearchIssues(aiEdgeCtx("u1"), "login")
		require.EqualError(t, err, "workbench is not ready", name)
	}
	for name, set := range map[string]func(p *Plugin){
		"no issues": func(p *Plugin) { p.store, p.search = st, st },
		"no store":  func(p *Plugin) { p.issues, p.search = st, st },
	} {
		p, _ := apiPlugin(t)
		set(p)
		_, err := p.aiGetIssue(aiEdgeCtx("u1"), "ABC-1")
		require.EqualError(t, err, "workbench is not ready", name)
	}
	assert.Empty(t, st.callList())
}

func TestAIToolsSearchOnlyMemberTeams(t *testing.T) {
	p, api, st := aiEdgePlugin(t)
	aiEdgeSiteURL(api, nil)
	aiEdgeTeams(api, []*model.Team{
		{Id: teamID, Name: "alpha"},
		nil,
		{Id: aiEdgeTeamB, Name: "beta"}, // listed but no view permission
		{Id: "short", Name: "bad"},      // invalid id: requireTeamMember rejects it
		{Id: aiEdgeTeamC, Name: "gamma"},
	}, teamID, aiEdgeTeamC)
	st.search[teamID] = aiEdgeIssues(1, "p1", 1)
	st.search[aiEdgeTeamB] = aiEdgeIssues(1, "p2", 50)
	st.search[aiEdgeTeamC] = aiEdgeIssues(1, "p2", 60)

	out, err := p.aiSearchIssues(aiEdgeCtx("  u1 "), "  login  ")
	require.NoError(t, err)
	var searched []string
	for _, c := range st.callList() {
		if strings.HasPrefix(c, "search ") {
			searched = append(searched, c)
		}
	}
	assert.Equal(t, []string{
		fmt.Sprintf("search %s %q page=0 per=20", teamID, "login"),
		fmt.Sprintf("search %s %q page=0 per=19", aiEdgeTeamC, "login"),
	}, searched)
	keys := []string{}
	for _, i := range out.Issues {
		keys = append(keys, i.Key)
	}
	assert.Equal(t, []string{"ABC-1", "XYZ-60"}, keys)
	api.AssertNotCalled(t, "HasPermissionToTeam", "u1", "short", mock.Anything)
}

func TestAIToolsSearchNoTeams(t *testing.T) {
	p, api, st := aiEdgePlugin(t)
	aiEdgeSiteURL(api, nil)
	aiEdgeTeams(api, nil)
	out, err := p.aiSearchIssues(aiEdgeCtx("u1"), "x")
	require.NoError(t, err)
	assert.NotNil(t, out.Issues)
	assert.Empty(t, out.Issues)
	assert.Empty(t, st.callList())
}

func TestAIToolsSearchTeamsError(t *testing.T) {
	p, api, st := aiEdgePlugin(t)
	api.On("GetTeamsForUser", "u1").Return(nil, model.NewAppError("x", "boom", nil, "db secret", 500))
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return()
	_, err := p.aiSearchIssues(aiEdgeCtx("u1"), "x")
	require.EqualError(t, err, "could not load your teams")
	_, err = p.aiGetIssue(aiEdgeCtx("u1"), "ABC-1")
	require.EqualError(t, err, "could not load your teams")
	assert.Empty(t, st.callList())
}

func TestAIToolsSearchCap(t *testing.T) {
	cases := []struct {
		name       string
		a, b       int
		want       int
		bSearched  bool
		bPerPage   int
		cSearched  bool
		overReturn bool
	}{
		{name: "19+5", a: 19, b: 5, want: 20, bSearched: true, bPerPage: 1},
		{name: "20 fills", a: 20, b: 5, want: 20},
		{name: "21 from one team", a: 21, b: 5, want: 20},
		{name: "15+10", a: 15, b: 10, want: 20, bSearched: true, bPerPage: 5},
		{name: "10+10 exact", a: 10, b: 10, want: 20, bSearched: true, bPerPage: 10},
		{name: "10+9 under", a: 10, b: 9, want: 19, bSearched: true, bPerPage: 10, cSearched: true},
		{name: "0+0", a: 0, b: 0, want: 0, bSearched: true, bPerPage: 20, cSearched: true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, api, st := aiEdgePlugin(t)
			aiEdgeSiteURL(api, nil)
			aiEdgeTeams(api, []*model.Team{{Id: teamID, Name: "a"}, {Id: aiEdgeTeamB, Name: "b"}, {Id: aiEdgeTeamC, Name: "c"}}, teamID, aiEdgeTeamB, aiEdgeTeamC)
			st.search[teamID] = aiEdgeIssues(c.a, "p1", 1)
			// The fake ignores perPage, so the tool must enforce the cap itself.
			st.search[aiEdgeTeamB] = aiEdgeIssues(c.b, "p2", 100)
			st.search[aiEdgeTeamC] = aiEdgeIssues(1, "p2", 200)
			out, err := p.aiSearchIssues(aiEdgeCtx("u1"), "x")
			require.NoError(t, err)
			wantLen := c.want
			if c.cSearched {
				wantLen++
				if wantLen > 20 {
					wantLen = 20
				}
			}
			require.Len(t, out.Issues, wantLen)
			calls := strings.Join(st.callList(), "\n")
			assert.Equal(t, c.bSearched, strings.Contains(calls, "search "+aiEdgeTeamB), calls)
			if c.bSearched {
				assert.Contains(t, calls, fmt.Sprintf("search %s %q page=0 per=%d", aiEdgeTeamB, "x", c.bPerPage))
			}
			assert.Equal(t, c.cSearched, strings.Contains(calls, "search "+aiEdgeTeamC), calls)
			// Team a's results come first, in store order.
			for k := 0; k < len(out.Issues) && k < c.a; k++ {
				assert.Equal(t, fmt.Sprintf("ABC-%d", k+1), out.Issues[k].Key)
			}
		})
	}
}

func TestAIToolsSearchFields(t *testing.T) {
	for _, tc := range []struct {
		site *string
		want string
	}{
		{site: model.NewPointer("https://chat.example.com/"), want: "https://chat.example.com/alpha/tracker?issue=ABC-7"},
		{site: model.NewPointer("https://chat.example.com//"), want: "https://chat.example.com/alpha/tracker?issue=ABC-7"},
		{site: model.NewPointer("https://chat.example.com/sub"), want: "https://chat.example.com/sub/alpha/tracker?issue=ABC-7"},
		{site: model.NewPointer(""), want: ""},
		{site: nil, want: ""},
	} {
		p, api, st := aiEdgePlugin(t)
		aiEdgeSiteURL(api, tc.site)
		aiEdgeTeams(api, []*model.Team{{Id: teamID, Name: "alpha"}}, teamID)
		st.search[teamID] = []*store.Issue{
			{ID: "i7", ProjectID: "p1", Number: 7, Title: "Login broken", StatusID: "s2", Description: "secret long text", AssigneeID: "u9"},
			{ID: "i8", ProjectID: "p1", Number: 8, Title: "Unknown status", StatusID: "gone"},
		}
		out, err := p.aiSearchIssues(aiEdgeCtx("u1"), "login")
		require.NoError(t, err)
		require.Len(t, out.Issues, 2)
		assert.Equal(t, aiIssue{Key: "ABC-7", Title: "Login broken", Status: "Done", Project: "Alpha", URL: tc.want}, out.Issues[0])
		assert.Equal(t, "", out.Issues[1].Status)
		// search never fetches assignees (no GetUser expectation) and the project
		// is resolved once for both issues.
		n := 0
		for _, c := range st.callList() {
			if c == "project p1" {
				n++
			}
		}
		assert.Equal(t, 1, n)
	}
}

// Deleted issues and projects are filtered by the store; the tool must not
// look them up another way.
func TestAIToolsSearchPassesOnlyStoreResults(t *testing.T) {
	p, api, st := aiEdgePlugin(t)
	aiEdgeSiteURL(api, nil)
	aiEdgeTeams(api, []*model.Team{{Id: teamID, Name: "alpha"}}, teamID)
	st.search[teamID] = aiEdgeIssues(2, "p1", 1)
	out, err := p.aiSearchIssues(aiEdgeCtx("u1"), "x")
	require.NoError(t, err)
	require.Len(t, out.Issues, 2)
	for _, c := range st.callList() {
		assert.Regexp(t, `^(search|project|statuses) `, c)
	}
}

func TestAIToolsStoreErrors(t *testing.T) {
	p, api, st := aiEdgePlugin(t)
	aiEdgeSiteURL(api, nil)
	aiEdgeTeams(api, []*model.Team{{Id: teamID, Name: "alpha"}}, teamID)
	api.On("LogError", "workbench: AI tool store error", "error", "pq: relation secret_table").Return().Times(2)
	st.err = errors.New("pq: relation secret_table")
	_, err := p.aiSearchIssues(aiEdgeCtx("u1"), "x")
	require.EqualError(t, err, "internal error")
	_, err = p.aiGetIssue(aiEdgeCtx("u1"), "ABC-1")
	require.EqualError(t, err, "internal error")

	st.err = fmt.Errorf("%w: query too long", store.ErrInvalid)
	_, err = p.aiSearchIssues(aiEdgeCtx("u1"), "x")
	require.ErrorIs(t, err, store.ErrInvalid)

	// A project lookup failure is hidden too.
	st.err = nil
	st.projErr = errors.New("pq: relation secret_table")
	st.search[teamID] = aiEdgeIssues(1, "p1", 1)
	api.On("LogError", "workbench: AI tool store error", "error", "pq: relation secret_table").Return().Once()
	_, err = p.aiSearchIssues(aiEdgeCtx("u1"), "x")
	require.EqualError(t, err, "internal error")
}

func aiEdgeGetIssuePlugin(t *testing.T) (*Plugin, *plugintest.API, *aiEdgeStore) {
	p, api, st := aiEdgePlugin(t)
	aiEdgeSiteURL(api, model.NewPointer("https://chat.example.com"))
	aiEdgeTeams(api, []*model.Team{{Id: teamID, Name: "alpha"}, {Id: aiEdgeTeamB, Name: "beta"}}, teamID)
	return p, api, st
}

func TestAIToolsGetIssueForeignTeamSameAsMissing(t *testing.T) {
	p, _, st := aiEdgeGetIssuePlugin(t)
	st.byKey[aiEdgeTeamB+"/XYZ-1"] = &store.Issue{ID: "x1", ProjectID: "p2", Number: 1, Title: "secret"}

	_, errForeign := p.aiGetIssue(aiEdgeCtx("u1"), "XYZ-1")
	_, errMissing := p.aiGetIssue(aiEdgeCtx("u1"), "NOPE-404")
	require.Error(t, errForeign)
	require.Error(t, errMissing)
	assert.Equal(t, errMissing.Error(), errForeign.Error())
	assert.Equal(t, errAIIssueNotFound.Error(), errForeign.Error())
	for _, c := range st.callList() {
		assert.NotContains(t, c, aiEdgeTeamB, "non-member team queried")
	}
}

func TestAIToolsGetIssueNilIssueIsNotFound(t *testing.T) {
	p, _, st := aiEdgeGetIssuePlugin(t)
	st.byKey[teamID+"/ABC-1"] = nil
	_, err := p.aiGetIssue(aiEdgeCtx("u1"), "ABC-1")
	require.EqualError(t, err, errAIIssueNotFound.Error())
}

func TestAIToolsGetIssueFieldsAndTrim(t *testing.T) {
	p, api, st := aiEdgeGetIssuePlugin(t)
	api.On("GetUser", "u9").Return(&model.User{Id: "u9", Username: "jane"}, nil).Once()
	st.byKey[teamID+"/ABC-7"] = &store.Issue{ID: "i7", ProjectID: "p1", Number: 7, Title: "T", StatusID: "s1", AssigneeID: "u9", Description: "d"}
	got, err := p.aiGetIssue(aiEdgeCtx("u1"), "  ABC-7\t")
	require.NoError(t, err)
	assert.Equal(t, aiIssue{Key: "ABC-7", Title: "T", Status: "Todo", Project: "Alpha", URL: "https://chat.example.com/alpha/tracker?issue=ABC-7", Assignee: "jane", Description: "d"}, got)
	assert.Contains(t, st.callList(), "key "+teamID+" ABC-7")
}

func TestAIToolsGetIssueAssignee(t *testing.T) {
	p, api, st := aiEdgeGetIssuePlugin(t)
	st.byKey[teamID+"/ABC-1"] = &store.Issue{ID: "i1", ProjectID: "p1", Number: 1}
	got, err := p.aiGetIssue(aiEdgeCtx("u1"), "ABC-1")
	require.NoError(t, err)
	assert.Empty(t, got.Assignee)
	api.AssertNotCalled(t, "GetUser", mock.Anything)

	st.byKey[teamID+"/ABC-2"] = &store.Issue{ID: "i2", ProjectID: "p1", Number: 2, AssigneeID: "gone"}
	api.On("GetUser", "gone").Return(nil, model.NewAppError("x", "not found", nil, "", 404)).Once()
	got, err = p.aiGetIssue(aiEdgeCtx("u1"), "ABC-2")
	require.NoError(t, err, "a missing assignee must not fail the tool")
	assert.Empty(t, got.Assignee)
	assert.Equal(t, "ABC-2", got.Key)
}

func TestAIToolsGetIssueDescriptionCap(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want string
	}{
		{"empty", "", ""},
		{"3999 ascii", strings.Repeat("a", 3999), strings.Repeat("a", 3999)},
		{"4000 ascii", strings.Repeat("a", 4000), strings.Repeat("a", 4000)},
		{"4001 ascii", strings.Repeat("a", 4001), strings.Repeat("a", 4000)},
		{"4000 two-byte", strings.Repeat("é", 4000), strings.Repeat("é", 4000)},
		{"4001 two-byte", strings.Repeat("é", 4001), strings.Repeat("é", 4000)},
		{"4001 four-byte", strings.Repeat("🙂", 4001), strings.Repeat("🙂", 4000)},
		{"mixed boundary", strings.Repeat("a", 3999) + "日本", strings.Repeat("a", 3999) + "日"},
		{"1500 three-byte under rune cap, over 4000 bytes", strings.Repeat("日", 1500), strings.Repeat("日", 1500)},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, _, st := aiEdgeGetIssuePlugin(t)
			st.byKey[teamID+"/ABC-1"] = &store.Issue{ID: "i1", ProjectID: "p1", Number: 1, Description: c.in}
			got, err := p.aiGetIssue(aiEdgeCtx("u1"), "ABC-1")
			require.NoError(t, err)
			assert.True(t, utf8.ValidString(got.Description))
			assert.Equal(t, utf8.RuneCountInString(c.want), utf8.RuneCountInString(got.Description))
			assert.Equal(t, c.want, got.Description)
		})
	}
}

func TestAIToolsGetIssueFirstMemberTeamWins(t *testing.T) {
	p, api, st := aiEdgePlugin(t)
	aiEdgeSiteURL(api, nil)
	aiEdgeTeams(api, []*model.Team{{Id: teamID, Name: "alpha"}, {Id: aiEdgeTeamC, Name: "gamma"}}, teamID, aiEdgeTeamC)
	st.byKey[aiEdgeTeamC+"/XYZ-3"] = &store.Issue{ID: "c3", ProjectID: "p2", Number: 3, Title: "in gamma"}
	got, err := p.aiGetIssue(aiEdgeCtx("u1"), "XYZ-3")
	require.NoError(t, err)
	assert.Equal(t, "in gamma", got.Title)
	assert.Equal(t, []string{"key " + teamID + " XYZ-3", "key " + aiEdgeTeamC + " XYZ-3", "project p2", "statuses p2"}, st.callList())
}
