package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	tmMine  = "tmminetmminetmminetmmine11"
	tmOther = "tmothertmothertmothertmo11"
	tmGone  = "tmgonetmgonetmgonetmgone11"
)

type fakeTime struct {
	it        *store.IssueTime
	itErr     error
	estimate  int
	estErr    error
	created   *store.TimeReport
	createErr error
	patched   *store.TimeReportPatch
	patchErr  error
	deleted   string
	delErr    error
	listArgs  []string
	listRows  []*store.ProjectTimeRow
	listTrunc bool
	listErr   error
	estCalls  int
}

func (f *fakeTime) GetIssueTime(context.Context, string) (*store.IssueTime, error) {
	return f.it, f.itErr
}

func (f *fakeTime) SetIssueEstimate(_ context.Context, _ string, m int) error {
	f.estCalls++
	f.estimate = m
	return f.estErr
}

func (f *fakeTime) CreateTimeReport(_ context.Context, r *store.TimeReport) error {
	if f.createErr != nil {
		return f.createErr
	}
	r.ID = "newreportnewreportnewre11"
	r.ProjectID = projID
	f.created = r
	return nil
}

func (f *fakeTime) GetTimeReport(_ context.Context, id string) (*store.TimeReport, error) {
	switch id {
	case tmMine:
		return &store.TimeReport{ID: id, ProjectID: projID, UserID: tmMe()}, nil
	case tmOther:
		return &store.TimeReport{ID: id, ProjectID: projID, UserID: toOther}, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeTime) PatchTimeReport(_ context.Context, id string, p store.TimeReportPatch) (*store.TimeReport, error) {
	f.patched = &p
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	return &store.TimeReport{ID: id, ProjectID: projID, UserID: toMe}, nil
}

func (f *fakeTime) DeleteTimeReport(_ context.Context, id string) error {
	f.deleted = id
	return f.delErr
}

func (f *fakeTime) ListProjectTime(_ context.Context, _, from, to string) ([]*store.ProjectTimeRow, bool, error) {
	f.listArgs = []string{from, to}
	return f.listRows, f.listTrunc, f.listErr
}

func tmMe() string { return toMe }

func timeTestPlugin(t *testing.T, isAdmin bool) (*Plugin, *fakeTime, *fakeIssues) {
	t.Helper()
	p, api := apiPlugin(t)
	ft := &fakeTime{it: &store.IssueTime{EstimateMinutes: 60, ReportedMinutes: 90, Reports: []*store.TimeReport{
		{ID: tmMine, UserID: toMe, Minutes: 30},
		{ID: tmOther, UserID: toOther, Minutes: 60},
	}}}
	fi := &fakeIssues{issue: &store.Issue{ID: issueID, ProjectID: projID}}
	p.time, p.issues = ft, fi
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", toMe, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", toMe, teamID, model.PermissionManageTeam).Return(isAdmin).Maybe()
	api.On("HasPermissionToTeam", toOther, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", tmGone, teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, ft, fi
}

const (
	issueTimePath    = "/api/v1/issues/" + issueID + "/time"
	issueEstimatePth = "/api/v1/issues/" + issueID + "/estimate"
	projectTimePath  = "/api/v1/projects/" + projID + "/time"
)

func reportPath(id string) string { return "/api/v1/time/" + id }

func TestTimeGetIssueTimeMember(t *testing.T) {
	p, _, _ := timeTestPlugin(t, false)
	w := projReq(p, http.MethodGet, issueTimePath, toMe, "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, `{"estimate_minutes":60,"reported_minutes":90,"can_log_for_others":false,"reports":[
		{"id":"`+tmMine+`","issue_id":"","project_id":"","user_id":"`+toMe+`","work_date":"","minutes":30,"note":"","created_by":"","create_at":0,"update_at":0,"can_edit":true},
		{"id":"`+tmOther+`","issue_id":"","project_id":"","user_id":"`+toOther+`","work_date":"","minutes":60,"note":"","created_by":"","create_at":0,"update_at":0,"can_edit":false}]}`, w.Body.String())
}

func TestTimeGetIssueTimeAdmin(t *testing.T) {
	p, _, _ := timeTestPlugin(t, true)
	w := projReq(p, http.MethodGet, issueTimePath, toMe, "")
	require.Equal(t, 200, w.Code)
	assert.Contains(t, w.Body.String(), `"can_log_for_others":true`)
	assert.NotContains(t, w.Body.String(), `"can_edit":false`)
}

func TestTimeGetIssueTimeEmptyReportsIsArray(t *testing.T) {
	p, ft, _ := timeTestPlugin(t, false)
	ft.it = &store.IssueTime{}
	w := projReq(p, http.MethodGet, issueTimePath, toMe, "")
	require.Equal(t, 200, w.Code)
	assert.Contains(t, w.Body.String(), `"reports":[]`)
}

func TestTimeGetIssueTimeErrors(t *testing.T) {
	cases := []struct {
		name string
		path string
		user string
		mut  func(*fakeTime, *fakeIssues)
		want int
	}{
		{"bad issue id", "/api/v1/issues/bad/time", toMe, nil, 400},
		{"unauthenticated", issueTimePath, "", nil, 401},
		{"issue missing", issueTimePath, toMe, func(_ *fakeTime, fi *fakeIssues) { fi.getErr = store.ErrNotFound }, 404},
		{"deleted issue", issueTimePath, toMe, func(ft *fakeTime, _ *fakeIssues) { ft.itErr = store.ErrNotFound }, 404},
		{"store failure", issueTimePath, toMe, func(ft *fakeTime, _ *fakeIssues) { ft.itErr = errors.New("pq: secret") }, 500},
		{"not a member", issueTimePath, tmGone, nil, 403},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, ft, fi := timeTestPlugin(t, false)
			if c.mut != nil {
				c.mut(ft, fi)
			}
			w := projReq(p, http.MethodGet, c.path, c.user, "")
			assert.Equal(t, c.want, w.Code)
			assert.NotContains(t, w.Body.String(), "secret")
		})
	}
}

func TestTimeMethodNotAllowed(t *testing.T) {
	p, _, _ := timeTestPlugin(t, false)
	assert.Equal(t, 405, projReq(p, http.MethodDelete, issueTimePath, toMe, "").Code)
	assert.Equal(t, 405, projReq(p, http.MethodPost, issueEstimatePth, toMe, "{}").Code)
	assert.Equal(t, 405, projReq(p, http.MethodGet, reportPath(tmMine), toMe, "").Code)
	assert.Equal(t, 405, projReq(p, http.MethodPost, projectTimePath, toMe, "{}").Code)
}

func TestTimeSetEstimate(t *testing.T) {
	p, ft, _ := timeTestPlugin(t, false)
	w := projReq(p, http.MethodPut, issueEstimatePth, toMe, `{"minutes":120}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, `{"estimate_minutes":120}`, w.Body.String())
	assert.Equal(t, 120, ft.estimate)
}

