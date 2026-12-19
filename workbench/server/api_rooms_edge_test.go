package main

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

var (
	reMe       = "reme" + strings.Repeat("a", 22)
	reTeam2    = "reteam2" + strings.Repeat("d", 19)
	reRoom     = "reroom" + strings.Repeat("e", 20)
	reForeign  = "reforeign" + strings.Repeat("f", 17)
	reMissing  = "remissing" + strings.Repeat("g", 17)
	reNew      = "renew" + strings.Repeat("h", 21)
	reChan     = "rechan" + strings.Repeat("i", 20)
	reChan2    = "rechan2" + strings.Repeat("j", 19)
	reChanArc  = "rechanarc" + strings.Repeat("k", 17)
	reChanGone = "rechangone" + strings.Repeat("l", 16)
)

// reStore is a room store fake that counts every call. chans is the fake
// server's channel table that GetChannel reads.
type reStore struct {
	calls, writes                               int
	list                                        []*store.Room
	listErr, getErr, createErr, moveErr, delErr error
	nilGet                                      bool
	created                                     *store.Room
	movedID                                     string
	moved                                       []int
	moveChan                                    string
	deleted                                     string
	chans                                       map[string]*model.Channel
}

func (f *reStore) ListRooms(_ context.Context, _ string) ([]*store.Room, error) {
	f.calls++
	return f.list, f.listErr
}

func (f *reStore) GetRoom(_ context.Context, id string) (*store.Room, error) {
	f.calls++
	if f.getErr != nil {
		return nil, f.getErr
	}
	if f.nilGet {
		return nil, nil
	}
	switch id {
	case reRoom:
		return &store.Room{ID: id, TeamID: teamID, ChannelID: reChan, X: 1, Y: 1, W: 1, H: 1}, nil
	case reForeign:
		return &store.Room{ID: id, TeamID: reTeam2, ChannelID: reChan, W: 1, H: 1}, nil
	}
	return nil, store.ErrNotFound
}

func (f *reStore) CreateRoom(_ context.Context, r *store.Room) error {
	f.calls++
	f.writes++
	if f.createErr != nil {
		return f.createErr
	}
	r.ID = reNew
	r.CreateAt, r.UpdateAt = 7, 7
	f.created = r
	return nil
}

func (f *reStore) MoveRoom(_ context.Context, id string, x, y, w, h int) (*store.Room, error) {
	f.calls++
	f.writes++
	if f.moveErr != nil {
		return nil, f.moveErr
	}
	f.movedID, f.moved = id, []int{x, y, w, h}
	ch := f.moveChan
	if ch == "" {
		ch = reChan
	}
	return &store.Room{ID: id, TeamID: teamID, ChannelID: ch, X: x, Y: y, W: w, H: h}, nil
}

func (f *reStore) DeleteRoom(_ context.Context, id string) error {
	f.calls++
	f.writes++
	if f.delErr != nil {
		return f.delErr
	}
	f.deleted = id
	return nil
}

