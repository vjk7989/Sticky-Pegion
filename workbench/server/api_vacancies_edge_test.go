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
	vueMe      = "vueme" + strings.Repeat("a", 21)
	vueOut     = "vueout" + strings.Repeat("c", 20)
	vueTeam2   = "vueteam2" + strings.Repeat("d", 18)
	vueVacancy = "vuevacancy" + strings.Repeat("e", 16)
	vueForeign = "vueforeign" + strings.Repeat("f", 16)
	vueMissing = "vuemissing" + strings.Repeat("g", 16)
	vueNew     = "vuenew" + strings.Repeat("h", 20)
	vueManager = "vuemanager" + strings.Repeat("i", 16)
	vueStrange = "vuestrange" + strings.Repeat("j", 16)
)

// vueStore is a vacancy store fake that counts every call.
type vueStore struct {
	calls                                      int
	list                                       []*store.Vacancy
	listErr, getErr, createErr, putErr, delErr error
	nilGet                                     bool
	created                                    *store.Vacancy
	putID                                      string
	put                                        *store.Vacancy
	deleted                                    string
}

func (f *vueStore) ListVacancies(_ context.Context, _ string) ([]*store.Vacancy, error) {
	f.calls++
	return f.list, f.listErr
}

func (f *vueStore) GetVacancy(_ context.Context, id string) (*store.Vacancy, error) {
	f.calls++
	if f.getErr != nil {
		return nil, f.getErr
	}
	if f.nilGet {
		return nil, nil
	}
	switch id {
	case vueVacancy:
		return &store.Vacancy{ID: id, TeamID: teamID, Title: "Eng", Stages: []*store.VacancyStage{}}, nil
	case vueForeign:
		return &store.Vacancy{ID: id, TeamID: vueTeam2, Title: "SecretRole", Stages: []*store.VacancyStage{}}, nil
	}
	return nil, store.ErrNotFound
}

func (f *vueStore) CreateVacancy(_ context.Context, v *store.Vacancy) error {
	f.calls++
	if f.createErr != nil {
		return f.createErr
	}
	v.ID = vueNew
	f.created = v
	return nil
}

func (f *vueStore) PutVacancy(_ context.Context, id string, in *store.Vacancy) (*store.Vacancy, error) {
	f.calls++
	if f.putErr != nil {
		return nil, f.putErr
	}
	f.putID, f.put = id, in
	out := &store.Vacancy{ID: id, TeamID: teamID, Title: in.Title, HiringManagerID: in.HiringManagerID, Status: in.Status, Stages: in.Stages}
	return out, nil
}

func (f *vueStore) DeleteVacancy(_ context.Context, id string) error {
	f.calls++
	if f.delErr != nil {
		return f.delErr
	}
	f.deleted = id
	return nil
}

