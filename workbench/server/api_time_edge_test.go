package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// teamY is a second team: the caller is a member there but not its admin.
const teamY = "teamyteamyteamyteamyteamy1"

// edgeTime overrides GetTimeReport of the shared fakeTime so a test can pick
// the loaded report or the load error.
type edgeTime struct {
	*fakeTime
	getRep   *store.TimeReport
	getErr   error
	getCalls int
}

func (e *edgeTime) GetTimeReport(context.Context, string) (*store.TimeReport, error) {
	e.getCalls++
	return e.getRep, e.getErr
}

func edgeAPI(p *Plugin) *plugintest.API { return p.API.(*plugintest.API) }

func manageCalls(api *plugintest.API) int {
	n := 0
	for _, c := range api.Calls {
		if c.Method == "HasPermissionToTeam" && c.Arguments.Get(2) == model.PermissionManageTeam {
			n++
		}
	}
	return n
}

// padTo pads a JSON body with trailing spaces to exactly n bytes.
func padTo(t *testing.T, body string, n int) string {
	t.Helper()
	require.LessOrEqual(t, len(body), n)
	return body + strings.Repeat(" ", n-len(body))
}

const bodyLimit = 16 << 10

// --- Routing ---

func TestTimeEdgeWrongMethodsAre405BeforeAuth(t *testing.T) {
	p, ft, _ := timeTestPlugin(t, false)
	for _, c := range []struct{ method, path string }{
		{http.MethodPut, issueTimePath},
		{http.MethodPatch, issueTimePath},
		{http.MethodGet, issueEstimatePth},
		{http.MethodPatch, issueEstimatePth},
		{http.MethodDelete, issueEstimatePth},
		{http.MethodPut, reportPath(tmMine)},
		{http.MethodPost, reportPath(tmMine)},
		{http.MethodDelete, projectTimePath},
		{http.MethodPut, projectTimePath},
	} {
		for _, user := range []string{toMe, ""} {
			w := projReq(p, c.method, c.path, user, "")
			assert.Equal(t, 405, w.Code, "%s %s user=%q", c.method, c.path, user)
		}
	}
	assert.Nil(t, ft.created)
	assert.Nil(t, ft.patched)
	assert.Empty(t, ft.deleted)
	assert.Zero(t, ft.estCalls)
}

func TestTimeEdgeTrailingSlashNotRouted(t *testing.T) {
	p, ft, _ := timeTestPlugin(t, true)
	for _, c := range []struct{ method, path, body string }{
		{http.MethodGet, issueTimePath + "/", ""},
		{http.MethodPost, issueTimePath + "/", `{"work_date":"2026-12-21","minutes":5,"note":""}`},
		{http.MethodPut, issueEstimatePth + "/", `{"minutes":1}`},
		{http.MethodPatch, reportPath(tmMine) + "/", `{}`},
		{http.MethodDelete, reportPath(tmMine) + "/", ""},
		{http.MethodGet, projectTimePath + "/?from=2026-12-01&to=2026-12-31", ""},
		{http.MethodDelete, "/api/v1/time/", ""},
		{http.MethodGet, "/api/v1/time", ""},
		{http.MethodGet, "/api/v1/issues/" + issueID + "/time/" + tmMine, ""},
		{http.MethodGet, "/api/v1/projects/" + projID + "/time/" + tmMine, ""},
	} {
		w := projReq(p, c.method, c.path, toMe, c.body)
		assert.Equal(t, 404, w.Code, "%s %s", c.method, c.path)
	}
	assert.Nil(t, ft.created)
	assert.Nil(t, ft.patched)
	assert.Empty(t, ft.deleted)
	assert.Zero(t, ft.estCalls)
	assert.Nil(t, ft.listArgs)
}

func TestTimeEdgeRoutesDoNotCrossMatch(t *testing.T) {
	// /time/{id} must not hit time-off, and the issue id slot must not take a
	// project route.
	p, ft, _ := timeTestPlugin(t, false)
	w := projReq(p, http.MethodDelete, reportPath(tmMine), toMe, "")
	require.Equal(t, 204, w.Code, w.Body.String())
	assert.Equal(t, tmMine, ft.deleted)
	// GET /projects/{id}/time needs dates; GET /issues/{id}/time does not.
	assert.Equal(t, 400, projReq(p, http.MethodGet, projectTimePath, toMe, "").Code)
	assert.Equal(t, 200, projReq(p, http.MethodGet, issueTimePath, toMe, "").Code)
}

