package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	dcEdgeSecret   = "pq: relation secret_table at /srv/data"
	dcEdgeInternal = `{"error":"internal error"}`
)

var dcEdgeStatuses = []string{"review", "effective", "superseded", "rejected", "withdrawn", "retired"}

// dcEdgeStore adds failures, call records and a changed release to
// fakeDocControl. Writes return the status in after, reads the one in status.
type dcEdgeStore struct {
	*fakeDocControl
	errs    map[string]error
	calls   []string
	team    string
	after   string
	number  int
	readers []store.DocSignoff
}

func (f *dcEdgeStore) note(op string, args ...string) error {
	f.calls = append(f.calls, strings.Join(append([]string{op}, args...), " "))
	return f.errs[op]
}

func (f *dcEdgeStore) rel(status string) *store.DocRelease {
	r := f.release()
	r.Number = f.number
	if status != "" {
		r.Status = status
	}
	if f.team != "" {
		r.TeamID = f.team
	}
	return r
}

func (f *dcEdgeStore) SubmitDocRelease(_ context.Context, in store.DocReleaseInput) (*store.DocRelease, error) {
	f.submit = &in
	if err := f.note("submit", in.DocID, in.UserID); err != nil {
		return nil, err
	}
	return f.rel(f.after), nil
}

func (f *dcEdgeStore) ListDocReleases(_ context.Context, docID, userID string) ([]*store.DocRelease, error) {
	if err := f.note("list", docID, userID); err != nil {
		return nil, err
	}
	return []*store.DocRelease{f.rel("")}, nil
}

func (f *dcEdgeStore) GetDocRelease(ctx context.Context, id, userID string) (*store.DocReleaseDetail, error) {
	if err := f.note("get", id, userID); err != nil {
		return nil, err
	}
	d, err := f.fakeDocControl.GetDocRelease(ctx, id, userID)
	if d != nil {
		d.Release = f.rel("")
	}
	return d, err
}

func (f *dcEdgeStore) ListDocReaders(_ context.Context, id string) ([]store.DocSignoff, error) {
	if err := f.note("readers", id); err != nil {
		return nil, err
	}
	return append([]store.DocSignoff{}, f.readers...), nil // the store never returns nil
}

func (f *dcEdgeStore) SignDocRelease(_ context.Context, id, userID, decision, note string) (*store.DocRelease, error) {
	if err := f.note("sign", id, userID, decision, note); err != nil {
		return nil, err
	}
	return f.rel(f.after), nil
}

func (f *dcEdgeStore) CloseDocRelease(_ context.Context, id, userID, expected string) (*store.DocRelease, error) {
	if err := f.note("close", id, userID, expected); err != nil {
		return nil, err
	}
	return f.rel(f.after), nil
}

// wrote reports the write calls that reached the store.
func (f *dcEdgeStore) wrote() []string {
	return slices.DeleteFunc(slices.Clone(f.calls), func(c string) bool {
		op, _, _ := strings.Cut(c, " ")
		return op != "submit" && op != "sign" && op != "close"
	})
}

// dcEdgePlugin mocks neither GetUsersByIds nor GetUsersInTeam, so a lookup that
// a test does not expect panics.
func dcEdgePlugin(t *testing.T, admin bool) (*Plugin, *dcEdgeStore, *plugintest.API) {
	t.Helper()
	p, dc, api := dcPlugin(t, admin)
	st := &dcEdgeStore{fakeDocControl: dc, errs: map[string]error{}}
	p.docControl = st
	return p, st, api
}

func dcEdgeAppErr() *model.AppError {
	return model.NewAppError("where", "some.id", nil, dcEdgeSecret, http.StatusInternalServerError)
}

func dcEdgeSubmitBody(t *testing.T, ids ...string) string {
	t.Helper()
	b, err := json.Marshal(map[string]any{"version": 3, "approver_ids": ids})
	require.NoError(t, err)
	return string(b)
}

func dcEdgeReader(id string) store.DocSignoff {
	return store.DocSignoff{UserID: id, Role: "reader", State: "read", SignedAt: 7}
}

func dcEdgePages(api *plugintest.API, pages ...[]*model.User) {
	for i, users := range pages {
		api.On("GetUsersInTeam", teamID, i, teamMemberPageSize).Return(users, nil).Once()
	}
}

func dcEdgeIDs(users []*model.User) []string {
	ids := make([]string, len(users))
	for i, u := range users {
		ids[i] = u.Id
	}
	return ids
}

// dcEdgeBody records whether a handler read it.
type dcEdgeBody struct{ read bool }

func (b *dcEdgeBody) Read([]byte) (int, error) {
	b.read = true
	return 0, io.EOF
}

// ---- access ----

