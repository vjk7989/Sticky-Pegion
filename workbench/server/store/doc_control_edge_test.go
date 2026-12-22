package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers (dce prefix) ----

var dceStatuses = []string{"review", "effective", "superseded", "rejected", "withdrawn", "retired"}

func dceIDs(n int) []string {
	ids := make([]string, n)
	for i := range ids {
		ids[i] = model.NewId()
	}
	return ids
}

func dceSubmit(e *docEnv, docID string, version int64, note string, approvers ...string) (*DocRelease, error) {
	return e.s.SubmitDocRelease(e.ctx, DocReleaseInput{DocID: docID, UserID: e.user, Version: version, ChangeNote: note, ApproverIDs: approvers})
}

func dceSign(t *testing.T, e *docEnv, id, user, decision string) *DocRelease {
	t.Helper()
	r, err := e.s.SignDocRelease(e.ctx, id, user, decision, "because")
	require.NoError(t, err)
	return r
}

func dceClose(t *testing.T, e *docEnv, id, expected string) *DocRelease {
	t.Helper()
	r, err := e.s.CloseDocRelease(e.ctx, id, e.user, expected)
	require.NoError(t, err)
	return r
}

func dceGet(t *testing.T, e *docEnv, id, viewer string) *DocReleaseDetail {
	t.Helper()
	got, err := e.s.GetDocRelease(e.ctx, id, viewer)
	require.NoError(t, err)
	return got
}

// dceRelease brings a release of d into status through the store API. Approver
// b always signs first; a is still pending in review, rejected and withdrawn.
func dceRelease(t *testing.T, e *docEnv, d *Doc, status, a, b string) *DocRelease {
	t.Helper()
	r := dcsSubmit(t, e, d, a, b)
	if status == "rejected" {
		dceSign(t, e, r.ID, b, "reject")
	} else {
		dceSign(t, e, r.ID, b, "approve")
	}
	switch status {
	case "withdrawn":
		dceClose(t, e, r.ID, "review")
	case "effective", "superseded", "retired":
		dceSign(t, e, r.ID, a, "approve")
	}
	switch status {
	case "superseded":
		next := dcsSubmit(t, e, d, b)
		dceSign(t, e, next.ID, b, "approve")
	case "retired":
		dceClose(t, e, r.ID, "effective")
	}
	r = dceGet(t, e, r.ID, e.user).Release
	require.Equal(t, status, r.Status)
	return r
}

// dceRows dumps every release and sign-off row, to prove that a refused call
// wrote nothing.
func dceRows(t *testing.T, e *docEnv) string {
	t.Helper()
	var releases, signoffs string
	require.NoError(t, e.s.db.QueryRow(`SELECT COALESCE(json_agg(r ORDER BY r.id)::text, '') FROM wb_doc_releases r`).Scan(&releases))
	require.NoError(t, e.s.db.QueryRow(`SELECT COALESCE(json_agg(s ORDER BY s.release_id, s.user_id, s.role)::text, '') FROM wb_doc_signoffs s`).Scan(&signoffs))
	return releases + signoffs
}

func dceExec(t *testing.T, e *docEnv, q string, args ...any) {
	t.Helper()
	_, err := e.s.db.Exec(q, args...)
	require.NoError(t, err)
}

// dceInsert writes a release row directly.
func dceInsert(e *docEnv, docID, status string, number int, createAt int64) (string, error) {
	id := model.NewId()
	_, err := e.s.db.Exec(`INSERT INTO wb_doc_releases (id, doc_id, number, status, title, content, submitted_by, create_at) VALUES ($1,$2,$3,$4,'T','{}',$5,$6)`,
		id, docID, number, status, e.user, createAt)
	return id, err
}

// dceTimeout bounds e's calls, so that a hang fails instead of blocking the run.
func dceTimeout(t *testing.T, e *docEnv) {
	t.Helper()
	ctx, cancel := context.WithTimeout(e.ctx, budget(60*time.Second))
	t.Cleanup(cancel)
	e.ctx = ctx
}

// dceWhileDocLocked holds the row lock of docID in a raw transaction, waits
// until op blocks on it, applies change and commits. It returns op's error.
func dceWhileDocLocked(t *testing.T, e *docEnv, docID string, op func() error, change func(tx *sql.Tx) error) error {
	t.Helper()
	tx, err := e.s.db.BeginTx(e.ctx, nil)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	var pid int
	require.NoError(t, tx.QueryRow(`SELECT pg_backend_pid() FROM wb_docs WHERE id = $1 FOR UPDATE`, docID).Scan(&pid))
	done := make(chan error, 1)
	go func() { done <- op() }()
	dcWaitBlocked(t, e, pid)
	require.NoError(t, change(tx))
	require.NoError(t, tx.Commit())
	select {
	case err = <-done:
		return err
	case <-time.After(budget(15 * time.Second)):
		t.Fatal("store call never returned")
		return nil
	}
}

// dceOneWins asserts that exactly one of two racing calls succeeded and that
// the other failed with one of the allowed errors. It returns the winner.
func dceOneWins(t *testing.T, errs []error, loser ...error) int {
	t.Helper()
	winner := slices.Index(errs, nil)
	require.NotEqual(t, -1, winner, "one call must win: %v", errs)
	lost := errs[1-winner]
	require.Error(t, lost, "both calls succeeded")
	require.True(t, slices.ContainsFunc(loser, func(want error) bool { return errors.Is(lost, want) }), "unclean loser: %v", lost)
	return winner
}

// ---- submit ----

func TestDocControlEdgeApproverBounds(t *testing.T) {
	e := newDocEnv(t)
	twenty := dceIDs(20)
	person := model.NewId()
	for name, tc := range map[string]struct {
		ids  []string
		want int
	}{
		"one":                       {dceIDs(1), 1},
		"twenty":                    {twenty, 20},
		"twenty, each named twice":  {append(slices.Clone(twenty), twenty...), 20},
		"one person named 21 times": {slices.Repeat([]string{person}, 21), 1},
	} {
		t.Run(name, func(t *testing.T) {
			d := e.doc(t, "Policy", "")
			before := slices.Clone(tc.ids)
			r, err := dceSubmit(e, d.ID, d.Version, "", tc.ids...)
			require.NoError(t, err)
			assert.Equal(t, tc.want, r.Approvers)
			assert.Zero(t, r.Approved)
			assert.Equal(t, before, tc.ids, "the caller's slice is not reordered")

			got := dceGet(t, e, r.ID, e.user)
			require.Len(t, got.Signoffs, tc.want)
			assert.True(t, slices.IsSortedFunc(got.Signoffs, func(a, b DocSignoff) int { return strings.Compare(a.UserID, b.UserID) }), "sign-offs are ordered by user id")
			for _, so := range got.Signoffs {
				assert.Contains(t, tc.ids, so.UserID)
				assert.Equal(t, DocSignoff{UserID: so.UserID, Role: "approver", State: "pending"}, so)
			}
		})
	}
}

