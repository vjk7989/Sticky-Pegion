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
	cteMe      = "cteme" + strings.Repeat("a", 21)
	cteTeam2   = "cteteam2" + strings.Repeat("b", 18)
	cteContact = "ctecontact" + strings.Repeat("c", 16)
	cteForeign = "cteforeign" + strings.Repeat("d", 16)
	cteMissing = "ctemissing" + strings.Repeat("e", 16)
)

// cteStore is a contact store fake that counts every call.
type cteStore struct {
	calls                                        int
	list                                         []*store.Contact
	listErr, getErr, createErr, patchErr, delErr error
	created                                      *store.Contact
	patched                                      *store.ContactPatch
	deleted                                      string
}

func (f *cteStore) ListContacts(_ context.Context, _ string) ([]*store.Contact, error) {
	f.calls++
	return f.list, f.listErr
}

func (f *cteStore) GetContact(_ context.Context, id string) (*store.Contact, error) {
	f.calls++
	if f.getErr != nil {
		return nil, f.getErr
	}
	switch id {
	case cteContact:
		return &store.Contact{ID: id, TeamID: teamID, Kind: "person", CreatedBy: "someone" + strings.Repeat("x", 19)}, nil
	case cteForeign:
		return &store.Contact{ID: id, TeamID: cteTeam2, Kind: "person"}, nil
	}
	return nil, store.ErrNotFound
}

func (f *cteStore) CreateContact(_ context.Context, c *store.Contact) error {
	f.calls++
	if f.createErr != nil {
		return f.createErr
	}
	c.ID = "ctenew" + strings.Repeat("f", 20)
	f.created = c
	return nil
}

func (f *cteStore) PatchContact(_ context.Context, id string, p store.ContactPatch) (*store.Contact, error) {
	f.calls++
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	f.patched = &p
	return &store.Contact{ID: id, TeamID: teamID}, nil
}

func (f *cteStore) DeleteContact(_ context.Context, id string) error {
	f.calls++
	if f.delErr != nil {
		return f.delErr
	}
	f.deleted = id
	return nil
}

