package store

import (
	"sync"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/require"
)

func dcsSubmit(t *testing.T, e *docEnv, d *Doc, approvers ...string) *DocRelease {
	t.Helper()
	r, err := e.s.SubmitDocRelease(e.ctx, DocReleaseInput{DocID: d.ID, UserID: e.user, Version: d.Version, ApproverIDs: approvers})
	require.NoError(t, err)
	return r
}

// dcsRace runs both calls at once and returns their errors.
func dcsRace(a, b func() error) []error {
	errs := make([]error, 2)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i, f := range []func() error{a, b} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			errs[i] = f()
		}()
	}
	close(start)
	wg.Wait()
	return errs
}

func TestDocControlSignFlow(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	a, b := model.NewId(), model.NewId()
	sign := func(r *DocRelease, user, decision, note string) (*DocRelease, error) {
		return e.s.SignDocRelease(e.ctx, r.ID, user, decision, note)
	}
	status := func(r *DocRelease) string {
		got, err := e.s.GetDocRelease(e.ctx, r.ID, a)
		require.NoError(t, err)
		return got.Release.Status
	}

	first := dcsSubmit(t, e, d, a, b)
	_, err := sign(first, a, "read", "")
	require.ErrorIs(t, err, ErrConflict)
	_, err = sign(first, a, "nope", "")
	require.ErrorIs(t, err, ErrInvalid)
	_, err = sign(first, a, "reject", "  ")
	require.ErrorIs(t, err, ErrInvalid)
	_, err = sign(first, model.NewId(), "approve", "")
	require.ErrorIs(t, err, ErrNotFound)

	got, err := sign(first, a, "approve", "")
	require.NoError(t, err)
	require.Equal(t, "review", got.Status)
	_, err = sign(first, a, "approve", "")
	require.ErrorIs(t, err, ErrConflict)
	got, err = sign(first, b, "approve", "")
	require.NoError(t, err)
	require.Equal(t, "effective", got.Status)
	require.Equal(t, 1, got.Number)
	require.NotZero(t, got.EffectiveAt)

	for _, u := range []string{e.user, a} {
		got, err = sign(first, u, "read", "")
		require.NoError(t, err)
	}
	require.Equal(t, 2, got.Confirmed)
	_, err = sign(first, a, "read", "")
	require.ErrorIs(t, err, ErrConflict)

	rejected := dcsSubmit(t, e, d, a)
	got, err = sign(rejected, a, "reject", "wrong")
	require.NoError(t, err)
	require.Equal(t, "rejected", got.Status)
	require.Equal(t, a, got.ClosedBy)
	require.NotZero(t, got.ClosedAt)
	require.Zero(t, got.Number)
	require.Equal(t, "effective", status(first))

	second := dcsSubmit(t, e, d, a)
	got, err = sign(second, a, "approve", "")
	require.NoError(t, err)
	require.Equal(t, 2, got.Number)
	require.Zero(t, got.Confirmed)
	require.Equal(t, "superseded", status(first))
	_, err = sign(first, b, "read", "")
	require.ErrorIs(t, err, ErrConflict)
	readers, err := e.s.ListDocReaders(e.ctx, first.ID)
	require.NoError(t, err)
	require.Len(t, readers, 2)
}

func TestDocControlSignConcurrent(t *testing.T) {
	e := newDocEnv(t)
	for range 5 {
		d := e.doc(t, "Policy", "")
		a, b, reader := model.NewId(), model.NewId(), model.NewId()
		r := dcsSubmit(t, e, d, a, b)
		sign := func(user, decision string) func() error {
			return func() error {
				_, err := e.s.SignDocRelease(e.ctx, r.ID, user, decision, "")
				return err
			}
		}

		for _, err := range dcsRace(sign(a, "approve"), sign(b, "approve")) {
			require.NoError(t, err)
		}
		list, err := e.s.ListDocReleases(e.ctx, d.ID, reader)
		require.NoError(t, err)
		require.Len(t, list, 1)
		require.Equal(t, "effective", list[0].Status)
		require.Equal(t, 1, list[0].Number)

		errs := dcsRace(sign(reader, "read"), sign(reader, "read"))
		if errs[0] != nil {
			errs[0], errs[1] = errs[1], errs[0]
		}
		require.NoError(t, errs[0])
		require.ErrorIs(t, errs[1], ErrConflict)
		readers, err := e.s.ListDocReaders(e.ctx, r.ID)
		require.NoError(t, err)
		require.Len(t, readers, 1)
	}
}

func TestDocControlCloseStatuses(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	a := model.NewId()
	r := dcsSubmit(t, e, d, a)

	_, err := e.s.CloseDocRelease(e.ctx, r.ID, e.user, "effective")
	require.ErrorIs(t, err, ErrConflict)
	got, err := e.s.CloseDocRelease(e.ctx, r.ID, e.user, "review")
	require.NoError(t, err)
	require.Equal(t, "withdrawn", got.Status)
	require.Equal(t, e.user, got.ClosedBy)
	require.NotZero(t, got.ClosedAt)
	_, err = e.s.CloseDocRelease(e.ctx, r.ID, e.user, "withdrawn")
	require.ErrorIs(t, err, ErrConflict)
	_, err = e.s.SignDocRelease(e.ctx, r.ID, a, "approve", "")
	require.ErrorIs(t, err, ErrConflict)

	r = dcsSubmit(t, e, d, a)
	_, err = e.s.SignDocRelease(e.ctx, r.ID, a, "approve", "")
	require.NoError(t, err)
	got, err = e.s.CloseDocRelease(e.ctx, r.ID, a, "effective")
	require.NoError(t, err)
	require.Equal(t, "retired", got.Status)
	_, err = e.s.SignDocRelease(e.ctx, r.ID, a, "read", "")
	require.ErrorIs(t, err, ErrConflict)

	_, err = e.s.CloseDocRelease(e.ctx, model.NewId(), a, "review")
	require.ErrorIs(t, err, ErrNotFound)
}

func TestDocControlDeleteGuard(t *testing.T) {
	e := newDocEnv(t)
	parent := e.doc(t, "Parent", "")
	child := e.doc(t, "Child", parent.ID)
	a := model.NewId()
	r := dcsSubmit(t, e, child, a)
	refused := func() {
		for _, id := range []string{child.ID, parent.ID} {
			_, err := e.s.DeleteDoc(e.ctx, id)
			require.ErrorIs(t, err, ErrConflict)
		}
		for _, id := range []string{child.ID, parent.ID} {
			_, err := e.s.GetDoc(e.ctx, id)
			require.NoError(t, err)
		}
	}

	refused()
	_, err := e.s.SignDocRelease(e.ctx, r.ID, a, "approve", "")
	require.NoError(t, err)
	refused()
	_, err = e.s.CloseDocRelease(e.ctx, r.ID, a, "effective")
	require.NoError(t, err)
	ids, err := e.s.DeleteDoc(e.ctx, parent.ID)
	require.NoError(t, err)
	require.Len(t, ids, 2)
}