func TestDocControlEdgeSubmitInvalid(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	good := model.NewId()
	ok := DocReleaseInput{DocID: d.ID, UserID: e.user, Version: d.Version, ApproverIDs: []string{good}}
	for name, change := range map[string]func(in *DocReleaseInput){
		"no approvers":               func(in *DocReleaseInput) { in.ApproverIDs = []string{} },
		"21 approvers":               func(in *DocReleaseInput) { in.ApproverIDs = dceIDs(21) },
		"empty approver id":          func(in *DocReleaseInput) { in.ApproverIDs = []string{good, ""} },
		"punctuation in approver id": func(in *DocReleaseInput) { in.ApproverIDs = []string{good[:25] + "-"} },
		"27 character approver id":   func(in *DocReleaseInput) { in.ApproverIDs = []string{good + "a"} },
		"approver id with NUL":       func(in *DocReleaseInput) { in.ApproverIDs = []string{good[:25] + "\x00"} },
		"submitter among the others": func(in *DocReleaseInput) { in.ApproverIDs = append(dceIDs(3), e.user) },
		"no submitter":               func(in *DocReleaseInput) { in.UserID = "" },
		"note one rune too long":     func(in *DocReleaseInput) { in.ChangeNote = strings.Repeat("x", 501) },
		"note with NUL":              func(in *DocReleaseInput) { in.ChangeNote = "a\x00b" },
		"note that is only a NUL":    func(in *DocReleaseInput) { in.ChangeNote = "\x00" },
		"note with invalid UTF-8":    func(in *DocReleaseInput) { in.ChangeNote = "a\xffb" },
	} {
		t.Run(name, func(t *testing.T) {
			in := ok
			change(&in)
			r, err := e.s.SubmitDocRelease(e.ctx, in)
			require.ErrorIs(t, err, ErrInvalid)
			assert.Nil(t, r)
			assert.Empty(t, dceRows(t, e), "nothing is written")
		})
	}
	_, err := e.s.SubmitDocRelease(e.ctx, ok)
	require.NoError(t, err, "the unchanged input is valid")
}

func TestDocControlEdgeNoteBounds(t *testing.T) {
	e := newDocEnv(t)
	for name, tc := range map[string]struct{ in, want string }{
		"500 ASCII":                 {strings.Repeat("x", 500), strings.Repeat("x", 500)},
		"500 four-byte runes":       {strings.Repeat("\U0001F4C4", 500), strings.Repeat("\U0001F4C4", 500)},
		"500 runes inside padding":  {" \t\n" + strings.Repeat("\u00e9", 500) + "\u00a0 \n", strings.Repeat("\u00e9", 500)},
		"inner whitespace is kept":  {"  a \n b  ", "a \n b"},
		"only whitespace is empty":  {" \t\r\n\u00a0", ""},
		"markup and quotes literal": {`'; DROP TABLE x; -- <b>%s</b>`, `'; DROP TABLE x; -- <b>%s</b>`},
	} {
		t.Run(name, func(t *testing.T) {
			d := e.doc(t, "Policy", "")
			a := model.NewId()
			r, err := dceSubmit(e, d.ID, d.Version, tc.in, a)
			require.NoError(t, err)
			assert.Equal(t, tc.want, r.ChangeNote)

			got, err := e.s.SignDocRelease(e.ctx, r.ID, a, "approve", tc.in)
			require.NoError(t, err)
			assert.Equal(t, "effective", got.Status)
			assert.Equal(t, tc.want, got.ChangeNote, "signing leaves the change note alone")
			signoffs := dceGet(t, e, r.ID, a).Signoffs
			require.Len(t, signoffs, 1)
			assert.Equal(t, tc.want, signoffs[0].Note)
		})
	}

	d := e.doc(t, "Policy", "")
	_, err := dceSubmit(e, d.ID, d.Version, strings.Repeat("\u00e9", 501), model.NewId())
	require.ErrorIs(t, err, ErrInvalid)
}

func TestDocControlEdgeStaleVersion(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	a := model.NewId()
	title := "Policy 2"
	saved, _, err := e.patch(t, d, e.user, DocPatch{Title: &title, BaseVersion: &d.Version})
	require.NoError(t, err)
	require.Equal(t, d.Version+1, saved.Version)

	for _, version := range []int64{d.Version, saved.Version + 1, 0, -1} {
		_, err = dceSubmit(e, d.ID, version, "", a)
		require.ErrorIs(t, err, ErrConflict, "version %d", version)
	}
	assert.Empty(t, dceRows(t, e))
	r, err := dceSubmit(e, d.ID, saved.Version, "", a)
	require.NoError(t, err)
	assert.Equal(t, title, r.Title)
}

func TestDocControlEdgeFrozenText(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	a := model.NewId()
	updated := dcUpdateAt(t, e, d.ID)
	first := dcsSubmit(t, e, d, a)
	assert.Equal(t, d.Version, dcVersion(t, e, d.ID), "submitting does not touch the draft")
	assert.Equal(t, updated, dcUpdateAt(t, e, d.ID))

	frozen := func(id, title string, content json.RawMessage) {
		t.Helper()
		got := dceGet(t, e, id, a)
		assert.Equal(t, title, got.Release.Title)
		assert.JSONEq(t, string(content), string(got.Content))
	}
	edit := func(title, text string) *Doc {
		t.Helper()
		body := pm(text)
		saved, _, err := e.patch(t, d, e.user, DocPatch{Title: &title, Content: &body, BaseVersion: dcI64(dcVersion(t, e, d.ID))})
		require.NoError(t, err, "a controlled doc stays editable")
		return saved
	}

	edited := edit("Edit in review", "one")
	frozen(first.ID, "Policy", d.Content)
	dceSign(t, e, first.ID, a, "approve")
	frozen(first.ID, "Policy", d.Content)
	list, err := e.s.ListDocReleases(e.ctx, d.ID, a)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, "Policy", list[0].Title)

	second := dcsSubmit(t, e, edited, a)
	frozen(second.ID, "Edit in review", edited.Content)
	edit("Edit after submit", "two")
	dceSign(t, e, second.ID, a, "approve")
	frozen(first.ID, "Policy", d.Content)
	frozen(second.ID, "Edit in review", edited.Content)
	dceClose(t, e, second.ID, "effective")
	frozen(second.ID, "Edit in review", edited.Content)
}

