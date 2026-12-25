package main

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// People. itEdgeGone wrote the comment, uploaded the file and still has the
// admin right, but is no longer in the team.
const (
	itEdgeOwner    = "ownerownerownerownerowner1" // wrote the comment, uploaded the file
	itEdgeMember   = "membermembermembermemberm1"
	itEdgeAdmin    = "adminadminadminadminadmin1"
	itEdgeStranger = "strangerstrangerstrangers1"
	itEdgeGone     = "gonegonegonegonegonegoneg1"

	itEdgeSecret = `pq: secret relation at C:\data\pg`
	itEdgeText   = "very private words"
)

// itEdgeStore stands in for the comment, file and link stores of one issue. It
// notes every call; errs and panics are keyed by the first word of a call.
type itEdgeStore struct {
	calls   []string
	errs    map[string]error
	panics  map[string]bool
	owner   string
	prev    string // the message an edit replaced, as the store saw it
	same    bool   // an edit that changes nothing, or a link that exists
	authors []string
	told    map[string]bool // who already has a notice for the comment
	name    string          // of the stored file
	file    *store.IssueFile
	none    bool // the reads return neither a row nor an error
}

func (f *itEdgeStore) note(op string, args ...string) error {
	f.calls = append(f.calls, strings.Join(append([]string{op}, args...), " "))
	if f.panics[op] {
		panic("store panic")
	}
	return f.errs[op]
}

// wrote is every call but the reads that decide access.
func (f *itEdgeStore) wrote() []string {
	return slices.DeleteFunc(slices.Clone(f.calls), func(c string) bool { return strings.HasPrefix(c, "get") })
}

func (f *itEdgeStore) comment(msg string) *store.IssueComment {
	return &store.IssueComment{ID: icID, IssueID: issueID, UserID: f.owner, Message: msg, CreateAt: 7, UpdateAt: 7}
}

func (f *itEdgeStore) CreateIssueComment(_ context.Context, issue, user, msg string) (*store.IssueComment, error) {
	if err := f.note("comment", issue, user); err != nil {
		return nil, err
	}
	msg = strings.TrimSpace(msg)
	if n := utf8.RuneCountInString(msg); n < 1 || n > 4000 {
		return nil, store.ErrInvalid
	}
	f.owner = user
	return f.comment(msg), nil
}

func (f *itEdgeStore) ListIssueComments(_ context.Context, issue string) ([]*store.IssueComment, error) {
	return []*store.IssueComment{f.comment(itEdgeText)}, f.note("comments", issue)
}

func (f *itEdgeStore) IssueCommentAuthors(_ context.Context, issue string) ([]string, error) {
	if err := f.note("authors", issue); err != nil {
		return nil, err
	}
	return f.authors, nil
}

func (f *itEdgeStore) GetIssueComment(_ context.Context, id string) (*store.IssueComment, error) {
	if err := f.note("getcomment", id); err != nil || f.none {
		return nil, err
	}
	if id != icID {
		return nil, store.ErrNotFound
	}
	return f.comment(itEdgeText), nil
}

func (f *itEdgeStore) PatchIssueComment(_ context.Context, id, msg string) (*store.IssueComment, string, bool, error) {
	if err := f.note("edit", id); err != nil {
		return nil, "", false, err
	}
	if msg = strings.TrimSpace(msg); msg == "" {
		return nil, "", false, store.ErrInvalid
	}
	return f.comment(msg), f.prev, !f.same, nil
}

func (f *itEdgeStore) DeleteIssueComment(_ context.Context, id string) (*store.IssueComment, error) {
	return f.comment(itEdgeText), f.note("uncomment", id)
}

// AddCommentNotices skips the writer and anyone told before, as the store does.
func (f *itEdgeStore) AddCommentNotices(_ context.Context, id string, to []string) ([]*store.InboxItem, error) {
	sorted := slices.Sorted(slices.Values(to))
	if err := f.note("notify", append([]string{id}, sorted...)...); err != nil {
		return nil, err
	}
	var out []*store.InboxItem
	for _, u := range to {
		if u != f.owner && !f.told[u] {
			f.told[u] = true
			out = append(out, &store.InboxItem{ID: "n-" + u, UserID: u, Kind: "issue", ActivityKind: "comment"})
		}
	}
	return out, nil
}

func (f *itEdgeStore) CheckIssueFileRoom(_ context.Context, issue string) error {
	return f.note("getroom", issue)
}