// --- Body limits and strict bodies ---

func TestTimeEdgeBodyLimit(t *testing.T) {
	t.Run("estimate at limit ok, one over is 413", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		w := projReq(p, http.MethodPut, issueEstimatePth, toMe, padTo(t, `{"minutes":7}`, bodyLimit))
		require.Equal(t, 200, w.Code, w.Body.String())
		assert.Equal(t, 7, ft.estimate)
		ft.estCalls = 0
		w = projReq(p, http.MethodPut, issueEstimatePth, toMe, padTo(t, `{"minutes":8}`, bodyLimit+1))
		assert.Equal(t, 413, w.Code)
		assert.Zero(t, ft.estCalls)
	})
	t.Run("create at limit ok, one over is 413", func(t *testing.T) {
		mk := func(n int) string {
			head, tail := `{"work_date":"2026-12-21","minutes":5,"note":"`, `"}`
			return head + strings.Repeat("x", n-len(head)-len(tail)) + tail
		}
		p, ft, _ := timeTestPlugin(t, false)
		require.Equal(t, 201, projReq(p, http.MethodPost, issueTimePath, toMe, mk(bodyLimit)).Code)
		ft.created = nil
		assert.Equal(t, 413, projReq(p, http.MethodPost, issueTimePath, toMe, mk(bodyLimit+1)).Code)
		assert.Nil(t, ft.created)
	})
	t.Run("patch over limit is 413 and never writes", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		body := `{"note":"` + strings.Repeat("x", bodyLimit) + `"}`
		assert.Equal(t, 413, projReq(p, http.MethodPatch, reportPath(tmMine), toMe, body).Code)
		assert.Nil(t, ft.patched)
	})
}

func TestTimeEdgeStrictBodies(t *testing.T) {
	t.Run("create rejects server-owned fields", func(t *testing.T) {
		for _, extra := range []string{
			`"created_by":"` + toOther + `"`,
			`"issue_id":"` + issueID + `"`,
			`"project_id":"` + projID + `"`,
			`"id":"` + tmMine + `"`,
			`"can_edit":true`,
			`"create_at":1`,
		} {
			p, ft, _ := timeTestPlugin(t, true)
			body := `{"work_date":"2026-12-21","minutes":5,"note":"",` + extra + `}`
			assert.Equal(t, 400, projReq(p, http.MethodPost, issueTimePath, toMe, body).Code, extra)
			assert.Nil(t, ft.created, extra)
		}
	})
	t.Run("patch rejects identity fields", func(t *testing.T) {
		for _, extra := range []string{
			`"user_id":"` + toOther + `"`,
			`"issue_id":"` + issueID + `"`,
			`"project_id":"` + projID + `"`,
			`"created_by":"` + toOther + `"`,
			`"id":"` + tmOther + `"`,
		} {
			p, ft, _ := timeTestPlugin(t, true)
			body := `{"minutes":5,` + extra + `}`
			assert.Equal(t, 400, projReq(p, http.MethodPatch, reportPath(tmMine), toMe, body).Code, extra)
			assert.Nil(t, ft.patched, extra)
		}
	})
	t.Run("trailing data and arrays are 400", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		assert.Equal(t, 400, projReq(p, http.MethodPut, issueEstimatePth, toMe, `{"minutes":1}{}`).Code)
		assert.Equal(t, 400, projReq(p, http.MethodPut, issueEstimatePth, toMe, `[{"minutes":1}]`).Code)
		assert.Equal(t, 400, projReq(p, http.MethodPatch, reportPath(tmMine), toMe, `{"minutes":1} x`).Code)
		assert.Equal(t, 400, projReq(p, http.MethodPost, issueTimePath, toMe, `{"minutes":1}{"minutes":2}`).Code)
		assert.Zero(t, ft.estCalls)
		assert.Nil(t, ft.patched)
		assert.Nil(t, ft.created)
	})
	t.Run("empty body is 400", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		assert.Equal(t, 400, projReq(p, http.MethodPut, issueEstimatePth, toMe, "").Code)
		assert.Equal(t, 400, projReq(p, http.MethodPost, issueTimePath, toMe, "").Code)
		assert.Equal(t, 400, projReq(p, http.MethodPatch, reportPath(tmMine), toMe, "").Code)
		assert.Zero(t, ft.estCalls)
		assert.Nil(t, ft.created)
		assert.Nil(t, ft.patched)
	})
	t.Run("estimate float or negative passes to store validation", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		assert.Equal(t, 400, projReq(p, http.MethodPut, issueEstimatePth, toMe, `{"minutes":1.5}`).Code)
		assert.Zero(t, ft.estCalls)
		ft.estErr = fmt.Errorf("%w: estimate", store.ErrInvalid)
		assert.Equal(t, 400, projReq(p, http.MethodPut, issueEstimatePth, toMe, `{"minutes":-1}`).Code)
		assert.Equal(t, -1, ft.estimate, "the handler forwards the value; the store rejects it")
	})
}