// reSetup builds a plugin where reMe is a member of teamID when member is
// true and never a member of reTeam2. It records rooms_changed payloads.
func reSetup(t *testing.T, member bool) (*Plugin, *reStore, *plugintest.API, *[]map[string]any) {
	t.Helper()
	p, api := apiPlugin(t)
	rs := &reStore{chans: map[string]*model.Channel{
		reChan:    {Id: reChan, Name: "room-lounge", DisplayName: "Lounge"},
		reChan2:   {Id: reChan2, Name: "room-kitchen", DisplayName: "Kitchen"},
		reChanArc: {Id: reChanArc, Name: "room-old", DisplayName: "Old", DeleteAt: 99},
	}}
	p.rooms = rs
	p.store = &fakeStore{}
	api.On("HasPermissionToTeam", reMe, teamID, model.PermissionViewTeam).Return(member).Maybe()
	api.On("HasPermissionToTeam", reMe, reTeam2, model.PermissionViewTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	api.On("LogDebug", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	api.On("GetChannel", mock.Anything).Return(func(id string) (*model.Channel, *model.AppError) {
		if c, ok := rs.chans[id]; ok {
			cp := *c
			return &cp, nil
		}
		return nil, model.NewAppError("GetChannel", "not found", nil, "", 404)
	}).Maybe()
	events := &[]map[string]any{}
	api.On("PublishWebSocketEvent", "rooms_changed", mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		b := a.Get(2).(*model.WebsocketBroadcast)
		assert.Equal(t, teamID, b.TeamId, "broadcast goes to the room's team")
		assert.Empty(t, b.UserId)
		*events = append(*events, a.Get(1).(map[string]any))
	}).Return().Maybe()
	return p, rs, api, events
}

// reChannelOK expects one CreateChannel, captures its input and returns it
// saved with id reChan, as the server would.
func reChannelOK(api *plugintest.API) **model.Channel {
	var got *model.Channel
	api.On("CreateChannel", mock.Anything).Return(func(c *model.Channel) (*model.Channel, *model.AppError) {
		got = c
		cp := *c
		cp.Id = reChan
		return &cp, nil
	}).Once()
	return &got
}

const reTeamPath = "/api/v1/teams/" + teamID + "/rooms"

func reByID(id string) string { return "/api/v1/rooms/" + id }

func reBody(name string) string {
	b, _ := json.Marshal(map[string]any{"name": name, "x": 1, "y": 2, "w": 3, "h": 4})
	return string(b)
}

const reMove = `{"x":2,"y":3,"w":4,"h":5}`

type reRoute struct{ method, path, body string }

func reRoutes() []reRoute {
	return []reRoute{{"GET", reTeamPath, ""}, {"POST", reTeamPath, reBody("x")}, {"PATCH", reByID(reRoom), reMove}, {"DELETE", reByID(reRoom), ""}}
}

func TestRoomEdgeIDsAreValid(t *testing.T) {
	for _, id := range []string{reMe, reTeam2, reRoom, reForeign, reMissing, reNew, reChan, reChan2, reChanArc, reChanGone} {
		assert.True(t, model.IsValidId(id), id)
	}
}

// ---- happy path shape ----

func TestRoomEdgeCreateChannelAndResponse(t *testing.T) {
	p, rs, api, events := reSetup(t, true)
	ch := reChannelOK(api)
	rec := projReq(p, "POST", reTeamPath, reMe, reBody("  \tLounge Ü  \n"))
	require.Equal(t, 201, rec.Code, rec.Body.String())
	c := *ch
	require.NotNil(t, c)
	assert.Equal(t, teamID, c.TeamId)
	assert.Equal(t, model.ChannelTypeOpen, c.Type)
	assert.Equal(t, "Lounge Ü", c.DisplayName, "display name is the trimmed name")
	assert.Equal(t, reMe, c.CreatorId)
	assert.True(t, strings.HasPrefix(c.Name, "room-"), c.Name)
	assert.LessOrEqual(t, len(c.Name), model.ChannelNameMaxLength)
	assert.Equal(t, strings.ToLower(c.Name), c.Name)
	assert.True(t, model.IsValidChannelIdentifier(c.Name), c.Name)
	assert.True(t, model.IsValidId(strings.TrimPrefix(c.Name, "room-")))

	require.NotNil(t, rs.created)
	assert.Equal(t, store.Room{ID: reNew, TeamID: teamID, ChannelID: reChan, X: 1, Y: 2, W: 3, H: 4, CreateAt: 7, UpdateAt: 7}, *rs.created)
	var got map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	for _, k := range []string{"id", "team_id", "channel_id", "x", "y", "w", "h", "create_at", "update_at", "name", "channel_name"} {
		assert.Contains(t, got, k)
	}
	assert.Len(t, got, 11, "snake_case keys only: %v", got)
	assert.Equal(t, reChan, got["channel_id"])
	assert.Equal(t, "Lounge Ü", got["name"], "POST names come from the created channel")
	assert.Equal(t, c.Name, got["channel_name"])
	require.Len(t, *events, 1)
	assert.Equal(t, map[string]any{"team_id": teamID}, (*events)[0])
	api.AssertNotCalled(t, "DeleteChannel", mock.Anything)
	api.AssertNotCalled(t, "GetChannel", mock.Anything)
}

func TestRoomEdgeChannelNamesUnique(t *testing.T) {
	p, _, api, _ := reSetup(t, true)
	names := map[string]bool{}
	api.On("CreateChannel", mock.Anything).Run(func(a mock.Arguments) {
		names[a.Get(0).(*model.Channel).Name] = true
	}).Return(&model.Channel{Id: reChan}, nil).Times(3)
	for i := 0; i < 3; i++ {
		require.Equal(t, 201, projReq(p, "POST", reTeamPath, reMe, reBody("Same")).Code)
	}
	assert.Len(t, names, 3, "same display name still gets a fresh channel name")
}

func TestRoomEdgeListShapeAndNames(t *testing.T) {
	p, rs, api, events := reSetup(t, true)
	rec := projReq(p, "GET", reTeamPath, reMe, "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String(), "nil list is []")
	api.AssertNotCalled(t, "GetChannel", mock.Anything)

	rs.list = []*store.Room{
		{ID: reRoom, TeamID: teamID, ChannelID: reChan, X: 1, Y: 2, W: 3, H: 4, CreateAt: 5, UpdateAt: 6},
		{ID: reNew, TeamID: teamID, ChannelID: reChan2, X: 5},
		{ID: reMissing, TeamID: teamID, ChannelID: reChanGone, X: 6},
		{ID: reForeign, TeamID: teamID, ChannelID: reChanArc, X: 7},
	}
	rec = projReq(p, "GET", reTeamPath, reMe, "")
	require.Equal(t, 200, rec.Code, "a missing or archived channel never fails the list")
	assert.JSONEq(t, `[
		{"id":"`+reRoom+`","team_id":"`+teamID+`","channel_id":"`+reChan+`","x":1,"y":2,"w":3,"h":4,"create_at":5,"update_at":6,"name":"Lounge","channel_name":"room-lounge"},
		{"id":"`+reNew+`","team_id":"`+teamID+`","channel_id":"`+reChan2+`","x":5,"y":0,"w":0,"h":0,"create_at":0,"update_at":0,"name":"Kitchen","channel_name":"room-kitchen"},
		{"id":"`+reMissing+`","team_id":"`+teamID+`","channel_id":"`+reChanGone+`","x":6,"y":0,"w":0,"h":0,"create_at":0,"update_at":0,"name":"","channel_name":""},
		{"id":"`+reForeign+`","team_id":"`+teamID+`","channel_id":"`+reChanArc+`","x":7,"y":0,"w":0,"h":0,"create_at":0,"update_at":0,"name":"","channel_name":""}
	]`, rec.Body.String())
	for _, c := range []string{reChan, reChan2, reChanGone, reChanArc} {
		api.AssertCalled(t, "GetChannel", c)
	}
	api.AssertNumberOfCalls(t, "GetChannel", 4)
	assert.Empty(t, *events, "GET never publishes")
}

func TestRoomEdgeListGetChannelNilNil(t *testing.T) {
	p, rs, api, _ := reSetup(t, true)
	api.ExpectedCalls = filterCalls(api.ExpectedCalls, "GetChannel")
	api.On("GetChannel", mock.Anything).Return(nil, nil)
	rs.list = []*store.Room{{ID: reRoom, TeamID: teamID, ChannelID: reChan}}
	rec := projReq(p, "GET", reTeamPath, reMe, "")
	require.Equal(t, 200, rec.Code)
	assert.Contains(t, rec.Body.String(), `"name":""`)
	assert.Contains(t, rec.Body.String(), `"channel_name":""`)
}

func filterCalls(calls []*mock.Call, method string) []*mock.Call {
	out := []*mock.Call{}
	for _, c := range calls {
		if c.Method != method {
			out = append(out, c)
		}
	}
	return out
}

func TestRoomEdgeMoveResponseAndEvent(t *testing.T) {
	p, rs, api, events := reSetup(t, true)
	rec := projReq(p, "PATCH", reByID(reRoom), reMe, reMove)
	require.Equal(t, 200, rec.Code)
	assert.Equal(t, reRoom, rs.movedID)
	assert.Equal(t, []int{2, 3, 4, 5}, rs.moved)
	assert.JSONEq(t, `{"id":"`+reRoom+`","team_id":"`+teamID+`","channel_id":"`+reChan+`","x":2,"y":3,"w":4,"h":5,"create_at":0,"update_at":0,"name":"Lounge","channel_name":"room-lounge"}`, rec.Body.String())
	require.Len(t, *events, 1)
	assert.Equal(t, map[string]any{"team_id": teamID}, (*events)[0])
	api.AssertNumberOfCalls(t, "GetChannel", 1)
	api.AssertNotCalled(t, "CreateChannel", mock.Anything)
	api.AssertNotCalled(t, "DeleteChannel", mock.Anything)
}

func TestRoomEdgeMoveArchivedOrMissingChannelStill200(t *testing.T) {
	for _, ch := range []string{reChanArc, reChanGone} {
		p, rs, _, events := reSetup(t, true)
		rs.moveChan = ch
		rec := projReq(p, "PATCH", reByID(reRoom), reMe, reMove)
		require.Equal(t, 200, rec.Code, ch)
		var got map[string]any
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
		assert.Equal(t, "", got["name"], ch)
		assert.Equal(t, "", got["channel_name"], ch)
		assert.Len(t, *events, 1, "the write happened, so the event is still sent")
	}
}

// AC + user decision: delete removes the map row only and keeps the channel.
func TestRoomEdgeDeleteKeepsChannel(t *testing.T) {
	p, rs, api, events := reSetup(t, true)
	rec := projReq(p, "DELETE", reByID(reRoom), reMe, "")
	assert.Equal(t, 204, rec.Code)
	assert.Empty(t, rec.Body.String())
	assert.Equal(t, reRoom, rs.deleted)
	assert.Len(t, *events, 1)
	for _, m := range []string{"DeleteChannel", "UpdateChannel", "CreateChannel", "PatchChannel", "GetChannel"} {
		api.AssertNotCalled(t, m, mock.Anything)
	}
	// a body on DELETE is ignored
	p, rs, _, _ = reSetup(t, true)
	assert.Equal(t, 204, projReq(p, "DELETE", reByID(reRoom), reMe, "{garbage").Code)
	assert.Equal(t, reRoom, rs.deleted)
}

// ---- check order ----

func TestRoomEdgeMalformedIDs400BeforeStore(t *testing.T) {
	for _, id := range []string{"bad-id", strings.Repeat("a", 25), strings.Repeat("a", 27), "reroom" + strings.Repeat("e", 19) + "-"} {
		p, rs, api, events := reSetup(t, true)
		assert.Equal(t, 400, projReq(p, "PATCH", reByID(id), reMe, reMove).Code, id)
		assert.Equal(t, 400, projReq(p, "DELETE", reByID(id), reMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/"+id+"/rooms", reMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "POST", "/api/v1/teams/"+id+"/rooms", reMe, reBody("x")).Code, id)
		assert.Equal(t, 0, rs.calls, id)
		assert.Empty(t, *events)
		api.AssertNotCalled(t, "CreateChannel", mock.Anything)
	}
}

func TestRoomEdgeUnknownRoom404NoWrite(t *testing.T) {
	p, rs, _, events := reSetup(t, true)
	assert.Equal(t, 404, projReq(p, "PATCH", reByID(reMissing), reMe, reMove).Code)
	assert.Equal(t, 404, projReq(p, "PATCH", reByID(reMissing), reMe, "{garbage").Code, "load before decode")
	assert.Equal(t, 404, projReq(p, "DELETE", reByID(reMissing), reMe, "").Code)
	assert.Equal(t, 0, rs.writes)
	assert.Empty(t, *events)

	p, rs, _, events = reSetup(t, true)
	rs.nilGet = true
	assert.Equal(t, 404, projReq(p, "PATCH", reByID(reRoom), reMe, reMove).Code, "nil row without error")
	assert.Equal(t, 404, projReq(p, "DELETE", reByID(reRoom), reMe, "").Code)
	assert.Equal(t, 0, rs.writes)
	assert.Empty(t, *events)

	p, rs, _, _ = reSetup(t, true)
	rs.getErr = errors.New("db down: SELECT secret")
	rec := projReq(p, "PATCH", reByID(reRoom), reMe, reMove)
	assert.Equal(t, 500, rec.Code)
	assert.NotContains(t, rec.Body.String(), "secret")
	assert.Equal(t, 0, rs.writes)
}

func TestRoomEdgeForeignRoom403NoWriteNoChannel(t *testing.T) {
	p, rs, api, events := reSetup(t, true)
	assert.Equal(t, 403, projReq(p, "PATCH", reByID(reForeign), reMe, reMove).Code)
	assert.Equal(t, 403, projReq(p, "PATCH", reByID(reForeign), reMe, "{garbage").Code, "access before decode")
	assert.Equal(t, 403, projReq(p, "DELETE", reByID(reForeign), reMe, "").Code)
	assert.Equal(t, 0, rs.writes)
	assert.Nil(t, rs.moved)
	assert.Equal(t, "", rs.deleted)
	assert.Empty(t, *events)
	for _, m := range []string{"CreateChannel", "DeleteChannel", "GetChannel"} {
		api.AssertNotCalled(t, m, mock.Anything)
	}
}

func TestRoomEdgeForeignTeamPath403(t *testing.T) {
	p, rs, api, _ := reSetup(t, true)
	path := "/api/v1/teams/" + reTeam2 + "/rooms"
	assert.Equal(t, 403, projReq(p, "GET", path, reMe, "").Code)
	assert.Equal(t, 403, projReq(p, "POST", path, reMe, reBody("x")).Code)
	assert.Equal(t, 0, rs.calls)
	api.AssertNotCalled(t, "CreateChannel", mock.Anything)
	api.AssertNotCalled(t, "GetChannel", mock.Anything)
}

func TestRoomEdgeNonMember403BeforeDecodeAndChannel(t *testing.T) {
	p, rs, api, events := reSetup(t, false)
	assert.Equal(t, 403, projReq(p, "GET", reTeamPath, reMe, "").Code)
	for _, body := range []string{reBody("Lounge"), "", "{garbage", `{"team_id":"x"}`, `{"name":"` + strings.Repeat("a", 64<<10) + `"}`} {
		assert.Equal(t, 403, projReq(p, "POST", reTeamPath, reMe, body).Code, "post %.20q", body)
	}
	assert.Equal(t, 0, rs.calls)
	assert.Equal(t, 403, projReq(p, "PATCH", reByID(reRoom), reMe, "{garbage").Code)
	assert.Equal(t, 403, projReq(p, "DELETE", reByID(reRoom), reMe, "").Code)
	assert.Equal(t, 0, rs.writes)
	assert.Equal(t, 2, rs.calls, "only the two loads")
	assert.Empty(t, *events)
	api.AssertNotCalled(t, "CreateChannel", mock.Anything)
	api.AssertNotCalled(t, "GetChannel", mock.Anything)
}

func TestRoomEdgeNoUser401BeforeStore(t *testing.T) {
	for _, rt := range reRoutes() {
		p, rs, _, _ := reSetup(t, true)
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code, rt.method)
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, " \t", rt.body).Code, rt.method)
		assert.Equal(t, 0, rs.calls, rt.method)
	}
}

func TestRoomEdgeNilStores503(t *testing.T) {
	for _, rt := range reRoutes() {
		p, _, api, _ := reSetup(t, true)
		p.rooms = nil
		rec := projReq(p, rt.method, rt.path, reMe, rt.body)
		assert.Equal(t, 503, rec.Code, rt.method)
		assert.Contains(t, rec.Body.String(), "not ready")
		api.AssertNotCalled(t, "CreateChannel", mock.Anything)

		p, rs, api, _ := reSetup(t, true)
		p.store = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, reMe, rt.body).Code, "nil p.store "+rt.method)
		assert.Equal(t, 0, rs.writes)
		api.AssertNotCalled(t, "CreateChannel", mock.Anything)
	}
}