// ---- reading ----

func TestDocControlEdgeMyActionPerViewer(t *testing.T) {
	e := newDocEnv(t)
	for _, status := range dceStatuses {
		t.Run(status, func(t *testing.T) {
			d := e.doc(t, "Policy", "")
			a, b, stranger, confirmed := model.NewId(), model.NewId(), model.NewId(), model.NewId()
			r := dceRelease(t, e, d, status, a, b)
			dceExec(t, e, `INSERT INTO wb_doc_signoffs (release_id, user_id, role, state) VALUES ($1,$2,'reader','read')`, r.ID, confirmed)

			want := map[string]string{a: "", b: "", e.user: "", stranger: "", confirmed: ""}
			switch status {
			case "review":
				want[a] = "approve" // b has signed
			case "effective":
				want[a], want[b], want[e.user], want[stranger] = "read", "read", "read", "read"
			}
			for viewer, action := range want {
				assert.Equal(t, action, dceGet(t, e, r.ID, viewer).Release.MyAction)
				list, err := e.s.ListDocReleases(e.ctx, d.ID, viewer)
				require.NoError(t, err)
				i := slices.IndexFunc(list, func(x *DocRelease) bool { return x.ID == r.ID })
				require.NotEqual(t, -1, i)
				assert.Equal(t, action, list[i].MyAction)
			}
		})
	}
}

func TestDocControlEdgeMyActionInWriteResults(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	a, b := model.NewId(), model.NewId()
	r := dcsSubmit(t, e, d, a, b)
	got := dceSign(t, e, r.ID, a, "approve")
	assert.Equal(t, "review", got.Status)
	assert.Equal(t, 1, got.Approved)
	assert.Equal(t, 2, got.Approvers)
	assert.Empty(t, got.MyAction, "I have signed")
	got = dceSign(t, e, r.ID, b, "approve")
	assert.Equal(t, 2, got.Approved)
	assert.Equal(t, "read", got.MyAction, "the last approver still has to confirm reading")
	got = dceSign(t, e, r.ID, b, "read")
	assert.Equal(t, 1, got.Confirmed)
	assert.Empty(t, got.MyAction)
	got = dceClose(t, e, r.ID, "effective")
	assert.Empty(t, got.MyAction)
}

func TestDocControlEdgeListOrderAndLimit(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	other := e.doc(t, "Other", "")
	insert := func(docID, status string, number int, at int64) string {
		t.Helper()
		id, err := dceInsert(e, docID, status, number, at)
		require.NoError(t, err)
		return id
	}
	// The two open releases are older than everything else.
	effective := insert(d.ID, "effective", 1, 1)
	review := insert(d.ID, "review", 0, 2)
	insert(other.ID, "review", 0, 9999)
	closed := []string{"superseded", "rejected", "withdrawn", "retired"}
	var newest, tied []string
	for i := range 97 {
		newest = append(newest, insert(d.ID, closed[i%4], 0, int64(1000+i)))
	}
	slices.Reverse(newest)
	tied = []string{insert(d.ID, "rejected", 0, 500), insert(d.ID, "retired", 0, 500), insert(d.ID, "rejected", 0, 500)}
	slices.Sort(tied)

	list, err := e.s.ListDocReleases(e.ctx, d.ID, e.user)
	require.NoError(t, err)
	got := make([]string, len(list))
	for i, r := range list {
		got[i] = r.ID
	}
	// 102 rows exist: the last two of the tied ones fall off.
	require.Equal(t, append(append([]string{review, effective}, newest...), tied[0]), got)
}

func TestDocControlEdgeJSONShapes(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	asJSON := func(v any, err error) string {
		t.Helper()
		require.NoError(t, err)
		out, err := json.Marshal(v)
		require.NoError(t, err)
		return string(out)
	}
	list, err := e.s.ListDocReleases(e.ctx, d.ID, e.user)
	assert.Equal(t, "[]", asJSON(list, err))
	readers, err := e.s.ListDocReaders(e.ctx, model.NewId())
	assert.Equal(t, "[]", asJSON(readers, err), "an unknown release has no readers")

	id, err := dceInsert(e, d.ID, "review", 0, 7)
	require.NoError(t, err)
	detail, err := e.s.GetDocRelease(e.ctx, id, e.user)
	assert.JSONEq(t, fmt.Sprintf(`{"release":{"id":%q,"doc_id":%q,"team_id":%q,"number":0,"status":"review","title":"T","change_note":"","submitted_by":%q,
		"create_at":7,"effective_at":0,"closed_by":"","closed_at":0,"approvers":0,"approved":0,"confirmed":0,"my_action":""},"content":{},"signoffs":[]}`,
		id, d.ID, e.team, e.user), asJSON(detail, err))
	list, err = e.s.ListDocReleases(e.ctx, d.ID, e.user)
	assert.NotContains(t, asJSON(list, err), "content", "the list has no bodies")
}

func TestDocControlEdgeReaderOrder(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	a := model.NewId()
	r := dcsSubmit(t, e, d, a)
	dceSign(t, e, r.ID, a, "approve")
	ids := dceIDs(4)
	slices.Sort(ids)
	for i, at := range []int64{30, 20, 20, 10} { // ids[1] and ids[2] tie
		dceExec(t, e, `INSERT INTO wb_doc_signoffs (release_id, user_id, role, state, signed_at) VALUES ($1,$2,'reader','read',$3)`, r.ID, ids[i], at)
	}
	readers, err := e.s.ListDocReaders(e.ctx, r.ID)
	require.NoError(t, err)
	got := []string{}
	for _, so := range readers {
		got = append(got, so.UserID)
	}
	assert.Equal(t, []string{ids[3], ids[1], ids[2], ids[0]}, got)
}