// --- GET issue time: can_edit, can_log_for_others, admin check once ---

func TestTimeEdgeGetIssueTimeMixedOwners(t *testing.T) {
	reps := func() []*store.TimeReport {
		return []*store.TimeReport{
			{ID: "r1r1r1r1r1r1r1r1r1r1r1r1r1", UserID: toMe},
			{ID: "r2r2r2r2r2r2r2r2r2r2r2r2r2", UserID: toOther},
			{ID: "r3r3r3r3r3r3r3r3r3r3r3r3r3", UserID: toMe, CreatedBy: toOther},
			{ID: "r4r4r4r4r4r4r4r4r4r4r4r4r4", UserID: toOther, CreatedBy: toMe},
		}
	}
	decode := func(t *testing.T, body string) (bool, []bool) {
		var got struct {
			CanLog  bool `json:"can_log_for_others"`
			Reports []struct {
				CanEdit bool `json:"can_edit"`
			} `json:"reports"`
		}
		require.NoError(t, json.Unmarshal([]byte(body), &got))
		out := make([]bool, 0, len(got.Reports))
		for _, r := range got.Reports {
			out = append(out, r.CanEdit)
		}
		return got.CanLog, out
	}
	t.Run("member: own only, created_by does not grant edit", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		ft.it = &store.IssueTime{Reports: reps()}
		w := projReq(p, http.MethodGet, issueTimePath, toMe, "")
		require.Equal(t, 200, w.Code, w.Body.String())
		canLog, edits := decode(t, w.Body.String())
		assert.False(t, canLog)
		assert.Equal(t, []bool{true, false, true, false}, edits)
		assert.Equal(t, 1, manageCalls(edgeAPI(p)), "admin check runs once per GET")
	})
	t.Run("admin: all editable, can log for others", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, true)
		ft.it = &store.IssueTime{Reports: reps()}
		w := projReq(p, http.MethodGet, issueTimePath, toMe, "")
		require.Equal(t, 200, w.Code, w.Body.String())
		canLog, edits := decode(t, w.Body.String())
		assert.True(t, canLog)
		assert.Equal(t, []bool{true, true, true, true}, edits)
		assert.Equal(t, 1, manageCalls(edgeAPI(p)), "admin check runs once per GET")
	})
	t.Run("other viewer sees the mirror", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		edgeAPI(p).On("HasPermissionToTeam", toOther, teamID, model.PermissionManageTeam).Return(false).Maybe()
		ft.it = &store.IssueTime{Reports: reps()}
		w := projReq(p, http.MethodGet, issueTimePath, toOther, "")
		require.Equal(t, 200, w.Code, w.Body.String())
		_, edits := decode(t, w.Body.String())
		assert.Equal(t, []bool{false, true, false, true}, edits)
	})
	t.Run("admin check uses the issue's team", func(t *testing.T) {
		p, _, _ := timeTestPlugin(t, false)
		api := edgeAPI(p)
		require.Equal(t, 200, projReq(p, http.MethodGet, issueTimePath, toMe, "").Code)
		api.AssertCalled(t, "HasPermissionToTeam", toMe, teamID, model.PermissionManageTeam)
	})
}

// --- POST: admin for others, team scoping ---