func (f *itEdgeStore) CreateIssueFile(_ context.Context, v *store.IssueFile) error {
	if err := f.note("file", v.IssueID, v.CreatedBy); err != nil {
		return err
	}
	v.ID, v.CreateAt, f.file = dfFile, 7, v
	return nil
}

func (f *itEdgeStore) row() *store.IssueFile {
	return &store.IssueFile{ID: dfFile, IssueID: issueID, Name: f.name, MimeType: "text/html", Size: 9, FileInfoID: dfInfo, CreatedBy: f.owner, CreateAt: 7}
}

func (f *itEdgeStore) ListIssueFiles(_ context.Context, issue string) ([]*store.IssueFile, error) {
	return []*store.IssueFile{f.row()}, f.note("files", issue)
}

func (f *itEdgeStore) GetIssueFile(_ context.Context, id string) (*store.IssueFile, error) {
	if err := f.note("getfile", id); err != nil || f.none {
		return nil, err
	}
	if id != dfFile {
		return nil, store.ErrNotFound
	}
	return f.row(), nil
}

func (f *itEdgeStore) DeleteIssueFile(_ context.Context, id string) error {
	return f.note("unfile", id)
}

func (f *itEdgeStore) ListIssueBlocks(_ context.Context, issue string) (*store.IssueBlocks, error) {
	return &store.IssueBlocks{BlockedBy: []*store.LinkedIssue{{ID: blockerID, Key: "XYZ-1", Title: itEdgeText, StatusName: "Todo", StatusCategory: "unstarted"}},
		Blocking: []*store.LinkedIssue{}}, f.note("blocks", issue)
}

func (f *itEdgeStore) AddIssueBlock(_ context.Context, issue, blocker, user string) (bool, error) {
	return !f.same, f.note("block", issue, blocker, user)
}

func (f *itEdgeStore) RemoveIssueBlock(_ context.Context, issue, blocker string) error {
	return f.note("unblock", issue, blocker)
}

// itEdgeIssues knows one live issue, or none once it is deleted.
type itEdgeIssues struct {
	*fakeIssues
	err error
}

func (f *itEdgeIssues) GetIssue(_ context.Context, id string) (*store.Issue, error) {
	if f.err != nil {
		return nil, f.err
	}
	if id != issueID {
		return nil, store.ErrNotFound
	}
	return f.issue, nil
}

// itEdgeEvent is one published event with everything that says who gets it.
type itEdgeEvent struct {
	name    string
	payload map[string]any
	to      model.WebsocketBroadcast
}

type itEdgeEnv struct {
	p      *Plugin
	api    *plugintest.API
	st     *itEdgeStore
	iss    *itEdgeIssues
	proj   *fakeStore
	blobs  *fakeBlobs
	events []itEdgeEvent
	pushes atomic.Int32 // times GitHub was asked about
	names  [][]string   // every lookup of mentioned names
	logs   func() []string
}

// itEdgeGithub counts the pushes that reach the store.
type itEdgeGithub struct {
	githubStore
	pushes *atomic.Int32
}

func (g itEdgeGithub) GetGithubRepo(context.Context, string) (*store.GithubRepo, error) {
	g.pushes.Add(1)
	return nil, store.ErrNotFound
}

// itEdgeUsers are the accounts the server knows, by name. The ones not in the
// team have view = false.
var itEdgeUsers = map[string]struct {
	user model.User
	view bool
}{
	"owner":    {model.User{Id: itEdgeOwner}, true},
	"member":   {model.User{Id: itEdgeMember}, true},
	"admin":    {model.User{Id: itEdgeAdmin}, true},
	"stranger": {model.User{Id: itEdgeStranger}, false},
	"gone":     {model.User{Id: itEdgeGone}, false},
	"robot":    {model.User{Id: "robot", IsBot: true}, true},
	"off":      {model.User{Id: "off", DeleteAt: 9}, true},
}

// itEdgeFind answers a user lookup; unknown ones are absent, as in the server.
func itEdgeFind(want []string, key func(name string, u *model.User) string) []*model.User {
	out := []*model.User{nil}
	for name, v := range itEdgeUsers {
		if slices.Contains(want, key(name, &v.user)) {
			out = append(out, &v.user)
		}
	}
	return out
}