// ---- signing and closing ----

func TestDocControlEdgeSignMatrix(t *testing.T) {
	e := newDocEnv(t)
	allowed := map[string]string{"review approve": "effective", "review reject": "rejected", "effective read": "effective"}
	for _, status := range dceStatuses {
		for _, decision := range []string{"approve", "reject", "read"} {
			t.Run(status+" "+decision, func(t *testing.T) {
				d := e.doc(t, "Policy", "")
				a, b := model.NewId(), model.NewId()
				r := dceRelease(t, e, d, status, a, b)
				before := dceRows(t, e)
				start := model.GetMillis()
				got, err := e.s.SignDocRelease(e.ctx, r.ID, a, decision, " why ")
				want, ok := allowed[status+" "+decision]
				if !ok {
					require.ErrorIs(t, err, ErrConflict)
					assert.Nil(t, got)
					assert.Equal(t, before, dceRows(t, e), "a refused decision writes nothing")
					return
				}
				require.NoError(t, err)
				assert.Equal(t, want, got.Status)

				signoffs := dceGet(t, e, r.ID, a).Signoffs
				if decision == "read" {
					signoffs, err = e.s.ListDocReaders(e.ctx, r.ID)
					require.NoError(t, err)
					require.Len(t, signoffs, 1)
				}
				i := slices.IndexFunc(signoffs, func(so DocSignoff) bool { return so.UserID == a })
				require.NotEqual(t, -1, i)
				assert.Equal(t, map[string]string{"approve": "approved", "reject": "rejected", "read": "read"}[decision], signoffs[i].State)
				assert.Equal(t, "why", signoffs[i].Note)
				assert.GreaterOrEqual(t, signoffs[i].SignedAt, start)
				switch decision {
				case "approve":
					assert.GreaterOrEqual(t, got.EffectiveAt, start)
					assert.Empty(t, got.ClosedBy)
					assert.Zero(t, got.ClosedAt)
				case "reject":
					assert.Zero(t, got.EffectiveAt)
					assert.Equal(t, a, got.ClosedBy)
					assert.GreaterOrEqual(t, got.ClosedAt, start)
				}
			})
		}
	}
}

func TestDocControlEdgeSignInvalid(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	a, b := model.NewId(), model.NewId()
	r := dcsSubmit(t, e, d, a, b)
	before := dceRows(t, e)
	for name, tc := range map[string]struct {
		user, decision, note string
		want                 error
	}{
		"empty decision":           {a, "", "", ErrInvalid},
		"decision in other case":   {a, "Approve", "", ErrInvalid},
		"state name as decision":   {a, "approved", "", ErrInvalid},
		"empty user":               {"", "approve", "", ErrInvalid},
		"reject without a note":    {a, "reject", "", ErrInvalid},
		"reject with a blank note": {a, "reject", " \t\u00a0\n", ErrInvalid},
		"note one rune too long":   {a, "approve", strings.Repeat("\u00e9", 501), ErrInvalid},
		"note with NUL":            {a, "approve", "a\x00", ErrInvalid},
		"note with invalid UTF-8":  {a, "reject", "\xc3\x28", ErrInvalid},
		"submitter approves":       {e.user, "approve", "", ErrNotFound},
		"stranger rejects":         {model.NewId(), "reject", "no", ErrNotFound},
	} {
		t.Run(name, func(t *testing.T) {
			got, err := e.s.SignDocRelease(e.ctx, r.ID, tc.user, tc.decision, tc.note)
			require.ErrorIs(t, err, tc.want)
			assert.Nil(t, got)
			assert.Equal(t, before, dceRows(t, e))
		})
	}

	dceSign(t, e, r.ID, a, "approve")
	before = dceRows(t, e)
	_, err := e.s.SignDocRelease(e.ctx, r.ID, a, "reject", "changed my mind")
	require.ErrorIs(t, err, ErrConflict, "a signature cannot be changed")
	assert.Equal(t, before, dceRows(t, e))
	_, err = e.s.CloseDocRelease(e.ctx, r.ID, "", "review")
	require.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, before, dceRows(t, e))
}

func TestDocControlEdgeCloseMatrix(t *testing.T) {
	e := newDocEnv(t)
	for _, status := range dceStatuses {
		t.Run(status, func(t *testing.T) {
			d := e.doc(t, "Policy", "")
			r := dceRelease(t, e, d, status, model.NewId(), model.NewId())
			before := dceRows(t, e)
			want := map[string]string{"review": "withdrawn", "effective": "retired"}[status]
			for _, expected := range append([]string{""}, dceStatuses...) {
				if want != "" && expected == status {
					continue
				}
				got, err := e.s.CloseDocRelease(e.ctx, r.ID, e.user, expected)
				require.ErrorIs(t, err, ErrConflict, "expected %q", expected)
				assert.Nil(t, got)
			}
			assert.Equal(t, before, dceRows(t, e))
			if want == "" {
				return
			}

			closer, start := model.NewId(), model.GetMillis()
			got, err := e.s.CloseDocRelease(e.ctx, r.ID, closer, status)
			require.NoError(t, err)
			assert.Equal(t, want, got.Status)
			assert.Equal(t, closer, got.ClosedBy)
			assert.GreaterOrEqual(t, got.ClosedAt, start)
			assert.Equal(t, r.Number, got.Number, "closing keeps the number")
			assert.Equal(t, r.EffectiveAt, got.EffectiveAt)
			assert.Equal(t, r.Approved, got.Approved, "closing keeps the signatures")
		})
	}
}