func TestTimeEdgeCreateForOthersScoping(t *testing.T) {
	body := func(u string) string {
		return fmt.Sprintf(`{"user_id":%q,"work_date":"2026-12-21","minutes":5,"note":""}`, u)
	}
	t.Run("admin cannot log for a member of another team only", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, true)
		const yUser = "yuseryuseryuseryuseryuser1"
		api := edgeAPI(p)
		api.On("HasPermissionToTeam", yUser, teamID, model.PermissionViewTeam).Return(false).Maybe()
		api.On("HasPermissionToTeam", yUser, teamY, model.PermissionViewTeam).Return(true).Maybe()
		w := projReq(p, http.MethodPost, issueTimePath, toMe, body(yUser))
		assert.Equal(t, 400, w.Code)
		assert.Nil(t, ft.created)
		api.AssertCalled(t, "HasPermissionToTeam", yUser, teamID, model.PermissionViewTeam)
		api.AssertNotCalled(t, "HasPermissionToTeam", yUser, teamY, model.PermissionViewTeam)
	})
	t.Run("admin of another team is not admin of the issue's team", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		api := edgeAPI(p)
		api.On("HasPermissionToTeam", toMe, teamY, model.PermissionManageTeam).Return(true).Maybe()
		assert.Equal(t, 403, projReq(p, http.MethodPost, issueTimePath, toMe, body(toOther)).Code)
		assert.Nil(t, ft.created)
		api.AssertNotCalled(t, "HasPermissionToTeam", toMe, teamY, model.PermissionManageTeam)
	})
	t.Run("non admin probing a non-member target gets 403, not the membership answer", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		w := projReq(p, http.MethodPost, issueTimePath, toMe, body(tmGone))
		assert.Equal(t, 403, w.Code)
		assert.NotContains(t, w.Body.String(), "team member")
		assert.Nil(t, ft.created)
		edgeAPI(p).AssertNotCalled(t, "HasPermissionToTeam", tmGone, teamID, model.PermissionViewTeam)
	})
	t.Run("non admin with own id explicitly is fine and skips admin check", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		require.Equal(t, 201, projReq(p, http.MethodPost, issueTimePath, toMe, body(toMe)).Code)
		assert.Equal(t, toMe, ft.created.CreatedBy)
		assert.Zero(t, manageCalls(edgeAPI(p)))
	})
	t.Run("user_id with whitespace is not the caller", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		assert.Equal(t, 403, projReq(p, http.MethodPost, issueTimePath, toMe, body(" "+toMe)).Code)
		assert.Nil(t, ft.created)
	})
	t.Run("explicit null user_id defaults to caller", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		w := projReq(p, http.MethodPost, issueTimePath, toMe, `{"user_id":null,"work_date":"2026-12-21","minutes":5,"note":""}`)
		require.Equal(t, 201, w.Code, w.Body.String())
		assert.Equal(t, toMe, ft.created.UserID)
	})
	t.Run("admin response for another user is can_edit true, created_by caller", func(t *testing.T) {
		p, _, _ := timeTestPlugin(t, true)
		w := projReq(p, http.MethodPost, issueTimePath, toMe, body(toOther))
		require.Equal(t, 201, w.Code, w.Body.String())
		var got map[string]any
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
		assert.Equal(t, true, got["can_edit"])
		assert.Equal(t, toOther, got["user_id"])
		assert.Equal(t, toMe, got["created_by"])
		assert.Equal(t, issueID, got["issue_id"])
	})
	t.Run("issue id comes from the path", func(t *testing.T) {
		p, ft, fi := timeTestPlugin(t, false)
		fi.issue = &store.Issue{ID: issueID, ProjectID: projID}
		require.Equal(t, 201, projReq(p, http.MethodPost, issueTimePath, toMe, body(toMe)).Code)
		assert.Equal(t, issueID, ft.created.IssueID)
	})
}

// --- PATCH / DELETE: check order and cross-team ---

