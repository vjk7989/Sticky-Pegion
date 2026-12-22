package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

var (
	dcRelID     = model.NewId()
	dcSubmitter = model.NewId()
	dcApprover  = model.NewId()
)

type fakeDocControl struct {
	status   string
	getErr   error
	readers  []store.DocSignoff
	submit   *store.DocReleaseInput
	signed   []string
	expected string
}

func (f *fakeDocControl) release() *store.DocRelease {
	return &store.DocRelease{ID: dcRelID, DocID: docIDc, TeamID: teamID, Status: f.status, SubmittedBy: dcSubmitter}
}

func (f *fakeDocControl) SubmitDocRelease(_ context.Context, in store.DocReleaseInput) (*store.DocRelease, error) {
	f.submit = &in
	return f.release(), nil
}

func (f *fakeDocControl) ListDocReleases(context.Context, string, string) ([]*store.DocRelease, error) {
	return []*store.DocRelease{}, nil
}

func (f *fakeDocControl) GetDocRelease(context.Context, string, string) (*store.DocReleaseDetail, error) {
	if f.getErr != nil {
		return nil, f.getErr
	}
	return &store.DocReleaseDetail{Release: f.release(), Content: json.RawMessage(`{"type":"doc"}`),
		Signoffs: []store.DocSignoff{{UserID: dcApprover, Role: "approver", State: "pending"}}}, nil
}

func (f *fakeDocControl) ListDocReaders(context.Context, string) ([]store.DocSignoff, error) {
	return f.readers, nil
}

func (f *fakeDocControl) SignDocRelease(_ context.Context, id, userID, decision, note string) (*store.DocRelease, error) {
	f.signed = []string{id, userID, decision, note}
	return f.release(), nil
}

func (f *fakeDocControl) CloseDocRelease(_ context.Context, _, _, expected string) (*store.DocRelease, error) {
	f.expected = expected
	return f.release(), nil
}

func dcPlugin(t *testing.T, admin bool) (*Plugin, *fakeDocControl, *plugintest.API) {
	t.Helper()
	p, api := apiPlugin(t)
	dc := &fakeDocControl{status: "review"}
	p.docControl, p.docs, p.store = dc, &fakeDocs{}, &fakeStore{}
	for _, u := range []string{toMe, dcSubmitter, dcApprover} {
		api.On("HasPermissionToTeam", u, teamID, model.PermissionViewTeam).Return(true).Maybe()
	}
	api.On("HasPermissionToTeam", tmGone, teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", mock.Anything, teamID, model.PermissionManageTeam).Return(admin).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, dc, api
}

func dcUser(id string) *model.User { return &model.User{Id: id, Username: "n" + id} }

// dcLookup answers GetUsersByIds with the known users among the requested ids.
func dcLookup(api *plugintest.API, known ...*model.User) {
	api.On("GetUsersByIds", mock.Anything).Return(func(ids []string) []*model.User {
		return slices.DeleteFunc(slices.Clone(known), func(u *model.User) bool { return !slices.Contains(ids, u.Id) })
	}, nil).Maybe()
}

const (
	dcDocPath = "/api/v1/docs/" + docIDc + "/releases"
	dcBase    = "/api/v1/doc-releases/"
)

func dcRoutes() []qaRoute {
	return []qaRoute{
		{http.MethodGet, dcDocPath, "", 200},
		{http.MethodPost, dcDocPath, `{"version":3,"approver_ids":["` + dcApprover + `"]}`, 201},
		{http.MethodGet, dcBase + dcRelID, "", 200},
		{http.MethodGet, dcBase + dcRelID + "/readers", "", 200},
		{http.MethodPost, dcBase + dcRelID + "/sign", `{"decision":"approve"}`, 200},
		{http.MethodPost, dcBase + dcRelID + "/close", "", 200},
	}
}

func TestDocControlAPIRoutes(t *testing.T) {
	for _, c := range dcRoutes() {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			p, _, api := dcPlugin(t, true)
			// No GetUsersInTeam mock: list and detail must never call it.
			dcLookup(api, dcUser(dcApprover), dcUser(dcSubmitter))
			w := projReq(p, c.method, c.path, toMe, c.body)
			assert.Equal(t, c.want, w.Code, w.Body.String())

			assert.Equal(t, 401, projReq(p, c.method, c.path, "", c.body).Code)
			assert.Equal(t, 403, projReq(p, c.method, c.path, tmGone, c.body).Code)

			p.docControl = nil
			assert.Equal(t, 503, projReq(p, c.method, c.path, toMe, c.body).Code)
		})
	}
}