func TestDocControlEdgeNumbering(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	other := e.doc(t, "Other", "")
	a := model.NewId()
	otherRelease := dcsSubmit(t, e, other, a)
	require.Equal(t, 1, dceSign(t, e, otherRelease.ID, a, "approve").Number)

	approve := func() *DocRelease {
		t.Helper()
		return dceSign(t, e, dcsSubmit(t, e, d, a).ID, a, "approve")
	}
	reject := func() *DocRelease {
		t.Helper()
		return dceSign(t, e, dcsSubmit(t, e, d, a).ID, a, "reject")
	}
	withdraw := func() *DocRelease {
		t.Helper()
		return dceClose(t, e, dcsSubmit(t, e, d, a).ID, "review")
	}

	assert.Zero(t, reject().Number)
	assert.Zero(t, withdraw().Number)
	one := approve()
	assert.Equal(t, 1, one.Number)
	assert.Zero(t, reject().Number)
	assert.Zero(t, withdraw().Number)
	two := approve()
	assert.Equal(t, 2, two.Number)
	assert.Equal(t, 2, dceClose(t, e, two.ID, "effective").Number)
	assert.Zero(t, reject().Number)
	three := approve()
	assert.Equal(t, 3, three.Number, "a retired number is not reused")

	one = dceGet(t, e, one.ID, a).Release
	assert.Equal(t, "superseded", one.Status)
	assert.Equal(t, 1, one.Number)
	assert.NotZero(t, one.EffectiveAt)
	assert.Equal(t, "retired", dceGet(t, e, two.ID, a).Release.Status, "a retired release is not superseded")
	got := dceGet(t, e, otherRelease.ID, a).Release
	assert.Equal(t, "effective", got.Status, "releases of another doc are not superseded")
	assert.Equal(t, 1, got.Number)
}

func TestDocControlEdgeRejectKeepsEffective(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	a, b, c := model.NewId(), model.NewId(), model.NewId()
	first := dcsSubmit(t, e, d, a)
	dceSign(t, e, first.ID, a, "approve")

	second := dcsSubmit(t, e, d, a, b, c)
	got := dceSign(t, e, second.ID, a, "approve")
	assert.Equal(t, "review", got.Status)
	assert.Equal(t, "effective", dceGet(t, e, first.ID, a).Release.Status, "one approval of three supersedes nothing")
	got = dceSign(t, e, second.ID, b, "reject")
	assert.Equal(t, "rejected", got.Status, "one rejection closes the release")
	_, err := e.s.SignDocRelease(e.ctx, second.ID, c, "approve", "")
	require.ErrorIs(t, err, ErrConflict)
	assert.Equal(t, "effective", dceGet(t, e, first.ID, a).Release.Status)

	third := dcsSubmit(t, e, d, a)
	dceClose(t, e, third.ID, "review")
	assert.Equal(t, "effective", dceGet(t, e, first.ID, a).Release.Status, "withdrawing leaves the official version alone")
}

func TestDocControlEdgeApproverIsAlsoReader(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	a := model.NewId()
	r := dcsSubmit(t, e, d, a)
	_, err := e.s.SignDocRelease(e.ctx, r.ID, a, "approve", "approval note")
	require.NoError(t, err)
	approval := dceGet(t, e, r.ID, a).Signoffs

	got, err := e.s.SignDocRelease(e.ctx, r.ID, a, "read", "reading note")
	require.NoError(t, err)
	assert.Equal(t, []int{1, 1, 1}, []int{got.Approvers, got.Approved, got.Confirmed})
	detail := dceGet(t, e, r.ID, a)
	assert.Equal(t, approval, detail.Signoffs, "confirming keeps the approval; only approvers are listed")
	readers, err := e.s.ListDocReaders(e.ctx, r.ID)
	require.NoError(t, err)
	require.Len(t, readers, 1)
	assert.Equal(t, DocSignoff{UserID: a, Role: "reader", State: "read", Note: "reading note", SignedAt: readers[0].SignedAt}, readers[0])

	before := dceRows(t, e)
	_, err = e.s.SignDocRelease(e.ctx, r.ID, a, "read", "again")
	require.ErrorIs(t, err, ErrConflict)
	assert.Equal(t, before, dceRows(t, e), "the first confirmation stays as it was")
}

func TestDocControlEdgeOldConfirmationsKept(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Policy", "")
	a, reader := model.NewId(), model.NewId()
	first := dcsSubmit(t, e, d, a)
	dceSign(t, e, first.ID, a, "approve")
	for _, u := range []string{reader, a, e.user} {
		dceSign(t, e, first.ID, u, "read")
	}
	old, err := e.s.ListDocReaders(e.ctx, first.ID)
	require.NoError(t, err)
	require.Len(t, old, 3)

	second := dcsSubmit(t, e, d, a)
	assert.Empty(t, dceGet(t, e, first.ID, reader).Release.MyAction, "a pending version asks nothing new of readers")
	dceSign(t, e, second.ID, a, "approve")
	readers, err := e.s.ListDocReaders(e.ctx, first.ID)
	require.NoError(t, err)
	assert.Equal(t, old, readers)
	assert.Equal(t, 3, dceGet(t, e, first.ID, reader).Release.Confirmed)
	got := dceGet(t, e, second.ID, reader).Release
	assert.Zero(t, got.Confirmed)
	assert.Equal(t, "read", got.MyAction, "the new version must be read again")
	assert.Equal(t, 1, dceSign(t, e, second.ID, reader, "read").Confirmed)
	dceClose(t, e, second.ID, "effective")
	assert.Equal(t, 1, dceGet(t, e, second.ID, reader).Release.Confirmed, "retiring keeps confirmations")
}

// ---- deleted docs ----

func TestDocControlEdgeDeletedDocIsNotFound(t *testing.T) {
	for _, gone := range []string{"doc", "teamspace"} {
		for _, status := range []string{"review", "effective"} {
			t.Run(gone+" "+status, func(t *testing.T) {
				e := newDocEnv(t)
				d := e.doc(t, "Policy", "")
				a := model.NewId()
				r := dceRelease(t, e, d, status, a, model.NewId())
				if status == "effective" {
					dceSign(t, e, r.ID, a, "read")
				}
				readersBefore, err := e.s.ListDocReaders(e.ctx, r.ID)
				require.NoError(t, err)
				if gone == "doc" {
					dceExec(t, e, `UPDATE wb_docs SET delete_at = 1 WHERE id = $1`, d.ID)
				} else {
					dceExec(t, e, `UPDATE wb_teamspaces SET delete_at = 1 WHERE id = $1`, e.ts.ID)
				}
				before := dceRows(t, e)

				calls := map[string]func() error{
					"submit": func() error { _, err := dceSubmit(e, d.ID, d.Version, "", a); return err },
					"list":   func() error { _, err := e.s.ListDocReleases(e.ctx, d.ID, a); return err },
					"get":    func() error { _, err := e.s.GetDocRelease(e.ctx, r.ID, a); return err },
					"close":  func() error { _, err := e.s.CloseDocRelease(e.ctx, r.ID, a, status); return err },
				}
				for _, decision := range []string{"approve", "reject", "read"} {
					calls[decision] = func() error {
						_, err := e.s.SignDocRelease(e.ctx, r.ID, a, decision, "x")
						return err
					}
				}
				for name, call := range calls {
					assert.ErrorIs(t, call(), ErrNotFound, name)
				}
				assert.Equal(t, before, dceRows(t, e))
				// ListDocReaders takes a release its caller has already loaded, so it
				// does not check the doc.
				readers, err := e.s.ListDocReaders(e.ctx, r.ID)
				require.NoError(t, err)
				assert.Equal(t, readersBefore, readers)
			})
		}
	}
}