func TestTimeEdgeReportCheckOrder(t *testing.T) {
	setup := func(t *testing.T, admin bool) (*Plugin, *edgeTime) {
		p, ft, _ := timeTestPlugin(t, admin)
		et := &edgeTime{fakeTime: ft}
		p.time = et
		return p, et
	}
	missing := "tmmissingtmmissingtmmiss11"
	t.Run("unauthenticated beats invalid id", func(t *testing.T) {
		p, et := setup(t, false)
		assert.Equal(t, 401, projReq(p, http.MethodPatch, reportPath("bad"), "", `{}`).Code)
		assert.Zero(t, et.getCalls)
	})
	t.Run("invalid id is 400 before load, for any caller", func(t *testing.T) {
		p, et := setup(t, false)
		assert.Equal(t, 400, projReq(p, http.MethodPatch, reportPath("bad"), tmGone, `{}`).Code)
		assert.Equal(t, 400, projReq(p, http.MethodDelete, reportPath(strings.Repeat("a", 27)), toMe, "").Code)
		assert.Zero(t, et.getCalls)
	})
	t.Run("load 404 comes before access: non-member probing a missing id gets 404", func(t *testing.T) {
		p, et := setup(t, false)
		et.getErr = store.ErrNotFound
		assert.Equal(t, 404, projReq(p, http.MethodPatch, reportPath(missing), tmGone, `{}`).Code)
		assert.Equal(t, 404, projReq(p, http.MethodDelete, reportPath(missing), tmGone, "").Code)
	})
	t.Run("nil report with nil error is 404", func(t *testing.T) {
		p, et := setup(t, false)
		assert.Equal(t, 404, projReq(p, http.MethodDelete, reportPath(missing), toMe, "").Code)
		assert.Empty(t, et.deleted)
	})
	t.Run("load failure is 500 and leaks nothing", func(t *testing.T) {
		p, et := setup(t, false)
		et.getErr = errors.New("pq: secret relation wb_time_reports")
		w := projReq(p, http.MethodPatch, reportPath(tmMine), toMe, `{}`)
		assert.Equal(t, 500, w.Code)
		assert.NotContains(t, w.Body.String(), "secret")
		assert.NotContains(t, w.Body.String(), "wb_time_reports")
	})
	t.Run("access before body: non-owner with a bad body is 403", func(t *testing.T) {
		p, et := setup(t, false)
		et.getRep = &store.TimeReport{ID: tmOther, ProjectID: projID, UserID: toOther}
		assert.Equal(t, 403, projReq(p, http.MethodPatch, reportPath(tmOther), toMe, `{"user_id":"x"`).Code)
		assert.Nil(t, et.patched)
	})
	t.Run("non member with a bad body is 403", func(t *testing.T) {
		p, et := setup(t, false)
		et.getRep = &store.TimeReport{ID: tmMine, ProjectID: projID, UserID: tmGone}
		assert.Equal(t, 403, projReq(p, http.MethodPatch, reportPath(tmMine), tmGone, `nope`).Code)
		assert.Nil(t, et.patched)
	})
	t.Run("former member who owns the report is still 403", func(t *testing.T) {
		p, et := setup(t, false)
		et.getRep = &store.TimeReport{ID: tmMine, ProjectID: projID, UserID: tmGone}
		assert.Equal(t, 403, projReq(p, http.MethodPatch, reportPath(tmMine), tmGone, `{"minutes":1}`).Code)
		assert.Equal(t, 403, projReq(p, http.MethodDelete, reportPath(tmMine), tmGone, "").Code)
		assert.Nil(t, et.patched)
		assert.Empty(t, et.deleted)
	})
	t.Run("report's project missing is 404", func(t *testing.T) {
		p, et := setup(t, false)
		et.getRep = &store.TimeReport{ID: tmMine, ProjectID: projID, UserID: toMe}
		p.store = &fakeStore{getErr: store.ErrNotFound}
		assert.Equal(t, 404, projReq(p, http.MethodDelete, reportPath(tmMine), toMe, "").Code)
		assert.Empty(t, et.deleted)
	})
	t.Run("owner skips the admin check", func(t *testing.T) {
		p, et := setup(t, false)
		et.getRep = &store.TimeReport{ID: tmMine, ProjectID: projID, UserID: toMe}
		require.Equal(t, 204, projReq(p, http.MethodDelete, reportPath(tmMine), toMe, "").Code)
		assert.Zero(t, manageCalls(edgeAPI(p)))
	})
	t.Run("delete acts on the loaded report id", func(t *testing.T) {
		p, et := setup(t, false)
		et.getRep = &store.TimeReport{ID: tmMine, ProjectID: projID, UserID: toMe}
		require.Equal(t, 204, projReq(p, http.MethodDelete, reportPath(tmMine), toMe, "").Code)
		assert.Equal(t, tmMine, et.deleted)
	})
}

