package main

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const blockerID = "blockerblockerblockerbloc1"

var ibList = "/api/v1/issues/" + issueID + "/blocks"

type fakeIssueBlocks struct {
	added  bool
	writes int
	err    error
}

func (f *fakeIssueBlocks) ListIssueBlocks(context.Context, string) (*store.IssueBlocks, error) {
	return &store.IssueBlocks{BlockedBy: []*store.LinkedIssue{}, Blocking: []*store.LinkedIssue{}}, nil
}
func (f *fakeIssueBlocks) AddIssueBlock(context.Context, string, string, string) (bool, error) {
	f.writes++
	return f.added, f.err
}
func (f *fakeIssueBlocks) RemoveIssueBlock(context.Context, string, string) error {
	f.writes++
	return f.err
}

func ibPlugin(t *testing.T, isMember bool) (*Plugin, *fakeIssueBlocks, icAPI) {
	p, _, api := issuePlugin(t, isMember)
	fb := &fakeIssueBlocks{added: true}
	p.issueBlocks = fb
	return p, fb, api
}

// ibEvents expects one event for each end of the link.
func ibEvents(api icAPI) {
	icEvent(api)
	api.On("PublishWebSocketEvent", "issue_detail_changed", map[string]any{"issue_id": blockerID},
		mock.MatchedBy(func(b *model.WebsocketBroadcast) bool { return b.TeamId == teamID })).Return().Once()
}

func TestIssueBlocksListAndAdd(t *testing.T) {
	const empty = `{"blocked_by":[],"blocking":[]}`
	body := `{"blocked_by_id":"` + blockerID + `"}`

	p, fb, api := ibPlugin(t, true)
	w := projReq(p, "GET", ibList, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, empty, w.Body.String())

	ibEvents(api)
	w = projReq(p, "POST", ibList, "u1", body)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.JSONEq(t, empty, w.Body.String())

	// an existing link succeeds and sends nothing
	p, fb, api = ibPlugin(t, true)
	fb.added = false
	w = projReq(p, "POST", ibList, "u1", body)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.JSONEq(t, empty, w.Body.String())
	api.AssertNotCalled(t, "PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything)
}

func TestIssueBlocksRemove(t *testing.T) {
	p, _, api := ibPlugin(t, true)
	ibEvents(api)
	assert.Equal(t, 204, projReq(p, "DELETE", ibList+"/"+blockerID, "u1", "").Code)

	p, fb, api := ibPlugin(t, true)
	fb.err = store.ErrNotFound
	assert.Equal(t, 404, projReq(p, "DELETE", ibList+"/"+blockerID, "u1", "").Code)
	api.AssertNotCalled(t, "PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything)
}

func TestIssueBlocksRefusals(t *testing.T) {
	for _, r := range []struct{ method, path string }{{"GET", ibList}, {"POST", ibList}, {"DELETE", ibList + "/" + blockerID}} {
		p, fb, _ := ibPlugin(t, false)
		assert.Equal(t, 403, projReq(p, r.method, r.path, "u1", `{}`).Code, r)
		assert.Zero(t, fb.writes, r)

		p.issueBlocks = nil // answers before the membership check
		assert.Equal(t, 503, projReq(p, r.method, r.path, "u1", `{}`).Code, r)
	}
	p, fb, _ := ibPlugin(t, true)
	assert.Equal(t, 400, projReq(p, "POST", ibList, "u1", `{"blocked_by_id":"x","issue_id":"y"}`).Code)
	assert.Equal(t, 400, projReq(p, "DELETE", ibList+"/bad", "u1", "").Code)
	assert.Zero(t, fb.writes)
	for err, code := range map[error]int{store.ErrInvalid: 400, store.ErrConflict: 409, store.ErrRetry: 409} {
		fb.err = err
		assert.Equal(t, code, projReq(p, "POST", ibList, "u1", `{"blocked_by_id":"x"}`).Code, err)
	}
}