func TestRoomEdgeWrongMethods(t *testing.T) {
	p, rs, _, _ := reSetup(t, true)
	for _, rt := range [][2]string{{"PUT", reTeamPath}, {"DELETE", reTeamPath}, {"PATCH", reTeamPath}, {"GET", reByID(reRoom)}, {"POST", reByID(reRoom)}, {"PUT", reByID(reRoom)}} {
		assert.Equal(t, 405, projReq(p, rt[0], rt[1], reMe, reMove).Code, "%s %s", rt[0], rt[1])
	}
	assert.Equal(t, 0, rs.writes)
}

// ---- strict decode ----

func TestRoomEdgeCreateStrictDecode(t *testing.T) {
	for _, body := range []string{
		"", "null", "   ", "[]", `"x"`, "{garbage",
		`{"name":"x","x":0,"y":0,"w":1,"h":1,"bogus":1}`,
		`{"name":"x","x":0,"y":0,"w":1,"h":1,"team_id":"` + teamID + `"}`,
		`{"name":"x","x":0,"y":0,"w":1,"h":1,"channel_id":"` + reChan + `"}`,
		`{"name":"x","x":0,"y":0,"w":1,"h":1,"id":"` + reNew + `"}`,
		`{"name":"x","x":0,"y":0,"w":1,"h":1,"channel_name":"room-x"}`,
		`{"name":"x","x":0,"y":0,"w":1,"h":1,"creator_id":"u"}`,
		`{"name":1,"x":0,"y":0,"w":1,"h":1}`,
		`{"name":"x","x":"0","y":0,"w":1,"h":1}`,
		`{"name":"x","x":1.5,"y":0,"w":1,"h":1}`,
		`{"name":"x","x":0,"y":0,"w":true,"h":1}`,
		`{"name":["x"],"x":0,"y":0,"w":1,"h":1}`,
		`{"name":"x","x":0,"y":0,"w":1,"h":1} {}`,
		`{"name":"x","x":0,"y":0,"w":1,"h":1}x`,
		`{"name":"x","x":0,"y":0,"w":1,"h":1}{"name":"y"}`,
		`{"name":"x","x":99999999999999999999,"y":0,"w":1,"h":1}`,
	} {
		// "null" decodes to the zero struct; its empty name is then refused.
		p, rs, api, events := reSetup(t, true)
		assert.Equal(t, 400, projReq(p, "POST", reTeamPath, reMe, body).Code, "%q", body)
		assert.Equal(t, 0, rs.calls, "%q", body)
		assert.Empty(t, *events)
		api.AssertNotCalled(t, "CreateChannel", mock.Anything)
	}
}