func TestTimeEdgeReportCrossTeamAdmin(t *testing.T) {
	// The report's project is in teamY. The caller is a member of teamY and
	// an admin of teamID only.
	setup := func(t *testing.T) (*Plugin, *edgeTime, *plugintest.API) {
		p, ft, _ := timeTestPlugin(t, true)
		et := &edgeTime{fakeTime: ft, getRep: &store.TimeReport{ID: tmOther, ProjectID: projID, UserID: toOther}}
		p.time = et
		p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamY}}
		api := edgeAPI(p)
		api.On("HasPermissionToTeam", toMe, teamY, model.PermissionViewTeam).Return(true).Maybe()
		api.On("HasPermissionToTeam", toMe, teamY, model.PermissionManageTeam).Return(false).Maybe()
		return p, et, api
	}
	t.Run("patch is 403", func(t *testing.T) {
		p, et, api := setup(t)
		assert.Equal(t, 403, projReq(p, http.MethodPatch, reportPath(tmOther), toMe, `{"minutes":1}`).Code)
		assert.Nil(t, et.patched)
		api.AssertNotCalled(t, "HasPermissionToTeam", toMe, teamID, model.PermissionManageTeam)
	})
	t.Run("delete is 403", func(t *testing.T) {
		p, et, _ := setup(t)
		assert.Equal(t, 403, projReq(p, http.MethodDelete, reportPath(tmOther), toMe, "").Code)
		assert.Empty(t, et.deleted)
	})
	t.Run("admin of the report's team may", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		edge := &edgeTime{fakeTime: ft, getRep: &store.TimeReport{ID: tmOther, ProjectID: projID, UserID: toOther}}
		p.time = edge
		p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamY}}
		api := edgeAPI(p)
		api.On("HasPermissionToTeam", toMe, teamY, model.PermissionViewTeam).Return(true).Maybe()
		api.On("HasPermissionToTeam", toMe, teamY, model.PermissionManageTeam).Return(true).Maybe()
		assert.Equal(t, 204, projReq(p, http.MethodDelete, reportPath(tmOther), toMe, "").Code)
		assert.Equal(t, tmOther, edge.deleted)
	})
}

func TestTimeEdgePatchStoreErrorsLeakNothing(t *testing.T) {
	p, ft, _ := timeTestPlugin(t, false)
	ft.patchErr = errors.New("pq: secret column")
	w := projReq(p, http.MethodPatch, reportPath(tmMine), toMe, `{"minutes":5}`)
	assert.Equal(t, 500, w.Code)
	assert.NotContains(t, w.Body.String(), "secret")
	assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
}

func TestTimeEdgeEstimateStoreErrorLeaksNothing(t *testing.T) {
	p, ft, _ := timeTestPlugin(t, false)
	ft.estErr = errors.New("pq: secret")
	w := projReq(p, http.MethodPut, issueEstimatePth, toMe, `{"minutes":5}`)
	assert.Equal(t, 500, w.Code)
	assert.NotContains(t, w.Body.String(), "secret")
}

// --- Project report ---

