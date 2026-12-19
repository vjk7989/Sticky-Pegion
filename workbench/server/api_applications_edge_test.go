package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

var (
	apeMe       = "apeme" + strings.Repeat("a", 21)
	apeOther    = "apeother" + strings.Repeat("b", 18)
	apeTeam2    = "apeteam2" + strings.Repeat("e", 18)
	apeAppID    = "apeapp" + strings.Repeat("f", 20)
	apeForeign  = "apeforeign" + strings.Repeat("g", 16)
	apeMissing  = "apemissing" + strings.Repeat("h", 16)
	apeNilApp   = "apenilapp" + strings.Repeat("i", 17)
	apeSomeone  = "apesomeone" + strings.Repeat("j", 16)
	apeNewID    = "apenew" + strings.Repeat("k", 20)
	apeVacancy  = "apevacancy" + strings.Repeat("l", 16)
	apeCand     = "apecand" + strings.Repeat("m", 19)
	apeStage    = "apestage" + strings.Repeat("n", 18)
	apeStage2   = "apestage2" + strings.Repeat("o", 17)
	apeT2Member = "apet2member" + strings.Repeat("p", 15)
)

// apeStore is an application store fake that counts every call.
type apeStore struct {
	calls                                        int
	list                                         []*store.Application
	listErr, getErr, createErr, patchErr, delErr error
	listTeam                                     string
	created                                      *store.Application
	patched                                      *store.ApplicationPatch
	patchedID                                    string
	deleted                                      string
}

func (f *apeStore) ListApplications(_ context.Context, teamID string) ([]*store.Application, error) {
	f.calls++
	f.listTeam = teamID
	return f.list, f.listErr
}

func (f *apeStore) GetApplication(_ context.Context, id string) (*store.Application, error) {
	f.calls++
	if f.getErr != nil {
		return nil, f.getErr
	}
	switch id {
	case apeAppID:
		return &store.Application{ID: id, TeamID: teamID, Status: "active", CreatedBy: apeSomeone}, nil
	case apeForeign:
		return &store.Application{ID: id, TeamID: apeTeam2, Status: "active"}, nil
	case apeNilApp:
		return nil, nil
	}
	return nil, store.ErrNotFound
}

func (f *apeStore) CreateApplication(_ context.Context, a *store.Application) error {
	f.calls++
	if f.createErr != nil {
		return f.createErr
	}
	a.ID = apeNewID
	if a.Status == "" {
		a.Status = "active"
	}
	f.created = a
	return nil
}

func (f *apeStore) PatchApplication(_ context.Context, id string, p store.ApplicationPatch) (*store.Application, error) {
	f.calls++
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	f.patched = &p
	f.patchedID = id
	return &store.Application{ID: id, TeamID: teamID, Status: "active"}, nil
}

func (f *apeStore) DeleteApplication(_ context.Context, id string) error {
	f.calls++
	if f.delErr != nil {
		return f.delErr
	}
	f.deleted = id
	return nil
}

