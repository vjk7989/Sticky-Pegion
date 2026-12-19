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
	ldeMe       = "ldeme" + strings.Repeat("a", 21)
	ldeOther    = "ldeother" + strings.Repeat("b", 18)
	ldeOutsider = "ldeoutsider" + strings.Repeat("c", 15)
	ldeT2Only   = "ldet2only" + strings.Repeat("d", 17)
	ldeTeam2    = "ldeteam2" + strings.Repeat("e", 18)
	ldeLeadID   = "ldelead" + strings.Repeat("f", 19)
	ldeForeign  = "ldeforeign" + strings.Repeat("g", 16)
	ldeMissing  = "ldemissing" + strings.Repeat("h", 16)
	ldeNilLead  = "ldenillead" + strings.Repeat("i", 16)
	ldeSomeone  = "ldesomeone" + strings.Repeat("j", 16)
)

// ldeStore is a lead store fake that counts every call.
type ldeStore struct {
	calls                                        int
	list                                         []*store.Lead
	listErr, getErr, createErr, patchErr, delErr error
	created                                      *store.Lead
	patched                                      *store.LeadPatch
	patchedID                                    string
	deleted                                      string
}

func (f *ldeStore) ListLeads(_ context.Context, _ string) ([]*store.Lead, error) {
	f.calls++
	return f.list, f.listErr
}

func (f *ldeStore) GetLead(_ context.Context, id string) (*store.Lead, error) {
	f.calls++
	if f.getErr != nil {
		return nil, f.getErr
	}
	switch id {
	case ldeLeadID:
		return &store.Lead{ID: id, TeamID: teamID, Status: "open", OwnerID: ldeSomeone, CreatedBy: ldeSomeone}, nil
	case ldeForeign:
		return &store.Lead{ID: id, TeamID: ldeTeam2, Status: "open"}, nil
	case ldeNilLead:
		return nil, nil
	}
	return nil, store.ErrNotFound
}

func (f *ldeStore) CreateLead(_ context.Context, l *store.Lead) error {
	f.calls++
	if f.createErr != nil {
		return f.createErr
	}
	l.ID = "ldenew" + strings.Repeat("k", 20)
	f.created = l
	return nil
}

func (f *ldeStore) PatchLead(_ context.Context, id string, p store.LeadPatch) (*store.Lead, error) {
	f.calls++
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	f.patched = &p
	f.patchedID = id
	return &store.Lead{ID: id, TeamID: teamID, Status: "open"}, nil
}

func (f *ldeStore) DeleteLead(_ context.Context, id string) error {
	f.calls++
	if f.delErr != nil {
		return f.delErr
	}
	f.deleted = id
	return nil
}