// itEdgeSetup has a comment and a file by itEdgeOwner. LogError is recorded;
// any other log level panics.
func itEdgeSetup(t *testing.T) *itEdgeEnv {
	t.Helper()
	p, api := apiPlugin(t)
	e := &itEdgeEnv{p: p, api: api, logs: tgeLogs(api),
		st:    &itEdgeStore{errs: map[string]error{}, panics: map[string]bool{}, told: map[string]bool{}, owner: itEdgeOwner, name: "x.html"},
		iss:   &itEdgeIssues{fakeIssues: &fakeIssues{issue: &store.Issue{ID: issueID, ProjectID: projID}}},
		proj:  &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}},
		blobs: &fakeBlobs{stored: []byte("<b>hi</b>")}}
	p.store, p.issues, p.blobs = e.proj, e.iss, e.blobs
	p.issueComments, p.issueFiles, p.issueBlocks = e.st, e.st, e.st
	p.github = itEdgeGithub{pushes: &e.pushes}
	for _, v := range itEdgeUsers {
		api.On("HasPermissionToTeam", v.user.Id, teamID, model.PermissionViewTeam).Return(v.view).Maybe()
		admin := v.user.Id == itEdgeAdmin || v.user.Id == itEdgeGone
		api.On("HasPermissionToTeam", v.user.Id, teamID, model.PermissionManageTeam).Return(admin).Maybe()
	}
	api.On("GetConfig").Return(&model.Config{}).Maybe()
	api.On("GetUsersByUsernames", mock.Anything).Return(func(names []string) ([]*model.User, *model.AppError) {
		e.names = append(e.names, names)
		return itEdgeFind(names, func(n string, _ *model.User) string { return n }), nil
	}).Maybe()
	api.On("GetUsersByIds", mock.Anything).Return(func(ids []string) ([]*model.User, *model.AppError) {
		return itEdgeFind(ids, func(_ string, u *model.User) string { return u.Id }), nil
	}).Maybe()
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		e.events = append(e.events, itEdgeEvent{a.String(0), a.Get(1).(map[string]any), *a.Get(2).(*model.WebsocketBroadcast)})
	}).Return().Maybe()
	return e
}

func (e *itEdgeEnv) do(method, path, user, body string) *httptest.ResponseRecorder {
	return projReq(e.p, method, path, user, body)
}

// changed lists the issues an issue_detail_changed event named. It checks that
// each went to the whole team and carried the id only.
func (e *itEdgeEnv) changed(t *testing.T) []string {
	t.Helper()
	out := []string{}
	for _, ev := range e.events {
		if ev.name != "issue_detail_changed" {
			continue
		}
		id, _ := ev.payload["issue_id"].(string)
		assert.Equal(t, map[string]any{"issue_id": id}, ev.payload)
		assert.Equal(t, model.WebsocketBroadcast{TeamId: teamID}, ev.to)
		out = append(out, id)
	}
	return out
}

// noticed lists who got a live inbox item, sorted, and checks each item went to
// its own user only.
func (e *itEdgeEnv) noticed(t *testing.T) []string {
	t.Helper()
	out := []string{}
	for _, ev := range e.events {
		if ev.name == "inbox_item" {
			assert.Equal(t, model.WebsocketBroadcast{UserId: ev.to.UserId}, ev.to)
			item, _ := ev.payload["item"].(map[string]any)
			assert.Equal(t, ev.to.UserId, item["user_id"])
			out = append(out, ev.to.UserId)
		}
	}
	slices.Sort(out)
	return out
}

type itEdgeRoute struct {
	name, method, path, body string
	want                     int
	call                     string   // the store call after access; %u is the caller
	changed                  []string // issues announced
	who                      string   // "" every member, "owner", or "owner+admin"
}

func itEdgeRoutes() []itEdgeRoute {
	one, both, body := []string{issueID}, []string{issueID, blockerID}, `{"message":"hello"}`
	return []itEdgeRoute{
		{"list comments", "GET", icList, "", 200, "comments " + issueID, []string{}, ""},
		{"comment", "POST", icList, body, 201, "comment " + issueID + " %u", one, ""},
		{"edit comment", "PATCH", icPath, body, 200, "edit " + icID, one, "owner"},
		{"delete comment", "DELETE", icPath, "", 204, "uncomment " + icID, one, "owner+admin"},
		{"list files", "GET", ifList, "", 200, "files " + issueID, []string{}, ""},
		{"upload", "POST", ifList + "?name=a.txt", "data", 201, "file " + issueID + " %u", one, ""},
		{"download", "GET", ifDownload, "", 200, "", []string{}, ""},
		{"delete file", "DELETE", ifPath, "", 204, "unfile " + dfFile, one, "owner+admin"},
		{"list links", "GET", ibList, "", 200, "blocks " + issueID, []string{}, ""},
		{"link", "POST", ibList, `{"blocked_by_id":"` + blockerID + `"}`, 201, "block " + issueID + " " + blockerID + " %u", both, ""},
		{"unlink", "DELETE", ibList + "/" + blockerID, "", 204, "unblock " + issueID + " " + blockerID, both, ""},
	}
}