func TestDocControlEdgeAPIAccessBeforeBody(t *testing.T) {
	type setup func(p *Plugin, st *dcEdgeStore)
	loadErr := func(err error) setup {
		return func(p *Plugin, st *dcEdgeStore) {
			p.docs, st.errs["get"] = &fakeDocs{getErr: err}, err
		}
	}
	for _, c := range []struct {
		name, user string
		id         string // replaces the id in the path
		setup      setup
		want       int
	}{
		{"no user", "", "", nil, 401},
		{"blank user", "  ", "", nil, 401},
		{"no user, no store", "", "", func(p *Plugin, _ *dcEdgeStore) { p.docControl = nil }, 401},
		{"non-member", tmGone, "", nil, 403},
		{"short id", toMe, strings.Repeat("a", 25), nil, 400},
		{"long id", toMe, strings.Repeat("a", 27), nil, 400},
		{"symbol in id", toMe, strings.Repeat("a", 25) + "-", nil, 400},
		{"bad id, non-member", tmGone, "bad", nil, 400},
		{"missing", toMe, "", loadErr(store.ErrNotFound), 404},
		{"missing, non-member", tmGone, "", loadErr(store.ErrNotFound), 404},
		{"load error", toMe, "", loadErr(errors.New(dcEdgeSecret)), 500},
		{"nil doc control", toMe, "", func(p *Plugin, _ *dcEdgeStore) { p.docControl = nil }, 503},
		{"nil docs", toMe, "", func(p *Plugin, _ *dcEdgeStore) { p.docs = nil }, 503},
		{"nil store", toMe, "", func(p *Plugin, _ *dcEdgeStore) { p.store = nil }, 503},
	} {
		for _, rt := range dcRoutes() {
			t.Run(c.name+"/"+rt.method+" "+rt.path, func(t *testing.T) {
				p, st, _ := dcEdgePlugin(t, true)
				if c.setup != nil {
					c.setup(p, st)
				}
				path := rt.path
				if c.id != "" {
					path = strings.NewReplacer(dcRelID, c.id, docIDc, c.id).Replace(path)
				}
				body := &dcEdgeBody{}
				req := httptest.NewRequest(rt.method, path, body)
				if c.user != "" {
					req.Header.Set("Mattermost-User-ID", c.user)
				}
				w := httptest.NewRecorder()
				p.ServeHTTP(nil, w, req)
				assert.Equal(t, c.want, w.Code, w.Body.String())
				assert.NotContains(t, w.Body.String(), "secret")
				assert.False(t, body.read, "the body was read before access was decided")
				for _, call := range st.calls {
					assert.True(t, strings.HasPrefix(call, "get "), "store reached: %s", call)
				}
			})
		}
	}
}

func TestDocControlEdgeAPIMethods(t *testing.T) {
	p, st, _ := dcEdgePlugin(t, true)
	for _, c := range [][2]string{
		{"DELETE", dcDocPath}, {"PATCH", dcDocPath},
		{"DELETE", dcBase + dcRelID}, {"PATCH", dcBase + dcRelID}, {"PUT", dcBase + dcRelID}, {"POST", dcBase + dcRelID},
		{"POST", dcBase + dcRelID + "/readers"}, {"GET", dcBase + dcRelID + "/sign"}, {"GET", dcBase + dcRelID + "/close"},
	} {
		assert.Equal(t, 405, projReq(p, c[0], c[1], toMe, "{}").Code, "%v", c)
	}
	assert.Empty(t, st.calls)
}

// The team comes from the stored release: rights in another team do not count.
func TestDocControlEdgeAPIReleaseTeam(t *testing.T) {
	for _, rt := range dcRoutes()[2:] {
		p, st, api := dcEdgePlugin(t, true)
		st.team = model.NewId()
		api.On("HasPermissionToTeam", toMe, st.team, model.PermissionViewTeam).Return(false)
		assert.Equal(t, 403, projReq(p, rt.method, rt.path+"?team_id="+teamID, toMe, rt.body).Code, rt.path)
		assert.Empty(t, st.wrote())
	}
}

// ---- bodies ----

func TestDocControlEdgeAPIStrictBodies(t *testing.T) {
	sign, ok := dcBase+dcRelID+"/sign", `{"decision":"approve"}`
	submit := dcEdgeSubmitBody(t, dcApprover)
	with := func(body, field string) string { return strings.TrimSuffix(body, "}") + "," + field + "}" }
	bad := map[string][]string{dcDocPath: nil, sign: nil}
	for path, body := range map[string]string{dcDocPath: submit, sign: ok} {
		bad[path] = append(bad[path], "", " \n", "{", "[]", `"x"`, "1", "["+body+"]",
			body+body, body+" x", body+"]", body+"null", body+" {}",
			with(body, `"reader_ids":["`+toMe+`"]`), with(body, `"user_id":"`+dcApprover+`"`),
			with(body, `"status":"effective"`), with(body, `"x":null`))
	}
	bad[dcDocPath] = append(bad[dcDocPath],
		`{"version":"3","approver_ids":["`+dcApprover+`"]}`, `{"version":3.5,"approver_ids":["`+dcApprover+`"]}`,
		`{"version":1e40,"approver_ids":["`+dcApprover+`"]}`, with(submit, `"change_note":1`),
		`{"version":3,"approver_ids":"`+dcApprover+`"}`, `{"version":3,"approver_ids":[1]}`, `{"version":3,"approver_ids":{}}`,
		with(submit, `"doc_id":"`+docIDc+`"`), with(submit, `"submitted_by":"`+dcApprover+`"`))
	bad[sign] = append(bad[sign], `{"decision":1}`, `{"decision":["approve"]}`, with(ok, `"note":1`), with(ok, `"note":{}`),
		with(ok, `"release_id":"`+dcRelID+`"`), with(ok, `"role":"approver"`))
	for path, bodies := range bad {
		p, st, _ := dcEdgePlugin(t, true)
		for _, body := range bodies {
			w := projReq(p, http.MethodPost, path, toMe, body)
			assert.Equal(t, 400, w.Code, "%s %s", path, body)
			assert.JSONEq(t, `{"error":"invalid JSON body"}`, w.Body.String(), body)
		}
		assert.Empty(t, st.wrote(), path)
	}
}

