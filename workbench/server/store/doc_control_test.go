package store

import (
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/require"
)

func TestDocControlSubmitFreezesCopy(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	approver := model.NewId()
	in := DocReleaseInput{DocID: d.ID, UserID: e.user, Version: d.Version, ChangeNote: " first ", ApproverIDs: []string{approver, approver}}

	r, err := e.s.SubmitDocRelease(e.ctx, in)
	require.NoError(t, err)
	require.Equal(t, "review", r.Status)
	require.Equal(t, e.team, r.TeamID)
	require.Equal(t, "first", r.ChangeNote)
	require.Equal(t, 1, r.Approvers)
	require.Zero(t, r.Number)
	require.Zero(t, r.Confirmed)
	require.Empty(t, r.MyAction)

	_, err = e.s.SubmitDocRelease(e.ctx, in)
	require.ErrorIs(t, err, ErrConflict)

	title, body := "Changed", pm("changed")
	_, _, err = e.patch(t, d, e.user, DocPatch{Title: &title, Content: &body, BaseVersion: &d.Version})
	require.NoError(t, err)

	got, err := e.s.GetDocRelease(e.ctx, r.ID, approver)
	require.NoError(t, err)
	require.Equal(t, "Policy", got.Release.Title)
	require.JSONEq(t, string(d.Content), string(got.Content))
	require.Equal(t, "approve", got.Release.MyAction)
	require.Equal(t, []DocSignoff{{UserID: approver, Role: "approver", State: "pending"}}, got.Signoffs)

	readers, err := e.s.ListDocReaders(e.ctx, r.ID)
	require.NoError(t, err)
	require.NotNil(t, readers)
	require.Empty(t, readers)

	_, err = e.s.db.ExecContext(e.ctx, `INSERT INTO wb_doc_signoffs (release_id, user_id, role, state) VALUES ($1,$2,'reader','pending')`, r.ID, model.NewId())
	require.Error(t, err)
}

func TestDocControlSubmitRefused(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	ok := DocReleaseInput{DocID: d.ID, UserID: e.user, Version: d.Version, ApproverIDs: []string{model.NewId()}}

	stale := ok
	stale.Version++
	_, err := e.s.SubmitDocRelease(e.ctx, stale)
	require.ErrorIs(t, err, ErrConflict)

	many := make([]string, 21)
	for i := range many {
		many[i] = model.NewId()
	}
	for _, ids := range [][]string{nil, many, {e.user}, {"bad"}} {
		in := ok
		in.ApproverIDs = ids
		_, err = e.s.SubmitDocRelease(e.ctx, in)
		require.ErrorIs(t, err, ErrInvalid)
	}

	list, err := e.s.ListDocReleases(e.ctx, d.ID, e.user)
	require.NoError(t, err)
	require.NotNil(t, list)
	require.Empty(t, list)

	_, err = e.s.ListDocReleases(e.ctx, model.NewId(), e.user)
	require.ErrorIs(t, err, ErrNotFound)
}

func TestDocControlListAndReadAction(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	in := DocReleaseInput{DocID: d.ID, UserID: e.user, Version: d.Version, ApproverIDs: []string{model.NewId()}}
	first, err := e.s.SubmitDocRelease(e.ctx, in)
	require.NoError(t, err)
	_, err = e.s.db.ExecContext(e.ctx, `UPDATE wb_doc_releases SET status = 'effective', number = 1 WHERE id = $1`, first.ID)
	require.NoError(t, err)
	second, err := e.s.SubmitDocRelease(e.ctx, in)
	require.NoError(t, err)
	_, err = e.s.db.ExecContext(e.ctx, `UPDATE wb_doc_releases SET status = 'rejected' WHERE id = $1`, second.ID)
	require.NoError(t, err)

	reader := model.NewId()
	list, err := e.s.ListDocReleases(e.ctx, d.ID, reader)
	require.NoError(t, err)
	require.Len(t, list, 2)
	require.Equal(t, first.ID, list[0].ID)
	require.Equal(t, "read", list[0].MyAction)
	require.Empty(t, list[1].MyAction)

	_, err = e.s.db.ExecContext(e.ctx, `INSERT INTO wb_doc_signoffs (release_id, user_id, role, state, signed_at) VALUES ($1,$2,'reader','read',5)`, first.ID, reader)
	require.NoError(t, err)
	got, err := e.s.GetDocRelease(e.ctx, first.ID, reader)
	require.NoError(t, err)
	require.Empty(t, got.Release.MyAction)
	require.Equal(t, 1, got.Release.Confirmed)
	require.Len(t, got.Signoffs, 1)
	readers, err := e.s.ListDocReaders(e.ctx, first.ID)
	require.NoError(t, err)
	require.Equal(t, []DocSignoff{{UserID: reader, Role: "reader", State: "read", SignedAt: 5}}, readers)
}
