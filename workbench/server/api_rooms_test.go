package main

import (
	"context"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const rmRoom = "rmroomrmroomrmroomrmroom11"
const rmForeign = "rmforeignrmforeignrmfore11"
const rmChannel = "rmchannelrmchannelrmchan111"
const rmOtherTeam = "otherteamotherteamotherte1"

type fakeRooms struct {
	list    []*store.Room
	created *store.Room
	moved   *store.Room
	deleted string
	err     error
}

func (f *fakeRooms) ListRooms(_ context.Context, _ string) ([]*store.Room, error) {
	return f.list, f.err
}

func (f *fakeRooms) GetRoom(_ context.Context, id string) (*store.Room, error) {
	switch id {
	case rmRoom:
		return &store.Room{ID: id, TeamID: teamID}, nil
	case rmForeign:
		return &store.Room{ID: id, TeamID: rmOtherTeam}, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeRooms) CreateRoom(_ context.Context, r *store.Room) error {
	if f.err != nil {
		return f.err
	}
	r.ID = "newroomnewroomnewroomnew11"
	f.created = r
	return nil
}

func (f *fakeRooms) MoveRoom(_ context.Context, id string, x, y, w, h int) (*store.Room, error) {
	if f.err != nil {
		return nil, f.err
	}
	f.moved = &store.Room{ID: id, TeamID: teamID, ChannelID: rmChannel, X: x, Y: y, W: w, H: h}
	return f.moved, nil
}

func (f *fakeRooms) DeleteRoom(_ context.Context, id string) error {
	if f.err != nil {
		return f.err
	}
	f.deleted = id
	return nil
}

func roomPlugin(t *testing.T, isMember bool) (*Plugin, *fakeRooms, *plugintest.API) {
	t.Helper()
	p, api := apiPlugin(t)
	fr := &fakeRooms{}
	p.rooms = fr
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	api.On("HasPermissionToTeam", "u1", rmOtherTeam, model.PermissionViewTeam).Return(false).Maybe()
	api.On("GetChannel", rmChannel).Return(&model.Channel{Id: rmChannel, DisplayName: "Lounge", Name: "room-abc"}, nil).Maybe()
	return p, fr, api
}

// expectEvents lets rooms_changed be published and counts the calls.
func expectEvents(api *plugintest.API) *int {
	n := 0
	api.On("PublishWebSocketEvent", "rooms_changed", mock.Anything, mock.Anything).Run(func(mock.Arguments) { n++ }).Return().Maybe()
	return &n
}

func expectChannel(api *plugintest.API) {
	api.On("CreateChannel", mock.MatchedBy(func(c *model.Channel) bool {
		return c.TeamId == teamID && c.Type == model.ChannelTypeOpen && c.DisplayName == "Lounge" && c.CreatorId == "u1" &&
			strings.HasPrefix(c.Name, "room-") && len(c.Name) <= 64 && c.Name == strings.ToLower(c.Name)
	})).Return(&model.Channel{Id: rmChannel, DisplayName: "Lounge", Name: "room-new"}, nil).Once()
}

const roomTeamPath = "/api/v1/teams/" + teamID + "/rooms"

func TestRoomsMemberCRUD(t *testing.T) {
	p, fr, api := roomPlugin(t, true)
	events := expectEvents(api)
	expectChannel(api)
	rec := projReq(p, "GET", roomTeamPath, "u1", "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
	rec = projReq(p, "POST", roomTeamPath, "u1", `{"name":" Lounge ","x":1,"y":2,"w":3,"h":4}`)
	require.Equal(t, 201, rec.Code)
	assert.Contains(t, rec.Body.String(), `"name":"Lounge"`)
	assert.Contains(t, rec.Body.String(), `"channel_name":"room-`)
	assert.Equal(t, teamID, fr.created.TeamID)
	assert.Equal(t, rmChannel, fr.created.ChannelID)
	assert.Equal(t, []int{1, 2, 3, 4}, []int{fr.created.X, fr.created.Y, fr.created.W, fr.created.H})
	assert.Equal(t, 1, *events)
	rec = projReq(p, "PATCH", "/api/v1/rooms/"+rmRoom, "u1", `{"x":5,"y":6,"w":7,"h":8}`)
	assert.Equal(t, 200, rec.Code)
	assert.Contains(t, rec.Body.String(), `"name":"Lounge"`)
	assert.Contains(t, rec.Body.String(), `"channel_name":"room-abc"`)
	assert.Equal(t, 5, fr.moved.X)
	assert.Equal(t, 8, fr.moved.H)
	assert.Equal(t, 2, *events)
	assert.Equal(t, 204, projReq(p, "DELETE", "/api/v1/rooms/"+rmRoom, "u1", "").Code)
	assert.Equal(t, rmRoom, fr.deleted)
	assert.Equal(t, 3, *events)
	api.AssertNotCalled(t, "DeleteChannel", mock.Anything)
}

func TestRoomsBadInput(t *testing.T) {
	p, fr, api := roomPlugin(t, true)
	events := expectEvents(api)
	body := func(name string) string { return `{"name":` + name + `,"x":0,"y":0,"w":1,"h":1}` }
	assert.Equal(t, 400, projReq(p, "POST", roomTeamPath, "u1", `{"name":"x","bogus":1}`).Code)
	assert.Equal(t, 400, projReq(p, "POST", roomTeamPath, "u1", `{"name":"x","team_id":"`+teamID+`"}`).Code)
	assert.Equal(t, 400, projReq(p, "POST", roomTeamPath, "u1", body(`"   "`)).Code)
	assert.Equal(t, 400, projReq(p, "POST", roomTeamPath, "u1", body(`"a\u0000b"`)).Code)
	assert.Equal(t, 400, projReq(p, "POST", roomTeamPath, "u1", body(`"`+strings.Repeat("a", 65)+`"`)).Code)
	assert.Equal(t, 413, projReq(p, "POST", roomTeamPath, "u1", `{"name":"`+strings.Repeat("a", 64<<10)+`"}`).Code)
	assert.Nil(t, fr.created)
	assert.Equal(t, 400, projReq(p, "PATCH", "/api/v1/rooms/bad-id", "u1", `{"x":1}`).Code)
	assert.Equal(t, 400, projReq(p, "DELETE", "/api/v1/rooms/bad-id", "u1", "").Code)
	assert.Equal(t, 400, projReq(p, "PATCH", "/api/v1/rooms/"+rmRoom, "u1", `{"x":1,"team_id":"`+teamID+`"}`).Code)
	assert.Equal(t, 404, projReq(p, "PATCH", "/api/v1/rooms/"+model.NewId(), "u1", `{"x":1}`).Code)
	assert.Nil(t, fr.moved)
	assert.Equal(t, 0, *events)
	api.AssertNotCalled(t, "CreateChannel", mock.Anything)
}

func TestRoomsNonMemberForeignAndNilStore(t *testing.T) {
	p, fr, api := roomPlugin(t, false)
	events := expectEvents(api)
	assert.Equal(t, 403, projReq(p, "GET", roomTeamPath, "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "POST", roomTeamPath, "u1", `{"bogus":1}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/rooms/"+rmRoom, "u1", "").Code)
	assert.Equal(t, "", fr.deleted)

	p, fr, api = roomPlugin(t, true)
	events = expectEvents(api)
	assert.Equal(t, 403, projReq(p, "PATCH", "/api/v1/rooms/"+rmForeign, "u1", `{"x":1}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/rooms/"+rmForeign, "u1", "").Code)
	assert.Nil(t, fr.moved)
	assert.Equal(t, "", fr.deleted)
	assert.Equal(t, 0, *events)

	p.rooms = nil
	assert.Equal(t, 503, projReq(p, "GET", roomTeamPath, "u1", "").Code)
}

func TestRoomsStoreErrors(t *testing.T) {
	p, fr, api := roomPlugin(t, true)
	events := expectEvents(api)
	for _, tc := range []struct {
		err  error
		code int
	}{{store.ErrConflict, 409}, {store.ErrInvalid, 400}, {store.ErrNotFound, 404}} {
		fr.err = tc.err
		assert.Equal(t, tc.code, projReq(p, "PATCH", "/api/v1/rooms/"+rmRoom, "u1", `{"x":1}`).Code)
		assert.Equal(t, tc.code, projReq(p, "DELETE", "/api/v1/rooms/"+rmRoom, "u1", "").Code)
		assert.Equal(t, tc.code, projReq(p, "GET", roomTeamPath, "u1", "").Code)
	}
	assert.Equal(t, 0, *events)
}

func TestRoomsCreateRollsBackChannelOnStoreError(t *testing.T) {
	p, fr, api := roomPlugin(t, true)
	events := expectEvents(api)
	expectChannel(api)
	api.On("DeleteChannel", rmChannel).Return(nil).Once()
	fr.err = store.ErrConflict
	assert.Equal(t, 409, projReq(p, "POST", roomTeamPath, "u1", `{"name":"Lounge","x":0,"y":0,"w":1,"h":1}`).Code)
	assert.Equal(t, 0, *events)
}

func TestRoomsChannelCreateFailureIs500WithoutStoreCall(t *testing.T) {
	p, fr, api := roomPlugin(t, true)
	events := expectEvents(api)
	api.On("CreateChannel", mock.Anything).Return(nil, model.NewAppError("CreateChannel", "boom", nil, "secret detail", 500)).Once()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	rec := projReq(p, "POST", roomTeamPath, "u1", `{"name":"Lounge","x":0,"y":0,"w":1,"h":1}`)
	assert.Equal(t, 500, rec.Code)
	assert.NotContains(t, rec.Body.String(), "secret")
	assert.Nil(t, fr.created)
	assert.Equal(t, 0, *events)
	api.AssertNotCalled(t, "DeleteChannel", mock.Anything)
}

func TestRoomsListIncludesChannelNames(t *testing.T) {
	p, fr, api := roomPlugin(t, true)
	fr.list = []*store.Room{{ID: rmRoom, TeamID: teamID, ChannelID: rmChannel}}
	_ = api
	rec := projReq(p, "GET", roomTeamPath, "u1", "")
	require.Equal(t, 200, rec.Code)
	assert.Contains(t, rec.Body.String(), `"name":"Lounge"`)
	assert.Contains(t, rec.Body.String(), `"channel_name":"room-abc"`)
	assert.Contains(t, rec.Body.String(), `"channel_id":"`+rmChannel+`"`)
}

func TestRoomsListMissingOrArchivedChannelGivesEmptyNames(t *testing.T) {
	p, fr, api := roomPlugin(t, true)
	const gone, archived = "rmgonermgonermgonermgone111", "rmarchivedrmarchivedrmar111"
	fr.list = []*store.Room{{ID: rmRoom, TeamID: teamID, ChannelID: gone}, {ID: rmForeign, TeamID: teamID, ChannelID: archived}}
	api.On("GetChannel", gone).Return(nil, model.NewAppError("GetChannel", "nf", nil, "", 404)).Once()
	api.On("GetChannel", archived).Return(&model.Channel{Id: archived, DisplayName: "Old", Name: "old", DeleteAt: 5}, nil).Once()
	api.On("LogDebug", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	rec := projReq(p, "GET", roomTeamPath, "u1", "")
	require.Equal(t, 200, rec.Code)
	assert.Equal(t, 2, strings.Count(rec.Body.String(), `"name":"","channel_name":""`))
}