func TestDocControlEdgeAPIBodySizeLimit(t *testing.T) {
	const limit = 32 << 10
	for path, start := range map[string]string{
		dcDocPath:                  `{"version":3,"approver_ids":["` + dcApprover + `"],"change_note":"`,
		dcBase + dcRelID + "/sign": `{"decision":"approve","note":"`,
	} {
		p, st, api := dcEdgePlugin(t, false)
		dcLookup(api, dcUser(dcApprover))
		want := 200
		if path == dcDocPath {
			want = 201
		}
		fits := start + strings.Repeat("a", limit-len(start)-2) + `"}`
		require.Len(t, fits, limit)
		assert.Equal(t, want, projReq(p, http.MethodPost, path, toMe, fits).Code, "exactly 32 KiB: %s", path)
		require.Len(t, st.wrote(), 1)

		field := start + strings.Repeat("a", limit-len(start)-1) + `"}`
		require.Len(t, field, limit+1)
		assert.Equal(t, 413, projReq(p, http.MethodPost, path, toMe, field).Code, "one byte over: %s", path)
		padded := start + `"}` + strings.Repeat(" ", limit)
		assert.Equal(t, 413, projReq(p, http.MethodPost, path, toMe, padded).Code, "padding counts too: %s", path)
		assert.Len(t, st.wrote(), 1)
	}
}

// ---- submit ----

func TestDocControlEdgeAPIApproverLimits(t *testing.T) {
	users := make([]*model.User, 21)
	for i := range users {
		users[i] = dcUser(fmt.Sprintf("appr%022d", 20-i)) // not in id order
	}
	ids := dcEdgeIDs(users)
	for _, c := range []struct {
		name  string
		ids   []string
		want  int
		found int
	}{
		{"one", ids[:1], 201, 1},
		{"twenty", ids[:20], 201, 20},
		{"twenty and duplicates", append(slices.Clone(ids[:20]), ids[:5]...), 201, 20},
		{"twenty-one", ids, 400, 0},
		{"one bad id among good ones", append(slices.Clone(ids[:3]), "bad"), 400, 0},
		{"empty id", []string{ids[0], ""}, 400, 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			p, st, api := dcEdgePlugin(t, false)
			for _, id := range ids {
				api.On("HasPermissionToTeam", id, teamID, model.PermissionViewTeam).Return(true).Maybe()
			}
			if c.want == 201 { // otherwise no lookup may happen
				dcLookup(api, users...)
			}
			w := projReq(p, http.MethodPost, dcDocPath, toMe, dcEdgeSubmitBody(t, c.ids...))
			require.Equal(t, c.want, w.Code, w.Body.String())
			if c.want != 201 {
				assert.Empty(t, st.wrote())
				return
			}
			assert.ElementsMatch(t, ids[:c.found], st.submit.ApproverIDs)
			assert.Equal(t, toMe, st.submit.UserID)
			api.AssertNumberOfCalls(t, "GetUsersByIds", 1)
		})
	}
}

// One bad approver refuses the whole list; the others are not quietly kept.
func TestDocControlEdgeAPIOneBadApprover(t *testing.T) {
	odd := model.NewId()
	for name, found := range map[string][]*model.User{
		"unknown":     nil,
		"deactivated": {{Id: odd, DeleteAt: 1}},
		"bot":         {{Id: odd, IsBot: true}},
		"not in team": {{Id: odd}},
	} {
		good := []*model.User{dcUser(dcApprover), dcUser(dcSubmitter)}
		for _, users := range [][]*model.User{slices.Concat(found, good), slices.Concat(good, found)} {
			p, st, api := dcEdgePlugin(t, true)
			// Only "not in team" lacks the right, so each case has one reason to fail.
			api.On("HasPermissionToTeam", odd, teamID, model.PermissionViewTeam).Return(name != "not in team").Maybe()
			dcLookup(api, users...)
			w := projReq(p, http.MethodPost, dcDocPath, toMe, dcEdgeSubmitBody(t, dcApprover, odd, dcSubmitter))
			assert.Equal(t, 400, w.Code, name)
			assert.NotContains(t, w.Body.String(), "internal", name)
			assert.Empty(t, st.wrote(), name)
		}
	}
}

// The store refuses the submitter as approver, so the handler has to pass the
// caller's id through instead of dropping it, and answer 400.
func TestDocControlEdgeAPISubmitterAsApprover(t *testing.T) {
	p, st, api := dcEdgePlugin(t, false)
	p.docInbox = &dcInbox{}
	dcLookup(api, dcUser(toMe), dcUser(dcApprover))
	st.errs["submit"] = fmt.Errorf("%w: approver_ids must be valid ids other than the submitter", store.ErrInvalid)
	w := projReq(p, http.MethodPost, dcDocPath, toMe, dcEdgeSubmitBody(t, toMe, dcApprover))
	assert.Equal(t, 400, w.Code)
	assert.Contains(t, w.Body.String(), "other than the submitter")
	assert.ElementsMatch(t, []string{toMe, dcApprover}, st.submit.ApproverIDs)
	assert.Empty(t, p.docInbox.(*dcInbox).calls)
}

// ---- sign and close ----