func TestDocControlEdgeUnknownIDs(t *testing.T) {
	e := newDocEnv(t)
	a := model.NewId()
	for _, id := range []string{"", "bad", model.NewId(), strings.Repeat("x", 100), "'; --"} {
		_, err := dceSubmit(e, id, 1, "", a)
		assert.ErrorIs(t, err, ErrNotFound, "submit %q", id)
		_, err = e.s.ListDocReleases(e.ctx, id, a)
		assert.ErrorIs(t, err, ErrNotFound, "list %q", id)
		_, err = e.s.GetDocRelease(e.ctx, id, a)
		assert.ErrorIs(t, err, ErrNotFound, "get %q", id)
		_, err = e.s.SignDocRelease(e.ctx, id, a, "read", "")
		assert.ErrorIs(t, err, ErrNotFound, "sign %q", id)
		_, err = e.s.CloseDocRelease(e.ctx, id, a, "review")
		assert.ErrorIs(t, err, ErrNotFound, "close %q", id)
	}
}

// ---- delete guard ----

func TestDocControlEdgeDeleteGuardTree(t *testing.T) {
	for level, name := range []string{"parent", "child", "grandchild"} {
		for _, status := range []string{"review", "effective"} {
			t.Run(name+" "+status, func(t *testing.T) {
				e := newDocEnv(t)
				chain := dcChain(t, e, "d", 3)
				i := e.issue(t, "iss")
				// Give every doc the side rows that a delete clears.
				for k, d := range chain {
					body := pm("x", chain[(k+1)%3].ID)
					saved, _, err := e.patch(t, d, e.user, DocPatch{Content: &body, BaseVersion: &d.Version})
					require.NoError(t, err)
					chain[k] = saved
					dceExec(t, e, `INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at, doc_id) VALUES ($1,$2,'doc',$3,1,$4)`, model.NewId(), e.user, model.NewId(), d.ID)
					dceExec(t, e, `INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, create_at) VALUES ($1,'doc',$2,$3,1)`, i.ID, d.ID, e.team)
				}
				world := func() string {
					var out string
					require.NoError(t, e.s.db.QueryRow(`SELECT concat(
						(SELECT json_agg(d ORDER BY d.id) FROM wb_docs d), (SELECT json_agg(l ORDER BY l.source_doc_id, l.target_doc_id) FROM wb_doc_links l),
						(SELECT json_agg(n ORDER BY n.id) FROM wb_inbox n), (SELECT json_agg(f ORDER BY f.source_id) FROM wb_refs f))`).Scan(&out))
					return out + dceRows(t, e)
				}
				a := model.NewId()
				r := dceRelease(t, e, chain[level], status, a, model.NewId())

				before := world()
				for k := 0; k <= level; k++ {
					ids, err := e.s.DeleteDoc(e.ctx, chain[k].ID)
					require.ErrorIs(t, err, ErrConflict, "deleting level %d", k)
					assert.ErrorContains(t, err, "withdraw or retire")
					assert.Empty(t, ids)
				}
				require.Equal(t, before, world(), "a refused delete changes nothing")

				// Docs below the controlled one are not protected.
				if level < 2 {
					ids, err := e.s.DeleteDoc(e.ctx, chain[level+1].ID)
					require.NoError(t, err)
					assert.Len(t, ids, 2-level)
				}
				dceClose(t, e, r.ID, status)
				ids, err := e.s.DeleteDoc(e.ctx, chain[0].ID)
				require.NoError(t, err)
				assert.Len(t, ids, level+1)
				_, err = e.s.GetDocRelease(e.ctx, r.ID, a)
				require.ErrorIs(t, err, ErrNotFound)
			})
		}
	}
}

func TestDocControlEdgeDeleteAllowedWhenClosed(t *testing.T) {
	e := newDocEnv(t)
	controlled := e.doc(t, "Controlled", "")
	dceRelease(t, e, controlled, "effective", model.NewId(), model.NewId())
	for _, status := range []string{"superseded", "rejected", "withdrawn", "retired"} {
		t.Run(status, func(t *testing.T) {
			parent := e.doc(t, "Parent", "")
			child := e.doc(t, "Child", parent.ID)
			_, err := dceInsert(e, child.ID, status, 0, 1)
			require.NoError(t, err)
			ids, err := e.s.DeleteDoc(e.ctx, parent.ID)
			require.NoError(t, err)
			assert.ElementsMatch(t, []string{parent.ID, child.ID}, ids)
			assert.Equal(t, 1, dcCount(t, e, `SELECT count(*) FROM wb_doc_releases WHERE doc_id = $1`, child.ID), "the release history stays")
		})
	}
	uncontrolled := e.doc(t, "Free", "")
	_, err := e.s.DeleteDoc(e.ctx, uncontrolled.ID)
	require.NoError(t, err)
}

// ---- concurrency ----

const dceRounds = 12