func TestTimeSetEstimateZeroClears(t *testing.T) {
	p, ft, _ := timeTestPlugin(t, false)
	ft.estimate = 99
	w := projReq(p, http.MethodPut, issueEstimatePth, toMe, `{"minutes":0}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, `{"estimate_minutes":0}`, w.Body.String())
	assert.Equal(t, 1, ft.estCalls)
	assert.Equal(t, 0, ft.estimate)
}

func TestTimeSetEstimateErrors(t *testing.T) {
	cases := []struct {
		name string
		body string
		mut  func(*fakeTime, *fakeIssues)
		want int
	}{
		{"unknown field", `{"minutes":1,"x":2}`, nil, 400},
		{"not json", `nope`, nil, 400},
		{"wrong type", `{"minutes":"1"}`, nil, 400},
		{"missing minutes", `{}`, nil, 400},
		{"null minutes", `{"minutes":null}`, nil, 400},
		{"out of range", `{"minutes":99999}`, func(ft *fakeTime, _ *fakeIssues) { ft.estErr = fmt.Errorf("%w: estimate", store.ErrInvalid) }, 400},
		{"deleted issue", `{"minutes":1}`, func(ft *fakeTime, _ *fakeIssues) { ft.estErr = store.ErrNotFound }, 404},
		{"issue missing", `{"minutes":1}`, func(_ *fakeTime, fi *fakeIssues) { fi.getErr = store.ErrNotFound }, 404},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, ft, fi := timeTestPlugin(t, false)
			if c.mut != nil {
				c.mut(ft, fi)
			}
			assert.Equal(t, c.want, projReq(p, http.MethodPut, issueEstimatePth, toMe, c.body).Code)
		})
	}
	t.Run("non member is 403 and never writes", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		assert.Equal(t, 403, projReq(p, http.MethodPut, issueEstimatePth, tmGone, `{"minutes":1}`).Code)
		assert.Zero(t, ft.estCalls)
	})
}

func TestTimeCreateOwnDefaultsToCaller(t *testing.T) {
	p, ft, _ := timeTestPlugin(t, false)
	w := projReq(p, http.MethodPost, issueTimePath, toMe, `{"work_date":"2026-12-21","minutes":30,"note":"x"}`)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Contains(t, w.Body.String(), `"can_edit":true`)
	assert.Equal(t, store.TimeReport{ID: "newreportnewreportnewre11", IssueID: issueID, ProjectID: projID, UserID: toMe, WorkDate: "2026-12-21", Minutes: 30, Note: "x", CreatedBy: toMe}, *ft.created)
}

func TestTimeCreateForSelfExplicit(t *testing.T) {
	p, ft, _ := timeTestPlugin(t, false)
	body := fmt.Sprintf(`{"user_id":%q,"work_date":"2026-12-21","minutes":5,"note":""}`, toMe)
	require.Equal(t, 201, projReq(p, http.MethodPost, issueTimePath, toMe, body).Code)
	assert.Equal(t, toMe, ft.created.UserID)
}

func TestTimeCreateForOthers(t *testing.T) {
	body := func(u string) string {
		return fmt.Sprintf(`{"user_id":%q,"work_date":"2026-12-21","minutes":5,"note":""}`, u)
	}
	t.Run("admin may", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, true)
		require.Equal(t, 201, projReq(p, http.MethodPost, issueTimePath, toMe, body(toOther)).Code)
		assert.Equal(t, toOther, ft.created.UserID)
		assert.Equal(t, toMe, ft.created.CreatedBy)
	})
	t.Run("non admin is 403", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		assert.Equal(t, 403, projReq(p, http.MethodPost, issueTimePath, toMe, body(toOther)).Code)
		assert.Nil(t, ft.created)
	})
	t.Run("admin and target not a team member is 400", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, true)
		assert.Equal(t, 400, projReq(p, http.MethodPost, issueTimePath, toMe, body(tmGone)).Code)
		assert.Nil(t, ft.created)
	})
	t.Run("admin and malformed target id is 400", func(t *testing.T) {
		p, _, _ := timeTestPlugin(t, true)
		assert.Equal(t, 400, projReq(p, http.MethodPost, issueTimePath, toMe, body("bad")).Code)
	})
}

func TestTimeCreateErrors(t *testing.T) {
	ok := `{"work_date":"2026-12-21","minutes":5,"note":""}`
	cases := []struct {
		name string
		body string
		mut  func(*fakeTime, *fakeIssues)
		want int
	}{
		{"unknown field", `{"work_date":"2026-12-21","minutes":5,"note":"","project_id":"x"}`, nil, 400},
		{"not json", `{`, nil, 400},
		{"invalid", ok, func(ft *fakeTime, _ *fakeIssues) { ft.createErr = fmt.Errorf("%w: minutes", store.ErrInvalid) }, 400},
		{"deleted issue", ok, func(ft *fakeTime, _ *fakeIssues) { ft.createErr = store.ErrNotFound }, 404},
		{"store failure", ok, func(ft *fakeTime, _ *fakeIssues) { ft.createErr = errors.New("pq: secret") }, 500},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, ft, fi := timeTestPlugin(t, false)
			if c.mut != nil {
				c.mut(ft, fi)
			}
			w := projReq(p, http.MethodPost, issueTimePath, toMe, c.body)
			assert.Equal(t, c.want, w.Code)
			assert.NotContains(t, w.Body.String(), "secret")
		})
	}
	t.Run("non member", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		assert.Equal(t, 403, projReq(p, http.MethodPost, issueTimePath, tmGone, ok).Code)
		assert.Nil(t, ft.created)
	})
}

func TestTimePatch(t *testing.T) {
	t.Run("owner", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		w := projReq(p, http.MethodPatch, reportPath(tmMine), toMe, `{"minutes":45,"note":"n"}`)
		require.Equal(t, 200, w.Code, w.Body.String())
		assert.Contains(t, w.Body.String(), `"can_edit":true`)
		require.NotNil(t, ft.patched)
		assert.Equal(t, 45, *ft.patched.Minutes)
		assert.Equal(t, "n", *ft.patched.Note)
		assert.Nil(t, ft.patched.WorkDate)
	})
	t.Run("admin on another user's report", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, true)
		require.Equal(t, 200, projReq(p, http.MethodPatch, reportPath(tmOther), toMe, `{"work_date":"2026-12-20"}`).Code)
		assert.Equal(t, "2026-12-20", *ft.patched.WorkDate)
	})
	t.Run("empty patch is passed through", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		require.Equal(t, 200, projReq(p, http.MethodPatch, reportPath(tmMine), toMe, `{}`).Code)
		assert.Equal(t, store.TimeReportPatch{}, *ft.patched)
	})
}

func TestTimePatchDeleteErrors(t *testing.T) {
	t.Run("bad id is 400", func(t *testing.T) {
		p, _, _ := timeTestPlugin(t, false)
		assert.Equal(t, 400, projReq(p, http.MethodPatch, reportPath("bad"), toMe, `{}`).Code)
		assert.Equal(t, 400, projReq(p, http.MethodDelete, reportPath("bad"), toMe, "").Code)
	})
	t.Run("missing is 404", func(t *testing.T) {
		p, _, _ := timeTestPlugin(t, true)
		missing := "tmmissingtmmissingtmmiss11"
		assert.Equal(t, 404, projReq(p, http.MethodPatch, reportPath(missing), toMe, `{}`).Code)
		assert.Equal(t, 404, projReq(p, http.MethodDelete, reportPath(missing), toMe, "").Code)
	})
	t.Run("non owner non admin is 403 and never writes", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		assert.Equal(t, 403, projReq(p, http.MethodPatch, reportPath(tmOther), toMe, `{"minutes":1}`).Code)
		assert.Equal(t, 403, projReq(p, http.MethodDelete, reportPath(tmOther), toMe, "").Code)
		assert.Nil(t, ft.patched)
		assert.Empty(t, ft.deleted)
	})
	t.Run("non team member is 403", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		assert.Equal(t, 403, projReq(p, http.MethodPatch, reportPath(tmMine), tmGone, `{}`).Code)
		assert.Equal(t, 403, projReq(p, http.MethodDelete, reportPath(tmMine), tmGone, "").Code)
		assert.Empty(t, ft.deleted)
	})
	t.Run("unauthenticated is 401", func(t *testing.T) {
		p, _, _ := timeTestPlugin(t, false)
		assert.Equal(t, 401, projReq(p, http.MethodDelete, reportPath(tmMine), "", "").Code)
	})
	t.Run("patch body errors are 400", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		assert.Equal(t, 400, projReq(p, http.MethodPatch, reportPath(tmMine), toMe, `{"user_id":"x"}`).Code)
		assert.Equal(t, 400, projReq(p, http.MethodPatch, reportPath(tmMine), toMe, `{"minutes":"x"}`).Code)
		ft.patchErr = fmt.Errorf("%w: minutes", store.ErrInvalid)
		assert.Equal(t, 400, projReq(p, http.MethodPatch, reportPath(tmMine), toMe, `{"minutes":0}`).Code)
	})
	t.Run("store errors", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		ft.patchErr, ft.delErr = store.ErrNotFound, store.ErrNotFound
		assert.Equal(t, 404, projReq(p, http.MethodPatch, reportPath(tmMine), toMe, `{}`).Code)
		assert.Equal(t, 404, projReq(p, http.MethodDelete, reportPath(tmMine), toMe, "").Code)
		ft.delErr = errors.New("pq: secret")
		w := projReq(p, http.MethodDelete, reportPath(tmMine), toMe, "")
		assert.Equal(t, 500, w.Code)
		assert.NotContains(t, w.Body.String(), "secret")
	})
}

func TestTimeDelete(t *testing.T) {
	t.Run("owner", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		w := projReq(p, http.MethodDelete, reportPath(tmMine), toMe, "")
		assert.Equal(t, 204, w.Code)
		assert.Empty(t, w.Body.String())
		assert.Equal(t, tmMine, ft.deleted)
	})
	t.Run("admin on another user's report", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, true)
		assert.Equal(t, 204, projReq(p, http.MethodDelete, reportPath(tmOther), toMe, "").Code)
		assert.Equal(t, tmOther, ft.deleted)
	})
}

func TestTimeProject(t *testing.T) {
	p, ft, _ := timeTestPlugin(t, false)
	ft.listRows = []*store.ProjectTimeRow{{TimeReport: store.TimeReport{ID: tmMine, Minutes: 5}, IssueNumber: 7, IssueTitle: "T", IssueEstimateMinutes: 60}}
	ft.listTrunc = true
	w := projReq(p, http.MethodGet, projectTimePath+"?from=2026-12-01&to=2026-12-31", toMe, "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, []string{"2026-12-01", "2026-12-31"}, ft.listArgs)
	assert.Contains(t, w.Body.String(), `"truncated":true`)
	assert.Contains(t, w.Body.String(), `"issue_number":7`)
	assert.Contains(t, w.Body.String(), `"issue_estimate_minutes":60`)
}

func TestTimeProjectEmptyIsArray(t *testing.T) {
	p, _, _ := timeTestPlugin(t, false)
	w := projReq(p, http.MethodGet, projectTimePath+"?from=2026-12-01&to=2026-12-31", toMe, "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `{"reports":[],"truncated":false}`, w.Body.String())
}

func TestTimeProjectErrors(t *testing.T) {
	cases := []struct {
		name string
		path string
		user string
		err  error
		want int
	}{
		{"missing both", projectTimePath, toMe, nil, 400},
		{"missing to", projectTimePath + "?from=2026-12-01", toMe, nil, 400},
		{"missing from", projectTimePath + "?to=2026-12-01", toMe, nil, 400},
		{"bad project id", "/api/v1/projects/bad/time?from=a&to=b", toMe, nil, 400},
		{"store invalid", projectTimePath + "?from=x&to=y", toMe, fmt.Errorf("%w: from", store.ErrInvalid), 400},
		{"store failure", projectTimePath + "?from=a&to=b", toMe, errors.New("pq: secret"), 500},
		{"not a member", projectTimePath + "?from=a&to=b", tmGone, nil, 403},
		{"unauthenticated", projectTimePath + "?from=a&to=b", "", nil, 401},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, ft, _ := timeTestPlugin(t, false)
			ft.listErr = c.err
			w := projReq(p, http.MethodGet, c.path, c.user, "")
			assert.Equal(t, c.want, w.Code)
			assert.NotContains(t, w.Body.String(), "secret")
		})
	}
}

func TestTimeStoreNilIs503(t *testing.T) {
	for _, tc := range []struct{ method, path, body string }{
		{http.MethodGet, issueTimePath, ""},
		{http.MethodPut, issueEstimatePth, `{"minutes":1}`},
		{http.MethodPost, issueTimePath, `{}`},
		{http.MethodPatch, reportPath(tmMine), `{}`},
		{http.MethodDelete, reportPath(tmMine), ""},
		{http.MethodGet, projectTimePath + "?from=a&to=b", ""},
	} {
		t.Run(tc.method+" "+tc.path, func(t *testing.T) {
			p, _, _ := timeTestPlugin(t, false)
			p.time = nil
			assert.Equal(t, 503, projReq(p, tc.method, tc.path, toMe, tc.body).Code)
		})
	}
}