func TestDocControlEdgeAPISignAsCaller(t *testing.T) {
	for _, user := range []string{toMe, dcSubmitter, dcApprover, " " + toMe + " "} {
		for _, decision := range []string{"approve", "reject", "read"} {
			p, st, _ := dcEdgePlugin(t, true)
			w := projReq(p, http.MethodPost, dcBase+dcRelID+"/sign?user_id="+tmGone, user, `{"decision":"`+decision+`","note":"n"}`)
			assert.Equal(t, 200, w.Code)
			assert.Equal(t, []string{"sign " + dcRelID + " " + strings.TrimSpace(user) + " " + decision + " n"}, st.wrote())
		}
	}
}

func TestDocControlEdgeAPICloseMatrix(t *testing.T) {
	for _, status := range dcEdgeStatuses {
		for _, c := range []struct {
			name, user string
			admin      bool
		}{
			{"submitter", dcSubmitter, false},
			{"submitter and admin", dcSubmitter, true},
			{"admin", toMe, true},
			{"member", toMe, false},
			{"approver", dcApprover, false},
		} {
			t.Run(status+"/"+c.name, func(t *testing.T) {
				p, st, api := dcEdgePlugin(t, c.admin)
				st.status, st.after = status, "closed-now"
				want := 409
				switch {
				case status == "review" && (c.admin || c.user == dcSubmitter), status == "effective" && c.admin:
					want = 200
				case status == "review", status == "effective":
					want = 403
				}
				w := projReq(p, http.MethodPost, dcBase+dcRelID+"/close", c.user, "")
				require.Equal(t, want, w.Code, w.Body.String())
				if want != 200 {
					assert.Empty(t, st.wrote())
					return
				}
				assert.Equal(t, []string{"close " + dcRelID + " " + c.user + " " + status}, st.wrote())
				assert.Contains(t, w.Body.String(), `"closed-now"`, "the answer is the closed release")
				if c.user != dcSubmitter || status == "effective" {
					api.AssertCalled(t, "HasPermissionToTeam", c.user, teamID, model.PermissionManageTeam)
				}
			})
		}
	}
}

// ---- errors ----

func TestDocControlEdgeAPIStoreErrors(t *testing.T) {
	routes := map[string]qaRoute{}
	for i, op := range []string{"list", "submit", "get", "readers", "sign", "close"} {
		routes[op] = dcRoutes()[i]
	}
	for _, c := range []struct {
		err  error
		want int
		body string
	}{
		{fmt.Errorf("%w: note is required to reject", store.ErrInvalid), 400, `{"error":"invalid: note is required to reject"}`},
		{fmt.Errorf("%w: already signed", store.ErrConflict), 409, `{"error":"conflict: already signed"}`},
		{fmt.Errorf("%w: %s", store.ErrRetry, dcEdgeSecret), 409, `{"error":"please retry"}`},
		{fmt.Errorf("%w: %s", store.ErrNotFound, dcEdgeSecret), 404, `{"error":"not found"}`},
		{errors.New(dcEdgeSecret), 500, dcEdgeInternal},
		{context.DeadlineExceeded, 500, dcEdgeInternal},
	} {
		for op, rt := range routes {
			p, st, api := dcEdgePlugin(t, true)
			dcLookup(api, dcUser(dcApprover), dcUser(dcSubmitter))
			st.errs[op] = c.err
			w := projReq(p, rt.method, rt.path, toMe, rt.body)
			assert.Equal(t, c.want, w.Code, "%s %v", op, c.err)
			assert.JSONEq(t, c.body, w.Body.String(), op)
		}
	}
}

func TestDocControlEdgeAPIUserLookupErrors(t *testing.T) {
	for _, i := range []int{1, 2, 3} { // submit, detail, readers
		rt := dcRoutes()[i]
		p, st, api := dcEdgePlugin(t, true)
		st.status = "superseded"
		st.readers = []store.DocSignoff{dcEdgeReader(dcApprover)}
		api.On("GetUsersByIds", mock.Anything).Return(nil, dcEdgeAppErr()).Once()
		w := projReq(p, rt.method, rt.path, toMe, rt.body)
		assert.Equal(t, 500, w.Code, rt.path)
		assert.JSONEq(t, dcEdgeInternal, w.Body.String(), rt.path)
		assert.Empty(t, st.wrote(), rt.path)
	}
}

// ---- reads ----

// No status makes list or detail load the team, whoever asks.
func TestDocControlEdgeAPINeverLoadsTeam(t *testing.T) {
	for _, status := range dcEdgeStatuses {
		for _, admin := range []bool{true, false} {
			p, st, api := dcEdgePlugin(t, admin)
			dcLookup(api, dcUser(dcApprover), dcUser(dcSubmitter))
			st.status = status
			w := projReq(p, http.MethodGet, dcDocPath, toMe, "")
			assert.Equal(t, 200, w.Code)
			assert.Contains(t, w.Body.String(), fmt.Sprintf(`"can_admin":%t`, admin))
			assert.Equal(t, 200, projReq(p, http.MethodGet, dcBase+dcRelID, toMe, "").Code)
			assert.Equal(t, []string{"list " + docIDc + " " + toMe, "get " + dcRelID + " " + toMe}, st.calls, "read as the caller")
			api.AssertNotCalled(t, "GetUsersInTeam", mock.Anything, mock.Anything, mock.Anything)
		}
	}
}