func (r itEdgeRoute) byRow() bool { return r.path == icPath || strings.HasPrefix(r.path, ifPath) }

// nothing asserts that a refused request read no body, wrote and announced
// nothing, and told the caller nothing.
func (e *itEdgeEnv) nothing(t *testing.T, w *httptest.ResponseRecorder, body *svEdgeBody) {
	t.Helper()
	assert.False(t, body.read, "the body was read before access was decided")
	assert.Empty(t, e.st.wrote())
	assert.Zero(t, e.blobs.puts)
	assert.Empty(t, e.blobs.getID)
	assert.Empty(t, e.events)
	assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
	for _, text := range []string{itEdgeText, "secret", dfInfo, "x.html"} {
		assert.NotContains(t, w.Body.String(), text)
	}
}

// ---- access, for all routes of the issue page ----

func TestIssueTalkEdgeRights(t *testing.T) {
	for _, rt := range itEdgeRoutes() {
		for user, allowed := range map[string]bool{
			itEdgeMember:   rt.who == "",
			itEdgeOwner:    true,
			itEdgeAdmin:    rt.who != "owner",
			itEdgeStranger: false,
			itEdgeGone:     false,
		} {
			t.Run(rt.name+"/"+user, func(t *testing.T) {
				e := itEdgeSetup(t)
				if user == itEdgeGone {
					e.st.owner = user
				}
				if !allowed {
					body := &svEdgeBody{}
					w := svEdgeDo(e.p, rt.method, rt.path, user, body)
					assert.Equal(t, 403, w.Code)
					assert.JSONEq(t, `{"error":"forbidden"}`, w.Body.String())
					e.nothing(t, w, body)
					return
				}
				w := e.do(rt.method, rt.path, "  "+user+" ", rt.body)
				require.Equal(t, rt.want, w.Code, w.Body.String())
				if rt.call != "" {
					assert.Contains(t, e.st.calls, strings.ReplaceAll(rt.call, "%u", user))
				}
				assert.Equal(t, rt.changed, e.changed(t))
				assert.Len(t, e.events, len(rt.changed), "nobody else is addressed")
				if rt.want == 204 {
					assert.Empty(t, w.Body.String())
				}
				assert.Empty(t, e.logs())
			})
		}
	}
}

func TestIssueTalkEdgeAccessBeforeBody(t *testing.T) {
	missing := strings.Repeat("z", 26)
	for _, c := range []struct {
		name, user string
		id         string // replaces the first id in the path
		setup      func(*itEdgeEnv)
		want       int
		rowOnly    bool // routes that start from a comment or file
	}{
		{"no user", "", "", nil, 401, false},
		{"blank user", " \t ", "bad", nil, 401, false},
		{"no issue store", itEdgeOwner, "", func(e *itEdgeEnv) { e.p.issues = nil }, 503, false},
		{"no talk stores", itEdgeOwner, "", func(e *itEdgeEnv) { e.p.issueComments, e.p.issueFiles, e.p.issueBlocks = nil, nil, nil }, 503, false},
		{"no project store", itEdgeOwner, "", func(e *itEdgeEnv) { e.p.store = nil }, 503, false},
		{"short id", itEdgeOwner, strings.Repeat("a", 25), nil, 400, false},
		{"long id", itEdgeOwner, strings.Repeat("a", 27), nil, 400, false},
		{"id with a quote", itEdgeStranger, strings.Repeat("a", 25) + "'", nil, 400, false},
		{"missing", itEdgeOwner, missing, nil, 404, false},
		{"missing, stranger", itEdgeStranger, missing, nil, 404, false},
		{"missing without an error", itEdgeOwner, "", func(e *itEdgeEnv) { e.st.none = true }, 404, true},
		{"deleted issue", itEdgeOwner, "", func(e *itEdgeEnv) { e.iss.err = store.ErrNotFound }, 404, false},
		{"deleted project", itEdgeOwner, "", func(e *itEdgeEnv) { e.proj.getErr = store.ErrNotFound }, 404, false},
		{"issue load error", itEdgeOwner, "", func(e *itEdgeEnv) { e.iss.err = errors.New(itEdgeSecret) }, 500, false},
		{"row load error", itEdgeOwner, "", func(e *itEdgeEnv) {
			e.st.errs["getcomment"], e.st.errs["getfile"] = errors.New(itEdgeSecret), errors.New(itEdgeSecret)
		}, 500, true},
	} {
		for _, rt := range itEdgeRoutes() {
			if c.rowOnly && !rt.byRow() {
				continue
			}
			t.Run(c.name+"/"+rt.name, func(t *testing.T) {
				e := itEdgeSetup(t)
				if c.setup != nil {
					c.setup(e)
				}
				path := rt.path
				if c.id != "" {
					path = strings.NewReplacer(issueID, c.id, icID, c.id, dfFile, c.id).Replace(path)
				}
				body := &svEdgeBody{}
				w := svEdgeDo(e.p, rt.method, path, c.user, body)
				assert.Equal(t, c.want, w.Code, w.Body.String())
				e.nothing(t, w, body)
			})
		}
	}
	// Files also need somewhere to keep the bytes.
	for _, rt := range itEdgeRoutes() {
		if strings.Contains(rt.path, "file") {
			e := itEdgeSetup(t)
			e.p.blobs = nil
			assert.Equal(t, 503, e.do(rt.method, rt.path, itEdgeOwner, rt.body).Code, rt.name)
		}
	}
}