// apeSetup wires a plain (non-admin) requester; member says whether apeMe
// belongs to teamID. apeOther is in teamID only, apeT2Member only in team 2.
func apeSetup(t *testing.T, member bool) (*Plugin, *apeStore) {
	t.Helper()
	p, api := apiPlugin(t)
	fs := &apeStore{}
	p.applications = fs
	p.store = &fakeStore{}
	view := model.PermissionViewTeam
	api.On("HasPermissionToTeam", apeMe, teamID, view).Return(member).Maybe()
	api.On("HasPermissionToTeam", apeMe, apeTeam2, view).Return(false).Maybe()
	api.On("HasPermissionToTeam", apeOther, teamID, view).Return(true).Maybe()
	api.On("HasPermissionToTeam", apeOther, apeTeam2, view).Return(false).Maybe()
	api.On("HasPermissionToTeam", apeT2Member, teamID, view).Return(false).Maybe()
	api.On("HasPermissionToTeam", apeT2Member, apeTeam2, view).Return(true).Maybe()
	api.On("HasPermissionToTeam", mock.Anything, mock.Anything, model.PermissionManageTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, fs
}

const apeTeamPath = "/api/v1/teams/" + teamID + "/applications"

func apeByID(id string) string { return "/api/v1/applications/" + id }

func apeCreateBody() string {
	return `{"vacancy_id":"` + apeVacancy + `","candidate_id":"` + apeCand + `","stage_id":"` + apeStage + `"}`
}

// apeSizedCreate returns a valid create body exactly n bytes long.
func apeSizedCreate(n int) string {
	const head, tail = `{"vacancy_id":"`, `"}`
	return head + strings.Repeat("a", n-len(head)-len(tail)) + tail
}

// apeSizedPatch returns a valid patch body exactly n bytes long.
func apeSizedPatch(n int) string {
	const head, tail = `{"status":"`, `"}`
	return head + strings.Repeat("a", n-len(head)-len(tail)) + tail
}

func TestApplicationEdgeIDsAreValid(t *testing.T) {
	for _, id := range []string{apeMe, apeOther, apeTeam2, apeAppID, apeForeign, apeMissing, apeNilApp, apeSomeone, apeNewID, apeVacancy, apeCand, apeStage, apeStage2, apeT2Member} {
		assert.Len(t, id, 26, id)
		assert.True(t, model.IsValidId(id), id)
	}
}

func TestApplicationEdgePlainMemberFullCRUD(t *testing.T) {
	p, fs := apeSetup(t, true)
	fs.list = []*store.Application{{ID: apeAppID, TeamID: teamID}}
	rec := projReq(p, "GET", apeTeamPath, apeMe, "")
	assert.Equal(t, 200, rec.Code)
	assert.Contains(t, rec.Body.String(), apeAppID)
	assert.Equal(t, teamID, fs.listTeam, "list is scoped to the path team")
	assert.Equal(t, 201, projReq(p, "POST", apeTeamPath, apeMe, apeCreateBody()).Code)
	// The application was created by someone else: membership is enough.
	assert.Equal(t, 200, projReq(p, "PATCH", apeByID(apeAppID), apeMe, `{"stage_id":"`+apeStage2+`"}`).Code)
	assert.Equal(t, apeAppID, fs.patchedID)
	rec = projReq(p, "DELETE", apeByID(apeAppID), apeMe, "")
	assert.Equal(t, 204, rec.Code)
	assert.Empty(t, rec.Body.String(), "204 has no body")
	assert.Equal(t, apeAppID, fs.deleted)
}

func TestApplicationEdgeListNilIsEmptyArray(t *testing.T) {
	p, _ := apeSetup(t, true)
	rec := projReq(p, "GET", apeTeamPath, apeMe, "")
	assert.Equal(t, 200, rec.Code)
	assert.Equal(t, "[]", strings.TrimSpace(rec.Body.String()))

	p2, fs2 := apeSetup(t, true)
	fs2.list = []*store.Application{}
	rec = projReq(p2, "GET", apeTeamPath, apeMe, "")
	assert.Equal(t, "[]", strings.TrimSpace(rec.Body.String()))
}

func TestApplicationEdgeNonMember403StoreUntouched(t *testing.T) {
	p, fs := apeSetup(t, false)
	assert.Equal(t, 403, projReq(p, "GET", apeTeamPath, apeMe, "").Code)
	assert.Equal(t, 403, projReq(p, "POST", apeTeamPath, apeMe, apeCreateBody()).Code)
	assert.Equal(t, 0, fs.calls, "list/create must not reach the store")
	assert.Equal(t, 403, projReq(p, "PATCH", apeByID(apeAppID), apeMe, `{"status":"hired"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", apeByID(apeAppID), apeMe, "").Code)
	assert.Nil(t, fs.created)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestApplicationEdgeForeignTeamApplication403(t *testing.T) {
	p, fs := apeSetup(t, true)
	assert.Equal(t, 403, projReq(p, "PATCH", apeByID(apeForeign), apeMe, `{"status":"hired"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", apeByID(apeForeign), apeMe, "").Code)
	assert.Nil(t, fs.patched, "PatchApplication never called")
	assert.Equal(t, "", fs.deleted, "DeleteApplication never called")
	// A member of team 2 only cannot reach team 1's application either.
	assert.Equal(t, 403, projReq(p, "PATCH", apeByID(apeAppID), apeT2Member, `{"status":"hired"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", apeByID(apeAppID), apeT2Member, "").Code)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
	// ...and cannot list or create in team 1.
	assert.Equal(t, 403, projReq(p, "GET", apeTeamPath, apeT2Member, "").Code)
	assert.Equal(t, 403, projReq(p, "POST", apeTeamPath, apeT2Member, apeCreateBody()).Code)
	assert.Nil(t, fs.created)
}

func TestApplicationEdgeMissingUser401(t *testing.T) {
	p, fs := apeSetup(t, true)
	for _, rt := range []struct{ method, path, body string }{
		{"GET", apeTeamPath, ""},
		{"POST", apeTeamPath, apeCreateBody()},
		{"PATCH", apeByID(apeAppID), `{"status":"hired"}`},
		{"DELETE", apeByID(apeAppID), ""},
	} {
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code, rt.method)
	}
	assert.Equal(t, 0, fs.calls)
}

func TestApplicationEdgeWrongMethod405(t *testing.T) {
	p, fs := apeSetup(t, true)
	assert.Equal(t, 405, projReq(p, "PUT", apeTeamPath, apeMe, apeCreateBody()).Code)
	assert.Equal(t, 405, projReq(p, "DELETE", apeTeamPath, apeMe, "").Code)
	assert.Equal(t, 405, projReq(p, "GET", apeByID(apeAppID), apeMe, "").Code)
	assert.Equal(t, 405, projReq(p, "PUT", apeByID(apeAppID), apeMe, `{"status":"hired"}`).Code)
	assert.Equal(t, 0, fs.calls)
}

func TestApplicationEdgeMalformedIDs400BeforeStore(t *testing.T) {
	p, fs := apeSetup(t, true)
	for _, id := range []string{"short", strings.Repeat("a", 25), strings.Repeat("a", 27), strings.Repeat("a", 25) + "-", strings.Repeat("a", 25) + "_"} {
		assert.Equal(t, 400, projReq(p, "PATCH", apeByID(id), apeMe, `{"status":"hired"}`).Code, id)
		assert.Equal(t, 400, projReq(p, "DELETE", apeByID(id), apeMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/"+id+"/applications", apeMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "POST", "/api/v1/teams/"+id+"/applications", apeMe, apeCreateBody()).Code, id)
	}
	assert.Equal(t, 0, fs.calls)
}

func TestApplicationEdgeNilStores503(t *testing.T) {
	routes := []struct{ method, path, body string }{
		{"GET", apeTeamPath, ""},
		{"POST", apeTeamPath, apeCreateBody()},
		{"PATCH", apeByID(apeAppID), `{"status":"hired"}`},
		{"DELETE", apeByID(apeAppID), ""},
	}
	p, _ := apeSetup(t, true)
	p.applications = nil
	for _, rt := range routes {
		rec := projReq(p, rt.method, rt.path, apeMe, rt.body)
		assert.Equal(t, 503, rec.Code, "nil p.applications "+rt.method)
		assert.Contains(t, rec.Body.String(), "not ready")
	}
	// Nil application store is checked before id validation.
	assert.Equal(t, 503, projReq(p, "DELETE", apeByID("short"), apeMe, "").Code)
	p2, fs := apeSetup(t, true)
	p2.store = nil
	for _, rt := range routes {
		assert.Equal(t, 503, projReq(p2, rt.method, rt.path, apeMe, rt.body).Code, "nil p.store "+rt.method)
	}
	assert.Nil(t, fs.created)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestApplicationEdgeCreateFieldsFromPathAndRequester(t *testing.T) {
	p, fs := apeSetup(t, true)
	rec := projReq(p, "POST", apeTeamPath, apeMe,
		`{"vacancy_id":"`+apeVacancy+`","candidate_id":"`+apeCand+`","stage_id":"`+apeStage+`","status":"hired"}`)
	require.Equal(t, 201, rec.Code)
	require.NotNil(t, fs.created)
	assert.Equal(t, teamID, fs.created.TeamID)
	assert.Equal(t, apeMe, fs.created.CreatedBy)
	assert.Equal(t, apeVacancy, fs.created.VacancyID)
	assert.Equal(t, apeCand, fs.created.CandidateID)
	assert.Equal(t, apeStage, fs.created.StageID)
	assert.Equal(t, "hired", fs.created.Status)

	var got map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	for _, k := range []string{"id", "team_id", "vacancy_id", "stage_id", "candidate_id", "status", "created_by", "create_at", "update_at"} {
		assert.Contains(t, got, k)
	}
	for _, k := range []string{"ID", "TeamID", "VacancyID", "CandidateID", "CreatedBy"} {
		assert.NotContains(t, got, k)
	}
	assert.Equal(t, apeNewID, got["id"], "response is the stored application")
	assert.Equal(t, apeMe, got["created_by"])
	assert.Equal(t, teamID, got["team_id"])
}

func TestApplicationEdgeCreateStatusPassedThrough(t *testing.T) {
	for _, st := range []string{"weird", "hired", "rejected", "active"} {
		p, fs := apeSetup(t, true)
		require.Equal(t, 201, projReq(p, "POST", apeTeamPath, apeMe, `{"vacancy_id":"v","candidate_id":"c","stage_id":"s","status":"`+st+`"}`).Code, st)
		assert.Equal(t, st, fs.created.Status, "store validates status, handler passes it")
	}
}

func TestApplicationEdgeCreateEmptyStatusRawValue(t *testing.T) {
	// A store that records the status exactly as received.
	p, api := apiPlugin(t)
	rs := &apeRawStore{}
	p.applications = rs
	p.store = &fakeStore{}
	api.On("HasPermissionToTeam", apeMe, teamID, model.PermissionViewTeam).Return(true).Maybe()
	require.Equal(t, 201, projReq(p, "POST", apeTeamPath, apeMe, apeCreateBody()).Code)
	assert.True(t, rs.got, "store reached")
	assert.Equal(t, "", rs.status, "absent status is passed through empty")
	require.Equal(t, 201, projReq(p, "POST", apeTeamPath, apeMe, `{"vacancy_id":"v","candidate_id":"c","stage_id":"","status":""}`).Code)
	assert.Equal(t, "", rs.status)
	assert.Equal(t, "", rs.stage, "empty stage is passed through for the store to resolve")
}

// apeRawStore records the create input without mutating it.
type apeRawStore struct {
	apeStore
	got           bool
	status, stage string
}

func (f *apeRawStore) CreateApplication(_ context.Context, a *store.Application) error {
	f.got, f.status, f.stage = true, a.Status, a.StageID
	return nil
}

func TestApplicationEdgeCreateStrictDecode400(t *testing.T) {
	p, fs := apeSetup(t, true)
	for _, body := range []string{
		"",
		"{",
		"[]",
		apeCreateBody() + " {}",
		`{"vacancy_id":"v","unknown":"x"}`,
		`{"vacancy_id":"v","team_id":"` + apeTeam2 + `"}`,
		`{"vacancy_id":"v","created_by":"` + apeOther + `"}`,
		`{"vacancy_id":"v","id":"` + apeAppID + `"}`,
		`{"vacancy_id":"v","create_at":1}`,
		`{"vacancy_id":5}`,
		`{"status":true}`,
	} {
		assert.Equal(t, 400, projReq(p, "POST", apeTeamPath, apeMe, body).Code, body)
	}
	assert.Equal(t, 0, fs.calls)
	assert.Nil(t, fs.created)
}

func TestApplicationEdgePatchAbsentFieldsNil(t *testing.T) {
	p, fs := apeSetup(t, true)
	require.Equal(t, 200, projReq(p, "PATCH", apeByID(apeAppID), apeMe, `{}`).Code, "empty object is accepted")
	require.NotNil(t, fs.patched)
	assert.Equal(t, store.ApplicationPatch{}, *fs.patched, "empty body leaves every field nil")

	require.Equal(t, 200, projReq(p, "PATCH", apeByID(apeAppID), apeMe, `{"stage_id":"`+apeStage2+`"}`).Code)
	require.NotNil(t, fs.patched.StageID)
	assert.Equal(t, apeStage2, *fs.patched.StageID)
	assert.Nil(t, fs.patched.Status, "absent status stays nil")

	require.Equal(t, 200, projReq(p, "PATCH", apeByID(apeAppID), apeMe, `{"status":"","stage_id":null}`).Code)
	require.NotNil(t, fs.patched.Status)
	assert.Equal(t, "", *fs.patched.Status, "explicit empty is set")
	assert.Nil(t, fs.patched.StageID, "null stays unset")

	require.Equal(t, 200, projReq(p, "PATCH", apeByID(apeAppID), apeMe, `{"status":"rejected","stage_id":"`+apeStage+`"}`).Code)
	assert.Equal(t, "rejected", *fs.patched.Status)
	assert.Equal(t, apeStage, *fs.patched.StageID)
	assert.Equal(t, apeAppID, fs.patchedID, "id comes from the path")
}

func TestApplicationEdgePatchStrictDecode400(t *testing.T) {
	p, fs := apeSetup(t, true)
	for _, body := range []string{
		"",
		"{",
		`{"status":"hired"} {}`,
		`{"vacancy_id":"` + apeVacancy + `"}`,
		`{"candidate_id":"` + apeCand + `"}`,
		`{"status":"hired","vacancy_id":"` + apeVacancy + `"}`,
		`{"team_id":"` + apeTeam2 + `"}`,
		`{"created_by":"` + apeOther + `"}`,
		`{"id":"` + apeForeign + `"}`,
		`{"unknown":1}`,
		`{"status":5}`,
		`{"stage_id":["x"]}`,
	} {
		assert.Equal(t, 400, projReq(p, "PATCH", apeByID(apeAppID), apeMe, body).Code, body)
		assert.Nil(t, fs.patched, body)
	}
}

func TestApplicationEdgeBodyLimit(t *testing.T) {
	p, fs := apeSetup(t, true)
	require.Len(t, apeSizedCreate(64<<10), 64<<10)
	require.Len(t, apeSizedPatch(64<<10), 64<<10)
	assert.Equal(t, 413, projReq(p, "POST", apeTeamPath, apeMe, apeSizedCreate(64<<10+1)).Code, "64 KiB + 1")
	assert.Nil(t, fs.created)
	assert.Equal(t, 201, projReq(p, "POST", apeTeamPath, apeMe, apeSizedCreate(64<<10)).Code, "exactly 64 KiB")
	assert.Equal(t, 413, projReq(p, "PATCH", apeByID(apeAppID), apeMe, apeSizedPatch(64<<10+1)).Code)
	assert.Nil(t, fs.patched)
	assert.Equal(t, 200, projReq(p, "PATCH", apeByID(apeAppID), apeMe, apeSizedPatch(64<<10)).Code)
}

func TestApplicationEdgeStoreErrorsMap(t *testing.T) {
	inv := fmt.Errorf("%w: stage belongs to another vacancy", store.ErrInvalid)
	dup := fmt.Errorf("%w: candidate already applied to this vacancy", store.ErrConflict)
	for _, c := range []struct {
		err  error
		code int
		msg  string
	}{
		{inv, 400, "stage belongs to another vacancy"},
		{store.ErrNotFound, 404, "not found"},
		{dup, 409, "candidate already applied"},
		{errors.New("boom secret sql"), 500, "internal error"},
	} {
		p, fs := apeSetup(t, true)
		fs.listErr, fs.createErr, fs.patchErr, fs.delErr = c.err, c.err, c.err, c.err
		for _, rt := range []struct{ method, path, body string }{
			{"GET", apeTeamPath, ""},
			{"POST", apeTeamPath, apeCreateBody()},
			{"PATCH", apeByID(apeAppID), `{"status":"hired"}`},
			{"DELETE", apeByID(apeAppID), ""},
		} {
			rec := projReq(p, rt.method, rt.path, apeMe, rt.body)
			assert.Equal(t, c.code, rec.Code, "%s %v", rt.method, c.err)
			assert.Contains(t, rec.Body.String(), c.msg, "%s %v", rt.method, c.err)
			assert.NotContains(t, rec.Body.String(), "secret")
		}

		p2, fs2 := apeSetup(t, true)
		fs2.getErr = c.err
		assert.Equal(t, c.code, projReq(p2, "PATCH", apeByID(apeAppID), apeMe, `{"status":"hired"}`).Code, "get %v", c.err)
		assert.Equal(t, c.code, projReq(p2, "DELETE", apeByID(apeAppID), apeMe, "").Code, "get %v", c.err)
		assert.Nil(t, fs2.patched)
		assert.Equal(t, "", fs2.deleted)
	}
}

func TestApplicationEdgeMissingAndNilApplication404(t *testing.T) {
	p, fs := apeSetup(t, true)
	for _, id := range []string{apeMissing, apeNilApp} {
		assert.Equal(t, 404, projReq(p, "PATCH", apeByID(id), apeMe, `{"status":"hired"}`).Code, id)
		assert.Equal(t, 404, projReq(p, "DELETE", apeByID(id), apeMe, "").Code, id)
	}
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestApplicationEdgeAccessCheckedBeforeBody(t *testing.T) {
	p, fs := apeSetup(t, true)
	// A bad body on a foreign or missing application still answers the
	// access error, never 400, and never reaches PatchApplication.
	assert.Equal(t, 403, projReq(p, "PATCH", apeByID(apeForeign), apeMe, `{"vacancy_id":"x"}`).Code)
	assert.Equal(t, 404, projReq(p, "PATCH", apeByID(apeMissing), apeMe, `{"vacancy_id":"x"}`).Code)
	p2, _ := apeSetup(t, false)
	assert.Equal(t, 403, projReq(p2, "POST", apeTeamPath, apeMe, `{"bogus":1}`).Code)
	assert.Nil(t, fs.patched)
}

func TestApplicationEdgePatchResponseSnakeCase(t *testing.T) {
	p, _ := apeSetup(t, true)
	rec := projReq(p, "PATCH", apeByID(apeAppID), apeMe, `{"status":"hired"}`)
	require.Equal(t, 200, rec.Code)
	var got map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	assert.Equal(t, apeAppID, got["id"])
	assert.Contains(t, got, "team_id")
	assert.Contains(t, got, "stage_id")
	assert.NotContains(t, got, "TeamID")
	assert.NotContains(t, got, "StageID")
}

func TestApplicationEdgeListResponseSnakeCase(t *testing.T) {
	p, fs := apeSetup(t, true)
	fs.list = []*store.Application{{ID: apeAppID, TeamID: teamID, VacancyID: apeVacancy, CandidateID: apeCand, StageID: apeStage, Status: "active", CreatedBy: apeSomeone}}
	rec := projReq(p, "GET", apeTeamPath, apeMe, "")
	require.Equal(t, 200, rec.Code)
	var got []map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	require.Len(t, got, 1)
	assert.Equal(t, apeVacancy, got[0]["vacancy_id"])
	assert.Equal(t, apeCand, got[0]["candidate_id"])
	assert.Equal(t, apeStage, got[0]["stage_id"])
	assert.Equal(t, apeSomeone, got[0]["created_by"])
}