func dcEdgeGetReaders(t *testing.T, p *Plugin) dcReaders {
	t.Helper()
	w := projReq(p, http.MethodGet, dcBase+dcRelID+"/readers", toMe, "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.NotContains(t, w.Body.String(), "null", "empty lists are []")
	var out dcReaders
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
	return out
}

func TestDocControlEdgeAPIReadersPaging(t *testing.T) {
	const n = teamMemberPageSize
	require.Equal(t, 200, n)
	bots, gone := dcPage("bbbbbb", n), dcPage("gggggg", n)
	for i := range bots {
		bots[i].IsBot, gone[i].DeleteAt = true, 1
	}
	last := dcPage("zzzzzz", 1)
	for _, c := range []struct {
		name  string
		pages [][]*model.User
		total int
	}{
		{"empty team", [][]*model.User{{}}, 0},
		{"199 is one page", [][]*model.User{dcPage("aaaaaa", n-1)}, n - 1},
		{"exactly 200, then an empty page", [][]*model.User{dcPage("aaaaaa", n), {}}, n},
		{"200, then one", [][]*model.User{dcPage("aaaaaa", n), last}, n + 1},
		{"a first page of bots", [][]*model.User{bots, last}, 1},
		{"bots, then deactivated people", [][]*model.User{slices.Clone(bots), gone, last}, 1},
		{"four full pages", [][]*model.User{dcPage("aaaaaa", n), dcPage("cccccc", n), dcPage("dddddd", n), dcPage("eeeeee", n), {}}, 4 * n},
	} {
		t.Run(c.name, func(t *testing.T) {
			var want []string
			for _, page := range c.pages {
				for _, u := range page {
					if !u.IsBot && u.DeleteAt == 0 {
						want = append(want, u.Id)
					}
				}
			}
			p, st, api := dcEdgePlugin(t, false)
			st.status = "effective"
			cloned := make([][]*model.User, len(c.pages))
			for i := range c.pages {
				cloned[i] = slices.Clone(c.pages[i])
			}
			dcEdgePages(api, cloned...) // each page exactly once
			out := dcEdgeGetReaders(t, p)
			assert.Equal(t, c.total, out.Total)
			assert.ElementsMatch(t, want, out.Missing)
			assert.Empty(t, out.Confirmed)
			assert.Len(t, out.Usernames, c.total)
		})
	}
}

// A rename while paging can return a person on two pages.
func TestDocControlEdgeAPIReadersRepeatedMember(t *testing.T) {
	first := dcPage("aaaaaa", teamMemberPageSize)
	unread, reader := first[5].Id, first[6].Id
	p, st, api := dcEdgePlugin(t, false)
	st.status = "effective"
	st.readers = []store.DocSignoff{dcEdgeReader(reader)}
	dcEdgePages(api, first, []*model.User{dcUser(unread), dcUser(reader)})
	out := dcEdgeGetReaders(t, p)
	assert.Equal(t, teamMemberPageSize, out.Total)
	assert.Len(t, out.Missing, teamMemberPageSize-1)
	seen := map[string]int{}
	for _, id := range out.Missing {
		seen[id]++
	}
	assert.Equal(t, 1, seen[unread])
	assert.Zero(t, seen[reader])
}

// People who left, or were deactivated, keep their row and name but count
// neither in total nor in missing.
func TestDocControlEdgeAPIReadersFormerMembers(t *testing.T) {
	left, off := model.NewId(), model.NewId()
	p, st, api := dcEdgePlugin(t, false)
	st.status = "effective"
	st.readers = []store.DocSignoff{dcEdgeReader(left), dcEdgeReader(toMe), dcEdgeReader(off)}
	dcEdgePages(api, []*model.User{dcUser(toMe), {Id: off, Username: "off", DeleteAt: 1}})
	api.On("GetUsersByIds", mock.MatchedBy(func(ids []string) bool {
		want := []string{left, off}
		slices.Sort(want)
		return slices.Equal(want, slices.Sorted(slices.Values(ids)))
	})).Return([]*model.User{dcUser(left), dcUser(off)}, nil).Once()
	out := dcEdgeGetReaders(t, p)
	assert.Equal(t, 1, out.Total)
	assert.Equal(t, []string{}, out.Missing)
	assert.Equal(t, st.readers, out.Confirmed)
	assert.Equal(t, map[string]string{left: "n" + left, toMe: "n" + toMe, off: "n" + off}, out.Usernames)
}

func TestDocControlEdgeAPIReadersOldRelease(t *testing.T) {
	for _, status := range dcEdgeStatuses {
		if status == "effective" {
			continue
		}
		p, st, api := dcEdgePlugin(t, true)
		st.status = status
		st.readers = []store.DocSignoff{dcEdgeReader(dcApprover)}
		dcLookup(api, dcUser(dcApprover))
		out := dcEdgeGetReaders(t, p)
		assert.Zero(t, out.Total, status)
		assert.Equal(t, []string{}, out.Missing, status)
		assert.Equal(t, st.readers, out.Confirmed, status)
		assert.Equal(t, map[string]string{dcApprover: "n" + dcApprover}, out.Usernames, status)
	}
}

func TestDocControlEdgeAPIReadersSecondPageFails(t *testing.T) {
	p, st, api := dcEdgePlugin(t, false)
	st.status = "effective"
	dcEdgePages(api, dcPage("aaaaaa", teamMemberPageSize))
	api.On("GetUsersInTeam", teamID, 1, teamMemberPageSize).Return(nil, dcEdgeAppErr()).Once()
	w := projReq(p, http.MethodGet, dcBase+dcRelID+"/readers", toMe, "")
	assert.Equal(t, 500, w.Code)
	assert.JSONEq(t, dcEdgeInternal, w.Body.String(), "never a partial list")
}

// ---- JSON shape ----

// dcEdgeTSKeys returns the field names of an exported type in the web app.
func dcEdgeTSKeys(t *testing.T, name string) []string {
	t.Helper()
	src, err := os.ReadFile("../../webapp/workbench/src/types.ts")
	require.NoError(t, err)
	m := regexp.MustCompile(`(?s)export type ` + name + ` = \{\n(.*?)\n\};`).FindStringSubmatch(strings.ReplaceAll(string(src), "\r\n", "\n"))
	require.NotNil(t, m, name)
	var keys []string
	for _, f := range regexp.MustCompile(`(?m)^    (\w+)\??:`).FindAllStringSubmatch(m[1], -1) {
		keys = append(keys, f[1])
	}
	require.NotEmpty(t, keys, name)
	slices.Sort(keys)
	return keys
}

func dcEdgeKeys(t *testing.T, raw json.RawMessage) (map[string]json.RawMessage, []string) {
	t.Helper()
	var m map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &m), string(raw))
	return m, slices.Sorted(maps.Keys(m))
}