func TestIssueTalkEdgeWrongMethods(t *testing.T) {
	allowed := map[string][]string{}
	for _, rt := range itEdgeRoutes() {
		path, _, _ := strings.Cut(rt.path, "?")
		allowed[path] = append(allowed[path], rt.method)
	}
	require.Len(t, allowed, 7)
	e := itEdgeSetup(t)
	for path, methods := range allowed {
		for _, m := range []string{"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"} {
			if !slices.Contains(methods, m) {
				assert.Equal(t, 405, e.do(m, path, itEdgeOwner, "x").Code, "%s %s", m, path)
			}
		}
	}
	assert.Empty(t, e.st.calls)
}

func TestIssueTalkEdgeStoreErrors(t *testing.T) {
	for _, rt := range itEdgeRoutes() {
		if rt.call == "" {
			continue // the download has its own test
		}
		for err, want := range map[error]int{
			store.ErrInvalid: 400, store.ErrNotFound: 404, store.ErrConflict: 409, store.ErrRetry: 409, errors.New(itEdgeSecret): 500,
		} {
			t.Run(rt.name+"/"+strconv.Itoa(want)+err.Error()[:3], func(t *testing.T) {
				e := itEdgeSetup(t)
				e.api.On("LogWarn", mock.Anything, "file_info_id", dfInfo, "error", mock.Anything).Return().Maybe()
				op, _, _ := strings.Cut(rt.call, " ")
				e.st.errs[op] = err
				w := e.do(rt.method, rt.path, itEdgeOwner, rt.body)
				assert.Equal(t, want, w.Code, w.Body.String())
				assert.NotContains(t, w.Body.String(), "secret")
				assert.NotContains(t, w.Body.String(), itEdgeText)
				assert.Empty(t, e.events, "a failed call announces nothing")
				assert.Equal(t, want == 500, len(e.logs()) == 1, "%v", e.logs())
			})
		}
	}
}

func TestIssueTalkEdgeRefusedBodies(t *testing.T) {
	const good = `{"FIELD":"abc"}`
	bodies := map[string]struct {
		body string
		want int
	}{
		"empty":          {"", 400},
		"not JSON":       {"message=abc", 400},
		"cut off":        {good[:len(good)-1], 400},
		"two values":     {good + good, 400},
		"trailing text":  {good + " x", 400},
		"array":          {"[" + good + "]", 400},
		"string":         {`"abc"`, 400},
		"wrong type":     {`{"FIELD":5}`, 400},
		"object":         {`{"FIELD":{"a":"b"}}`, 400},
		"unknown field":  {`{"FIELD":"abc","html":"x"}`, 400},
		"someone else":   {`{"FIELD":"abc","user_id":"` + itEdgeMember + `"}`, 400},
		"another issue":  {`{"FIELD":"abc","issue_id":"` + blockerID + `"}`, 400},
		"nested unknown": {`{"FIELD":"abc","mentions":["owner"]}`, 400},
		"over 64 KB":     {`{"FIELD":"` + strings.Repeat("a", 64<<10) + `"}`, 413},
	}
	for _, rt := range itEdgeRoutes() {
		field := map[string]string{"comment": "message", "edit comment": "message", "link": "blocked_by_id"}[rt.name]
		if field == "" {
			continue
		}
		for name, c := range bodies {
			t.Run(rt.name+"/"+name, func(t *testing.T) {
				e := itEdgeSetup(t)
				w := e.do(rt.method, rt.path, itEdgeOwner, strings.ReplaceAll(c.body, "FIELD", field))
				assert.Equal(t, c.want, w.Code, w.Body.String())
				assert.Empty(t, e.st.wrote())
				assert.Empty(t, e.events)
			})
		}
	}
}