func TestRoomEdgeMoveStrictDecode(t *testing.T) {
	for _, body := range []string{
		"", "   ", "[]", "{garbage",
		`{"x":0,"y":0,"w":1,"h":1,"name":"rename"}`,
		`{"x":0,"y":0,"w":1,"h":1,"team_id":"` + reTeam2 + `"}`,
		`{"x":0,"y":0,"w":1,"h":1,"channel_id":"` + reChan + `"}`,
		`{"x":0,"y":0,"w":1,"h":1,"id":"` + reForeign + `"}`,
		`{"x":"0","y":0,"w":1,"h":1}`,
		`{"x":0.5,"y":0,"w":1,"h":1}`,
		`{"x":null,"y":0,"w":1,"h":1,"bogus":null}`,
		`{"x":0,"y":0,"w":1,"h":1}{}`,
		`{"x":0,"y":0,"w":1,"h":1}]`,
	} {
		p, rs, _, events := reSetup(t, true)
		assert.Equal(t, 400, projReq(p, "PATCH", reByID(reRoom), reMe, body).Code, "%q", body)
		assert.Equal(t, 0, rs.writes, "%q", body)
		assert.Empty(t, *events)
	}
	// null body decodes to zeros and goes to the store, which owns the bounds
	p, rs, _, _ := reSetup(t, true)
	projReq(p, "PATCH", reByID(reRoom), reMe, "null")
	assert.Equal(t, []int{0, 0, 0, 0}, rs.moved, "null body reaches the store as all-zero geometry")
	p, rs, _, _ = reSetup(t, true)
	assert.Equal(t, 413, projReq(p, "PATCH", reByID(reRoom), reMe, `{"x":0`+strings.Repeat(" ", 64<<10)+`}`).Code)
	assert.Equal(t, 0, rs.writes)
}