// cteSetup registers a non-admin requester so a stray admin check returns
// false instead of panicking the mock.
func cteSetup(t *testing.T, member bool) (*Plugin, *cteStore) {
	t.Helper()
	p, api := apiPlugin(t)
	fs := &cteStore{}
	p.contacts = fs
	p.store = &fakeStore{}
	api.On("HasPermissionToTeam", cteMe, teamID, model.PermissionViewTeam).Return(member).Maybe()
	api.On("HasPermissionToTeam", cteMe, teamID, model.PermissionManageTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", cteMe, cteTeam2, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", cteMe, cteTeam2, model.PermissionManageTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, fs
}

const cteTeamPath = "/api/v1/teams/" + teamID + "/contacts"

func cteByID(id string) string { return "/api/v1/contacts/" + id }

// cteReq sends a request with the raw header value (no trimming).
func cteReq(p *Plugin, method, path, header, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Mattermost-User-ID", header)
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	return w
}

// cteSizedBody returns a valid create/patch body exactly n bytes long.
func cteSizedBody(n int) string {
	const head, tail = `{"name":"`, `"}`
	return head + strings.Repeat("a", n-len(head)-len(tail)) + tail
}

type cteRoute struct{ method, path, body string }

func cteRoutes() []cteRoute {
	return []cteRoute{
		{"GET", cteTeamPath, ""},
		{"POST", cteTeamPath, `{"kind":"person","name":"Ann"}`},
		{"PATCH", cteByID(cteContact), `{"name":"B"}`},
		{"DELETE", cteByID(cteContact), ""},
	}
}

func TestContactEdgeIDsAreValid(t *testing.T) {
	for _, id := range []string{cteMe, cteTeam2, cteContact, cteForeign, cteMissing} {
		assert.True(t, model.IsValidId(id), id)
	}
}

func TestContactEdgeNoUserIs401(t *testing.T) {
	for _, rt := range cteRoutes() {
		for _, h := range []string{"", "   "} {
			p, fs := cteSetup(t, true)
			assert.Equal(t, 401, cteReq(p, rt.method, rt.path, h, rt.body).Code, rt.method+" %q", h)
			assert.Equal(t, 0, fs.calls)
		}
	}
}

func TestContactEdgeNonMemberTeamRoutesSkipStore(t *testing.T) {
	p, fs := cteSetup(t, false)
	assert.Equal(t, 403, projReq(p, "GET", cteTeamPath, cteMe, "").Code)
	assert.Equal(t, 403, projReq(p, "POST", cteTeamPath, cteMe, `{"kind":"person","name":"Ann"}`).Code)
	assert.Equal(t, 0, fs.calls)
	assert.Equal(t, 403, projReq(p, "PATCH", cteByID(cteContact), cteMe, `{"name":"B"}`).Code)
	assert.Nil(t, fs.patched)
}

func TestContactEdgeOtherTeamContactNeverWritten(t *testing.T) {
	p, fs := cteSetup(t, true)
	assert.Equal(t, 403, projReq(p, "PATCH", cteByID(cteForeign), cteMe, `{"name":"B"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", cteByID(cteForeign), cteMe, "").Code)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestContactEdgeMalformedIDsAre400BeforeStore(t *testing.T) {
	for _, id := range []string{"bad", strings.Repeat("a", 25), strings.Repeat("a", 27), strings.Repeat("a", 25) + "-"} {
		p, fs := cteSetup(t, true)
		assert.Equal(t, 400, projReq(p, "PATCH", cteByID(id), cteMe, `{"name":"B"}`).Code, id)
		assert.Equal(t, 400, projReq(p, "DELETE", cteByID(id), cteMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/"+id+"/contacts", cteMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "POST", "/api/v1/teams/"+id+"/contacts", cteMe, `{"name":"A"}`).Code, id)
		assert.Equal(t, 0, fs.calls, id)
	}
}

func TestContactEdgeNilStoresAre503(t *testing.T) {
	for _, rt := range cteRoutes() {
		p, _ := cteSetup(t, true)
		p.contacts = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, cteMe, rt.body).Code, rt.method)
		p, _ = cteSetup(t, true)
		p.store = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, cteMe, rt.body).Code, "nil p.store "+rt.method)
	}
}

func TestContactEdgeAnyMemberWrites(t *testing.T) {
	p, fs := cteSetup(t, true)
	assert.Equal(t, 201, projReq(p, "POST", cteTeamPath, cteMe, `{"kind":"organization","name":"Acme"}`).Code)
	assert.Equal(t, 200, projReq(p, "PATCH", cteByID(cteContact), cteMe, `{"title":"CTO","notes":""}`).Code)
	require.NotNil(t, fs.patched)
	assert.Equal(t, "CTO", *fs.patched.Title)
	assert.Equal(t, "", *fs.patched.Notes)
	assert.Nil(t, fs.patched.Name, "omitted field stays unset")
	assert.Equal(t, 204, projReq(p, "DELETE", cteByID(cteContact), cteMe, "").Code, "non-creator member deletes")
	assert.Equal(t, cteContact, fs.deleted)
}

func TestContactEdgeCreatedByComesFromHeader(t *testing.T) {
	p, fs := cteSetup(t, true)
	for _, body := range []string{
		`{"kind":"person","name":"A","created_by":"` + strings.Repeat("z", 26) + `"}`,
		`{"kind":"person","name":"A","team_id":"` + cteTeam2 + `"}`,
		`{"kind":"person","name":"A","id":"` + cteContact + `"}`,
	} {
		assert.Equal(t, 400, projReq(p, "POST", cteTeamPath, cteMe, body).Code, body)
	}
	assert.Equal(t, 0, fs.calls)
	// A padded header is trimmed before it becomes created_by.
	require.Equal(t, 201, cteReq(p, "POST", cteTeamPath, "  "+cteMe+" ", `{"kind":"person","name":"A"}`).Code)
	assert.Equal(t, cteMe, fs.created.CreatedBy)
	assert.Equal(t, teamID, fs.created.TeamID)
}

func TestContactEdgePatchRejectsKindAndOwnerFields(t *testing.T) {
	for _, body := range []string{`{"kind":"organization"}`, `{"kind":"person"}`, `{"created_by":"x"}`, `{"team_id":"x"}`, `{"name":"B"}{}`, ``} {
		p, fs := cteSetup(t, true)
		assert.Equal(t, 400, projReq(p, "PATCH", cteByID(cteContact), cteMe, body).Code, body)
		assert.Nil(t, fs.patched, body)
	}
}

func TestContactEdgeBodyLimitBoundary(t *testing.T) {
	p, fs := cteSetup(t, true)
	assert.Equal(t, 201, projReq(p, "POST", cteTeamPath, cteMe, cteSizedBody(64<<10)).Code, "exactly 64 KiB")
	fs.created = nil
	assert.Equal(t, 413, projReq(p, "POST", cteTeamPath, cteMe, cteSizedBody(64<<10+1)).Code, "64 KiB + 1")
	assert.Nil(t, fs.created)
	assert.Equal(t, 200, projReq(p, "PATCH", cteByID(cteContact), cteMe, cteSizedBody(64<<10)).Code)
	fs.patched = nil
	assert.Equal(t, 413, projReq(p, "PATCH", cteByID(cteContact), cteMe, cteSizedBody(64<<10+1)).Code)
	assert.Nil(t, fs.patched)
}

func TestContactEdgeStoreErrorsMap(t *testing.T) {
	cases := []struct {
		err  error
		code int
	}{{store.ErrInvalid, 400}, {store.ErrNotFound, 404}, {store.ErrConflict, 409}, {errors.New("boom"), 500}}
	for _, c := range cases {
		p, fs := cteSetup(t, true)
		fs.listErr, fs.createErr, fs.patchErr, fs.delErr = c.err, c.err, c.err, c.err
		assert.Equal(t, c.code, projReq(p, "GET", cteTeamPath, cteMe, "").Code, "list %v", c.err)
		assert.Equal(t, c.code, projReq(p, "POST", cteTeamPath, cteMe, `{"kind":"person","name":"A"}`).Code, "create %v", c.err)
		assert.Equal(t, c.code, projReq(p, "PATCH", cteByID(cteContact), cteMe, `{"name":"B"}`).Code, "patch %v", c.err)
		assert.Equal(t, c.code, projReq(p, "DELETE", cteByID(cteContact), cteMe, "").Code, "delete %v", c.err)

		p, fs = cteSetup(t, true)
		fs.getErr = c.err
		assert.Equal(t, c.code, projReq(p, "PATCH", cteByID(cteContact), cteMe, `{"name":"B"}`).Code, "get %v", c.err)
		assert.Equal(t, c.code, projReq(p, "DELETE", cteByID(cteContact), cteMe, "").Code, "get %v", c.err)
		assert.Nil(t, fs.patched)
	}
}

func TestContactEdgeMissingIs404(t *testing.T) {
	p, fs := cteSetup(t, true)
	assert.Equal(t, 404, projReq(p, "PATCH", cteByID(cteMissing), cteMe, `{"name":"B"}`).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", cteByID(cteMissing), cteMe, "").Code)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestContactEdgeListNeverNull(t *testing.T) {
	p, fs := cteSetup(t, true)
	rec := projReq(p, "GET", cteTeamPath, cteMe, "")
	require.Equal(t, 200, rec.Code)
	assert.Equal(t, "[]", strings.TrimSpace(rec.Body.String()))
	fs.list = []*store.Contact{}
	assert.Equal(t, "[]", strings.TrimSpace(projReq(p, "GET", cteTeamPath, cteMe, "").Body.String()))
	fs.list = []*store.Contact{{ID: cteContact, TeamID: teamID, Name: "Ann"}}
	assert.Contains(t, projReq(p, "GET", cteTeamPath, cteMe, "").Body.String(), cteContact)
}