// Nothing on the issue page but a title, description or status reaches GitHub.
func TestIssueTalkEdgeNeverPushesToGithub(t *testing.T) {
	e := itEdgeSetup(t)
	for _, rt := range itEdgeRoutes() {
		require.Equal(t, rt.want, e.do(rt.method, rt.path, itEdgeOwner, rt.body).Code, rt.name)
	}
	time.Sleep(200 * time.Millisecond) // a push runs in the background
	assert.Zero(t, e.pushes.Load())
	assert.Nil(t, e.iss.patch.Title)
	assert.Equal(t, store.IssuePatch{}, e.iss.patch, "the issue row is not written")

	require.Equal(t, 200, e.do("PATCH", issuePath, itEdgeOwner, `{"title":"new"}`).Code)
	assert.Eventually(t, func() bool { return e.pushes.Load() == 1 }, 5*time.Second, 5*time.Millisecond, "a title does")
}

// ---- comments ----

func TestIssueCommentEdgeShapeAndText(t *testing.T) {
	e := itEdgeSetup(t)
	w := e.do("GET", icList, itEdgeMember, "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `[{"id":"`+icID+`","issue_id":"`+issueID+`","user_id":"`+itEdgeOwner+`","message":"`+itEdgeText+`","create_at":7,"update_at":7,"delete_at":0}]`, w.Body.String())

	// HTML is neither changed nor interpreted, and line breaks stay.
	msg := "<script>alert(1)</script>\n\n**bold** & \"quoted\""
	raw, err := json.Marshal(map[string]string{"message": msg})
	require.NoError(t, err)
	for _, r := range [][2]string{{"POST", icList}, {"PATCH", icPath}} {
		var c store.IssueComment
		w = e.do(r[0], r[1], itEdgeOwner, string(raw))
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &c), w.Body.String())
		assert.Equal(t, msg, c.Message)
	}
}

// The body limit leaves room for the longest comment, however it is encoded.
func TestIssueCommentEdgeLimitIsInCharacters(t *testing.T) {
	for _, char := range []string{"a", "é", "😀", `\ud83d\ude00`, `\u0001`} {
		for n, want := range map[int]int{1: 201, 4000: 201, 4001: 400} {
			e := itEdgeSetup(t)
			w := e.do("POST", icList, itEdgeOwner, `{"message":"`+strings.Repeat(char, n)+`"}`)
			assert.Equal(t, want, w.Code, "%s x %d", char, n)
			assert.Len(t, e.events, map[int]int{201: 1, 400: 0}[want])
		}
	}
	for _, body := range []string{`{}`, `null`, `{"message":null}`, `{"message":""}`, `{"message":" \n\t "}`} {
		e := itEdgeSetup(t)
		assert.Equal(t, 400, e.do("POST", icList, itEdgeOwner, body).Code, body)
		assert.Equal(t, 400, e.do("PATCH", icPath, itEdgeOwner, body).Code, body)
		assert.Empty(t, e.events, body)
	}
}