func TestDocControlEdgeAPIJSONKeys(t *testing.T) {
	releaseKeys, signoffKeys := dcEdgeTSKeys(t, "DocRelease"), dcEdgeTSKeys(t, "DocSignoff")
	p, st, api := dcEdgePlugin(t, true)
	// Most release fields are zero here, so a dropped empty field would show.
	st.status = "effective"
	st.readers = []store.DocSignoff{{UserID: dcApprover}}
	dcLookup(api, dcUser(dcApprover), dcUser(dcSubmitter))
	dcEdgePages(api, []*model.User{dcUser(dcApprover)})
	first := func(raw json.RawMessage) json.RawMessage {
		var list []json.RawMessage
		require.NoError(t, json.Unmarshal(raw, &list), string(raw))
		require.NotEmpty(t, list)
		return list[0]
	}
	for i, rt := range dcRoutes() {
		w := projReq(p, rt.method, rt.path, toMe, rt.body)
		require.Equal(t, rt.want, w.Code, w.Body.String())
		assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
		out, keys := dcEdgeKeys(t, w.Body.Bytes())
		release := json.RawMessage(w.Body.Bytes())
		switch i {
		case 0:
			assert.Equal(t, []string{"can_admin", "releases"}, keys)
			release = first(out["releases"])
		case 2:
			assert.Equal(t, dcEdgeTSKeys(t, "DocReleaseDetail"), keys)
			_, keys = dcEdgeKeys(t, first(out["signoffs"]))
			assert.Equal(t, signoffKeys, keys)
			assert.JSONEq(t, `{"type":"doc"}`, string(out["content"]), "the body is JSON, not a string")
			release = out["release"]
		case 3:
			assert.Equal(t, dcEdgeTSKeys(t, "DocReaders"), keys)
			_, keys = dcEdgeKeys(t, first(out["confirmed"]))
			assert.Equal(t, signoffKeys, keys)
			continue
		}
		_, keys = dcEdgeKeys(t, release)
		assert.Equal(t, releaseKeys, keys, rt.method+" "+rt.path)
	}
}

// ---- notices ----

// dcEdgeInbox is dcInbox that also records the state of each call's context.
type dcEdgeInbox struct {
	*dcInbox
	ctxErrs []error
	left    []time.Duration
	panicAt int
}

func (f *dcEdgeInbox) AddDocItems(ctx context.Context, items []*store.InboxItem) ([]*store.InboxItem, error) {
	f.mu.Lock()
	f.ctxErrs = append(f.ctxErrs, ctx.Err())
	if d, ok := ctx.Deadline(); ok {
		f.left = append(f.left, time.Until(d))
	}
	boom := len(f.ctxErrs) == f.panicAt
	f.mu.Unlock()
	if boom {
		panic("boom")
	}
	return f.dcInbox.AddDocItems(ctx, items)
}

type dcEdgeNotices struct {
	p     *Plugin
	st    *dcEdgeStore
	api   *plugintest.API
	inbox *dcEdgeInbox
	mu    sync.Mutex
	sent  []string // user of each event, checked against its item
	logs  []string
}

// dcEdgeBubble runs fn where synctest.Wait returns once every background send
// has ended or is blocked. A recovered panic, such as an unexpected team
// lookup in a background send, shows up in logs.
func dcEdgeBubble(t *testing.T, fn func(t *testing.T, e *dcEdgeNotices)) {
	t.Helper()
	synctest.Test(t, func(t *testing.T) {
		p, st, api := dcEdgePlugin(t, true)
		e := &dcEdgeNotices{p: p, st: st, api: api, inbox: &dcEdgeInbox{dcInbox: &dcInbox{}}}
		p.docInbox = e.inbox
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
			e.mu.Lock()
			defer e.mu.Unlock()
			e.logs = append(e.logs, a.String(0))
		}).Return().Maybe()
		api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
			e.mu.Lock()
			defer e.mu.Unlock()
			assert.Equal(t, "inbox_item", a.String(0))
			assert.Equal(t, &model.WebsocketBroadcast{UserId: a.Get(2).(*model.WebsocketBroadcast).UserId}, a.Get(2), "one person only")
			e.sent = append(e.sent, a.Get(2).(*model.WebsocketBroadcast).UserId)
		}).Return().Maybe()
		dcLookup(api, dcUser(dcApprover), dcUser(dcSubmitter), dcUser(toMe))
		fn(t, e)
		synctest.Wait()
	})
}