// vueSetup builds a plugin where vueMe is a plain member (never an admin) of
// teamID when member is true. vueManager is in teamID; vueStrange is not.
func vueSetup(t *testing.T, member bool) (*Plugin, *vueStore) {
	t.Helper()
	p, api := apiPlugin(t)
	vs := &vueStore{}
	p.vacancies = vs
	p.store = &fakeStore{}
	api.On("HasPermissionToTeam", vueMe, teamID, model.PermissionViewTeam).Return(member).Maybe()
	api.On("HasPermissionToTeam", vueMe, teamID, model.PermissionManageTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", vueMe, vueTeam2, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", vueMe, vueTeam2, model.PermissionManageTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", vueManager, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", vueStrange, teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", vueManager, vueTeam2, model.PermissionViewTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, vs
}

const vueTeamPath = "/api/v1/teams/" + teamID + "/vacancies"

func vueByID(id string) string { return "/api/v1/vacancies/" + id }

const vueBody = `{"title":"Eng","status":"open","stages":[{"name":"Applied"},{"name":"Offer"}]}`

func vueBodyWithManager(id string) string {
	return `{"title":"Eng","status":"open","hiring_manager_id":"` + id + `","stages":[{"name":"Applied"}]}`
}

type vueRoute struct{ method, path, body string }

func vueRoutes() []vueRoute {
	return []vueRoute{
		{"GET", vueTeamPath, ""},
		{"POST", vueTeamPath, vueBody},
		{"PUT", vueByID(vueVacancy), vueBody},
		{"DELETE", vueByID(vueVacancy), ""},
	}
}

// vueSizedBody returns a valid vacancy body exactly n bytes long.
func vueSizedBody(n int) string {
	const head, tail = `{"title":"`, `","stages":[{"name":"A"}]}`
	return head + strings.Repeat("a", n-len(head)-len(tail)) + tail
}

func TestVacancyEdgeIDsAreValid(t *testing.T) {
	for _, id := range []string{vueMe, vueOut, vueTeam2, vueVacancy, vueForeign, vueMissing, vueNew, vueManager, vueStrange} {
		assert.True(t, model.IsValidId(id), id)
	}
}

// AC: member 2xx on all four routes, and no admin check (vueMe is never admin).
func TestVacancyEdgePlainMemberMayWriteEverything(t *testing.T) {
	p, vs := vueSetup(t, true)
	want := map[string]int{"GET": 200, "POST": 201, "PUT": 200, "DELETE": 204}
	for _, rt := range vueRoutes() {
		assert.Equal(t, want[rt.method], projReq(p, rt.method, rt.path, vueMe, rt.body).Code, rt.method)
	}
	require.NotNil(t, vs.created)
	assert.Equal(t, vueVacancy, vs.putID)
	assert.Equal(t, vueVacancy, vs.deleted)
}

func TestVacancyEdgeNoUserIs401BeforeStore(t *testing.T) {
	for _, rt := range vueRoutes() {
		p, vs := vueSetup(t, true)
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code, rt.method)
		assert.Equal(t, 0, vs.calls, rt.method)
	}
}

