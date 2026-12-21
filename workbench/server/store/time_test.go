package store

import (
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (e *issueEnv) report(t *testing.T, issueID, date string, minutes int) *TimeReport {
	t.Helper()
	r := &TimeReport{IssueID: issueID, UserID: model.NewId(), CreatedBy: model.NewId(), WorkDate: date, Minutes: minutes}
	require.NoError(t, e.s.CreateTimeReport(e.ctx, r))
	return r
}

func TestTimeMigrationVersion13AndEstimateDefault(t *testing.T) {
	e := newIssueEnv(t, "TMA")
	assert.Contains(t, versions(t, e.s), int64(13))
	i := e.issue(t, "a")
	var est int
	require.NoError(t, e.s.db.QueryRow(`SELECT estimate_minutes FROM wb_issues WHERE id=$1`, i.ID).Scan(&est))
	assert.Equal(t, 0, est)
	it, err := e.s.GetIssueTime(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, 0, it.EstimateMinutes)
	assert.Equal(t, 0, it.ReportedMinutes)
	assert.NotNil(t, it.Reports)
	assert.Empty(t, it.Reports)
}

func TestTimeCreateGetHappyPath(t *testing.T) {
	e := newIssueEnv(t, "TMB")
	i := e.issue(t, "a")
	uid, by := model.NewId(), model.NewId()
	r := &TimeReport{IssueID: i.ID, UserID: uid, CreatedBy: by, WorkDate: "2024-02-29", Minutes: 90, Note: "  did it  "}
	require.NoError(t, e.s.CreateTimeReport(e.ctx, r))
	assert.Len(t, r.ID, 26)
	assert.Equal(t, e.p.ID, r.ProjectID)
	assert.Equal(t, "did it", r.Note)
	assert.NotZero(t, r.CreateAt)
	assert.Equal(t, r.CreateAt, r.UpdateAt)
	got, err := e.s.GetTimeReport(e.ctx, r.ID)
	require.NoError(t, err)
	assert.Equal(t, r, got)
	assert.Equal(t, uid, got.UserID)
	assert.Equal(t, by, got.CreatedBy)
	assert.Equal(t, "2024-02-29", got.WorkDate)
}

func TestTimeCreateErrors(t *testing.T) {
	e := newIssueEnv(t, "TMC")
	i := e.issue(t, "a")
	mk := func() *TimeReport {
		return &TimeReport{IssueID: i.ID, UserID: model.NewId(), CreatedBy: model.NewId(), WorkDate: "2024-05-01", Minutes: 60}
	}
	bad := map[string]func(r *TimeReport){
		"no user":       func(r *TimeReport) { r.UserID = "" },
		"no created_by": func(r *TimeReport) { r.CreatedBy = "" },
		"min 0":         func(r *TimeReport) { r.Minutes = 0 },
		"min 1441":      func(r *TimeReport) { r.Minutes = 1441 },
		"min -1":        func(r *TimeReport) { r.Minutes = -1 },
		"year 1999":     func(r *TimeReport) { r.WorkDate = "1999-12-31" },
		"year 2100":     func(r *TimeReport) { r.WorkDate = "2100-01-01" },
		"bad date":      func(r *TimeReport) { r.WorkDate = "2024-02-30" },
		"empty date":    func(r *TimeReport) { r.WorkDate = "" },
		"slash date":    func(r *TimeReport) { r.WorkDate = "2024/05/01" },
		"note 501":      func(r *TimeReport) { r.Note = strings.Repeat("é", 501) },
		"note NUL":      func(r *TimeReport) { r.Note = "a\x00b" },
	}
	for name, mut := range bad {
		r := mk()
		mut(r)
		assert.ErrorIs(t, e.s.CreateTimeReport(e.ctx, r), ErrInvalid, name)
	}
	assert.Equal(t, 0, countRows(t, e.s, "wb_time_reports"))

	r := mk()
	r.IssueID = model.NewId()
	assert.ErrorIs(t, e.s.CreateTimeReport(e.ctx, r), ErrNotFound)
}

func TestTimeCreateBounds(t *testing.T) {
	e := newIssueEnv(t, "TMD")
	i := e.issue(t, "a")
	for _, m := range []int{1, 1440} {
		e.report(t, i.ID, "2024-05-01", m)
	}
	e.report(t, i.ID, "2000-01-01", 1)
	e.report(t, i.ID, "2099-12-31", 1)
	r := &TimeReport{IssueID: i.ID, UserID: "u", CreatedBy: "u", WorkDate: "2024-05-01", Minutes: 5, Note: strings.Repeat("é", 500)}
	require.NoError(t, e.s.CreateTimeReport(e.ctx, r))
	r2 := &TimeReport{IssueID: i.ID, UserID: "u", CreatedBy: "u", WorkDate: "2024-05-01", Minutes: 5, Note: " " + strings.Repeat("x", 500) + " "}
	require.NoError(t, e.s.CreateTimeReport(e.ctx, r2))
	assert.Len(t, r2.Note, 500)
}

func TestTimeCreateDeletedIssue(t *testing.T) {
	e := newIssueEnv(t, "TME")
	i := e.issue(t, "a")
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	r := &TimeReport{IssueID: i.ID, UserID: "u", CreatedBy: "u", WorkDate: "2024-05-01", Minutes: 5}
	assert.ErrorIs(t, e.s.CreateTimeReport(e.ctx, r), ErrNotFound)
	assert.Equal(t, 0, countRows(t, e.s, "wb_time_reports"))
}

func TestTimeGetReportMissing(t *testing.T) {
	e := newIssueEnv(t, "TMF")
	_, err := e.s.GetTimeReport(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestTimeGetIssueTimeSumsAndOrders(t *testing.T) {
	e := newIssueEnv(t, "TMG")
	i := e.issue(t, "a")
	other := e.issue(t, "b")
	a := e.report(t, i.ID, "2024-05-01", 10)
	b := e.report(t, i.ID, "2024-05-03", 20)
	c := e.report(t, i.ID, "2024-05-03", 30)
	e.report(t, other.ID, "2024-05-03", 999)
	_, err := e.s.db.Exec(`UPDATE wb_time_reports SET create_at = 100 WHERE id = $1`, b.ID)
	require.NoError(t, err)
	_, err = e.s.db.Exec(`UPDATE wb_time_reports SET create_at = 200 WHERE id = $1`, c.ID)
	require.NoError(t, err)
	require.NoError(t, e.s.SetIssueEstimate(e.ctx, i.ID, 120))
	it, err := e.s.GetIssueTime(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, 120, it.EstimateMinutes)
	assert.Equal(t, 60, it.ReportedMinutes)
	require.Len(t, it.Reports, 3)
	// work_date DESC, create_at DESC: c, b (same date), then a.
	assert.Equal(t, []string{c.ID, b.ID, a.ID}, []string{it.Reports[0].ID, it.Reports[1].ID, it.Reports[2].ID})
}

func TestTimeGetIssueTimeCapsReportsAt500ButSumsAll(t *testing.T) {
	e := newIssueEnv(t, "TMH")
	i := e.issue(t, "a")
	_, err := e.s.db.Exec(`INSERT INTO wb_time_reports (id, issue_id, project_id, user_id, work_date, minutes, created_by, create_at, update_at)
		SELECT 'r' || g, $1, $2, 'u', DATE '2024-01-01' + (g % 300), 2, 'u', g, g FROM generate_series(1, 501) g`, i.ID, e.p.ID)
	require.NoError(t, err)
	it, err := e.s.GetIssueTime(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Len(t, it.Reports, 500)
	assert.Equal(t, 1002, it.ReportedMinutes)
}

func TestTimeGetIssueTimeErrors(t *testing.T) {
	e := newIssueEnv(t, "TMI")
	_, err := e.s.GetIssueTime(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	i := e.issue(t, "a")
	e.report(t, i.ID, "2024-05-01", 5)
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	_, err = e.s.GetIssueTime(e.ctx, i.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestTimeSetIssueEstimate(t *testing.T) {
	e := newIssueEnv(t, "TEA")
	i := e.issue(t, "a")
	var before int64
	require.NoError(t, e.s.db.QueryRow(`SELECT update_at FROM wb_issues WHERE id=$1`, i.ID).Scan(&before))
	for _, m := range []int{0, 1, 59940} {
		require.NoError(t, e.s.SetIssueEstimate(e.ctx, i.ID, m))
		it, err := e.s.GetIssueTime(e.ctx, i.ID)
		require.NoError(t, err)
		assert.Equal(t, m, it.EstimateMinutes)
	}
	for _, m := range []int{-1, 59941} {
		assert.ErrorIs(t, e.s.SetIssueEstimate(e.ctx, i.ID, m), ErrInvalid)
	}
	it, err := e.s.GetIssueTime(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, 59940, it.EstimateMinutes)
	var after int64
	require.NoError(t, e.s.db.QueryRow(`SELECT update_at FROM wb_issues WHERE id=$1`, i.ID).Scan(&after))
	assert.Equal(t, before, after, "estimate must not change update_at")
}

func TestTimeSetIssueEstimateNotFound(t *testing.T) {
	e := newIssueEnv(t, "TEB")
	assert.ErrorIs(t, e.s.SetIssueEstimate(e.ctx, model.NewId(), 5), ErrNotFound)
	i := e.issue(t, "a")
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	assert.ErrorIs(t, e.s.SetIssueEstimate(e.ctx, i.ID, 5), ErrNotFound)
}

func TestTimePatchHappyPathBumpsUpdateAt(t *testing.T) {
	e := newIssueEnv(t, "TPA")
	i := e.issue(t, "a")
	r := e.report(t, i.ID, "2024-05-01", 30)
	_, err := e.s.db.Exec(`UPDATE wb_time_reports SET update_at = 1 WHERE id=$1`, r.ID)
	require.NoError(t, err)
	d, m, n := "2024-06-02", 45, "  new note "
	got, err := e.s.PatchTimeReport(e.ctx, r.ID, TimeReportPatch{WorkDate: &d, Minutes: &m, Note: &n})
	require.NoError(t, err)
	assert.Equal(t, "2024-06-02", got.WorkDate)
	assert.Equal(t, 45, got.Minutes)
	assert.Equal(t, "new note", got.Note)
	assert.Greater(t, got.UpdateAt, int64(1))
	assert.Equal(t, r.UserID, got.UserID)
	assert.Equal(t, r.CreatedBy, got.CreatedBy)
	assert.Equal(t, r.CreateAt, got.CreateAt)
	again, err := e.s.GetTimeReport(e.ctx, r.ID)
	require.NoError(t, err)
	assert.Equal(t, got, again)

	only := 10
	got, err = e.s.PatchTimeReport(e.ctx, r.ID, TimeReportPatch{Minutes: &only})
	require.NoError(t, err)
	assert.Equal(t, 10, got.Minutes)
	assert.Equal(t, "new note", got.Note)
	assert.Equal(t, "2024-06-02", got.WorkDate)
}

func TestTimePatchEmptyUnchanged(t *testing.T) {
	e := newIssueEnv(t, "TPB")
	i := e.issue(t, "a")
	r := e.report(t, i.ID, "2024-05-01", 30)
	_, err := e.s.db.Exec(`UPDATE wb_time_reports SET update_at = 1 WHERE id=$1`, r.ID)
	require.NoError(t, err)
	got, err := e.s.PatchTimeReport(e.ctx, r.ID, TimeReportPatch{})
	require.NoError(t, err)
	assert.Equal(t, int64(1), got.UpdateAt)
	assert.Equal(t, 30, got.Minutes)
	_, err = e.s.PatchTimeReport(e.ctx, model.NewId(), TimeReportPatch{})
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestTimePatchErrors(t *testing.T) {
	e := newIssueEnv(t, "TPC")
	i := e.issue(t, "a")
	r := e.report(t, i.ID, "2024-05-01", 30)
	s := func(v string) *string { return &v }
	n := func(v int) *int { return &v }
	bad := map[string]TimeReportPatch{
		"min 0":     {Minutes: n(0)},
		"min 1441":  {Minutes: n(1441)},
		"y1999":     {WorkDate: s("1999-12-31")},
		"y2100":     {WorkDate: s("2100-01-01")},
		"bad date":  {WorkDate: s("nope")},
		"note 501":  {Note: s(strings.Repeat("x", 501))},
		"good+bad":  {Minutes: n(5), Note: s(strings.Repeat("x", 501))},
		"note NULs": {Note: s("a\x00")},
	}
	for name, p := range bad {
		_, err := e.s.PatchTimeReport(e.ctx, r.ID, p)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	got, err := e.s.GetTimeReport(e.ctx, r.ID)
	require.NoError(t, err)
	assert.Equal(t, r, got)
	for _, p := range []TimeReportPatch{{Minutes: n(1)}, {Minutes: n(1440)}, {WorkDate: s("2000-01-01")}, {WorkDate: s("2099-12-31")}, {Note: s(strings.Repeat("x", 500))}, {Note: s("")}} {
		_, err := e.s.PatchTimeReport(e.ctx, r.ID, p)
		assert.NoError(t, err)
	}
	_, err = e.s.PatchTimeReport(e.ctx, model.NewId(), TimeReportPatch{Minutes: n(5)})
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestTimeDelete(t *testing.T) {
	e := newIssueEnv(t, "TDA")
	i := e.issue(t, "a")
	r := e.report(t, i.ID, "2024-05-01", 30)
	require.NoError(t, e.s.DeleteTimeReport(e.ctx, r.ID))
	_, err := e.s.GetTimeReport(e.ctx, r.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteTimeReport(e.ctx, r.ID), ErrNotFound)
}

func TestTimeListProjectTime(t *testing.T) {
	e := newIssueEnv(t, "TLA")
	i := e.issue(t, "first")
	live := e.issue(t, "second")
	gone := e.issue(t, "gone")
	require.NoError(t, e.s.SetIssueEstimate(e.ctx, i.ID, 77))
	r3 := e.report(t, i.ID, "2024-05-10", 3)
	r1 := e.report(t, live.ID, "2024-05-01", 1)
	r2 := e.report(t, i.ID, "2024-05-01", 2)
	e.report(t, i.ID, "2024-04-30", 9)
	e.report(t, i.ID, "2024-05-11", 9)
	e.report(t, gone.ID, "2024-05-05", 9)
	require.NoError(t, e.s.DeleteIssue(e.ctx, gone.ID))
	p2 := e.project(t, "TLB")
	sts := e.statuses(t, p2)
	oi := &Issue{ProjectID: p2.ID, Title: "x", StatusID: sts[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, oi))
	e.report(t, oi.ID, "2024-05-05", 9)
	_, err := e.s.db.Exec(`UPDATE wb_time_reports SET create_at = 10 WHERE id = $1`, r1.ID)
	require.NoError(t, err)
	_, err = e.s.db.Exec(`UPDATE wb_time_reports SET create_at = 20 WHERE id = $1`, r2.ID)
	require.NoError(t, err)

	rows, trunc, err := e.s.ListProjectTime(e.ctx, e.p.ID, "2024-05-01", "2024-05-10")
	require.NoError(t, err)
	assert.False(t, trunc)
	require.Len(t, rows, 3)
	assert.Equal(t, []string{r1.ID, r2.ID, r3.ID}, []string{rows[0].ID, rows[1].ID, rows[2].ID})
	assert.Equal(t, live.Number, rows[0].IssueNumber)
	assert.Equal(t, "second", rows[0].IssueTitle)
	assert.Equal(t, 0, rows[0].IssueEstimateMinutes)
	assert.Equal(t, i.Number, rows[1].IssueNumber)
	assert.Equal(t, "first", rows[1].IssueTitle)
	assert.Equal(t, 77, rows[1].IssueEstimateMinutes)
	assert.Equal(t, "2024-05-10", rows[2].WorkDate)
	assert.Equal(t, e.p.ID, rows[2].ProjectID)

	rows, trunc, err = e.s.ListProjectTime(e.ctx, e.p.ID, "2023-01-01", "2023-01-02")
	require.NoError(t, err)
	assert.False(t, trunc)
	assert.NotNil(t, rows)
	assert.Empty(t, rows)
}

func TestTimeListProjectTimeRangeErrors(t *testing.T) {
	e := newIssueEnv(t, "TLC")
	for name, ft := range map[string][2]string{
		"bad from":    {"x", "2024-01-01"},
		"bad to":      {"2024-01-01", "y"},
		"from > to":   {"2024-01-02", "2024-01-01"},
		"span 367":    {"2024-01-01", "2025-01-02"},
		"empty dates": {"", ""},
	} {
		_, _, err := e.s.ListProjectTime(e.ctx, e.p.ID, ft[0], ft[1])
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	// 2024 is a leap year: 2024-01-01 to 2025-01-01 is 366 days apart.
	_, _, err := e.s.ListProjectTime(e.ctx, e.p.ID, "2024-01-01", "2025-01-01")
	assert.NoError(t, err)
	_, _, err = e.s.ListProjectTime(e.ctx, e.p.ID, "2024-01-01", "2024-01-01")
	assert.NoError(t, err)
}

func TestTimeListProjectTimeTruncatesAt5000(t *testing.T) {
	e := newIssueEnv(t, "TLD")
	i := e.issue(t, "a")
	ins := func(n int) {
		_, err := e.s.db.Exec(`INSERT INTO wb_time_reports (id, issue_id, project_id, user_id, work_date, minutes, created_by, create_at, update_at)
			SELECT 'x' || lpad(g::text, 6, '0'), $1, $2, 'u', DATE '2024-03-01', 1, 'u', g, g FROM generate_series(1, $3::int) g`, i.ID, e.p.ID, n)
		require.NoError(t, err)
	}
	ins(5000)
	rows, trunc, err := e.s.ListProjectTime(e.ctx, e.p.ID, "2024-03-01", "2024-03-01")
	require.NoError(t, err)
	assert.Len(t, rows, 5000)
	assert.False(t, trunc)
	_, err = e.s.db.Exec(`INSERT INTO wb_time_reports (id, issue_id, project_id, user_id, work_date, minutes, created_by, create_at, update_at)
		VALUES ('x999999', $1, $2, 'u', '2024-03-01', 1, 'u', 99999, 99999)`, i.ID, e.p.ID)
	require.NoError(t, err)
	rows, trunc, err = e.s.ListProjectTime(e.ctx, e.p.ID, "2024-03-01", "2024-03-01")
	require.NoError(t, err)
	assert.Len(t, rows, 5000)
	assert.True(t, trunc)
	assert.NotEqual(t, "x999999", rows[4999].ID, "newest create_at is the one cut off")
}

func TestTimeReportOfSoftDeletedIssueIsNotFound(t *testing.T) {
	e := newIssueEnv(t, "TSD")
	i := e.issue(t, "a")
	r := e.report(t, i.ID, "2024-05-01", 30)
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	_, err := e.s.GetTimeReport(e.ctx, r.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	m := 5
	_, err = e.s.PatchTimeReport(e.ctx, r.ID, TimeReportPatch{Minutes: &m})
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.PatchTimeReport(e.ctx, r.ID, TimeReportPatch{})
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteTimeReport(e.ctx, r.ID), ErrNotFound)
	var minutes int
	require.NoError(t, e.s.db.QueryRow(`SELECT minutes FROM wb_time_reports WHERE id=$1`, r.ID).Scan(&minutes))
	assert.Equal(t, 30, minutes, "row untouched")
}
