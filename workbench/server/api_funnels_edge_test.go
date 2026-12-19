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
	fueMe      = "fueme" + strings.Repeat("a", 21)
	fueOut     = "fueout" + strings.Repeat("c", 20)
	fueTeam2   = "fueteam2" + strings.Repeat("d", 18)
	fueFunnel  = "fuefunnel" + strings.Repeat("e", 17)
	fueForeign = "fueforeign" + strings.Repeat("f", 16)
	fueMissing = "fuemissing" + strings.Repeat("g", 16)
	fueNew     = "fuenew" + strings.Repeat("h", 20)
)

// fueStore is a funnel store fake that counts every call.
type fueStore struct {
	calls                                      int
	list                                       []*store.Funnel
	listErr, getErr, createErr, putErr, delErr error
	nilGet                                     bool
	created                                    *store.Funnel
	putID, putName                             string
	putSt                                      []*store.FunnelStage
	deleted                                    string
}

func (f *fueStore) ListFunnels(_ context.Context, _ string) ([]*store.Funnel, error) {
	f.calls++
	return f.list, f.listErr
}

func (f *fueStore) GetFunnel(_ context.Context, id string) (*store.Funnel, error) {
	f.calls++
	if f.getErr != nil {
		return nil, f.getErr
	}
	if f.nilGet {
		return nil, nil
	}
	switch id {
	case fueFunnel:
		return &store.Funnel{ID: id, TeamID: teamID, Name: "Sales", Stages: []*store.FunnelStage{}}, nil
	case fueForeign:
		return &store.Funnel{ID: id, TeamID: fueTeam2, Name: "Ops", Stages: []*store.FunnelStage{}}, nil
	}
	return nil, store.ErrNotFound
}

func (f *fueStore) CreateFunnel(_ context.Context, fn *store.Funnel) error {
	f.calls++
	if f.createErr != nil {
		return f.createErr
	}
	fn.ID = fueNew
	f.created = fn
	return nil
}

func (f *fueStore) PutFunnel(_ context.Context, id, name string, st []*store.FunnelStage) (*store.Funnel, error) {
	f.calls++
	if f.putErr != nil {
		return nil, f.putErr
	}
	f.putID, f.putName, f.putSt = id, name, st
	return &store.Funnel{ID: id, TeamID: teamID, Name: name, Stages: st}, nil
}

func (f *fueStore) DeleteFunnel(_ context.Context, id string) error {
	f.calls++
	if f.delErr != nil {
		return f.delErr
	}
	f.deleted = id
	return nil
}

// fueSetup builds a plugin where fueMe is a plain member (never an admin) of
// teamID when member is true.
func fueSetup(t *testing.T, member bool) (*Plugin, *fueStore) {
	t.Helper()
	p, api := apiPlugin(t)
	fs := &fueStore{}
	p.funnels = fs
	p.store = &fakeStore{}
	api.On("HasPermissionToTeam", fueMe, teamID, model.PermissionViewTeam).Return(member).Maybe()
	api.On("HasPermissionToTeam", fueMe, teamID, model.PermissionManageTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", fueMe, fueTeam2, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", fueMe, fueTeam2, model.PermissionManageTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", fueOut, teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, fs
}

const fueTeamPath = "/api/v1/teams/" + teamID + "/funnels"

func fueByID(id string) string { return "/api/v1/funnels/" + id }

const fueBody = `{"name":"Sales","stages":[{"name":"New"},{"name":"Won"}]}`

type fueRoute struct{ method, path, body string }

func fueRoutes() []fueRoute {
	return []fueRoute{
		{"GET", fueTeamPath, ""},
		{"POST", fueTeamPath, fueBody},
		{"PUT", fueByID(fueFunnel), fueBody},
		{"DELETE", fueByID(fueFunnel), ""},
	}
}

// fueSizedBody returns a valid funnel body exactly n bytes long.
func fueSizedBody(n int) string {
	const head, tail = `{"name":"`, `","stages":[{"name":"A"}]}`
	return head + strings.Repeat("a", n-len(head)-len(tail)) + tail
}

func TestFunnelEdgeIDsAreValid(t *testing.T) {
	for _, id := range []string{fueMe, fueOut, fueTeam2, fueFunnel, fueForeign, fueMissing, fueNew} {
		assert.True(t, model.IsValidId(id), id)
	}
}

func TestFunnelEdgePlainMemberMayWriteEverything(t *testing.T) {
	p, fs := fueSetup(t, true)
	want := map[string]int{"GET": 200, "POST": 201, "PUT": 200, "DELETE": 204}
	for _, rt := range fueRoutes() {
		assert.Equal(t, want[rt.method], projReq(p, rt.method, rt.path, fueMe, rt.body).Code, rt.method)
	}
	require.NotNil(t, fs.created)
	assert.Equal(t, fueFunnel, fs.putID)
	assert.Equal(t, fueFunnel, fs.deleted)
}

func TestFunnelEdgeNoUserIs401(t *testing.T) {
	for _, rt := range fueRoutes() {
		p, fs := fueSetup(t, true)
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code, rt.method)
		assert.Equal(t, 0, fs.calls, rt.method)
	}
}