func TestRoomEdgeBodyCap(t *testing.T) {
	head, tail := `{"name":"a`, `","x":0,"y":0,"w":1,"h":1}`
	at := func(n int) string { return head + strings.Repeat(" ", n-len(head)-len(tail)) + tail }
	require.Len(t, at(64<<10), 64<<10)
	p, _, api, _ := reSetup(t, true)
	reChannelOK(api)
	assert.Equal(t, 201, projReq(p, "POST", reTeamPath, reMe, at(64<<10)).Code, "exactly at the cap; name trims to a")
	p, rs, api, _ := reSetup(t, true)
	assert.Equal(t, 413, projReq(p, "POST", reTeamPath, reMe, at(64<<10+1)).Code)
	assert.Equal(t, 0, rs.calls)
	api.AssertNotCalled(t, "CreateChannel", mock.Anything)
}

// ---- name rules ----

func TestRoomEdgeNameBoundaries(t *testing.T) {
	for _, tc := range []struct {
		name string
		ok   bool
		want string
	}{
		{"a", true, "a"},
		{strings.Repeat("a", 64), true, strings.Repeat("a", 64)},
		{strings.Repeat("a", 65), false, ""},
		{strings.Repeat("é", 64), true, strings.Repeat("é", 64)}, // 128 bytes, 64 runes
		{strings.Repeat("é", 65), false, ""},
		{strings.Repeat("😀", 64), true, strings.Repeat("😀", 64)},
		{strings.Repeat("😀", 65), false, ""},
		{"  " + strings.Repeat("a", 64) + "  ", true, strings.Repeat("a", 64)}, // trim before count
		{"\u00a0x\u3000", true, "x"},                                           // unicode spaces trimmed
		{"", false, ""},
		{" \t\r\n", false, ""},
		{"a\x00b", false, ""},
		{"\x00", false, ""},
		{"a b", true, "a b"},
	} {
		p, rs, api, events := reSetup(t, true)
		var ch **model.Channel
		if tc.ok {
			ch = reChannelOK(api)
		}
		code := projReq(p, "POST", reTeamPath, reMe, reBody(tc.name)).Code
		if tc.ok {
			assert.Equal(t, 201, code, "%q", tc.name)
			require.NotNil(t, *ch)
			assert.Equal(t, tc.want, (*ch).DisplayName)
			assert.Len(t, *events, 1)
		} else {
			assert.Equal(t, 400, code, "%q", tc.name)
			assert.Equal(t, 0, rs.calls)
			assert.Empty(t, *events)
			api.AssertNotCalled(t, "CreateChannel", mock.Anything)
		}
	}
}