// Each write must wait for the doc row lock and then look at the state that the
// other transaction left, not at what it saw before.
func TestDocControlEdgeWritesWaitForDocLock(t *testing.T) {
	e := newDocEnv(t)
	dceTimeout(t, e)
	a := model.NewId()
	set := func(q string, args ...any) func(tx *sql.Tx) error {
		return func(tx *sql.Tx) error { _, err := tx.Exec(q, args...); return err }
	}
	const deleteDoc = `UPDATE wb_docs SET delete_at = 1 WHERE id = $1`

	t.Run("submit sees the edit", func(t *testing.T) {
		d := e.doc(t, "Policy", "")
		err := dceWhileDocLocked(t, e, d.ID, func() error { _, err := dceSubmit(e, d.ID, d.Version, "", a); return err },
			set(`UPDATE wb_docs SET version = version + 1 WHERE id = $1`, d.ID))
		require.ErrorIs(t, err, ErrConflict)
	})
	t.Run("submit sees the other submit", func(t *testing.T) {
		d := e.doc(t, "Policy", "")
		err := dceWhileDocLocked(t, e, d.ID, func() error { _, err := dceSubmit(e, d.ID, d.Version, "", a); return err },
			set(`INSERT INTO wb_doc_releases (id, doc_id, title, content, submitted_by, create_at) VALUES ($1,$2,'T','{}',$3,1)`, model.NewId(), d.ID, e.user))
		require.ErrorIs(t, err, ErrConflict)
	})
	t.Run("submit sees the delete", func(t *testing.T) {
		d := e.doc(t, "Policy", "")
		err := dceWhileDocLocked(t, e, d.ID, func() error { _, err := dceSubmit(e, d.ID, d.Version, "", a); return err }, set(deleteDoc, d.ID))
		require.ErrorIs(t, err, ErrNotFound)
	})
	for _, decision := range []string{"approve", "reject", "read"} {
		t.Run(decision+" sees the close", func(t *testing.T) {
			d := e.doc(t, "Policy", "")
			r := dcsSubmit(t, e, d, a)
			if decision == "read" {
				dceSign(t, e, r.ID, a, "approve")
			}
			err := dceWhileDocLocked(t, e, d.ID, func() error { _, err := e.s.SignDocRelease(e.ctx, r.ID, a, decision, "x"); return err },
				set(`UPDATE wb_doc_releases SET status = 'retired' WHERE id = $1`, r.ID))
			require.ErrorIs(t, err, ErrConflict)
			assert.Equal(t, "retired", dceGet(t, e, r.ID, a).Release.Status)
		})
	}
	t.Run("close sees the approval", func(t *testing.T) {
		d := e.doc(t, "Policy", "")
		r := dcsSubmit(t, e, d, a)
		err := dceWhileDocLocked(t, e, d.ID, func() error { _, err := e.s.CloseDocRelease(e.ctx, r.ID, e.user, "review"); return err },
			set(`UPDATE wb_doc_releases SET status = 'effective', number = 1 WHERE id = $1`, r.ID))
		require.ErrorIs(t, err, ErrConflict, "the submitter's right to withdraw does not cover retiring")
		assert.Equal(t, "effective", dceGet(t, e, r.ID, a).Release.Status)
	})
	t.Run("delete sees the submit", func(t *testing.T) {
		parent := e.doc(t, "Parent", "")
		child := e.doc(t, "Child", parent.ID)
		err := dceWhileDocLocked(t, e, child.ID, func() error { _, err := e.s.DeleteDoc(e.ctx, parent.ID); return err },
			set(`INSERT INTO wb_doc_releases (id, doc_id, title, content, submitted_by, create_at) VALUES ($1,$2,'T','{}',$3,1)`, model.NewId(), child.ID, e.user))
		require.ErrorIs(t, err, ErrConflict)
		for _, d := range []*Doc{parent, child} {
			_, err = e.s.GetDoc(e.ctx, d.ID)
			require.NoError(t, err)
		}
	})
}

func TestDocControlEdgeRaceApproveReject(t *testing.T) {
	e := newDocEnv(t)
	dceTimeout(t, e)
	for range dceRounds {
		a, b := model.NewId(), model.NewId()
		sign := func(r *DocRelease, user, decision string) func() error {
			return func() error { _, err := e.s.SignDocRelease(e.ctx, r.ID, user, decision, "x"); return err }
		}

		// Two approvers: the rejection always counts, the approval may come too late.
		r := dcsSubmit(t, e, e.doc(t, "Two", ""), a, b)
		errs := dcsRace(sign(r, a, "approve"), sign(r, b, "reject"))
		require.NoError(t, errs[1])
		got := dceGet(t, e, r.ID, a).Release
		if errs[0] != nil {
			require.ErrorIs(t, errs[0], ErrConflict)
			require.Zero(t, got.Approved)
		} else {
			require.Equal(t, 1, got.Approved)
		}
		require.Equal(t, "rejected", got.Status)
		require.Equal(t, b, got.ClosedBy)
		require.Zero(t, got.Number)

		// The last approval against the rejection of the same person.
		r = dcsSubmit(t, e, e.doc(t, "One", ""), a)
		winner := dceOneWins(t, dcsRace(sign(r, a, "approve"), sign(r, a, "reject")), ErrConflict)
		got = dceGet(t, e, r.ID, a).Release
		require.Equal(t, []string{"effective", "rejected"}[winner], got.Status)
		require.Equal(t, 1-winner, got.Number)
	}
}

func TestDocControlEdgeRaceSignClose(t *testing.T) {
	e := newDocEnv(t)
	dceTimeout(t, e)
	for range dceRounds {
		a, reader := model.NewId(), model.NewId()
		d := e.doc(t, "Policy", "")
		r := dcsSubmit(t, e, d, a)
		winner := dceOneWins(t, dcsRace(
			func() error { _, err := e.s.SignDocRelease(e.ctx, r.ID, a, "approve", ""); return err },
			func() error { _, err := e.s.CloseDocRelease(e.ctx, r.ID, e.user, "review"); return err },
		), ErrConflict)
		require.Equal(t, []string{"effective", "withdrawn"}[winner], dceGet(t, e, r.ID, a).Release.Status)

		if winner == 1 {
			r = dcsSubmit(t, e, d, a)
			dceSign(t, e, r.ID, a, "approve")
		}
		errs := dcsRace(
			func() error { _, err := e.s.SignDocRelease(e.ctx, r.ID, reader, "read", ""); return err },
			func() error { _, err := e.s.CloseDocRelease(e.ctx, r.ID, e.user, "effective"); return err },
		)
		require.NoError(t, errs[1], "a confirmation does not stop the retirement")
		got := dceGet(t, e, r.ID, a).Release
		require.Equal(t, "retired", got.Status)
		if errs[0] != nil {
			require.ErrorIs(t, errs[0], ErrConflict)
			require.Zero(t, got.Confirmed)
		} else {
			require.Equal(t, 1, got.Confirmed)
		}
	}
}