func (e *dcEdgeNotices) sign(user, decision string) int {
	w := projReq(e.p, http.MethodPost, dcBase+dcRelID+"/sign", user, `{"decision":"`+decision+`","note":"private"}`)
	synctest.Wait()
	return w.Code
}

const (
	dcEdgeInsertLog = "workbench: add doc inbox items failed"
	dcEdgeTeamLog   = "workbench: get team members failed"
	dcEdgePanicLog  = "workbench: hook panicked"
)

func TestDocControlEdgeAPINoticeOnSubmit(t *testing.T) {
	dcEdgeBubble(t, func(t *testing.T, e *dcEdgeNotices) {
		// The caller is on the list only because the fake store lets it through.
		w := projReq(e.p, http.MethodPost, dcDocPath, toMe, dcEdgeSubmitBody(t, dcSubmitter, toMe, dcApprover, dcApprover))
		require.Equal(t, 201, w.Code)
		require.Len(t, e.inbox.calls, 1, "one insert for everyone")
		assert.ElementsMatch(t, []string{dcApprover, dcSubmitter}, e.inbox.users()[0])
		for _, it := range e.inbox.calls[0] {
			assert.Equal(t, store.InboxItem{UserID: it.UserID, Kind: "doc", TeamID: teamID, DocID: docIDc, ActorID: toMe, Snippet: "Approval requested"}, *it)
		}
		assert.ElementsMatch(t, []string{dcApprover, dcSubmitter}, e.sent)

		w = projReq(e.p, http.MethodPost, dcDocPath, toMe, dcEdgeSubmitBody(t, toMe))
		require.Equal(t, 201, w.Code)
		assert.Len(t, e.inbox.calls, 1, "no empty insert")
		assert.Empty(t, e.logs)
	})
}

func TestDocControlEdgeAPINoticeOnSign(t *testing.T) {
	for _, c := range []struct {
		name, user, decision, before, after string
		want                                []string
	}{
		{"first of two approvals", dcApprover, "approve", "review", "review", nil},
		{"reading confirmation", dcApprover, "read", "effective", "effective", nil},
		{"rejection", dcApprover, "reject", "review", "rejected", []string{dcSubmitter}},
		{"rejection by the submitter", dcSubmitter, "reject", "review", "rejected", nil},
	} {
		t.Run(c.name, func(t *testing.T) {
			dcEdgeBubble(t, func(t *testing.T, e *dcEdgeNotices) {
				e.st.status, e.st.after = c.before, c.after
				require.Equal(t, 200, e.sign(c.user, c.decision))
				if c.want == nil {
					assert.Empty(t, e.inbox.calls)
				} else {
					require.Equal(t, [][]string{c.want}, e.inbox.users())
					assert.Equal(t, "Release rejected", e.inbox.calls[0][0].Snippet, "the note stays out of the notice")
				}
				assert.Equal(t, c.want, e.sent)
				assert.Empty(t, e.logs, "a team lookup would panic and be logged")
			})
		})
	}
}

func TestDocControlEdgeAPINoNoticeOnClose(t *testing.T) {
	for status, after := range map[string]string{"review": "withdrawn", "effective": "retired"} {
		dcEdgeBubble(t, func(t *testing.T, e *dcEdgeNotices) {
			e.st.status, e.st.after = status, after
			assert.Equal(t, 200, projReq(e.p, http.MethodPost, dcBase+dcRelID+"/close", toMe, "").Code)
			synctest.Wait()
			assert.Empty(t, e.inbox.calls)
			assert.Empty(t, e.logs)
		})
	}
}

func TestDocControlEdgeAPINoNoticeAfterStoreError(t *testing.T) {
	dcEdgeBubble(t, func(t *testing.T, e *dcEdgeNotices) {
		err := fmt.Errorf("%w: already signed", store.ErrConflict)
		e.st.errs["submit"], e.st.errs["sign"] = err, err
		assert.Equal(t, 409, projReq(e.p, http.MethodPost, dcDocPath, toMe, dcEdgeSubmitBody(t, dcApprover)).Code)
		for _, decision := range []string{"approve", "reject", "read"} {
			assert.Equal(t, 409, e.sign(dcApprover, decision))
		}
		assert.Empty(t, e.inbox.calls)
		assert.Empty(t, e.sent)
		assert.Empty(t, e.logs)
	})
}

// The last approval tells everyone but the person who gave it, once each: the
// submitter and the other approvers are ordinary members here.
func TestDocControlEdgeAPINoticeTeamOnce(t *testing.T) {
	dcEdgeBubble(t, func(t *testing.T, e *dcEdgeNotices) {
		first, second := dcPage("aaaaaa", teamMemberPageSize), dcPage("cccccc", teamMemberPageSize)
		first[7], first[8], second[9] = dcUser(dcSubmitter), dcUser(toMe), dcUser(dcApprover)
		want := slices.DeleteFunc(append(dcEdgeIDs(first), dcEdgeIDs(second)...), func(id string) bool { return id == dcApprover })
		dcEdgePages(e.api, first, second, nil)
		e.st.after, e.st.number = "effective", 12
		require.Equal(t, 200, e.sign(dcApprover, "approve"))

		require.Len(t, e.inbox.calls, 2, "one insert per page, none for the empty one")
		var got []string
		for _, call := range e.inbox.calls {
			for _, it := range call {
				got = append(got, it.UserID)
				assert.Equal(t, store.InboxItem{UserID: it.UserID, Kind: "doc", TeamID: teamID, DocID: docIDc, ActorID: dcApprover,
					Snippet: "Version 12 is official. Please read and confirm it"}, *it)
			}
		}
		assert.Equal(t, want, got)
		assert.Equal(t, want, e.sent)
		assert.Empty(t, e.logs)
	})
}