// AC: non-member 403 on all four routes; nothing is written.
func TestVacancyEdgeNonMember403OnAllRoutes(t *testing.T) {
	p, vs := vueSetup(t, false)
	assert.Equal(t, 403, projReq(p, "GET", vueTeamPath, vueMe, "").Code)
	assert.Equal(t, 403, projReq(p, "POST", vueTeamPath, vueMe, vueBody).Code)
	assert.Equal(t, 0, vs.calls)
	assert.Nil(t, vs.created)
	assert.Equal(t, 403, projReq(p, "PUT", vueByID(vueVacancy), vueMe, vueBody).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", vueByID(vueVacancy), vueMe, "").Code)
	assert.Equal(t, "", vs.putID)
	assert.Equal(t, "", vs.deleted)
	assert.Equal(t, 2, vs.calls, "only the two loads")
}

// AC: another team's vacancy is 403 on the by-id routes, with no data leak.
func TestVacancyEdgeForeignVacancy403(t *testing.T) {
	p, vs := vueSetup(t, true)
	rec := projReq(p, "PUT", vueByID(vueForeign), vueMe, vueBody)
	assert.Equal(t, 403, rec.Code)
	assert.NotContains(t, rec.Body.String(), "SecretRole", "no foreign data leaks")
	assert.Equal(t, 403, projReq(p, "DELETE", vueByID(vueForeign), vueMe, "").Code)
	assert.Equal(t, "", vs.putID)
	assert.Equal(t, "", vs.deleted)
}

func TestVacancyEdgeForeignTeamPath403(t *testing.T) {
	p, vs := vueSetup(t, true)
	assert.Equal(t, 403, projReq(p, "GET", "/api/v1/teams/"+vueTeam2+"/vacancies", vueMe, "").Code)
	assert.Equal(t, 403, projReq(p, "POST", "/api/v1/teams/"+vueTeam2+"/vacancies", vueMe, vueBody).Code)
	assert.Equal(t, 0, vs.calls)
}

// AC: unknown vacancy 404; a nil row without error is also 404.
func TestVacancyEdgeUnknownVacancy404(t *testing.T) {
	p, vs := vueSetup(t, true)
	assert.Equal(t, 404, projReq(p, "PUT", vueByID(vueMissing), vueMe, vueBody).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", vueByID(vueMissing), vueMe, "").Code)
	assert.Equal(t, "", vs.putID)
	assert.Equal(t, "", vs.deleted)
}

func TestVacancyEdgeNilVacancyWithoutErrorIs404(t *testing.T) {
	p, vs := vueSetup(t, true)
	vs.nilGet = true
	assert.Equal(t, 404, projReq(p, "PUT", vueByID(vueVacancy), vueMe, vueBody).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", vueByID(vueVacancy), vueMe, "").Code)
	assert.Equal(t, "", vs.putID)
	assert.Equal(t, "", vs.deleted)
}

// AC: malformed team or vacancy id is 400 before any store call (25/27 chars,
// bad characters).
func TestVacancyEdgeMalformedIDs400BeforeStore(t *testing.T) {
	short := strings.Repeat("a", 25)
	long := strings.Repeat("a", 27)
	dash := strings.Repeat("a", 25) + "-"
	under := strings.Repeat("a", 25) + "_"
	for _, id := range []string{short, long, dash, under, "x"} {
		p, vs := vueSetup(t, true)
		assert.Equal(t, 400, projReq(p, "PUT", vueByID(id), vueMe, vueBody).Code, id)
		assert.Equal(t, 400, projReq(p, "DELETE", vueByID(id), vueMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/"+id+"/vacancies", vueMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "POST", "/api/v1/teams/"+id+"/vacancies", vueMe, vueBody).Code, id)
		assert.Equal(t, 0, vs.calls, id)
	}
}

// AC: nil store 503 on all four routes (vacancy store and the main store).
func TestVacancyEdgeNilStoreIs503(t *testing.T) {
	for _, rt := range vueRoutes() {
		p, _ := vueSetup(t, true)
		p.vacancies = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, vueMe, rt.body).Code, rt.method)
	}
	for _, rt := range vueRoutes() {
		p, vs := vueSetup(t, true)
		p.store = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, vueMe, rt.body).Code, "nil p.store "+rt.method)
		assert.Nil(t, vs.created, "nil p.store "+rt.method)
		assert.Equal(t, "", vs.putID+vs.deleted, "nil p.store never writes "+rt.method)
	}
}

// AC: unknown JSON field 400; strict decode also rejects team_id, created_by,
// id and stage vacancy_id/position, so the body cannot override them.
func TestVacancyEdgeBadBodiesAre400(t *testing.T) {
	bodies := []string{
		"",
		"{",
		"null x",
		`[]`,
		`{"title":"S"} {}`,
		`{"title":"S","bogus":1}`,
		`{"title":"S","team_id":"` + vueTeam2 + `"}`,
		`{"title":"S","created_by":"` + vueOut + `"}`,
		`{"title":"S","id":"` + vueMissing + `"}`,
		`{"title":"S","create_at":1}`,
		`{"title":"S","stages":[{"name":"A","position":2}]}`,
		`{"title":"S","stages":[{"name":"A","vacancy_id":"` + vueForeign + `"}]}`,
		`{"title":1}`,
		`{"title":"S","stages":"A"}`,
		`{"title":"S","hiring_manager_id":5}`,
	}
	for _, body := range bodies {
		p, vs := vueSetup(t, true)
		assert.Equal(t, 400, projReq(p, "POST", vueTeamPath, vueMe, body).Code, "post %q", body)
		assert.Nil(t, vs.created, body)
		assert.Equal(t, 400, projReq(p, "PUT", vueByID(vueVacancy), vueMe, body).Code, "put %q", body)
		assert.Equal(t, "", vs.putID, body)
	}
}

// AC: body > 64 KiB rejected; exactly 64 KiB accepted.
func TestVacancyEdgeBodyLimit64KiB(t *testing.T) {
	p, vs := vueSetup(t, true)
	assert.Equal(t, 201, projReq(p, "POST", vueTeamPath, vueMe, vueSizedBody(64<<10)).Code, "exactly 64 KiB")
	vs.created = nil
	rec := projReq(p, "POST", vueTeamPath, vueMe, vueSizedBody(64<<10+1))
	assert.Equal(t, 413, rec.Code, "64 KiB + 1")
	assert.Nil(t, vs.created)
	assert.Equal(t, 200, projReq(p, "PUT", vueByID(vueVacancy), vueMe, vueSizedBody(64<<10)).Code)
	vs.putID = ""
	assert.Equal(t, 413, projReq(p, "PUT", vueByID(vueVacancy), vueMe, vueSizedBody(64<<10+1)).Code)
	assert.Equal(t, "", vs.putID)
}

// AC: hiring_manager_id not a team member is 400 on POST, empty is accepted.
func TestVacancyEdgeCreateHiringManager(t *testing.T) {
	for _, bad := range []string{vueStrange, "nope", strings.Repeat("a", 25), vueOut + "x"} {
		p, vs := vueSetup(t, true)
		rec := projReq(p, "POST", vueTeamPath, vueMe, vueBodyWithManager(bad))
		assert.Equal(t, 400, rec.Code, bad)
		assert.Contains(t, rec.Body.String(), "hiring_manager", bad)
		assert.Equal(t, 0, vs.calls, bad)
	}
	p, vs := vueSetup(t, true)
	require.Equal(t, 201, projReq(p, "POST", vueTeamPath, vueMe, vueBodyWithManager("")).Code, "empty manager")
	assert.Equal(t, "", vs.created.HiringManagerID)
	p, vs = vueSetup(t, true)
	require.Equal(t, 201, projReq(p, "POST", vueTeamPath, vueMe, vueBody).Code, "missing manager")
	p, vs = vueSetup(t, true)
	require.Equal(t, 201, projReq(p, "POST", vueTeamPath, vueMe, vueBodyWithManager(vueManager)).Code)
	assert.Equal(t, vueManager, vs.created.HiringManagerID)
}

// AC: on PUT the manager check runs after access, before the store write, and
// against the vacancy's own team.
func TestVacancyEdgePutHiringManager(t *testing.T) {
	p, vs := vueSetup(t, true)
	rec := projReq(p, "PUT", vueByID(vueVacancy), vueMe, vueBodyWithManager(vueStrange))
	assert.Equal(t, 400, rec.Code)
	assert.Contains(t, rec.Body.String(), "hiring_manager")
	assert.Equal(t, 1, vs.calls, "only the load, no write")
	assert.Equal(t, "", vs.putID)

	p, vs = vueSetup(t, true)
	require.Equal(t, 200, projReq(p, "PUT", vueByID(vueVacancy), vueMe, vueBodyWithManager("")).Code, "empty manager")
	assert.Equal(t, "", vs.put.HiringManagerID)
	p, vs = vueSetup(t, true)
	require.Equal(t, 200, projReq(p, "PUT", vueByID(vueVacancy), vueMe, vueBodyWithManager(vueManager)).Code)
	assert.Equal(t, vueManager, vs.put.HiringManagerID)

	// Access first: a non-member gets 403, not the 400 for the bad manager.
	p, vs = vueSetup(t, false)
	assert.Equal(t, 403, projReq(p, "PUT", vueByID(vueVacancy), vueMe, vueBodyWithManager(vueStrange)).Code)
	assert.Equal(t, "", vs.putID)
	// Foreign vacancy with a bad manager is still 403.
	p, vs = vueSetup(t, true)
	assert.Equal(t, 403, projReq(p, "PUT", vueByID(vueForeign), vueMe, vueBodyWithManager(vueStrange)).Code)
	assert.Equal(t, "", vs.putID)
	// Unknown vacancy with a bad manager is 404.
	p, _ = vueSetup(t, true)
	assert.Equal(t, 404, projReq(p, "PUT", vueByID(vueMissing), vueMe, vueBodyWithManager(vueStrange)).Code)
}

// AC: created_by = requester, team_id from path; response snake_case.
func TestVacancyEdgeCreateUsesPathTeamAndCaller(t *testing.T) {
	p, vs := vueSetup(t, true)
	rec := projReq(p, "POST", vueTeamPath, vueMe, `{"title":"Eng","department_id":"d1","hiring_manager_id":"`+vueManager+`","status":"open","stages":[{"id":"s1","name":"Applied"},{"name":"Offer"}]}`)
	require.Equal(t, 201, rec.Code)
	require.NotNil(t, vs.created)
	assert.Equal(t, teamID, vs.created.TeamID)
	assert.Equal(t, vueMe, vs.created.CreatedBy)
	assert.Equal(t, "Eng", vs.created.Title)
	assert.Equal(t, "d1", vs.created.DepartmentID)
	assert.Equal(t, "open", vs.created.Status)
	require.Len(t, vs.created.Stages, 2)
	assert.Equal(t, "s1", vs.created.Stages[0].ID)
	assert.Equal(t, "Applied", vs.created.Stages[0].Name)
	assert.Equal(t, "Offer", vs.created.Stages[1].Name)

	var got map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	assert.Equal(t, vueNew, got["id"])
	assert.Equal(t, teamID, got["team_id"])
	assert.Equal(t, vueMe, got["created_by"])
	for _, k := range []string{"title", "department_id", "hiring_manager_id", "status", "stages", "create_at", "update_at"} {
		assert.Contains(t, got, k)
	}
	assert.NotContains(t, got, "TeamID")
	assert.NotContains(t, got, "CreatedBy")
	assert.NotContains(t, got, "HiringManagerID")
}

// AC: stages never null — missing stages reach the store as [] and render [].
func TestVacancyEdgeStagesNeverNull(t *testing.T) {
	p, vs := vueSetup(t, true)
	rec := projReq(p, "POST", vueTeamPath, vueMe, `{"title":"Eng"}`)
	require.Equal(t, 201, rec.Code)
	assert.NotNil(t, vs.created.Stages)
	assert.Contains(t, rec.Body.String(), `"stages":[]`)
	assert.NotContains(t, rec.Body.String(), `"stages":null`)

	rec = projReq(p, "PUT", vueByID(vueVacancy), vueMe, `{"title":"Eng","stages":null}`)
	require.Equal(t, 200, rec.Code)
	assert.NotNil(t, vs.put.Stages, "null stages still reach the store as []")
	assert.Contains(t, rec.Body.String(), `"stages":[]`)
}

func TestVacancyEdgePutPassesBodyAndID(t *testing.T) {
	p, vs := vueSetup(t, true)
	rec := projReq(p, "PUT", vueByID(vueVacancy), vueMe, `{"title":"Renamed","status":"closed","stages":[{"id":"s1","name":"A"},{"name":"B"}]}`)
	require.Equal(t, 200, rec.Code)
	assert.Equal(t, vueVacancy, vs.putID)
	assert.Equal(t, "Renamed", vs.put.Title)
	assert.Equal(t, "closed", vs.put.Status)
	require.Len(t, vs.put.Stages, 2)
	assert.Equal(t, "s1", vs.put.Stages[0].ID)
	assert.Equal(t, "", vs.put.Stages[1].ID)
	assert.Equal(t, "B", vs.put.Stages[1].Name)
	var got store.Vacancy
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	assert.Equal(t, "Renamed", got.Title)
	assert.Len(t, got.Stages, 2)
}

func TestVacancyEdgeDeleteIs204NoBody(t *testing.T) {
	p, _ := vueSetup(t, true)
	rec := projReq(p, "DELETE", vueByID(vueVacancy), vueMe, "")
	assert.Equal(t, 204, rec.Code)
	assert.Equal(t, 0, rec.Body.Len())
}

func TestVacancyEdgeListEmptyIsArrayAndSnakeCase(t *testing.T) {
	p, vs := vueSetup(t, true)
	rec := projReq(p, "GET", vueTeamPath, vueMe, "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
	vs.list = []*store.Vacancy{{ID: vueVacancy, TeamID: teamID, Title: "Eng", HiringManagerID: vueManager, Stages: []*store.VacancyStage{{ID: "s1", VacancyID: vueVacancy, Name: "Applied"}}}}
	rec = projReq(p, "GET", vueTeamPath, vueMe, "")
	assert.Equal(t, 200, rec.Code)
	assert.Contains(t, rec.Body.String(), `"hiring_manager_id":"`+vueManager+`"`)
	assert.Contains(t, rec.Body.String(), `"vacancy_id":"`+vueVacancy+`"`)
	assert.Contains(t, rec.Body.String(), `"position":0`)
}

// AC: store ErrInvalid 400, ErrNotFound 404, ErrConflict 409, other 500.
func TestVacancyEdgeStoreErrorsMap(t *testing.T) {
	for _, c := range []struct {
		err  error
		code int
	}{{store.ErrInvalid, 400}, {store.ErrNotFound, 404}, {store.ErrConflict, 409}, {errors.New("boom"), 500}} {
		p, vs := vueSetup(t, true)
		vs.listErr, vs.createErr, vs.putErr, vs.delErr = c.err, c.err, c.err, c.err
		assert.Equal(t, c.code, projReq(p, "GET", vueTeamPath, vueMe, "").Code, "list %v", c.err)
		assert.Equal(t, c.code, projReq(p, "POST", vueTeamPath, vueMe, vueBody).Code, "create %v", c.err)
		assert.Equal(t, c.code, projReq(p, "PUT", vueByID(vueVacancy), vueMe, vueBody).Code, "put %v", c.err)
		assert.Equal(t, c.code, projReq(p, "DELETE", vueByID(vueVacancy), vueMe, "").Code, "delete %v", c.err)
	}
}

func TestVacancyEdgeGetErrorMapsOnByIDRoutes(t *testing.T) {
	p, vs := vueSetup(t, true)
	vs.getErr = errors.New("db down")
	rec := projReq(p, "PUT", vueByID(vueVacancy), vueMe, vueBody)
	assert.Equal(t, 500, rec.Code)
	assert.NotContains(t, rec.Body.String(), "db down")
	assert.Equal(t, 500, projReq(p, "DELETE", vueByID(vueVacancy), vueMe, "").Code)
	assert.Equal(t, "", vs.putID)
	assert.Equal(t, "", vs.deleted)
}

// AC: ErrConflict for "stage has applications" (PUT) and "vacancy has
// applications" (DELETE) is 409 with the message passed through.
func TestVacancyEdgeConflictMessagesPassThrough(t *testing.T) {
	p, vs := vueSetup(t, true)
	vs.createErr = fmt.Errorf("%w: stages must have 1-20 entries", store.ErrInvalid)
	vs.putErr = fmt.Errorf("%w: stage has applications", store.ErrConflict)
	vs.delErr = fmt.Errorf("%w: vacancy has applications", store.ErrConflict)
	rec := projReq(p, "POST", vueTeamPath, vueMe, vueBody)
	assert.Equal(t, 400, rec.Code)
	assert.Contains(t, rec.Body.String(), "stages must have 1-20 entries")
	rec = projReq(p, "PUT", vueByID(vueVacancy), vueMe, vueBody)
	assert.Equal(t, 409, rec.Code)
	assert.Contains(t, rec.Body.String(), "stage has applications")
	rec = projReq(p, "DELETE", vueByID(vueVacancy), vueMe, "")
	assert.Equal(t, 409, rec.Code)
	assert.Contains(t, rec.Body.String(), "vacancy has applications")
}

func TestVacancyEdgeWrongMethodsRejected(t *testing.T) {
	p, vs := vueSetup(t, true)
	for _, rt := range []vueRoute{
		{"PUT", vueTeamPath, vueBody},
		{"PATCH", vueTeamPath, vueBody},
		{"DELETE", vueTeamPath, ""},
		{"PATCH", vueByID(vueVacancy), vueBody},
		{"GET", vueByID(vueVacancy), ""},
		{"POST", vueByID(vueVacancy), vueBody},
	} {
		assert.Equal(t, 405, projReq(p, rt.method, rt.path, vueMe, rt.body).Code, rt.method+" "+rt.path)
	}
	assert.Equal(t, 0, vs.calls)
}
