package main

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

var (
	toeMe      = "toeme" + strings.Repeat("a", 21)
	toeOther   = "toeother" + strings.Repeat("b", 18)
	toeNon     = "toenon" + strings.Repeat("c", 20)
	toeTeam2   = "toeteam2" + strings.Repeat("d", 18)
	toeMine    = "toemine" + strings.Repeat("e", 19)
	toeTheirs  = "toetheirs" + strings.Repeat("f", 17)
	toeForeign = "toeforeign" + strings.Repeat("g", 16)
	toeMissing = "toemissing" + strings.Repeat("h", 16)
)

// toeStore is a time-off store fake that counts every call.
type toeStore struct {
	calls                                        int
	list                                         []*store.TimeOff
	listErr, getErr, createErr, patchErr, delErr error
	from, to                                     string
	created                                      *store.TimeOff
	patched                                      *store.TimeOffPatch
	deleted                                      string
}

func (f *toeStore) ListTimeOff(_ context.Context, _, from, to string) ([]*store.TimeOff, error) {
	f.calls++
	f.from, f.to = from, to
	return f.list, f.listErr
}

func (f *toeStore) GetTimeOff(_ context.Context, id string) (*store.TimeOff, error) {
	f.calls++
	if f.getErr != nil {
		return nil, f.getErr
	}
	switch id {
	case toeMine:
		return &store.TimeOff{ID: id, TeamID: teamID, UserID: toeMe, CreatedBy: toeOther}, nil
	case toeTheirs:
		// Created by me for someone else: the owner is UserID, not CreatedBy.
		return &store.TimeOff{ID: id, TeamID: teamID, UserID: toeOther, CreatedBy: toeMe}, nil
	case toeForeign:
		return &store.TimeOff{ID: id, TeamID: toeTeam2, UserID: toeMe}, nil
	}
	return nil, store.ErrNotFound
}

func (f *toeStore) CreateTimeOff(_ context.Context, t *store.TimeOff) error {
	f.calls++
	if f.createErr != nil {
		return f.createErr
	}
	t.ID = "toenew" + strings.Repeat("i", 20)
	f.created = t
	return nil
}

func (f *toeStore) PatchTimeOff(_ context.Context, id string, p store.TimeOffPatch) (*store.TimeOff, error) {
	f.calls++
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	f.patched = &p
	return &store.TimeOff{ID: id, TeamID: teamID}, nil
}

func (f *toeStore) DeleteTimeOff(_ context.Context, id string) error {
	f.calls++
	if f.delErr != nil {
		return f.delErr
	}
	f.deleted = id
	return nil
}

func toeSetup(t *testing.T, member, admin bool) (*Plugin, *toeStore) {
	t.Helper()
	p, api := apiPlugin(t)
	fs := &toeStore{}
	p.timeOff = fs
	p.store = &fakeStore{}
	api.On("HasPermissionToTeam", toeMe, teamID, model.PermissionViewTeam).Return(member).Maybe()
	api.On("HasPermissionToTeam", toeMe, teamID, model.PermissionManageTeam).Return(admin).Maybe()
	api.On("HasPermissionToTeam", toeMe, toeTeam2, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", toeMe, toeTeam2, model.PermissionManageTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", toeOther, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", toeNon, teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, fs
}

const (
	toePath  = "/api/v1/teams/" + teamID + "/time-off"
	toeRange = "?from=2027-01-01&to=2027-01-31"
	toeEntry = `"kind":"vacation","start_date":"2027-01-04","end_date":"2027-01-08"`
)

func toeByID(id string) string { return "/api/v1/time-off/" + id }

type toeRoute struct{ method, path, body string }

func toeRoutes() []toeRoute {
	return []toeRoute{
		{"GET", toePath + toeRange, ""},
		{"POST", toePath, "{" + toeEntry + "}"},
		{"PATCH", toeByID(toeMine), `{"note":"x"}`},
		{"DELETE", toeByID(toeMine), ""},
	}
}

func TestTimeOffEdgeIDsAreValid(t *testing.T) {
	for _, id := range []string{toeMe, toeOther, toeNon, toeTeam2, toeMine, toeTheirs, toeForeign, toeMissing} {
		assert.True(t, model.IsValidId(id), id)
	}
}

func TestTimeOffEdgeNoUserIs401(t *testing.T) {
	for _, rt := range toeRoutes() {
		p, fs := toeSetup(t, true, true)
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code, rt.method)
		assert.Equal(t, 0, fs.calls, rt.method)
	}
}