func TestDocControlEdgeAPINoticeTeamOfOne(t *testing.T) {
	dcEdgeBubble(t, func(t *testing.T, e *dcEdgeNotices) {
		dcEdgePages(e.api, []*model.User{dcUser(dcApprover), {Id: toMe, IsBot: true}, {Id: dcSubmitter, DeleteAt: 1}})
		e.st.after = "effective"
		require.Equal(t, 200, e.sign(dcApprover, "approve"))
		assert.Empty(t, e.inbox.calls)
		assert.Empty(t, e.logs)
	})
}

func TestDocControlEdgeAPINoticeTeamFailures(t *testing.T) {
	const n = teamMemberPageSize
	a, c := dcPage("aaaaaa", n), dcPage("cccccc", 2)
	for _, tc := range []struct {
		name    string
		fail    map[int]bool
		panicAt int
		pages   [][]*model.User
		lookup  int // page whose lookup fails; -1 for none
		inserts int
		sent    []string
		logs    []string
	}{
		{"first insert fails", map[int]bool{1: true}, 0, [][]*model.User{a, c}, -1, 2, dcEdgeIDs(c), []string{dcEdgeInsertLog}},
		{"every insert fails", map[int]bool{1: true, 2: true}, 0, [][]*model.User{a, c}, -1, 2, nil, []string{dcEdgeInsertLog, dcEdgeInsertLog}},
		{"first insert panics", nil, 1, [][]*model.User{a, c}, -1, 1, dcEdgeIDs(c), []string{dcEdgePanicLog}},
		{"first lookup fails", nil, 0, nil, 0, 0, nil, []string{dcEdgeTeamLog}},
		{"insert, then lookup fail", map[int]bool{1: true}, 0, [][]*model.User{a}, 1, 1, nil, []string{dcEdgeInsertLog, dcEdgeTeamLog}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dcEdgeBubble(t, func(t *testing.T, e *dcEdgeNotices) {
				var pages [][]*model.User
				for _, page := range tc.pages {
					pages = append(pages, slices.Clone(page))
				}
				dcEdgePages(e.api, pages...)
				if tc.lookup >= 0 {
					e.api.On("GetUsersInTeam", teamID, tc.lookup, n).Return(nil, dcEdgeAppErr()).Once()
				}
				e.inbox.fail, e.inbox.panicAt = tc.fail, tc.panicAt
				e.st.after = "effective"
				assert.Equal(t, 200, e.sign(dcApprover, "approve"))
				assert.Len(t, e.inbox.calls, tc.inserts)
				assert.Equal(t, tc.sent, e.sent, "no event for an item that was not stored")
				assert.Equal(t, tc.logs, e.logs)
			})
		})
	}
}

func TestDocControlEdgeAPINilInbox(t *testing.T) {
	dcEdgeBubble(t, func(t *testing.T, e *dcEdgeNotices) {
		e.p.docInbox = nil
		assert.Equal(t, 201, projReq(e.p, http.MethodPost, dcDocPath, toMe, dcEdgeSubmitBody(t, dcApprover)).Code)
		e.st.after = "rejected"
		assert.Equal(t, 200, e.sign(dcApprover, "reject"))
		e.st.after = "effective"
		assert.Equal(t, 200, e.sign(dcApprover, "approve"))
		assert.Empty(t, e.sent)
		assert.Empty(t, e.logs, "the team is not loaded when nobody can be told")
	})
}

// The request ends and its context is cancelled while the team is still being
// loaded; the send carries on under its own 5 minute limit.
func TestDocControlEdgeAPINoticeOutlivesRequest(t *testing.T) {
	dcEdgeBubble(t, func(t *testing.T, e *dcEdgeNotices) {
		unblock := make(chan struct{})
		e.api.On("GetUsersInTeam", teamID, 0, teamMemberPageSize).Run(func(mock.Arguments) { <-unblock }).
			Return([]*model.User{dcUser(dcSubmitter)}, nil).Once()
		e.st.after = "effective"

		ctx, cancel := context.WithCancel(context.Background())
		req := httptest.NewRequest(http.MethodPost, dcBase+dcRelID+"/sign", strings.NewReader(`{"decision":"approve"}`)).WithContext(ctx)
		req.Header.Set("Mattermost-User-ID", dcApprover)
		w := httptest.NewRecorder()
		e.p.ServeHTTP(nil, w, req) // deadlocks the bubble if it waits for the send
		assert.Equal(t, 200, w.Code)
		cancel()
		synctest.Wait()
		assert.Empty(t, e.inbox.calls)

		close(unblock)
		synctest.Wait()
		assert.Equal(t, [][]string{{dcSubmitter}}, e.inbox.users())
		assert.Equal(t, []error{nil}, e.inbox.ctxErrs)
		assert.Equal(t, []time.Duration{5 * time.Minute}, e.inbox.left)
		assert.Equal(t, []string{dcSubmitter}, e.sent)
	})
}