func TestDocControlAPIMissing(t *testing.T) {
	p, dc, _ := dcPlugin(t, true)
	dc.getErr = store.ErrNotFound
	p.docs = &fakeDocs{getErr: store.ErrNotFound}
	for _, c := range dcRoutes() {
		assert.Equal(t, 404, projReq(p, c.method, c.path, toMe, c.body).Code, c.method+" "+c.path)
		bad := strings.NewReplacer(dcRelID, "bad", docIDc, "bad").Replace(c.path)
		assert.Equal(t, 400, projReq(p, c.method, bad, toMe, c.body).Code, c.method+" "+bad)
	}
}

func TestDocControlAPIBodies(t *testing.T) {
	p, dc, _ := dcPlugin(t, true)
	for path, body := range map[string]string{
		dcDocPath:                  `{"version":3,"approver_ids":["` + dcApprover + `"],"reader_ids":[]}`,
		dcBase + dcRelID + "/sign": `{"decision":"approve","user_id":"` + dcApprover + `"}`,
	} {
		assert.Equal(t, 400, projReq(p, http.MethodPost, path, toMe, body).Code, path)
		big := `{"change_note":"` + strings.Repeat("a", maxDocControlBodyBytes) + `"}`
		assert.Equal(t, 413, projReq(p, http.MethodPost, path, toMe, big).Code, path)
	}
	assert.Nil(t, dc.submit)
	assert.Nil(t, dc.signed)

	w := projReq(p, http.MethodPost, dcBase+dcRelID+"/sign", toMe, `{"decision":"reject","note":"no"}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, []string{dcRelID, toMe, "reject", "no"}, dc.signed)
}

func TestDocControlAPIApprovers(t *testing.T) {
	many := make([]string, maxDocApprovers+1)
	for i := range many {
		many[i] = model.NewId()
	}
	submit := func(p *Plugin, ids []string) int {
		body, err := json.Marshal(map[string]any{"version": 3, "change_note": "c", "approver_ids": ids})
		require.NoError(t, err)
		return projReq(p, http.MethodPost, dcDocPath, toMe, string(body)).Code
	}

	// No GetUsersByIds mock: these are refused before any lookup.
	p, dc, _ := dcPlugin(t, false)
	for _, ids := range [][]string{nil, {}, many, {"bad"}} {
		assert.Equal(t, 400, submit(p, ids), "%v", ids)
	}
	assert.Nil(t, dc.submit)

	outsider := model.NewId()
	for name, found := range map[string]*model.User{
		"unknown": {Id: model.NewId()},
		"gone":    {Id: outsider, DeleteAt: 1},
		"bot":     {Id: outsider, IsBot: true},
		"outside": {Id: outsider},
	} {
		p, dc, api := dcPlugin(t, false)
		api.On("HasPermissionToTeam", outsider, teamID, model.PermissionViewTeam).Return(false).Maybe()
		dcLookup(api, found)
		assert.Equal(t, 400, submit(p, []string{outsider}), name)
		assert.Nil(t, dc.submit, name)
	}

	p, dc, api := dcPlugin(t, false)
	dcLookup(api, dcUser(dcApprover))
	assert.Equal(t, 201, submit(p, []string{dcApprover, dcApprover}))
	assert.Equal(t, &store.DocReleaseInput{DocID: docIDc, UserID: toMe, Version: 3, ChangeNote: "c", ApproverIDs: []string{dcApprover}}, dc.submit)
}

func TestDocControlAPIClose(t *testing.T) {
	for _, c := range []struct {
		status, user string
		admin        bool
		want         int
	}{
		{"review", dcSubmitter, false, 200},
		{"review", toMe, true, 200},
		{"review", dcApprover, false, 403},
		{"effective", dcSubmitter, false, 403},
		{"effective", toMe, true, 200},
		{"superseded", toMe, true, 409},
		{"rejected", dcSubmitter, false, 409},
		{"withdrawn", toMe, true, 409},
		{"retired", toMe, true, 409},
	} {
		p, dc, _ := dcPlugin(t, c.admin)
		dc.status = c.status
		w := projReq(p, http.MethodPost, dcBase+dcRelID+"/close", c.user, "")
		assert.Equal(t, c.want, w.Code, "%+v", c)
		if c.want == 200 {
			assert.Equal(t, c.status, dc.expected)
		} else {
			assert.Empty(t, dc.expected)
		}
	}
}

func TestDocControlAPIDetail(t *testing.T) {
	p, _, api := dcPlugin(t, false)
	dcLookup(api, dcUser(dcSubmitter), dcUser(dcApprover))
	w := projReq(p, http.MethodGet, dcBase+dcRelID, toMe, "")
	require.Equal(t, 200, w.Code, w.Body.String())
	var out struct {
		Release   store.DocRelease   `json:"release"`
		Content   json.RawMessage    `json:"content"`
		Signoffs  []store.DocSignoff `json:"signoffs"`
		Usernames map[string]string  `json:"usernames"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
	assert.Equal(t, dcRelID, out.Release.ID)
	assert.JSONEq(t, `{"type":"doc"}`, string(out.Content))
	assert.Len(t, out.Signoffs, 1)
	assert.Equal(t, map[string]string{dcSubmitter: "n" + dcSubmitter, dcApprover: "n" + dcApprover}, out.Usernames)

	w = projReq(p, http.MethodGet, dcDocPath, toMe, "")
	assert.JSONEq(t, `{"releases":[],"can_admin":false}`, w.Body.String())
}

type dcReaders struct {
	Total     int                `json:"total"`
	Missing   []string           `json:"missing"`
	Confirmed []store.DocSignoff `json:"confirmed"`
	Usernames map[string]string  `json:"usernames"`
}

func TestDocControlAPIReaders(t *testing.T) {
	left := model.NewId()
	first := make([]*model.User, teamMemberPageSize)
	for i := range first {
		first[i] = dcUser(fmt.Sprintf("member%020d", i))
	}
	first[1].IsBot, first[2].DeleteAt = true, 1
	bot, gone, reader := first[1].Id, first[2].Id, first[0].Id
	late := dcUser(model.NewId())
	// A rename between pages repeats a member.
	second := []*model.User{dcUser(first[3].Id), late}

	p, dc, api := dcPlugin(t, false)
	dc.status = "effective"
	dc.readers = []store.DocSignoff{{UserID: reader, Role: "reader", State: "read"}, {UserID: left, Role: "reader", State: "read"}}
	api.On("GetUsersInTeam", teamID, 0, teamMemberPageSize).Return(slices.Clone(first), nil).Once()
	api.On("GetUsersInTeam", teamID, 1, teamMemberPageSize).Return(second, nil).Once()
	dcLookup(api, dcUser(left))
	w := projReq(p, http.MethodGet, dcBase+dcRelID+"/readers", toMe, "")
	require.Equal(t, 200, w.Code, w.Body.String())
	var out dcReaders
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
	// 198 people on page one, plus the late joiner.
	assert.Equal(t, teamMemberPageSize-1, out.Total)
	assert.Len(t, out.Missing, teamMemberPageSize-2)
	assert.Contains(t, out.Missing, late.Id)
	for _, id := range []string{bot, gone, reader, left} {
		assert.NotContains(t, out.Missing, id)
	}
	assert.Equal(t, dc.readers, out.Confirmed)
	assert.Equal(t, "n"+left, out.Usernames[left])
	assert.Equal(t, "n"+reader, out.Usernames[reader])
	assert.Len(t, out.Usernames, teamMemberPageSize)
}

func TestDocControlAPIReadersNotEffective(t *testing.T) {
	p, _, _ := dcPlugin(t, false)
	w := projReq(p, http.MethodGet, dcBase+dcRelID+"/readers", toMe, "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, `{"total":0,"missing":[],"confirmed":null,"usernames":{}}`, w.Body.String())
}

func TestDocControlAPIReadersLookupError(t *testing.T) {
	appErr := model.NewAppError("x", "y", nil, "secret", http.StatusInternalServerError)
	p, dc, api := dcPlugin(t, false)
	dc.status = "effective"
	api.On("GetUsersInTeam", teamID, 0, teamMemberPageSize).Return(nil, appErr).Once()
	w := projReq(p, http.MethodGet, dcBase+dcRelID+"/readers", toMe, "")
	assert.Equal(t, 500, w.Code)
	assert.NotContains(t, w.Body.String(), "secret")
}