func TestTimeEdgeProjectQuery(t *testing.T) {
	t.Run("from equals to", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		require.Equal(t, 200, projReq(p, http.MethodGet, projectTimePath+"?from=2026-12-21&to=2026-12-21", toMe, "").Code)
		assert.Equal(t, []string{"2026-12-21", "2026-12-21"}, ft.listArgs)
	})
	t.Run("extra params are ignored", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		w := projReq(p, http.MethodGet, projectTimePath+"?user_id="+toOther+"&from=2026-12-01&to=2026-12-31&limit=1", toMe, "")
		require.Equal(t, 200, w.Code, w.Body.String())
		assert.Equal(t, []string{"2026-12-01", "2026-12-31"}, ft.listArgs)
	})
	t.Run("repeated params take the first", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		require.Equal(t, 200, projReq(p, http.MethodGet, projectTimePath+"?from=2026-12-01&from=2026-01-01&to=2026-12-31", toMe, "").Code)
		assert.Equal(t, []string{"2026-12-01", "2026-12-31"}, ft.listArgs)
	})
	t.Run("empty values are 400 without a store call", func(t *testing.T) {
		for _, q := range []string{"?from=&to=2026-12-31", "?from=2026-12-01&to=", "?from=&to=", "?FROM=2026-12-01&TO=2026-12-31"} {
			p, ft, _ := timeTestPlugin(t, false)
			assert.Equal(t, 400, projReq(p, http.MethodGet, projectTimePath+q, toMe, "").Code, q)
			assert.Nil(t, ft.listArgs, q)
		}
	})
	t.Run("from after to, malformed and too long spans: store rejection is 400", func(t *testing.T) {
		for _, q := range []string{
			"?from=2026-12-31&to=2026-12-01",
			"?from=2026-13-01&to=2026-12-31",
			"?from=21-12-2026&to=2026-12-31",
			"?from=2025-01-01&to=2026-12-31",
		} {
			p, ft, _ := timeTestPlugin(t, false)
			ft.listErr = fmt.Errorf("%w: to: must not be before from", store.ErrInvalid)
			w := projReq(p, http.MethodGet, projectTimePath+q, toMe, "")
			assert.Equal(t, 400, w.Code, q)
		}
	})
	t.Run("missing dates checked after access: non-member is 403", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		assert.Equal(t, 403, projReq(p, http.MethodGet, projectTimePath, tmGone, "").Code)
		assert.Nil(t, ft.listArgs)
	})
	t.Run("project missing is 404", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		p.store = &fakeStore{getErr: store.ErrNotFound}
		assert.Equal(t, 404, projReq(p, http.MethodGet, projectTimePath+"?from=2026-12-01&to=2026-12-31", toMe, "").Code)
		assert.Nil(t, ft.listArgs)
	})
	t.Run("nil rows with truncated true still an array", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		ft.listTrunc = true
		w := projReq(p, http.MethodGet, projectTimePath+"?from=2026-12-01&to=2026-12-31", toMe, "")
		require.Equal(t, 200, w.Code)
		assert.JSONEq(t, `{"reports":[],"truncated":true}`, w.Body.String())
	})
	t.Run("rows carry no can_edit field", func(t *testing.T) {
		p, ft, _ := timeTestPlugin(t, false)
		ft.listRows = []*store.ProjectTimeRow{{TimeReport: store.TimeReport{ID: tmMine, UserID: toOther}}}
		w := projReq(p, http.MethodGet, projectTimePath+"?from=2026-12-01&to=2026-12-31", toMe, "")
		require.Equal(t, 200, w.Code)
		assert.NotContains(t, w.Body.String(), "can_edit")
	})
}

// --- Guard ACs: no websocket, issue JSON unchanged ---

func TestTimeEdgeNoWebsocketPublish(t *testing.T) {
	p, _, _ := timeTestPlugin(t, true)
	api := edgeAPI(p)
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	for _, c := range []struct {
		method, path, body string
		want               int
	}{
		{http.MethodGet, issueTimePath, "", 200},
		{http.MethodPut, issueEstimatePth, `{"minutes":30}`, 200},
		{http.MethodPost, issueTimePath, `{"work_date":"2026-12-21","minutes":5,"note":""}`, 201},
		{http.MethodPost, issueTimePath, fmt.Sprintf(`{"user_id":%q,"work_date":"2026-12-21","minutes":5,"note":""}`, toOther), 201},
		{http.MethodPatch, reportPath(tmOther), `{"minutes":9}`, 200},
		{http.MethodDelete, reportPath(tmMine), "", 204},
		{http.MethodGet, projectTimePath + "?from=2026-12-01&to=2026-12-31", "", 200},
	} {
		assert.Equal(t, c.want, projReq(p, c.method, c.path, toMe, c.body).Code, "%s %s", c.method, c.path)
	}
	api.AssertNotCalled(t, "PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything)
}

func TestTimeEdgeIssueJSONHasNoEstimate(t *testing.T) {
	b, err := json.Marshal(store.Issue{ID: issueID})
	require.NoError(t, err)
	assert.NotContains(t, string(b), "estimate")
	assert.NotContains(t, string(b), "reported")

	p, _, _ := timeTestPlugin(t, false)
	w := projReq(p, http.MethodGet, "/api/v1/issues/"+issueID, toMe, "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.NotContains(t, w.Body.String(), "estimate")
	assert.NotContains(t, w.Body.String(), "minutes")
}