func TestTimeOffEdgeNonMemberIs403BeforeStore(t *testing.T) {
	p, fs := toeSetup(t, false, false)
	assert.Equal(t, 403, projReq(p, "GET", toePath+toeRange, toeMe, "").Code)
	assert.Equal(t, 403, projReq(p, "GET", toePath, toeMe, "").Code, "membership before query validation")
	assert.Equal(t, 403, projReq(p, "POST", toePath, toeMe, "{"+toeEntry+"}").Code)
	assert.Equal(t, 0, fs.calls)
	assert.Equal(t, 403, projReq(p, "PATCH", toeByID(toeMine), toeMe, `{"note":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", toeByID(toeMine), toeMe, "").Code)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestTimeOffEdgeOtherTeamEntryIs403EvenForAdmin(t *testing.T) {
	p, fs := toeSetup(t, true, true)
	assert.Equal(t, 403, projReq(p, "PATCH", toeByID(toeForeign), toeMe, `{"note":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", toeByID(toeForeign), toeMe, "").Code)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestTimeOffEdgeMalformedIDsAre400BeforeStore(t *testing.T) {
	for _, id := range []string{"bad", strings.Repeat("a", 25), strings.Repeat("a", 27), strings.Repeat("a", 25) + "-"} {
		p, fs := toeSetup(t, true, true)
		assert.Equal(t, 400, projReq(p, "PATCH", toeByID(id), toeMe, `{"note":"x"}`).Code, id)
		assert.Equal(t, 400, projReq(p, "DELETE", toeByID(id), toeMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/"+id+"/time-off"+toeRange, toeMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "POST", "/api/v1/teams/"+id+"/time-off", toeMe, "{"+toeEntry+"}").Code, id)
		assert.Equal(t, 0, fs.calls, id)
	}
}

func TestTimeOffEdgeNilStoresAre503(t *testing.T) {
	for _, rt := range toeRoutes() {
		p, _ := toeSetup(t, true, true)
		p.timeOff = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, toeMe, rt.body).Code, rt.method)
		p, _ = toeSetup(t, true, true)
		p.store = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, toeMe, rt.body).Code, "nil p.store "+rt.method)
	}
}

func TestTimeOffEdgeListRangeRequired(t *testing.T) {
	for _, q := range []string{"", "?from=2027-01-01", "?to=2027-01-31", "?from=&to=2027-01-31", "?from=2027-01-01&to=", "?From=2027-01-01&To=2027-01-31"} {
		p, fs := toeSetup(t, true, false)
		assert.Equal(t, 400, projReq(p, "GET", toePath+q, toeMe, "").Code, q)
		assert.Equal(t, 0, fs.calls, q)
	}
	p, fs := toeSetup(t, true, false)
	require.Equal(t, 200, projReq(p, "GET", toePath+toeRange, toeMe, "").Code)
	assert.Equal(t, "2027-01-01", fs.from)
	assert.Equal(t, "2027-01-31", fs.to)
}

func TestTimeOffEdgeListNeverNull(t *testing.T) {
	p, fs := toeSetup(t, true, false)
	assert.Equal(t, "[]", strings.TrimSpace(projReq(p, "GET", toePath+toeRange, toeMe, "").Body.String()))
	fs.list = []*store.TimeOff{}
	assert.Equal(t, "[]", strings.TrimSpace(projReq(p, "GET", toePath+toeRange, toeMe, "").Body.String()))
	fs.list = []*store.TimeOff{{ID: toeMine, TeamID: teamID, UserID: toeMe}}
	assert.Contains(t, projReq(p, "GET", toePath+toeRange, toeMe, "").Body.String(), toeMine)
}

func TestTimeOffEdgeEmptyUserMeansRequester(t *testing.T) {
	for _, body := range []string{`{"user_id":"",` + toeEntry + `}`, "{" + toeEntry + "}", `{"user_id":"` + toeMe + `",` + toeEntry + `}`} {
		p, fs := toeSetup(t, true, false)
		require.Equal(t, 201, projReq(p, "POST", toePath, toeMe, body).Code, body)
		assert.Equal(t, toeMe, fs.created.UserID, body)
		assert.Equal(t, toeMe, fs.created.CreatedBy, body)
		assert.Equal(t, teamID, fs.created.TeamID, body)
	}
}

func TestTimeOffEdgeCreateBodyCannotSetOwnerFields(t *testing.T) {
	for _, body := range []string{
		`{"created_by":"` + toeOther + `",` + toeEntry + `}`,
		`{"team_id":"` + toeTeam2 + `",` + toeEntry + `}`,
		`{"id":"` + toeMine + `",` + toeEntry + `}`,
		`{` + toeEntry + `}{}`,
		``,
	} {
		p, fs := toeSetup(t, true, true)
		assert.Equal(t, 400, projReq(p, "POST", toePath, toeMe, body).Code, body)
		assert.Equal(t, 0, fs.calls, body)
	}
}

func TestTimeOffEdgeNonAdminForOtherIs403(t *testing.T) {
	for _, u := range []string{toeOther, toeNon, "bad"} {
		p, fs := toeSetup(t, true, false)
		assert.Equal(t, 403, projReq(p, "POST", toePath, toeMe, `{"user_id":"`+u+`",`+toeEntry+`}`).Code, u)
		assert.Equal(t, 0, fs.calls, u)
	}
}

func TestTimeOffEdgeAdminForNonMemberIs400(t *testing.T) {
	for _, u := range []string{toeNon, "bad", strings.Repeat("a", 27)} {
		p, fs := toeSetup(t, true, true)
		assert.Equal(t, 400, projReq(p, "POST", toePath, toeMe, `{"user_id":"`+u+`",`+toeEntry+`}`).Code, u)
		assert.Equal(t, 0, fs.calls, u)
	}
}

func TestTimeOffEdgeOwnerIsUserNotCreator(t *testing.T) {
	// toeMine is mine though someone else created it; toeTheirs I created for another.
	p, fs := toeSetup(t, true, false)
	assert.Equal(t, 200, projReq(p, "PATCH", toeByID(toeMine), toeMe, `{"note":"x","kind":"sick"}`).Code)
	require.NotNil(t, fs.patched)
	assert.Equal(t, "sick", *fs.patched.Kind)
	assert.Nil(t, fs.patched.StartDate)
	assert.Equal(t, 204, projReq(p, "DELETE", toeByID(toeMine), toeMe, "").Code)
	assert.Equal(t, toeMine, fs.deleted)

	p, fs = toeSetup(t, true, false)
	assert.Equal(t, 403, projReq(p, "PATCH", toeByID(toeTheirs), toeMe, `{"note":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", toeByID(toeTheirs), toeMe, "").Code)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestTimeOffEdgeNonOwnerForbiddenBeforeBody(t *testing.T) {
	p, fs := toeSetup(t, true, false)
	assert.Equal(t, 403, projReq(p, "PATCH", toeByID(toeTheirs), toeMe, `{"bogus":1}`).Code)
	assert.Nil(t, fs.patched)
}

func TestTimeOffEdgeAdminPatchesAndDeletesOthers(t *testing.T) {
	p, fs := toeSetup(t, true, true)
	assert.Equal(t, 200, projReq(p, "PATCH", toeByID(toeTheirs), toeMe, `{"end_date":"2027-01-09"}`).Code)
	require.NotNil(t, fs.patched)
	assert.Equal(t, "2027-01-09", *fs.patched.EndDate)
	assert.Equal(t, 204, projReq(p, "DELETE", toeByID(toeTheirs), toeMe, "").Code)
	assert.Equal(t, toeTheirs, fs.deleted)
}

func TestTimeOffEdgePatchRejectsOwnerFields(t *testing.T) {
	for _, body := range []string{`{"user_id":"` + toeMe + `"}`, `{"user_id":""}`, `{"created_by":"x"}`, `{"team_id":"x"}`, `{"note":"x"} 1`, ``} {
		p, fs := toeSetup(t, true, true)
		assert.Equal(t, 400, projReq(p, "PATCH", toeByID(toeMine), toeMe, body).Code, body)
		assert.Nil(t, fs.patched, body)
	}
}

func TestTimeOffEdgeBodyLimitBoundary(t *testing.T) {
	sized := func(n int) string {
		head, tail := `{`+toeEntry+`,"note":"`, `"}`
		return head + strings.Repeat("a", n-len(head)-len(tail)) + tail
	}
	p, fs := toeSetup(t, true, false)
	assert.Equal(t, 201, projReq(p, "POST", toePath, toeMe, sized(16<<10)).Code, "exactly 16 KiB")
	fs.created = nil
	assert.Equal(t, 413, projReq(p, "POST", toePath, toeMe, sized(16<<10+1)).Code, "16 KiB + 1")
	assert.Nil(t, fs.created)
	assert.Equal(t, 413, projReq(p, "PATCH", toeByID(toeMine), toeMe, sized(16<<10+1)).Code)
	assert.Nil(t, fs.patched)
}

func TestTimeOffEdgeStoreErrorsMap(t *testing.T) {
	cases := []struct {
		err  error
		code int
	}{{store.ErrInvalid, 400}, {store.ErrNotFound, 404}, {store.ErrConflict, 409}, {errors.New("boom"), 500}}
	for _, c := range cases {
		p, fs := toeSetup(t, true, true)
		fs.listErr, fs.createErr, fs.patchErr, fs.delErr = c.err, c.err, c.err, c.err
		assert.Equal(t, c.code, projReq(p, "GET", toePath+toeRange, toeMe, "").Code, "list %v", c.err)
		assert.Equal(t, c.code, projReq(p, "POST", toePath, toeMe, "{"+toeEntry+"}").Code, "create %v", c.err)
		assert.Equal(t, c.code, projReq(p, "PATCH", toeByID(toeMine), toeMe, `{"note":"x"}`).Code, "patch %v", c.err)
		assert.Equal(t, c.code, projReq(p, "DELETE", toeByID(toeMine), toeMe, "").Code, "delete %v", c.err)

		p, fs = toeSetup(t, true, true)
		fs.getErr = c.err
		assert.Equal(t, c.code, projReq(p, "PATCH", toeByID(toeMine), toeMe, `{"note":"x"}`).Code, "get %v", c.err)
		assert.Equal(t, c.code, projReq(p, "DELETE", toeByID(toeMine), toeMe, "").Code, "get %v", c.err)
		assert.Nil(t, fs.patched)
	}
}

func TestTimeOffEdgeMissingIs404(t *testing.T) {
	p, fs := toeSetup(t, true, true)
	assert.Equal(t, 404, projReq(p, "PATCH", toeByID(toeMissing), toeMe, `{"note":"x"}`).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", toeByID(toeMissing), toeMe, "").Code)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}