func TestRoomEdgeInvalidUTF8Name(t *testing.T) {
	// json.Marshal would replace the bad byte; send the raw bytes instead.
	// encoding/json turns them into U+FFFD, so the checked name is valid UTF-8.
	for _, raw := range []string{"\xff", "a\xc3", "\xed\xa0\x80"} {
		require.False(t, utf8.ValidString(raw))
		p, rs, api, _ := reSetup(t, true)
		ch := reChannelOK(api)
		code := projReq(p, "POST", reTeamPath, reMe, `{"name":"`+raw+`","x":0,"y":0,"w":1,"h":1}`).Code
		assert.Equal(t, 201, code, "%q", raw)
		require.NotNil(t, *ch)
		assert.True(t, utf8.ValidString((*ch).DisplayName), "channel display name is valid UTF-8")
		assert.Equal(t, 1, rs.writes)
	}
	p, _, api, _ := reSetup(t, true)
	ch := reChannelOK(api)
	assert.Equal(t, 201, projReq(p, "POST", reTeamPath, reMe, `{"name":"\ud800","x":0,"y":0,"w":1,"h":1}`).Code)
	assert.Equal(t, "\ufffd", (*ch).DisplayName, "lone surrogate escape arrives as U+FFFD")
	p, rs, api, _ := reSetup(t, true)
	assert.Equal(t, 400, projReq(p, "POST", reTeamPath, reMe, `{"name":"x\u0000","x":0,"y":0,"w":1,"h":1}`).Code, "escaped NUL")
	assert.Equal(t, 0, rs.calls)
	api.AssertNotCalled(t, "CreateChannel", mock.Anything)
}