func TestIssueCommentEdgeWhoIsTold(t *testing.T) {
	for _, c := range []struct {
		name, writer, message, assignee string
		authors, want                   []string
	}{
		{"nobody", itEdgeOwner, "hello", "", nil, nil},
		{"the writer in every role", itEdgeOwner, "me @owner", itEdgeOwner, []string{itEdgeOwner}, nil},
		{"mentioned", itEdgeOwner, "@member", "", nil, []string{itEdgeMember}},
		{"mentioned twice, any case", itEdgeOwner, "@Member and @MEMBER.", "", nil, []string{itEdgeMember}},
		{"assignee", itEdgeOwner, "x", itEdgeMember, nil, []string{itEdgeMember}},
		{"earlier writer", itEdgeOwner, "x", "", []string{itEdgeMember, itEdgeOwner}, []string{itEdgeMember}},
		{"one person in all three roles", itEdgeOwner, "@member", itEdgeMember, []string{itEdgeMember}, []string{itEdgeMember}},
		{"three people", itEdgeMember, "@owner", itEdgeAdmin, []string{itEdgeMember, itEdgeAdmin, itEdgeOwner}, []string{itEdgeAdmin, itEdgeOwner}},
		{"bot, former and outside people mentioned", itEdgeOwner, "@robot @off @gone @stranger @nobody", "", nil, nil},
		{"a bot is the assignee", itEdgeOwner, "x", "robot", nil, nil},
		{"a former member is the assignee", itEdgeOwner, "x", itEdgeGone, nil, nil},
		{"former, outside and bot writers", itEdgeOwner, "x", "", []string{"off", itEdgeStranger, "robot", itEdgeGone}, nil},
		{"everybody words", itEdgeOwner, "@all @here @channel", "", nil, nil},
		{"an address and code", itEdgeOwner, "a@member and `@admin`", "", nil, nil},
	} {
		t.Run(c.name, func(t *testing.T) {
			e := itEdgeSetup(t)
			e.iss.issue.AssigneeID, e.st.authors = c.assignee, c.authors
			w := e.do("POST", icList, c.writer, `{"message":"`+c.message+`"}`)
			require.Equal(t, 201, w.Code, w.Body.String())
			assert.Equal(t, append([]string{}, c.want...), e.noticed(t))
			assert.Equal(t, []string{issueID}, e.changed(t))
			assert.Equal(t, "issue_detail_changed", e.events[0].name)
			for _, call := range e.st.calls {
				for _, u := range []string{"robot", "off", itEdgeGone, itEdgeStranger} {
					assert.False(t, strings.HasPrefix(call, "notify") && strings.Contains(call, u), call)
				}
			}
			assert.Empty(t, e.logs())
		})
	}
}

func TestIssueCommentEdgeMentionCap(t *testing.T) {
	e := itEdgeSetup(t)
	var b strings.Builder
	for i := range 21 {
		b.WriteString("@u" + strconv.Itoa(i) + " ")
	}
	require.Equal(t, 201, e.do("POST", icList, itEdgeOwner, `{"message":"`+b.String()+`"}`).Code)
	require.Len(t, e.names, 1)
	assert.Len(t, e.names[0], 20)
}

// An edit tells the people it adds, judged by the text the store replaced.
func TestIssueCommentEdgeEditTellsNewPeopleOnly(t *testing.T) {
	for _, c := range []struct {
		name, prev, message string
		same                bool
		told                []string
		want                []string
	}{
		{"nobody new", "@member hi", "@member hello", false, nil, nil},
		{"the same person in another case", "@member", "@MEMBER!", false, nil, nil},
		{"one more", "@member", "@member @admin", false, nil, []string{itEdgeAdmin}},
		{"a mention removed", "@member", "nobody", false, nil, nil},
		{"already told in another role", "hi", "@member", false, []string{itEdgeMember}, nil},
		{"the writer", "hi", "@owner", false, nil, nil},
		{"no change", "", "@member", true, nil, nil},
		{"bots and outsiders", "", "@robot @off @gone @stranger", false, nil, nil},
	} {
		t.Run(c.name, func(t *testing.T) {
			e := itEdgeSetup(t)
			// Neither role is told about an edit.
			e.iss.issue.AssigneeID, e.st.authors = itEdgeAdmin, []string{itEdgeMember}
			e.st.prev, e.st.same = c.prev, c.same
			for _, u := range c.told {
				e.st.told[u] = true
			}
			w := e.do("PATCH", icPath, itEdgeOwner, `{"message":"`+c.message+`"}`)
			require.Equal(t, 200, w.Code, w.Body.String())
			assert.Equal(t, append([]string{}, c.want...), e.noticed(t))
			assert.Equal(t, !c.same, len(e.changed(t)) == 1)
			assert.NotContains(t, e.st.calls, "authors "+issueID)
		})
	}
}

