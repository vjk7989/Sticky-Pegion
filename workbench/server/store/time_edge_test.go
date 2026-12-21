package store

import (
	"encoding/json"
	"reflect"
	"strings"
	"sync"
	"testing"
	"unicode/utf8"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// rawTimeInsert writes a row past the Go validation, so only the DB checks apply.
func rawTimeInsert(e *issueEnv, issueID, date string, minutes int, note string) error {
	_, err := e.s.db.Exec(`INSERT INTO wb_time_reports (id, issue_id, project_id, user_id, work_date, minutes, note, created_by, create_at, update_at)
		VALUES ($1, $2, $3, 'u', $4::date, $5, $6, 'u', 1, 1)`, model.NewId(), issueID, e.p.ID, date, minutes, note)
	return err
}

// The DB CHECK constraints agree with the Go validation on both sides of each limit.
func TestTimeEdgeDBChecksMatchGoValidation(t *testing.T) {
	e := newIssueEnv(t, "TEA")
	i := e.issue(t, "a")

	for name, c := range map[string]struct {
		date    string
		minutes int
		note    string
	}{
		"min 0":      {"2024-05-01", 0, ""},
		"min -1":     {"2024-05-01", -1, ""},
		"min 1441":   {"2024-05-01", 1441, ""},
		"date 1999":  {"1999-12-31", 5, ""},
		"date 2100":  {"2100-01-01", 5, ""},
		"note 501 é": {"2024-05-01", 5, strings.Repeat("é", 501)},
	} {
		assert.Error(t, rawTimeInsert(e, i.ID, c.date, c.minutes, c.note), name)
	}
	assert.Equal(t, 0, countRows(t, e.s, "wb_time_reports"))

	for name, c := range map[string]struct {
		date    string
		minutes int
		note    string
	}{
		"min 1":      {"2024-05-01", 1, ""},
		"min 1440":   {"2024-05-01", 1440, ""},
		"date 2000":  {"2000-01-01", 5, ""},
		"date 2099":  {"2099-12-31", 5, ""},
		"note 500 日": {"2024-05-01", 5, strings.Repeat("日", 500)},
	} {
		assert.NoError(t, rawTimeInsert(e, i.ID, c.date, c.minutes, c.note), name)
	}

	for _, m := range []int{-1, 59941} {
		_, err := e.s.db.Exec(`UPDATE wb_issues SET estimate_minutes = $2 WHERE id = $1`, i.ID, m)
		assert.Error(t, err, "estimate %d", m)
	}
	for _, m := range []int{0, 59940} {
		_, err := e.s.db.Exec(`UPDATE wb_issues SET estimate_minutes = $2 WHERE id = $1`, i.ID, m)
		assert.NoError(t, err, "estimate %d", m)
	}
}

func TestTimeEdgeNoteRunesAfterTrim(t *testing.T) {
	e := newIssueEnv(t, "TEB")
	i := e.issue(t, "a")
	mk := func(note string) *TimeReport {
		return &TimeReport{IssueID: i.ID, UserID: "u", CreatedBy: "u", WorkDate: "2024-05-01", Minutes: 5, Note: note}
	}

	// 500 three-byte runes (1500 bytes) padded with mixed whitespace is accepted and trimmed.
	r := mk(" \t\n" + strings.Repeat("日", 500) + "\r\n ")
	require.NoError(t, e.s.CreateTimeReport(e.ctx, r))
	assert.Equal(t, 500, utf8.RuneCountInString(r.Note))
	got, err := e.s.GetTimeReport(e.ctx, r.ID)
	require.NoError(t, err)
	assert.Equal(t, strings.Repeat("日", 500), got.Note)

	// 500 four-byte runes (emoji) are accepted.
	require.NoError(t, e.s.CreateTimeReport(e.ctx, mk(strings.Repeat("😀", 500))))

	// 501 runes stay too long even when padded.
	assert.ErrorIs(t, e.s.CreateTimeReport(e.ctx, mk("  "+strings.Repeat("日", 501)+"  ")), ErrInvalid)

	// Internal whitespace counts; only the ends are trimmed.
	inner := "a" + strings.Repeat(" ", 498) + "b"
	r2 := mk("  " + inner + "  ")
	require.NoError(t, e.s.CreateTimeReport(e.ctx, r2))
	assert.Equal(t, inner, r2.Note)

	// A whitespace-only note becomes empty.
	r3 := mk(" \t\n ")
	require.NoError(t, e.s.CreateTimeReport(e.ctx, r3))
	assert.Equal(t, "", r3.Note)

	// Invalid UTF-8 is rejected.
	assert.ErrorIs(t, e.s.CreateTimeReport(e.ctx, mk("a\xffb")), ErrInvalid)
}

func TestTimeEdgePatchNoteWhitespaceAndRunes(t *testing.T) {
	e := newIssueEnv(t, "TEC")
	i := e.issue(t, "a")
	r := &TimeReport{IssueID: i.ID, UserID: "u", CreatedBy: "u", WorkDate: "2024-05-01", Minutes: 5, Note: "keep"}
	require.NoError(t, e.s.CreateTimeReport(e.ctx, r))
	_, err := e.s.db.Exec(`UPDATE wb_time_reports SET update_at = 1 WHERE id = $1`, r.ID)
	require.NoError(t, err)
	s := func(v string) *string { return &v }

	got, err := e.s.PatchTimeReport(e.ctx, r.ID, TimeReportPatch{Note: s("   \t ")})
	require.NoError(t, err)
	assert.Equal(t, "", got.Note, "a whitespace-only note is trimmed to empty")
	assert.Greater(t, got.UpdateAt, int64(1))

	got, err = e.s.PatchTimeReport(e.ctx, r.ID, TimeReportPatch{Note: s(" " + strings.Repeat("日", 500) + " ")})
	require.NoError(t, err)
	assert.Equal(t, strings.Repeat("日", 500), got.Note)

	_, err = e.s.PatchTimeReport(e.ctx, r.ID, TimeReportPatch{Note: s(strings.Repeat("日", 501))})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.PatchTimeReport(e.ctx, r.ID, TimeReportPatch{Note: s("a\xff")})
	assert.ErrorIs(t, err, ErrInvalid)

	again, err := e.s.GetTimeReport(e.ctx, r.ID)
	require.NoError(t, err)
	assert.Equal(t, strings.Repeat("日", 500), again.Note, "rejected patches change nothing")
}

func TestTimeEdgePatchMissingAndDateFormats(t *testing.T) {
	e := newIssueEnv(t, "TED")
	i := e.issue(t, "a")
	r := e.report(t, i.ID, "2024-05-01", 30)
	s := func(v string) *string { return &v }

	_, err := e.s.PatchTimeReport(e.ctx, model.NewId(), TimeReportPatch{})
	assert.ErrorIs(t, err, ErrNotFound, "empty patch of a missing entry")
	_, err = e.s.PatchTimeReport(e.ctx, "", TimeReportPatch{})
	assert.ErrorIs(t, err, ErrNotFound, "empty id")

	for _, d := range []string{"2024-5-01", "2024-05-1", " 2024-05-01", "2024-05-01 ", "2024-05-01T00:00:00Z", "2023-02-29", "2024-13-01", "2024-00-10", "20240501"} {
		_, err := e.s.PatchTimeReport(e.ctx, r.ID, TimeReportPatch{WorkDate: s(d)})
		assert.ErrorIs(t, err, ErrInvalid, d)
	}
	got, err := e.s.PatchTimeReport(e.ctx, r.ID, TimeReportPatch{WorkDate: s("2024-02-29")})
	require.NoError(t, err)
	assert.Equal(t, "2024-02-29", got.WorkDate, "leap day")
}

func TestTimeEdgeCreateDateFormats(t *testing.T) {
	e := newIssueEnv(t, "TEE")
	i := e.issue(t, "a")
	for _, d := range []string{"2024-5-01", " 2024-05-01", "2024-05-01T10:00:00Z", "2023-02-29", "2024-04-31", "01-05-2024", "2024-05-01\x00"} {
		r := &TimeReport{IssueID: i.ID, UserID: "u", CreatedBy: "u", WorkDate: d, Minutes: 5}
		assert.ErrorIs(t, e.s.CreateTimeReport(e.ctx, r), ErrInvalid, d)
	}
	assert.Equal(t, 0, countRows(t, e.s, "wb_time_reports"))
}

// Validation runs before the issue lookup: a bad entry on a missing issue is ErrInvalid.
func TestTimeEdgeCreateValidatesBeforeLookup(t *testing.T) {
	e := newIssueEnv(t, "TEF")
	r := &TimeReport{IssueID: model.NewId(), UserID: "u", CreatedBy: "u", WorkDate: "2024-05-01", Minutes: 0}
	assert.ErrorIs(t, e.s.CreateTimeReport(e.ctx, r), ErrInvalid)
	r = &TimeReport{IssueID: "", UserID: "u", CreatedBy: "u", WorkDate: "2024-05-01", Minutes: 5}
	assert.ErrorIs(t, e.s.CreateTimeReport(e.ctx, r), ErrNotFound, "empty issue id")
}

// ProjectID, ID and timestamps come from the store, not the caller.
func TestTimeEdgeCreateIgnoresCallerProjectAndID(t *testing.T) {
	e := newIssueEnv(t, "TEG")
	i := e.issue(t, "a")
	other := e.project(t, "TEH")
	r := &TimeReport{ID: "caller-id", IssueID: i.ID, ProjectID: other.ID, UserID: "u", CreatedBy: "u", WorkDate: "2024-05-01", Minutes: 5, CreateAt: 7, UpdateAt: 7}
	require.NoError(t, e.s.CreateTimeReport(e.ctx, r))
	assert.Equal(t, e.p.ID, r.ProjectID)
	assert.NotEqual(t, "caller-id", r.ID)
	assert.True(t, model.IsValidId(r.ID))
	assert.NotEqual(t, int64(7), r.CreateAt)
	got, err := e.s.GetTimeReport(e.ctx, r.ID)
	require.NoError(t, err)
	assert.Equal(t, e.p.ID, got.ProjectID)

	rows, _, err := e.s.ListProjectTime(e.ctx, other.ID, "2024-05-01", "2024-05-01")
	require.NoError(t, err)
	assert.Empty(t, rows, "the entry is not listed under the caller's project")
	rows, _, err = e.s.ListProjectTime(e.ctx, e.p.ID, "2024-05-01", "2024-05-01")
	require.NoError(t, err)
	assert.Len(t, rows, 1)
}

// Ties on work_date and create_at are broken by id ascending, in both lists.
func TestTimeEdgeOrderingTiesBrokenByID(t *testing.T) {
	e := newIssueEnv(t, "TEI")
	i := e.issue(t, "a")
	ins := func(id, date string, createAt int64) {
		_, err := e.s.db.Exec(`INSERT INTO wb_time_reports (id, issue_id, project_id, user_id, work_date, minutes, created_by, create_at, update_at)
			VALUES ($1, $2, $3, 'u', $4::date, 1, 'u', $5, $5)`, id, i.ID, e.p.ID, date, createAt)
		require.NoError(t, err)
	}
	ins("ccc", "2024-05-01", 5)
	ins("aaa", "2024-05-01", 5)
	ins("bbb", "2024-05-01", 5)
	ins("zzz", "2024-05-01", 4)
	ins("yyy", "2024-05-02", 1)

	it, err := e.s.GetIssueTime(e.ctx, i.ID)
	require.NoError(t, err)
	ids := []string{}
	for _, r := range it.Reports {
		ids = append(ids, r.ID)
	}
	assert.Equal(t, []string{"yyy", "aaa", "bbb", "ccc", "zzz"}, ids, "work_date DESC, create_at DESC, id ASC")

	rows, _, err := e.s.ListProjectTime(e.ctx, e.p.ID, "2024-05-01", "2024-05-02")
	require.NoError(t, err)
	ids = []string{}
	for _, r := range rows {
		ids = append(ids, r.ID)
	}
	assert.Equal(t, []string{"zzz", "aaa", "bbb", "ccc", "yyy"}, ids, "work_date, create_at, id")
}

func TestTimeEdgeListProjectTimeBoundaries(t *testing.T) {
	e := newIssueEnv(t, "TEJ")
	i := e.issue(t, "a")
	a := e.report(t, i.ID, "2023-01-01", 1)
	b := e.report(t, i.ID, "2024-01-02", 2)
	e.report(t, i.ID, "2022-12-31", 9)
	e.report(t, i.ID, "2024-01-03", 9)

	// Non-leap span: 2023-01-01..2024-01-02 is 366 days apart, the maximum.
	rows, trunc, err := e.s.ListProjectTime(e.ctx, e.p.ID, "2023-01-01", "2024-01-02")
	require.NoError(t, err)
	assert.False(t, trunc)
	require.Len(t, rows, 2, "both ends inclusive")
	assert.Equal(t, a.ID, rows[0].ID)
	assert.Equal(t, b.ID, rows[1].ID)

	_, _, err = e.s.ListProjectTime(e.ctx, e.p.ID, "2023-01-01", "2024-01-03")
	assert.ErrorIs(t, err, ErrInvalid, "367 days")

	// Single-day range on the exact entry date.
	rows, _, err = e.s.ListProjectTime(e.ctx, e.p.ID, "2024-01-02", "2024-01-02")
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.Equal(t, b.ID, rows[0].ID)

	// The list is not limited to the 2000-2099 entry years.
	_, _, err = e.s.ListProjectTime(e.ctx, e.p.ID, "1999-12-31", "2000-01-01")
	assert.NoError(t, err)

	for _, d := range [][2]string{{"2024-1-01", "2024-01-02"}, {"2024-01-01", "2024-01-02T00:00:00Z"}, {"2023-02-29", "2023-03-01"}} {
		_, _, err := e.s.ListProjectTime(e.ctx, e.p.ID, d[0], d[1])
		assert.ErrorIs(t, err, ErrInvalid, d[0]+".."+d[1])
	}

	rows, trunc, err = e.s.ListProjectTime(e.ctx, model.NewId(), "2023-01-01", "2023-12-31")
	require.NoError(t, err)
	assert.False(t, trunc)
	assert.NotNil(t, rows)
	assert.Empty(t, rows, "unknown project")
}

// Soft-deleting an issue hides its entries from the report; restoring is not in scope.
func TestTimeEdgeListHidesEntriesOfIssueDeletedAfterLogging(t *testing.T) {
	e := newIssueEnv(t, "TEK")
	i := e.issue(t, "a")
	e.report(t, i.ID, "2024-05-01", 5)
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	rows, _, err := e.s.ListProjectTime(e.ctx, e.p.ID, "2024-05-01", "2024-05-01")
	require.NoError(t, err)
	assert.Empty(t, rows)
	_, err = e.s.GetIssueTime(e.ctx, i.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestTimeEdgeHardDeleteIssueCascades(t *testing.T) {
	e := newIssueEnv(t, "TEL")
	i := e.issue(t, "a")
	keep := e.issue(t, "b")
	e.report(t, i.ID, "2024-05-01", 5)
	e.report(t, i.ID, "2024-05-02", 5)
	k := e.report(t, keep.ID, "2024-05-01", 5)
	for _, tbl := range []string{"wb_activity", "wb_refs", "wb_issue_labels"} {
		_, err := e.s.db.Exec(`DELETE FROM `+tbl+` WHERE issue_id = $1`, i.ID)
		require.NoError(t, err, tbl)
	}
	_, err := e.s.db.Exec(`DELETE FROM wb_issues WHERE id = $1`, i.ID)
	require.NoError(t, err)
	assert.Equal(t, 1, countRows(t, e.s, "wb_time_reports"))
	_, err = e.s.GetTimeReport(e.ctx, k.ID)
	assert.NoError(t, err)
}

func TestTimeEdgeForeignKeysCascadeOnDelete(t *testing.T) {
	e := newIssueEnv(t, "TEM")
	rows, err := e.s.db.Query(`SELECT a.attname, c.confdeltype::text, cf.relname
		FROM pg_constraint c
		JOIN pg_class cl ON cl.oid = c.conrelid
		JOIN pg_class cf ON cf.oid = c.confrelid
		JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
		WHERE c.contype = 'f' AND cl.relname = 'wb_time_reports' AND cl.relnamespace = current_schema()::regnamespace`)
	require.NoError(t, err)
	defer rows.Close()
	got := map[string]string{}
	for rows.Next() {
		var col, del, ref string
		require.NoError(t, rows.Scan(&col, &del, &ref))
		got[col] = ref + ":" + del
	}
	require.NoError(t, rows.Err())
	assert.Equal(t, map[string]string{"issue_id": "wb_issues:c", "project_id": "wb_projects:c"}, got)
}

func TestTimeEdgeIssueTimeIsPerIssueAndDeleteLowersSum(t *testing.T) {
	e := newIssueEnv(t, "TEN")
	i := e.issue(t, "a")
	o := e.issue(t, "b")
	a := e.report(t, i.ID, "2024-05-01", 30)
	e.report(t, i.ID, "2024-05-01", 1440)
	e.report(t, o.ID, "2024-05-01", 7)
	it, err := e.s.GetIssueTime(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, 1470, it.ReportedMinutes)
	assert.Len(t, it.Reports, 2)
	require.NoError(t, e.s.DeleteTimeReport(e.ctx, a.ID))
	it, err = e.s.GetIssueTime(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, 1440, it.ReportedMinutes)
	assert.ErrorIs(t, e.s.DeleteTimeReport(e.ctx, ""), ErrNotFound)
}

func TestTimeEdgeEstimateDoesNotTouchIssue(t *testing.T) {
	e := newIssueEnv(t, "TEO")
	i := e.issue(t, "a")
	before, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	require.NoError(t, e.s.SetIssueEstimate(e.ctx, i.ID, 59940))
	require.NoError(t, e.s.SetIssueEstimate(e.ctx, i.ID, 0))
	require.NoError(t, e.s.SetIssueEstimate(e.ctx, i.ID, 30))
	after, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, before, after, "issue row and update_at unchanged by the estimate")
	assert.ErrorIs(t, e.s.SetIssueEstimate(e.ctx, "", 5), ErrNotFound)
	assert.ErrorIs(t, e.s.SetIssueEstimate(e.ctx, model.NewId(), -1), ErrInvalid, "validation first")
}

// Guard AC: store.Issue and the issue JSON are unchanged (no estimate field).
func TestTimeEdgeIssueStructHasNoEstimate(t *testing.T) {
	typ := reflect.TypeOf(Issue{})
	for k := 0; k < typ.NumField(); k++ {
		f := typ.Field(k)
		assert.NotContains(t, strings.ToLower(f.Name), "estimate")
		assert.NotContains(t, f.Tag.Get("json"), "estimate")
	}
	b, err := json.Marshal(Issue{})
	require.NoError(t, err)
	assert.NotContains(t, string(b), "estimate")
}

func TestTimeEdgeConcurrentCreatesSumExactly(t *testing.T) {
	e := newIssueEnv(t, "TEP")
	i := e.issue(t, "a")
	const n = 10
	errs := make([]error, n)
	var wg sync.WaitGroup
	for k := 0; k < n; k++ {
		wg.Add(1)
		go func(k int) {
			defer wg.Done()
			errs[k] = e.s.CreateTimeReport(e.ctx, &TimeReport{IssueID: i.ID, UserID: "u", CreatedBy: "u", WorkDate: "2024-05-01", Minutes: k + 1})
		}(k)
	}
	wg.Wait()
	for _, err := range errs {
		require.NoError(t, err)
	}
	it, err := e.s.GetIssueTime(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, n*(n+1)/2, it.ReportedMinutes)
	assert.Len(t, it.Reports, n)
	seen := map[string]bool{}
	for _, r := range it.Reports {
		assert.False(t, seen[r.ID], "ids are unique")
		seen[r.ID] = true
	}
}

// The AC does not say whether an entry of a soft-deleted issue may still be
// patched or deleted (the API loads the report, then checks the project). This
// only records that the store call does not panic and returns either the row or
// ErrNotFound.
func TestTimeEdgePatchAfterIssueSoftDeleteIsDefined(t *testing.T) {
	e := newIssueEnv(t, "TEQ")
	i := e.issue(t, "a")
	r := e.report(t, i.ID, "2024-05-01", 5)
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	n := 6
	got, err := e.s.PatchTimeReport(e.ctx, r.ID, TimeReportPatch{Minutes: &n})
	if err != nil {
		assert.ErrorIs(t, err, ErrNotFound)
	} else {
		assert.Equal(t, 6, got.Minutes)
		t.Logf("PatchTimeReport on a soft-deleted issue's entry succeeds (unspecified by AC)")
	}
}
