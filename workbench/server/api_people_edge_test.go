package main

import (
	"context"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

var (
	ppeMe    = "ppeme" + strings.Repeat("a", 21)
	ppeOther = "ppeother" + strings.Repeat("b", 18)
	ppeNon   = "ppenon" + strings.Repeat("c", 20)
	ppeMgr   = "ppemgr" + strings.Repeat("d", 20)
	ppeDept  = "ppedept" + strings.Repeat("e", 19)
	ppeDept2 = "ppedeptb" + strings.Repeat("f", 18)
)

// ppeStore is a people store fake that counts every call.
type ppeStore struct {
	calls, getCalls         int
	list                    []*store.HRProfile
	cur                     *store.HRProfile
	listErr, getErr, putErr error
	saved                   *store.HRProfile
}

func (f *ppeStore) ListHRProfiles(_ context.Context, _ string) ([]*store.HRProfile, error) {
	f.calls++
	return f.list, f.listErr
}

func (f *ppeStore) GetHRProfile(_ context.Context, _, _ string) (*store.HRProfile, error) {
	f.calls++
	f.getCalls++
	if f.getErr != nil {
		return nil, f.getErr
	}
	return f.cur, nil // nil, nil when no profile is stored
}

func (f *ppeStore) PutHRProfile(_ context.Context, p *store.HRProfile) error {
	f.calls++
	if f.putErr != nil {
		return f.putErr
	}
	f.saved = p
	return nil
}

func ppeSetup(t *testing.T, member, admin bool) (*Plugin, *ppeStore) {
	t.Helper()
	p, api := apiPlugin(t)
	fs := &ppeStore{}
	p.people = fs
	p.store = &fakeStore{}
	api.On("HasPermissionToTeam", ppeMe, teamID, model.PermissionViewTeam).Return(member).Maybe()
	api.On("HasPermissionToTeam", ppeMe, teamID, model.PermissionManageTeam).Return(admin).Maybe()
	api.On("HasPermissionToTeam", ppeOther, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", ppeMgr, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", ppeNon, teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, fs
}

const ppePath = "/api/v1/teams/" + teamID + "/people"

func ppeSelf() string { return ppePath + "/" + ppeMe }

// ppeStored is a full stored profile for ppeMe.
func ppeStored() *store.HRProfile {
	return &store.HRProfile{TeamID: teamID, UserID: ppeMe, Title: "Dev", DepartmentID: ppeDept, ManagerID: ppeMgr, Phone: "1", Location: "X", StartDate: "2026-01-05"}
}

func ppeBody(dept, mgr, start, extra string) string {
	b := `{"department_id":"` + dept + `","manager_id":"` + mgr + `","start_date":"` + start + `"`
	if extra != "" {
		b += "," + extra
	}
	return b + "}"
}

func TestProfileEdgeIDsAreValid(t *testing.T) {
	for _, id := range []string{ppeMe, ppeOther, ppeNon, ppeMgr, ppeDept, ppeDept2} {
		assert.True(t, model.IsValidId(id), id)
	}
}

func TestProfileEdgeNoUserIs401(t *testing.T) {
	p, fs := ppeSetup(t, true, true)
	assert.Equal(t, 401, projReq(p, "GET", ppePath, "", "").Code)
	assert.Equal(t, 401, projReq(p, "PUT", ppeSelf(), "", `{}`).Code)
	assert.Equal(t, 0, fs.calls)
}

func TestProfileEdgeNonMemberIs403BeforeStore(t *testing.T) {
	p, fs := ppeSetup(t, false, false)
	assert.Equal(t, 403, projReq(p, "GET", ppePath, ppeMe, "").Code)
	assert.Equal(t, 403, projReq(p, "PUT", ppeSelf(), ppeMe, `{"title":"x"}`).Code)
	assert.Equal(t, 0, fs.calls)
}

func TestProfileEdgeMalformedIDsAre400BeforeStore(t *testing.T) {
	for _, id := range []string{"bad", strings.Repeat("a", 25), strings.Repeat("a", 27), strings.Repeat("a", 25) + "-"} {
		p, fs := ppeSetup(t, true, true)
		assert.Equal(t, 400, projReq(p, "PUT", ppePath+"/"+id, ppeMe, `{}`).Code, id)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/"+id+"/people", ppeMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "PUT", "/api/v1/teams/"+id+"/people/"+ppeMe, ppeMe, `{}`).Code, id)
		assert.Equal(t, 0, fs.calls, id)
	}
}

func TestProfileEdgeNilStoresAre503(t *testing.T) {
	p, _ := ppeSetup(t, true, true)
	p.people = nil
	assert.Equal(t, 503, projReq(p, "GET", ppePath, ppeMe, "").Code)
	assert.Equal(t, 503, projReq(p, "PUT", ppeSelf(), ppeMe, `{}`).Code)
	p, _ = ppeSetup(t, true, true)
	p.store = nil
	assert.Equal(t, 503, projReq(p, "GET", ppePath, ppeMe, "").Code)
	assert.Equal(t, 503, projReq(p, "PUT", ppeSelf(), ppeMe, `{}`).Code)
}

func TestProfileEdgeBodyNamesNoOwner(t *testing.T) {
	for _, body := range []string{
		`{"title":"x","team_id":"` + teamID + `"}`,
		`{"title":"x","user_id":"` + ppeMe + `"}`,
		`{"title":"x","update_at":1}`,
		`{"title":"x"}{}`,
		``,
		`{"title":5}`,
	} {
		p, fs := ppeSetup(t, true, true)
		assert.Equal(t, 400, projReq(p, "PUT", ppeSelf(), ppeMe, body).Code, body)
		assert.Nil(t, fs.saved, body)
	}
}

func TestProfileEdgeSelfEditsBasicsWithStoredProfile(t *testing.T) {
	p, fs := ppeSetup(t, true, false)
	fs.cur = ppeStored()
	body := ppeBody(ppeDept, ppeMgr, "2026-01-05", `"title":"Lead","phone":"+1 555","location":"Berlin"`)
	require.Equal(t, 200, projReq(p, "PUT", ppeSelf(), ppeMe, body).Code)
	assert.Equal(t, &store.HRProfile{TeamID: teamID, UserID: ppeMe, Title: "Lead", DepartmentID: ppeDept, ManagerID: ppeMgr, Phone: "+1 555", Location: "Berlin", StartDate: "2026-01-05"}, fs.saved)
}

func TestProfileEdgeSelfCannotChangeAdminFields(t *testing.T) {
	cases := map[string]string{
		"department changed": ppeBody(ppeDept2, ppeMgr, "2026-01-05", ""),
		"department cleared": ppeBody("", ppeMgr, "2026-01-05", ""),
		"manager changed":    ppeBody(ppeDept, ppeOther, "2026-01-05", ""),
		"manager cleared":    ppeBody(ppeDept, "", "2026-01-05", ""),
		"start changed":      ppeBody(ppeDept, ppeMgr, "2026-01-06", ""),
		"start cleared":      ppeBody(ppeDept, ppeMgr, "", ""),
		"all omitted":        `{"title":"Dev"}`,
	}
	for name, body := range cases {
		p, fs := ppeSetup(t, true, false)
		fs.cur = ppeStored()
		assert.Equal(t, 403, projReq(p, "PUT", ppeSelf(), ppeMe, body).Code, name)
		assert.Nil(t, fs.saved, name)
	}
}

func TestProfileEdgeSelfWithNoStoredProfile(t *testing.T) {
	// No row yet (nil, nil) and ErrNotFound both mean "all empty".
	for _, getErr := range []error{nil, store.ErrNotFound} {
		p, fs := ppeSetup(t, true, false)
		fs.getErr = getErr
		require.Equal(t, 200, projReq(p, "PUT", ppeSelf(), ppeMe, ppeBody("", "", "", `"title":"New"`)).Code, "%v", getErr)
		assert.Equal(t, "New", fs.saved.Title)

		fs.saved = nil
		assert.Equal(t, 403, projReq(p, "PUT", ppeSelf(), ppeMe, ppeBody("", "", "2026-01-01", "")).Code, "%v", getErr)
		assert.Equal(t, 403, projReq(p, "PUT", ppeSelf(), ppeMe, ppeBody(ppeDept, "", "", "")).Code, "%v", getErr)
		assert.Equal(t, 403, projReq(p, "PUT", ppeSelf(), ppeMe, ppeBody("", ppeMgr, "", "")).Code, "%v", getErr)
		assert.Nil(t, fs.saved)
	}
}

func TestProfileEdgeSelfProfileLoadErrors(t *testing.T) {
	cases := []struct {
		err  error
		code int
	}{{store.ErrInvalid, 400}, {store.ErrConflict, 409}, {errors.New("boom"), 500}}
	for _, c := range cases {
		p, fs := ppeSetup(t, true, false)
		fs.getErr = c.err
		assert.Equal(t, c.code, projReq(p, "PUT", ppeSelf(), ppeMe, `{"title":"x"}`).Code, "%v", c.err)
		assert.Nil(t, fs.saved)
	}
}

func TestProfileEdgeSelfTrimmedHeaderIsStillSelf(t *testing.T) {
	p, fs := ppeSetup(t, true, false)
	req := httptest.NewRequest("PUT", ppeSelf(), strings.NewReader(`{"title":"x"}`))
	req.Header.Set("Mattermost-User-ID", " "+ppeMe+"  ")
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	assert.Equal(t, 200, w.Code)
	require.NotNil(t, fs.saved)
	assert.Equal(t, ppeMe, fs.saved.UserID)
}

func TestProfileEdgeNonAdminCannotEditOthersAtAll(t *testing.T) {
	for _, body := range []string{`{}`, `{"title":"x"}`, ppeBody("", "", "", "")} {
		p, fs := ppeSetup(t, true, false)
		assert.Equal(t, 403, projReq(p, "PUT", ppePath+"/"+ppeOther, ppeMe, body).Code, body)
		assert.Nil(t, fs.saved, body)
	}
}

func TestProfileEdgeAdminEditsAnyoneWithoutLoad(t *testing.T) {
	p, fs := ppeSetup(t, true, true)
	require.Equal(t, 200, projReq(p, "PUT", ppePath+"/"+ppeOther, ppeMe, ppeBody(ppeDept, ppeMgr, "2027-03-01", `"title":"T"`)).Code)
	assert.Equal(t, &store.HRProfile{TeamID: teamID, UserID: ppeOther, Title: "T", DepartmentID: ppeDept, ManagerID: ppeMgr, StartDate: "2027-03-01"}, fs.saved)
	// An admin may change their own admin fields too.
	fs.cur = ppeStored()
	require.Equal(t, 200, projReq(p, "PUT", ppeSelf(), ppeMe, ppeBody(ppeDept2, "", "", "")).Code)
	assert.Equal(t, ppeDept2, fs.saved.DepartmentID)
	assert.Equal(t, 0, fs.getCalls, "admin path never loads the current profile")
}

func TestProfileEdgeTargetOrManagerNotMemberIs400(t *testing.T) {
	for _, admin := range []bool{true, false} {
		p, fs := ppeSetup(t, true, admin)
		assert.Equal(t, 400, projReq(p, "PUT", ppePath+"/"+ppeNon, ppeMe, `{}`).Code, "target admin=%v", admin)
		assert.Equal(t, 400, projReq(p, "PUT", ppeSelf(), ppeMe, `{"manager_id":"`+ppeNon+`"}`).Code, "manager admin=%v", admin)
		assert.Equal(t, 400, projReq(p, "PUT", ppeSelf(), ppeMe, `{"manager_id":"bad"}`).Code, "bad manager admin=%v", admin)
		assert.Nil(t, fs.saved)
		assert.Equal(t, 0, fs.calls)
	}
}

func TestProfileEdgePutStoreErrorsMap(t *testing.T) {
	cases := []struct {
		err  error
		code int
	}{{store.ErrInvalid, 400}, {store.ErrNotFound, 404}, {store.ErrConflict, 409}, {errors.New("boom"), 500}}
	for _, c := range cases {
		p, fs := ppeSetup(t, true, true)
		fs.putErr, fs.listErr = c.err, c.err
		assert.Equal(t, c.code, projReq(p, "PUT", ppePath+"/"+ppeOther, ppeMe, `{"title":"x"}`).Code, "put %v", c.err)
		assert.Equal(t, c.code, projReq(p, "GET", ppePath, ppeMe, "").Code, "list %v", c.err)
	}
}

func TestProfileEdgeListCanAdminAndShape(t *testing.T) {
	for _, admin := range []bool{true, false} {
		p, fs := ppeSetup(t, true, admin)
		fs.list = []*store.HRProfile{}
		rec := projReq(p, "GET", ppePath, ppeMe, "")
		require.Equal(t, 200, rec.Code)
		if admin {
			assert.JSONEq(t, `{"profiles":[],"can_admin":true}`, rec.Body.String())
		} else {
			assert.JSONEq(t, `{"profiles":[],"can_admin":false}`, rec.Body.String())
		}
		fs.list = []*store.HRProfile{ppeStored()}
		rec = projReq(p, "GET", ppePath, ppeMe, "")
		assert.Contains(t, rec.Body.String(), `"user_id":"`+ppeMe+`"`)
		assert.NotContains(t, rec.Body.String(), "null")
	}
}
