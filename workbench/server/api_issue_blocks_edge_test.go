package main

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	itEdgeLink  = `{"blocked_by_id":"` + blockerID + `"}`
	itEdgeLinks = `{"blocked_by":[{"id":"` + blockerID + `","key":"XYZ-1","title":"` + itEdgeText + `","status_name":"Todo","status_category":"unstarted"}],"blocking":[]}`
)

func TestIssueBlockEdgeShape(t *testing.T) {
	e := itEdgeSetup(t)
	for method, want := range map[string]int{"GET": 200, "POST": 201} {
		w := e.do(method, ibList, itEdgeMember, itEdgeLink)
		require.Equal(t, want, w.Code)
		assert.JSONEq(t, itEdgeLinks, w.Body.String())
	}
}

// Adding a link twice is one link and one pair of events.
func TestIssueBlockEdgeAddTwice(t *testing.T) {
	e := itEdgeSetup(t)
	require.Equal(t, 201, e.do("POST", ibList, itEdgeMember, itEdgeLink).Code)
	assert.Equal(t, []string{issueID, blockerID}, e.changed(t))
	assert.Equal(t, []string{"block " + issueID + " " + blockerID + " " + itEdgeMember, "blocks " + issueID}, e.st.calls)

	e.st.same = true
	w := e.do("POST", ibList, itEdgeMember, itEdgeLink)
	require.Equal(t, 201, w.Code)
	assert.JSONEq(t, itEdgeLinks, w.Body.String())
	assert.Len(t, e.events, 2)
}

// The page shows the server's reason, so the reason has to arrive.
func TestIssueBlockEdgeRefusals(t *testing.T) {
	for _, c := range []struct {
		err  error
		text string
		want int
	}{
		{store.ErrInvalid, "blocked_by would make a loop", 400},
		{store.ErrInvalid, "blocked_by belongs to another team", 400},
		{store.ErrInvalid, "blocked_by does not exist", 400},
		{store.ErrConflict, "an issue has at most 20 blockers", 409},
	} {
		e := itEdgeSetup(t)
		e.st.errs["block"] = fmt.Errorf("%w: %s", c.err, c.text)
		w := e.do("POST", ibList, itEdgeMember, itEdgeLink)
		assert.Equal(t, c.want, w.Code)
		assert.Contains(t, w.Body.String(), c.text)
		assert.Empty(t, e.events)
		assert.NotContains(t, e.st.calls, "blocks "+issueID)
	}
}

// The link is saved, so both ends hear of it even when reading it back fails.
func TestIssueBlockEdgeReadBackFails(t *testing.T) {
	e := itEdgeSetup(t)
	e.st.errs["blocks"] = errors.New(itEdgeSecret)
	w := e.do("POST", ibList, itEdgeMember, itEdgeLink)
	assert.Equal(t, 500, w.Code)
	assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
	assert.Equal(t, []string{issueID, blockerID}, e.changed(t))
}

func TestIssueBlockEdgeRemove(t *testing.T) {
	for _, id := range []string{"bad", strings.Repeat("a", 25), strings.Repeat("a", 27), strings.Repeat("a", 25) + "'"} {
		e := itEdgeSetup(t)
		assert.Equal(t, 400, e.do("DELETE", ibList+"/"+id, itEdgeMember, "").Code, id)
		assert.Empty(t, e.st.calls, id)
		assert.Empty(t, e.events, id)
	}
	e := itEdgeSetup(t)
	e.st.errs["unblock"] = store.ErrNotFound
	assert.Equal(t, 404, e.do("DELETE", ibList+"/"+blockerID, itEdgeMember, "").Code)
	assert.Empty(t, e.events)
}