// The comment is saved before anybody is told, so nothing that goes wrong
// afterwards may turn the answer into an error or silence the others.
func TestIssueCommentEdgeNoticeFailures(t *testing.T) {
	boom := errors.New(itEdgeSecret)
	for _, c := range []struct {
		name  string
		setup func(*itEdgeEnv)
		want  []string
	}{
		{"authors unknown", func(e *itEdgeEnv) { e.st.errs["authors"] = boom }, []string{itEdgeAdmin, itEdgeMember}},
		{"authors panic", func(e *itEdgeEnv) { e.st.panics["authors"] = true }, nil},
		{"notices fail", func(e *itEdgeEnv) { e.st.errs["notify"] = boom }, nil},
		{"comment deleted meanwhile", func(e *itEdgeEnv) { e.st.errs["notify"] = store.ErrNotFound }, nil},
		{"notices panic", func(e *itEdgeEnv) { e.st.panics["notify"] = true }, nil},
	} {
		t.Run(c.name, func(t *testing.T) {
			e := itEdgeSetup(t)
			e.iss.issue.AssigneeID = itEdgeAdmin
			c.setup(e)
			w := e.do("POST", icList, itEdgeOwner, `{"message":"@member"}`)
			assert.Equal(t, 201, w.Code)
			assert.Contains(t, w.Body.String(), `"message":"@member"`)
			assert.Equal(t, []string{issueID}, e.changed(t))
			assert.Equal(t, append([]string{}, c.want...), e.noticed(t))
			assert.Len(t, e.logs(), 1)
			assert.NotContains(t, w.Body.String(), "secret")
		})
	}
	for _, fail := range []func(*itEdgeEnv){
		func(e *itEdgeEnv) { e.st.errs["notify"] = boom },
		func(e *itEdgeEnv) { e.st.panics["notify"] = true },
	} {
		e := itEdgeSetup(t)
		fail(e)
		assert.Equal(t, 200, e.do("PATCH", icPath, itEdgeOwner, `{"message":"@member"}`).Code)
		assert.Equal(t, []string{issueID}, e.changed(t))
		assert.Len(t, e.logs(), 1)
	}
}

// itEdgeForget drops the answers set up for one API method.
func itEdgeForget(e *itEdgeEnv, method string) {
	e.api.ExpectedCalls = slices.DeleteFunc(e.api.ExpectedCalls, func(c *mock.Call) bool { return c.Method == method })
}

// itEdgeNoUsers answers the named lookup with an error.
func itEdgeNoUsers(e *itEdgeEnv, method string) {
	itEdgeForget(e, method)
	e.api.On(method, mock.Anything).Return(nil, model.NewAppError("x", "down", nil, itEdgeSecret, 500))
}

func TestIssueCommentEdgeOneLookupFails(t *testing.T) {
	for method, want := range map[string]string{"GetUsersByUsernames": itEdgeAdmin, "GetUsersByIds": itEdgeMember} {
		e := itEdgeSetup(t)
		e.iss.issue.AssigneeID = itEdgeAdmin
		itEdgeNoUsers(e, method)
		assert.Equal(t, 201, e.do("POST", icList, itEdgeOwner, `{"message":"@member"}`).Code, method)
		assert.Equal(t, []string{want}, e.noticed(t), method)
		assert.Len(t, e.logs(), 1, method)
	}
}

// A log call that fails while a notice failure is reported is caught too.
func TestIssueCommentEdgeLoggerFailsOnce(t *testing.T) {
	e := itEdgeSetup(t)
	e.iss.issue.AssigneeID = itEdgeAdmin
	e.st.errs["notify"] = errors.New("db down")
	itEdgeForget(e, "LogError")
	calls := 0
	e.api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).
		Run(func(mock.Arguments) {
			if calls++; calls == 1 {
				panic("log is full")
			}
		}).Return()
	w := e.do("POST", icList, itEdgeOwner, `{"message":"hi"}`)
	assert.Equal(t, 201, w.Code, w.Body.String())
	assert.Equal(t, 2, calls)
}

// The store decides on the row as it is now: a comment that went away between
// the check and the write is a 404, never a 204 or a second event.
func TestIssueCommentEdgeGoneBetweenCheckAndWrite(t *testing.T) {
	e := itEdgeSetup(t)
	maps.Copy(e.st.errs, map[string]error{"edit": store.ErrNotFound, "uncomment": store.ErrNotFound})
	assert.Equal(t, 404, e.do("PATCH", icPath, itEdgeOwner, `{"message":"x"}`).Code)
	assert.Equal(t, 404, e.do("DELETE", icPath, itEdgeAdmin, "").Code)
	assert.Empty(t, e.events)
}