// ldeSetup wires a plain (non-admin) requester; member says whether the
// requester belongs to teamID. ldeOther is in both teams, ldeT2Only only in
// team 2, ldeOutsider in neither.
func ldeSetup(t *testing.T, member bool) (*Plugin, *ldeStore) {
	t.Helper()
	p, api := apiPlugin(t)
	fs := &ldeStore{}
	p.leads = fs
	p.store = &fakeStore{}
	view := model.PermissionViewTeam
	api.On("HasPermissionToTeam", ldeMe, teamID, view).Return(member).Maybe()
	api.On("HasPermissionToTeam", ldeMe, ldeTeam2, view).Return(false).Maybe()
	api.On("HasPermissionToTeam", ldeOther, teamID, view).Return(true).Maybe()
	api.On("HasPermissionToTeam", ldeOther, ldeTeam2, view).Return(true).Maybe()
	api.On("HasPermissionToTeam", ldeT2Only, teamID, view).Return(false).Maybe()
	api.On("HasPermissionToTeam", ldeT2Only, ldeTeam2, view).Return(true).Maybe()
	api.On("HasPermissionToTeam", ldeOutsider, teamID, view).Return(false).Maybe()
	api.On("HasPermissionToTeam", ldeOutsider, ldeTeam2, view).Return(false).Maybe()
	api.On("HasPermissionToTeam", mock.Anything, mock.Anything, model.PermissionManageTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, fs
}

const ldeTeamPath = "/api/v1/teams/" + teamID + "/leads"

func ldeByID(id string) string { return "/api/v1/leads/" + id }

// ldeSizedBody returns a valid create/patch body exactly n bytes long.
func ldeSizedBody(n int) string {
	const head, tail = `{"title":"`, `"}`
	return head + strings.Repeat("a", n-len(head)-len(tail)) + tail
}

func TestLeadEdgeIDsAreValid(t *testing.T) {
	for _, id := range []string{ldeMe, ldeOther, ldeOutsider, ldeT2Only, ldeTeam2, ldeLeadID, ldeForeign, ldeMissing, ldeNilLead, ldeSomeone} {
		assert.True(t, model.IsValidId(id), id)
	}
}

func TestLeadEdgePlainMemberFullCRUD(t *testing.T) {
	p, fs := ldeSetup(t, true)
	fs.list = []*store.Lead{{ID: ldeLeadID, TeamID: teamID}}
	rec := projReq(p, "GET", ldeTeamPath, ldeMe, "")
	assert.Equal(t, 200, rec.Code)
	assert.Contains(t, rec.Body.String(), ldeLeadID)
	assert.Equal(t, 201, projReq(p, "POST", ldeTeamPath, ldeMe, `{"title":"L"}`).Code)
	// The lead is owned and created by someone else: membership is enough.
	assert.Equal(t, 200, projReq(p, "PATCH", ldeByID(ldeLeadID), ldeMe, `{"title":"T"}`).Code)
	assert.Equal(t, ldeLeadID, fs.patchedID)
	rec = projReq(p, "DELETE", ldeByID(ldeLeadID), ldeMe, "")
	assert.Equal(t, 204, rec.Code)
	assert.Empty(t, rec.Body.String(), "204 has no body")
	assert.Equal(t, ldeLeadID, fs.deleted)
}

func TestLeadEdgeListNilIsEmptyArray(t *testing.T) {
	p, _ := ldeSetup(t, true)
	rec := projReq(p, "GET", ldeTeamPath, ldeMe, "")
	assert.Equal(t, 200, rec.Code)
	assert.Equal(t, "[]", strings.TrimSpace(rec.Body.String()))
}

func TestLeadEdgeNonMember403StoreUntouched(t *testing.T) {
	p, fs := ldeSetup(t, false)
	assert.Equal(t, 403, projReq(p, "GET", ldeTeamPath, ldeMe, "").Code)
	assert.Equal(t, 403, projReq(p, "POST", ldeTeamPath, ldeMe, `{"title":"L"}`).Code)
	assert.Equal(t, 0, fs.calls, "list/create must not reach the store")
	assert.Equal(t, 403, projReq(p, "PATCH", ldeByID(ldeLeadID), ldeMe, `{"title":"T"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", ldeByID(ldeLeadID), ldeMe, "").Code)
	assert.Nil(t, fs.created)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestLeadEdgeForeignTeamLead403(t *testing.T) {
	p, fs := ldeSetup(t, true)
	assert.Equal(t, 403, projReq(p, "PATCH", ldeByID(ldeForeign), ldeMe, `{"title":"T"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", ldeByID(ldeForeign), ldeMe, "").Code)
	assert.Nil(t, fs.patched, "PatchLead never called")
	assert.Equal(t, "", fs.deleted, "DeleteLead never called")
}

func TestLeadEdgeMissingUser401(t *testing.T) {
	p, fs := ldeSetup(t, true)
	for _, rt := range []struct{ method, path, body string }{
		{"GET", ldeTeamPath, ""},
		{"POST", ldeTeamPath, `{"title":"L"}`},
		{"PATCH", ldeByID(ldeLeadID), `{"title":"T"}`},
		{"DELETE", ldeByID(ldeLeadID), ""},
	} {
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code, rt.method)
	}
	assert.Equal(t, 0, fs.calls)
}

func TestLeadEdgeMalformedIDs400BeforeStore(t *testing.T) {
	p, fs := ldeSetup(t, true)
	for _, id := range []string{"short", strings.Repeat("a", 25), strings.Repeat("a", 27), strings.Repeat("a", 25) + "-"} {
		assert.Equal(t, 400, projReq(p, "PATCH", ldeByID(id), ldeMe, `{"title":"T"}`).Code, id)
		assert.Equal(t, 400, projReq(p, "DELETE", ldeByID(id), ldeMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/"+id+"/leads", ldeMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "POST", "/api/v1/teams/"+id+"/leads", ldeMe, `{"title":"L"}`).Code, id)
	}
	assert.Equal(t, 0, fs.calls)
}

func TestLeadEdgeNilStores503(t *testing.T) {
	routes := []struct{ method, path, body string }{
		{"GET", ldeTeamPath, ""},
		{"POST", ldeTeamPath, `{"title":"L"}`},
		{"PATCH", ldeByID(ldeLeadID), `{"title":"T"}`},
		{"DELETE", ldeByID(ldeLeadID), ""},
	}
	p, _ := ldeSetup(t, true)
	p.leads = nil
	for _, rt := range routes {
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, ldeMe, rt.body).Code, "nil p.leads "+rt.method)
	}
	p2, fs := ldeSetup(t, true)
	p2.store = nil
	for _, rt := range routes {
		assert.Equal(t, 503, projReq(p2, rt.method, rt.path, ldeMe, rt.body).Code, "nil p.store "+rt.method)
	}
	assert.Nil(t, fs.created)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestLeadEdgeCreateFieldsFromPathAndRequester(t *testing.T) {
	p, fs := ldeSetup(t, true)
	rec := projReq(p, "POST", ldeTeamPath, ldeMe,
		`{"title":"Deal","funnel_id":"fun","stage_id":"stg","customer_id":"cus","owner_id":"`+ldeOther+`","status":"won"}`)
	require.Equal(t, 201, rec.Code)
	require.NotNil(t, fs.created)
	assert.Equal(t, teamID, fs.created.TeamID)
	assert.Equal(t, ldeMe, fs.created.CreatedBy)
	assert.Equal(t, ldeOther, fs.created.OwnerID)
	assert.Equal(t, "won", fs.created.Status)
	assert.Equal(t, "Deal", fs.created.Title)
	assert.Equal(t, "fun", fs.created.FunnelID)
	assert.Equal(t, "stg", fs.created.StageID)
	assert.Equal(t, "cus", fs.created.CustomerID)

	var got map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	for _, k := range []string{"id", "team_id", "funnel_id", "stage_id", "customer_id", "title", "owner_id", "status", "created_by", "create_at", "update_at"} {
		assert.Contains(t, got, k)
	}
	assert.NotContains(t, got, "TeamID")
	assert.Equal(t, ldeMe, got["created_by"])
	assert.Equal(t, teamID, got["team_id"])
}

func TestLeadEdgeCreateDefaults(t *testing.T) {
	p, fs := ldeSetup(t, true)
	require.Equal(t, 201, projReq(p, "POST", ldeTeamPath, ldeMe, `{"title":"L","owner_id":"","status":""}`).Code)
	assert.Equal(t, ldeMe, fs.created.OwnerID, "empty owner is the requester")
	assert.Equal(t, "open", fs.created.Status, "empty status is open")
}

func TestLeadEdgeCreateStatusPassedThrough(t *testing.T) {
	for _, st := range []string{"open", "won", "lost", "bogus"} {
		p, fs := ldeSetup(t, true)
		require.Equal(t, 201, projReq(p, "POST", ldeTeamPath, ldeMe, `{"title":"L","status":"`+st+`"}`).Code, st)
		assert.Equal(t, st, fs.created.Status, "store validates status, handler passes it")
	}
}

func TestLeadEdgeCreateBadOwner400StoreUntouched(t *testing.T) {
	p, fs := ldeSetup(t, true)
	for _, owner := range []string{ldeOutsider, ldeT2Only, "bad", strings.Repeat("a", 27)} {
		rec := projReq(p, "POST", ldeTeamPath, ldeMe, `{"title":"L","owner_id":"`+owner+`"}`)
		assert.Equal(t, 400, rec.Code, owner)
		assert.Contains(t, rec.Body.String(), "owner", owner)
	}
	assert.Equal(t, 0, fs.calls)
	assert.Nil(t, fs.created)
}

func TestLeadEdgeCreateStrictDecode400(t *testing.T) {
	p, fs := ldeSetup(t, true)
	for _, body := range []string{
		"",
		"{",
		`{"title":"L"} {}`,
		`{"title":"L","team_id":"` + ldeTeam2 + `"}`,
		`{"title":"L","created_by":"` + ldeOther + `"}`,
		`{"title":"L","id":"x"}`,
		`{"title":"L","value":10}`,
		`{"title":1}`,
		`[]`,
	} {
		assert.Equal(t, 400, projReq(p, "POST", ldeTeamPath, ldeMe, body).Code, body)
	}
	assert.Equal(t, 0, fs.calls)
}

func TestLeadEdgePatchAbsentFieldsNil(t *testing.T) {
	p, fs := ldeSetup(t, true)
	require.Equal(t, 200, projReq(p, "PATCH", ldeByID(ldeLeadID), ldeMe, `{}`).Code)
	require.NotNil(t, fs.patched)
	assert.Equal(t, store.LeadPatch{}, *fs.patched, "empty body leaves every field nil")

	require.Equal(t, 200, projReq(p, "PATCH", ldeByID(ldeLeadID), ldeMe, `{"customer_id":"","stage_id":null,"status":"lost"}`).Code)
	require.NotNil(t, fs.patched.CustomerID)
	assert.Equal(t, "", *fs.patched.CustomerID, "explicit empty is set")
	assert.Nil(t, fs.patched.StageID, "null stays unset")
	assert.Nil(t, fs.patched.Title)
	assert.Nil(t, fs.patched.OwnerID)
	require.NotNil(t, fs.patched.Status)
	assert.Equal(t, "lost", *fs.patched.Status)
}

func TestLeadEdgePatchOwner(t *testing.T) {
	p, fs := ldeSetup(t, true)
	for _, owner := range []string{"", ldeOutsider, ldeT2Only, "bad"} {
		assert.Equal(t, 400, projReq(p, "PATCH", ldeByID(ldeLeadID), ldeMe, `{"owner_id":"`+owner+`"}`).Code, "owner %q", owner)
	}
	assert.Nil(t, fs.patched, "rejected owner never reaches PatchLead")
	require.Equal(t, 200, projReq(p, "PATCH", ldeByID(ldeLeadID), ldeMe, `{"owner_id":"`+ldeOther+`"}`).Code)
	require.NotNil(t, fs.patched.OwnerID)
	assert.Equal(t, ldeOther, *fs.patched.OwnerID)
}

func TestLeadEdgePatchStrictDecode400(t *testing.T) {
	p, fs := ldeSetup(t, true)
	for _, body := range []string{
		"",
		"{",
		`{"title":"T"} {}`,
		`{"funnel_id":"x"}`,
		`{"team_id":"` + ldeTeam2 + `"}`,
		`{"created_by":"` + ldeOther + `"}`,
		`{"title":5}`,
	} {
		assert.Equal(t, 400, projReq(p, "PATCH", ldeByID(ldeLeadID), ldeMe, body).Code, body)
		assert.Nil(t, fs.patched, body)
	}
}

func TestLeadEdgeBodyLimit(t *testing.T) {
	p, fs := ldeSetup(t, true)
	assert.Equal(t, 413, projReq(p, "POST", ldeTeamPath, ldeMe, ldeSizedBody(64<<10+1)).Code, "64 KiB + 1")
	assert.Nil(t, fs.created)
	assert.Equal(t, 201, projReq(p, "POST", ldeTeamPath, ldeMe, ldeSizedBody(64<<10)).Code, "exactly 64 KiB")
	assert.Equal(t, 413, projReq(p, "PATCH", ldeByID(ldeLeadID), ldeMe, ldeSizedBody(64<<10+1)).Code)
	assert.Nil(t, fs.patched)
	assert.Equal(t, 200, projReq(p, "PATCH", ldeByID(ldeLeadID), ldeMe, ldeSizedBody(64<<10)).Code)
}

func TestLeadEdgeStoreErrorsMap(t *testing.T) {
	inv := fmt.Errorf("%w: lead title required", store.ErrInvalid)
	conf := fmt.Errorf("%w: stage belongs to another funnel", store.ErrConflict)
	for _, c := range []struct {
		err  error
		code int
		msg  string
	}{{inv, 400, "lead title required"}, {store.ErrNotFound, 404, "not found"}, {conf, 409, "stage belongs to another funnel"}, {errors.New("boom secret sql"), 500, "internal error"}} {
		p, fs := ldeSetup(t, true)
		fs.listErr, fs.createErr, fs.patchErr, fs.delErr = c.err, c.err, c.err, c.err
		for _, rt := range []struct{ method, path, body string }{
			{"GET", ldeTeamPath, ""},
			{"POST", ldeTeamPath, `{"title":"L"}`},
			{"PATCH", ldeByID(ldeLeadID), `{"title":"T"}`},
			{"DELETE", ldeByID(ldeLeadID), ""},
		} {
			rec := projReq(p, rt.method, rt.path, ldeMe, rt.body)
			assert.Equal(t, c.code, rec.Code, "%s %v", rt.method, c.err)
			assert.Contains(t, rec.Body.String(), c.msg, "%s %v", rt.method, c.err)
			assert.NotContains(t, rec.Body.String(), "secret")
		}

		p2, fs2 := ldeSetup(t, true)
		fs2.getErr = c.err
		assert.Equal(t, c.code, projReq(p2, "PATCH", ldeByID(ldeLeadID), ldeMe, `{"title":"T"}`).Code, "get %v", c.err)
		assert.Equal(t, c.code, projReq(p2, "DELETE", ldeByID(ldeLeadID), ldeMe, "").Code, "get %v", c.err)
		assert.Nil(t, fs2.patched)
		assert.Equal(t, "", fs2.deleted)
	}
}

func TestLeadEdgeMissingAndNilLead404(t *testing.T) {
	p, fs := ldeSetup(t, true)
	for _, id := range []string{ldeMissing, ldeNilLead} {
		assert.Equal(t, 404, projReq(p, "PATCH", ldeByID(id), ldeMe, `{"title":"T"}`).Code, id)
		assert.Equal(t, 404, projReq(p, "DELETE", ldeByID(id), ldeMe, "").Code, id)
	}
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestLeadEdgePatchResponseSnakeCase(t *testing.T) {
	p, _ := ldeSetup(t, true)
	rec := projReq(p, "PATCH", ldeByID(ldeLeadID), ldeMe, `{"title":"T"}`)
	require.Equal(t, 200, rec.Code)
	var got map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	assert.Equal(t, ldeLeadID, got["id"])
	assert.Contains(t, got, "team_id")
	assert.NotContains(t, got, "TeamID")
}