func TestFunnelEdgeNonMemberTeamRoutesSkipStore(t *testing.T) {
	p, fs := fueSetup(t, false)
	assert.Equal(t, 403, projReq(p, "GET", fueTeamPath, fueMe, "").Code)
	assert.Equal(t, 403, projReq(p, "POST", fueTeamPath, fueMe, fueBody).Code)
	assert.Equal(t, 0, fs.calls)
	assert.Nil(t, fs.created)
}

func TestFunnelEdgeNonMemberByIDNeverWrites(t *testing.T) {
	p, fs := fueSetup(t, false)
	assert.Equal(t, 403, projReq(p, "PUT", fueByID(fueFunnel), fueMe, fueBody).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", fueByID(fueFunnel), fueMe, "").Code)
	assert.Equal(t, "", fs.putID)
	assert.Equal(t, "", fs.deleted)
	assert.Equal(t, 2, fs.calls, "only the two loads")
}

func TestFunnelEdgeOtherTeamsFunnelIs403(t *testing.T) {
	p, fs := fueSetup(t, true)
	rec := projReq(p, "PUT", fueByID(fueForeign), fueMe, fueBody)
	assert.Equal(t, 403, rec.Code)
	assert.NotContains(t, rec.Body.String(), "Ops", "no foreign data leaks")
	assert.Equal(t, 403, projReq(p, "DELETE", fueByID(fueForeign), fueMe, "").Code)
	assert.Equal(t, "", fs.putID)
	assert.Equal(t, "", fs.deleted)
}

func TestFunnelEdgeMissingFunnelIs404(t *testing.T) {
	p, fs := fueSetup(t, true)
	assert.Equal(t, 404, projReq(p, "PUT", fueByID(fueMissing), fueMe, fueBody).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", fueByID(fueMissing), fueMe, "").Code)
	assert.Equal(t, "", fs.putID)
	assert.Equal(t, "", fs.deleted)
}

func TestFunnelEdgeNilFunnelWithoutErrorIs404(t *testing.T) {
	p, fs := fueSetup(t, true)
	fs.nilGet = true
	assert.Equal(t, 404, projReq(p, "PUT", fueByID(fueFunnel), fueMe, fueBody).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", fueByID(fueFunnel), fueMe, "").Code)
	assert.Equal(t, "", fs.deleted)
}

func TestFunnelEdgeMalformedIDs400BeforeStore(t *testing.T) {
	short := strings.Repeat("a", 25)
	long := strings.Repeat("a", 27)
	dash := strings.Repeat("a", 25) + "-"
	under := strings.Repeat("a", 25) + "_"
	for _, id := range []string{short, long, dash, under, "x"} {
		p, fs := fueSetup(t, true)
		assert.Equal(t, 400, projReq(p, "PUT", fueByID(id), fueMe, fueBody).Code, id)
		assert.Equal(t, 400, projReq(p, "DELETE", fueByID(id), fueMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/"+id+"/funnels", fueMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "POST", "/api/v1/teams/"+id+"/funnels", fueMe, fueBody).Code, id)
		assert.Equal(t, 0, fs.calls, id)
	}
}

func TestFunnelEdgeNilStoreIs503(t *testing.T) {
	for _, rt := range fueRoutes() {
		p, _ := fueSetup(t, true)
		p.funnels = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, fueMe, rt.body).Code, rt.method)
	}
	for _, rt := range fueRoutes() {
		p, fs := fueSetup(t, true)
		p.store = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, fueMe, rt.body).Code, "nil p.store "+rt.method)
		assert.Nil(t, fs.created, "nil p.store "+rt.method)
		assert.Equal(t, "", fs.putID+fs.deleted, "nil p.store never writes "+rt.method)
	}
}

func TestFunnelEdgeBadBodiesAre400(t *testing.T) {
	bodies := []string{
		"",
		"{",
		"null x",
		`[]`,
		`{"name":"S"} {}`,
		`{"name":"S","color":"red"}`,
		`{"name":"S","stages":[{"name":"A","position":2}]}`,
		`{"name":1}`,
		`{"name":"S","stages":"A"}`,
		`{"name":"S","team_id":"` + fueTeam2 + `"}`,
		`{"name":"S","created_by":"` + fueOut + `"}`,
		`{"name":"S","id":"` + fueMissing + `"}`,
	}
	for _, body := range bodies {
		p, fs := fueSetup(t, true)
		assert.Equal(t, 400, projReq(p, "POST", fueTeamPath, fueMe, body).Code, "post %q", body)
		assert.Nil(t, fs.created, body)
		assert.Equal(t, 400, projReq(p, "PUT", fueByID(fueFunnel), fueMe, body).Code, "put %q", body)
		assert.Equal(t, "", fs.putID, body)
	}
}

func TestFunnelEdgeBodyLimit64KiB(t *testing.T) {
	p, fs := fueSetup(t, true)
	assert.Equal(t, 201, projReq(p, "POST", fueTeamPath, fueMe, fueSizedBody(64<<10)).Code, "exactly 64 KiB")
	fs.created = nil
	rec := projReq(p, "POST", fueTeamPath, fueMe, fueSizedBody(64<<10+1))
	assert.Equal(t, 413, rec.Code, "64 KiB + 1")
	assert.Nil(t, fs.created)
	assert.Equal(t, 200, projReq(p, "PUT", fueByID(fueFunnel), fueMe, fueSizedBody(64<<10)).Code)
	fs.putID = ""
	assert.Equal(t, 413, projReq(p, "PUT", fueByID(fueFunnel), fueMe, fueSizedBody(64<<10+1)).Code)
	assert.Equal(t, "", fs.putID)
}

func TestFunnelEdgeCreateUsesPathTeamAndCaller(t *testing.T) {
	p, fs := fueSetup(t, true)
	rec := projReq(p, "POST", fueTeamPath, fueMe, `{"name":"Sales","stages":[{"id":"s1","name":"New"},{"name":"Won"}]}`)
	require.Equal(t, 201, rec.Code)
	require.NotNil(t, fs.created)
	assert.Equal(t, teamID, fs.created.TeamID)
	assert.Equal(t, fueMe, fs.created.CreatedBy)
	assert.Equal(t, "Sales", fs.created.Name)
	require.Len(t, fs.created.Stages, 2)
	assert.Equal(t, "s1", fs.created.Stages[0].ID)
	assert.Equal(t, "New", fs.created.Stages[0].Name)
	assert.Equal(t, "Won", fs.created.Stages[1].Name)

	var got map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	assert.Equal(t, fueNew, got["id"])
	assert.Equal(t, teamID, got["team_id"])
	assert.Equal(t, fueMe, got["created_by"])
	for _, k := range []string{"create_at", "update_at", "stages"} {
		assert.Contains(t, got, k)
	}
	assert.NotContains(t, got, "TeamID")
	assert.NotContains(t, got, "CreatedBy")
}

func TestFunnelEdgeCreateWithoutStagesSendsEmptyArray(t *testing.T) {
	p, fs := fueSetup(t, true)
	rec := projReq(p, "POST", fueTeamPath, fueMe, `{"name":"Sales"}`)
	require.Equal(t, 201, rec.Code)
	require.NotNil(t, fs.created.Stages, "store receives a non-nil slice")
	assert.Contains(t, rec.Body.String(), `"stages":[]`)
	assert.NotContains(t, rec.Body.String(), `"stages":null`)
}

func TestFunnelEdgePutPassesNameAndStages(t *testing.T) {
	p, fs := fueSetup(t, true)
	rec := projReq(p, "PUT", fueByID(fueFunnel), fueMe, `{"name":"Renamed","stages":[{"id":"s1","name":"A"},{"name":"B"}]}`)
	require.Equal(t, 200, rec.Code)
	assert.Equal(t, fueFunnel, fs.putID)
	assert.Equal(t, "Renamed", fs.putName)
	require.Len(t, fs.putSt, 2)
	assert.Equal(t, "s1", fs.putSt[0].ID)
	assert.Equal(t, "", fs.putSt[1].ID)
	assert.Equal(t, "B", fs.putSt[1].Name)
	var got store.Funnel
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	assert.Equal(t, "Renamed", got.Name)
	assert.Len(t, got.Stages, 2)

	rec = projReq(p, "PUT", fueByID(fueFunnel), fueMe, `{"name":"Empty"}`)
	require.Equal(t, 200, rec.Code)
	assert.NotNil(t, fs.putSt, "missing stages still reach the store as []")
	assert.Contains(t, rec.Body.String(), `"stages":[]`)
}

func TestFunnelEdgeDeleteIs204WithEmptyBody(t *testing.T) {
	p, fs := fueSetup(t, true)
	rec := projReq(p, "DELETE", fueByID(fueFunnel), fueMe, "")
	assert.Equal(t, 204, rec.Code)
	assert.Equal(t, 0, rec.Body.Len())
	assert.Equal(t, fueFunnel, fs.deleted)
}

func TestFunnelEdgeListNilIsEmptyArray(t *testing.T) {
	p, fs := fueSetup(t, true)
	rec := projReq(p, "GET", fueTeamPath, fueMe, "")
	require.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
	fs.list = []*store.Funnel{{ID: fueFunnel, TeamID: teamID, Name: "Sales", Stages: []*store.FunnelStage{{ID: "s1", FunnelID: fueFunnel, Name: "New"}}}}
	rec = projReq(p, "GET", fueTeamPath, fueMe, "")
	require.Equal(t, 200, rec.Code)
	assert.Contains(t, rec.Body.String(), `"funnel_id":"`+fueFunnel+`"`)
	assert.Contains(t, rec.Body.String(), `"position":0`)
}

func TestFunnelEdgeStoreErrorsMap(t *testing.T) {
	for _, c := range []struct {
		err  error
		code int
	}{{store.ErrInvalid, 400}, {store.ErrNotFound, 404}, {store.ErrConflict, 409}, {errors.New("boom"), 500}} {
		p, fs := fueSetup(t, true)
		fs.listErr, fs.createErr, fs.putErr, fs.delErr = c.err, c.err, c.err, c.err
		assert.Equal(t, c.code, projReq(p, "GET", fueTeamPath, fueMe, "").Code, "list %v", c.err)
		assert.Equal(t, c.code, projReq(p, "POST", fueTeamPath, fueMe, fueBody).Code, "create %v", c.err)
		assert.Equal(t, c.code, projReq(p, "PUT", fueByID(fueFunnel), fueMe, fueBody).Code, "put %v", c.err)
		assert.Equal(t, c.code, projReq(p, "DELETE", fueByID(fueFunnel), fueMe, "").Code, "delete %v", c.err)
	}
}

func TestFunnelEdgeGetErrorMapsOnByIDRoutes(t *testing.T) {
	p, fs := fueSetup(t, true)
	fs.getErr = errors.New("db down")
	rec := projReq(p, "PUT", fueByID(fueFunnel), fueMe, fueBody)
	assert.Equal(t, 500, rec.Code)
	assert.NotContains(t, rec.Body.String(), "db down")
	assert.Equal(t, 500, projReq(p, "DELETE", fueByID(fueFunnel), fueMe, "").Code)
	assert.Equal(t, "", fs.putID)
	assert.Equal(t, "", fs.deleted)
}

func TestFunnelEdgeStoreMessagePassesThrough(t *testing.T) {
	p, fs := fueSetup(t, true)
	fs.createErr = fmt.Errorf("%w: stages must have 1-20 entries", store.ErrInvalid)
	fs.putErr = fmt.Errorf("%w: stage name must be unique within the funnel", store.ErrInvalid)
	fs.delErr = fmt.Errorf("%w: stage has leads", store.ErrConflict)
	rec := projReq(p, "POST", fueTeamPath, fueMe, fueBody)
	assert.Equal(t, 400, rec.Code)
	assert.Contains(t, rec.Body.String(), "stages must have 1-20 entries")
	rec = projReq(p, "PUT", fueByID(fueFunnel), fueMe, fueBody)
	assert.Equal(t, 400, rec.Code)
	assert.Contains(t, rec.Body.String(), "must be unique within the funnel")
	rec = projReq(p, "DELETE", fueByID(fueFunnel), fueMe, "")
	assert.Equal(t, 409, rec.Code)
	assert.Contains(t, rec.Body.String(), "stage has leads")
}

func TestFunnelEdgeWrongMethodsRejected(t *testing.T) {
	p, fs := fueSetup(t, true)
	for _, rt := range []fueRoute{
		{"PUT", fueTeamPath, fueBody},
		{"DELETE", fueTeamPath, ""},
		{"PATCH", fueByID(fueFunnel), fueBody},
		{"GET", fueByID(fueFunnel), ""},
		{"POST", fueByID(fueFunnel), fueBody},
	} {
		assert.Equal(t, 405, projReq(p, rt.method, rt.path, fueMe, rt.body).Code, rt.method+" "+rt.path)
	}
	assert.Equal(t, 0, fs.calls)
}