// Geometry is the store's job: odd numbers pass the handler unchanged.
func TestRoomEdgeGeometryPassedThrough(t *testing.T) {
	p, rs, api, _ := reSetup(t, true)
	reChannelOK(api)
	require.Equal(t, 201, projReq(p, "POST", reTeamPath, reMe, `{"name":"x","x":-1,"y":99,"w":0,"h":7}`).Code)
	assert.Equal(t, []int{-1, 99, 0, 7}, []int{rs.created.X, rs.created.Y, rs.created.W, rs.created.H})
	p, rs, _, _ = reSetup(t, true)
	require.Equal(t, 200, projReq(p, "PATCH", reByID(reRoom), reMe, `{"x":-3}`).Code)
	assert.Equal(t, []int{-3, 0, 0, 0}, rs.moved, "missing fields are zero")
}

// ---- rollback and events ----

func TestRoomEdgeCreateRollbackEveryStoreError(t *testing.T) {
	for _, tc := range []struct {
		err  error
		code int
	}{
		{store.ErrConflict, 409}, {store.ErrInvalid, 400}, {store.ErrNotFound, 404}, {store.ErrRetry, 409},
		{errors.New("pq: SELECT secret"), 500},
	} {
		p, rs, api, events := reSetup(t, true)
		reChannelOK(api)
		api.On("DeleteChannel", reChan).Return(nil).Once()
		rs.createErr = tc.err
		rec := projReq(p, "POST", reTeamPath, reMe, reBody("Lounge"))
		assert.Equal(t, tc.code, rec.Code, "%v", tc.err)
		assert.NotContains(t, rec.Body.String(), "secret")
		assert.Empty(t, *events, "no event on failure: %v", tc.err)
		api.AssertNumberOfCalls(t, "DeleteChannel", 1)
		api.AssertCalled(t, "DeleteChannel", reChan)
	}
}

