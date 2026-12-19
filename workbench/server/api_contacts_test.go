package main

import (
	"context"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	ctContact = "ctcontactctcontactctcon111"
	ctForeign = "ctforeignctforeignctfo1111"
	ctTeam2   = "ctteam2ctteam2ctteam2ctt11"
)

type fakeContacts struct {
	err     error
	calls   int
	created *store.Contact
	deleted string
}

func (f *fakeContacts) ListContacts(_ context.Context, _ string) ([]*store.Contact, error) {
	f.calls++
	return nil, f.err
}

func (f *fakeContacts) GetContact(_ context.Context, id string) (*store.Contact, error) {
	f.calls++
	switch id {
	case ctContact:
		return &store.Contact{ID: id, TeamID: teamID}, nil
	case ctForeign:
		return &store.Contact{ID: id, TeamID: ctTeam2}, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeContacts) CreateContact(_ context.Context, c *store.Contact) error {
	f.calls++
	if f.err != nil {
		return f.err
	}
	c.ID = "newcontactnewcontactnew111"
	f.created = c
	return nil
}

func (f *fakeContacts) PatchContact(_ context.Context, id string, p store.ContactPatch) (*store.Contact, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	c := store.Contact{ID: id, TeamID: teamID}
	if p.Name != nil {
		c.Name = *p.Name
	}
	return &c, nil
}

func (f *fakeContacts) DeleteContact(_ context.Context, id string) error {
	f.calls++
	if f.err != nil {
		return f.err
	}
	f.deleted = id
	return nil
}

func contactPlugin(t *testing.T, isMember bool) (*Plugin, *fakeContacts) {
	t.Helper()
	p, api := apiPlugin(t)
	fc := &fakeContacts{}
	p.contacts = fc
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	api.On("HasPermissionToTeam", "u1", ctTeam2, model.PermissionViewTeam).Return(false).Maybe()
	return p, fc
}

const contactTeamPath = "/api/v1/teams/" + teamID + "/contacts"

func TestContactsMemberCreateSetsCreatedBy(t *testing.T) {
	p, fc := contactPlugin(t, true)
	require.Equal(t, 201, projReq(p, "POST", contactTeamPath, "u1", `{"kind":"person","name":"Ann"}`).Code)
	assert.Equal(t, &store.Contact{ID: "newcontactnewcontactnew111", TeamID: teamID, Kind: "person", Name: "Ann", CreatedBy: "u1"}, fc.created)
}

func TestContactsListIsEmptyArray(t *testing.T) {
	p, _ := contactPlugin(t, true)
	rec := projReq(p, "GET", contactTeamPath, "u1", "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
}

func TestContactsPatchAndDelete(t *testing.T) {
	p, fc := contactPlugin(t, true)
	assert.Equal(t, 200, projReq(p, "PATCH", "/api/v1/contacts/"+ctContact, "u1", `{"name":"B"}`).Code)
	assert.Equal(t, 204, projReq(p, "DELETE", "/api/v1/contacts/"+ctContact, "u1", "").Code)
	assert.Equal(t, ctContact, fc.deleted)
}

func TestContactsNonMemberAndForeignAre403(t *testing.T) {
	p, fc := contactPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "GET", contactTeamPath, "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/contacts/"+ctContact, "u1", "").Code)
	p, fc = contactPlugin(t, true)
	assert.Equal(t, 403, projReq(p, "PATCH", "/api/v1/contacts/"+ctForeign, "u1", `{}`).Code)
	assert.Equal(t, "", fc.deleted)
}

func TestContactsBadInputNeverReachesStore(t *testing.T) {
	p, fc := contactPlugin(t, true)
	assert.Equal(t, 400, projReq(p, "PATCH", "/api/v1/contacts/bad", "u1", `{}`).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", "/api/v1/contacts/"+strings.Repeat("a", 26), "u1", "").Code)
	assert.Equal(t, 400, projReq(p, "POST", contactTeamPath, "u1", `{"kind":"person","name":"A","bogus":1}`).Code)
	assert.Equal(t, 413, projReq(p, "POST", contactTeamPath, "u1", `{"name":"`+strings.Repeat("a", 70<<10)+`"}`).Code)
	assert.Nil(t, fc.created)
}

func TestContactsNilStore503AndConflict409(t *testing.T) {
	p, fc := contactPlugin(t, true)
	fc.err = store.ErrConflict
	assert.Equal(t, 409, projReq(p, "POST", contactTeamPath, "u1", `{"name":"A"}`).Code)
	p.contacts = nil
	assert.Equal(t, 503, projReq(p, "GET", contactTeamPath, "u1", "").Code)
}