func TestDocControlEdgeRaceSubmitDelete(t *testing.T) {
	e := newDocEnv(t)
	dceTimeout(t, e)
	for range dceRounds {
		parent := e.doc(t, "Parent", "")
		child := e.doc(t, "Child", parent.ID)
		winner := dceOneWins(t, dcsRace(
			func() error { _, err := dceSubmit(e, child.ID, child.Version, "", model.NewId()); return err },
			func() error { _, err := e.s.DeleteDoc(e.ctx, parent.ID); return err },
		), ErrNotFound, ErrConflict)
		live := dcCount(t, e, `SELECT count(*) FROM wb_docs WHERE id IN ($1,$2) AND delete_at = 0`, parent.ID, child.ID)
		releases := dcCount(t, e, `SELECT count(*) FROM wb_doc_releases WHERE doc_id = $1`, child.ID)
		if winner == 0 {
			require.Equal(t, []int{2, 1}, []int{live, releases}, "submit won")
		} else {
			require.Equal(t, []int{0, 0}, []int{live, releases}, "delete won")
		}
	}
	require.Zero(t, dcCount(t, e, `SELECT count(*) FROM wb_doc_releases r JOIN wb_docs d ON d.id = r.doc_id WHERE d.delete_at <> 0`))
}

func TestDocControlEdgeRaceTwoSubmits(t *testing.T) {
	e := newDocEnv(t)
	dceTimeout(t, e)
	for range dceRounds {
		d := e.doc(t, "Policy", "")
		submit := func(note string) func() error {
			return func() error { _, err := dceSubmit(e, d.ID, d.Version, note, model.NewId()); return err }
		}
		winner := dceOneWins(t, dcsRace(submit("0"), submit("1")), ErrConflict)
		list, err := e.s.ListDocReleases(e.ctx, d.ID, e.user)
		require.NoError(t, err)
		require.Len(t, list, 1)
		require.Equal(t, fmt.Sprint(winner), list[0].ChangeNote)
		require.Equal(t, 1, list[0].Approvers)
	}
}

// ---- schema ----

func TestDocControlEdgeSchemaConstraints(t *testing.T) {
	e := newDocEnv(t)
	code := func(err error) string {
		t.Helper()
		var pqErr *pq.Error
		if err == nil || !errors.As(err, &pqErr) {
			return fmt.Sprint(err)
		}
		return pqErr.Code.Name()
	}
	const (
		okay   = "<nil>"
		check  = "check_violation"
		unique = "unique_violation"
	)

	t.Run("release status", func(t *testing.T) {
		for _, status := range dceStatuses {
			_, err := dceInsert(e, e.doc(t, "S", "").ID, status, 0, 1)
			assert.Equal(t, okay, code(err), status)
		}
		for _, status := range []string{"", "draft", "Review", "approved"} {
			_, err := dceInsert(e, e.doc(t, "S", "").ID, status, 0, 1)
			assert.Equal(t, check, code(err), "status %q", status)
		}
	})
	t.Run("release defaults and doc reference", func(t *testing.T) {
		id := model.NewId()
		dceExec(t, e, `INSERT INTO wb_doc_releases (id, doc_id, title, content, submitted_by, create_at) VALUES ($1,$2,'T','{}',$3,1)`, id, e.doc(t, "S", "").ID, e.user)
		r := dceGet(t, e, id, e.user).Release
		assert.Equal(t, "review", r.Status)
		assert.Zero(t, r.Number)
		_, err := dceInsert(e, model.NewId(), "review", 0, 1)
		assert.Equal(t, "foreign_key_violation", code(err))
	})
	t.Run("one open release per doc", func(t *testing.T) {
		d, other := e.doc(t, "S", ""), e.doc(t, "S", "")
		for _, step := range []struct {
			doc, status string
			number      int
			want        string
		}{
			{d.ID, "review", 0, okay},
			{d.ID, "review", 0, unique},
			{d.ID, "effective", 1, okay},
			{d.ID, "effective", 2, unique},
			{other.ID, "review", 0, okay},
			{other.ID, "effective", 1, okay},
			{d.ID, "superseded", 1, unique}, // the number is taken
			{d.ID, "superseded", 2, okay},
			{d.ID, "superseded", 3, okay},
			{d.ID, "retired", 2, unique},
			{d.ID, "rejected", 0, okay},
			{d.ID, "rejected", 0, okay},
			{d.ID, "withdrawn", 0, okay},
			{d.ID, "withdrawn", 0, okay},
		} {
			_, err := dceInsert(e, step.doc, step.status, step.number, 1)
			assert.Equal(t, step.want, code(err), "%s number %d", step.status, step.number)
		}
	})
	t.Run("sign-offs", func(t *testing.T) {
		id, err := dceInsert(e, e.doc(t, "S", "").ID, "review", 0, 1)
		require.NoError(t, err)
		add := func(release, user, role, state string) string {
			_, err := e.s.db.Exec(`INSERT INTO wb_doc_signoffs (release_id, user_id, role, state) VALUES ($1,$2,$3,$4)`, release, user, role, state)
			return code(err)
		}
		valid := []string{"approver pending", "approver approved", "approver rejected", "reader read"}
		for _, role := range []string{"approver", "reader", "", "owner"} {
			for _, state := range []string{"pending", "approved", "rejected", "read", ""} {
				want := check
				if slices.Contains(valid, role+" "+state) {
					want = okay
				}
				assert.Equal(t, want, add(id, model.NewId(), role, state), "%q %q", role, state)
			}
		}
		user := model.NewId()
		assert.Equal(t, okay, add(id, user, "approver", "approved"))
		assert.Equal(t, okay, add(id, user, "reader", "read"), "one person may hold both roles")
		assert.Equal(t, unique, add(id, user, "approver", "pending"))
		assert.Equal(t, unique, add(id, user, "reader", "read"))
		assert.Equal(t, "foreign_key_violation", add(model.NewId(), user, "reader", "read"))

		dceExec(t, e, `DELETE FROM wb_doc_releases WHERE id = $1`, id)
		assert.Zero(t, dcCount(t, e, `SELECT count(*) FROM wb_doc_signoffs WHERE release_id = $1`, id), "sign-offs go with their release")
	})
}