// Actual behaviour: a failed rollback is logged and the store error is still returned.
func TestRoomEdgeRollbackFailureStillReturnsStoreError(t *testing.T) {
	p, rs, api, events := reSetup(t, true)
	reChannelOK(api)
	api.On("DeleteChannel", reChan).Return(model.NewAppError("DeleteChannel", "boom", nil, "secret", 500)).Once()
	rs.createErr = store.ErrConflict
	rec := projReq(p, "POST", reTeamPath, reMe, reBody("Lounge"))
	assert.Equal(t, 409, rec.Code)
	assert.NotContains(t, rec.Body.String(), "secret")
	assert.Empty(t, *events)
	api.AssertNumberOfCalls(t, "DeleteChannel", 1)
	api.AssertCalled(t, "LogError", "workbench: delete orphan room channel failed", "channel_id", reChan, "error", mock.Anything)
}

func TestRoomEdgeChannelCreateNilNilIs500(t *testing.T) {
	p, rs, api, events := reSetup(t, true)
	api.On("CreateChannel", mock.Anything).Return(nil, nil).Once()
	assert.Equal(t, 500, projReq(p, "POST", reTeamPath, reMe, reBody("x")).Code)
	assert.Equal(t, 0, rs.calls)
	assert.Empty(t, *events)
	api.AssertNotCalled(t, "DeleteChannel", mock.Anything)
}

func TestRoomEdgeNoEventOnFailedMoveOrDelete(t *testing.T) {
	for _, err := range []error{store.ErrConflict, store.ErrInvalid, store.ErrNotFound, store.ErrRetry, errors.New("boom")} {
		p, rs, api, events := reSetup(t, true)
		rs.moveErr, rs.delErr = err, err
		assert.NotEqual(t, 200, projReq(p, "PATCH", reByID(reRoom), reMe, reMove).Code)
		assert.NotEqual(t, 204, projReq(p, "DELETE", reByID(reRoom), reMe, "").Code)
		assert.Empty(t, *events, "%v", err)
		api.AssertNotCalled(t, "GetChannel", mock.Anything)
	}
	p, rs, _, _ := reSetup(t, true)
	rs.listErr = store.ErrRetry
	assert.Equal(t, 409, projReq(p, "GET", reTeamPath, reMe, "").Code)
}

func TestRoomEdgeOneEventPerWrite(t *testing.T) {
	p, _, api, events := reSetup(t, true)
	api.On("CreateChannel", mock.Anything).Return(&model.Channel{Id: reChan}, nil).Times(2)
	for i := 0; i < 2; i++ {
		require.Equal(t, 201, projReq(p, "POST", reTeamPath, reMe, reBody("x")).Code)
	}
	require.Equal(t, 200, projReq(p, "PATCH", reByID(reRoom), reMe, reMove).Code)
	require.Equal(t, 204, projReq(p, "DELETE", reByID(reRoom), reMe, "").Code)
	projReq(p, "GET", reTeamPath, reMe, "")
	assert.Len(t, *events, 4)
	for _, e := range *events {
		assert.Equal(t, map[string]any{"team_id": teamID}, e)
	}
}
