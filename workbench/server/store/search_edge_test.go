package store

import (
	"math"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// seIssue creates a live issue in project p of env e.
func seIssue(t *testing.T, e *issueEnv, p *Project, sts []*Status, title, desc string) *Issue {
	t.Helper()
	i := &Issue{ProjectID: p.ID, Title: title, Description: desc, StatusID: sts[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, i))
	return i
}

func seNew(t *testing.T, e *issueEnv, title, desc string) *Issue {
	t.Helper()
	return seIssue(t, e, e.p, e.sts, title, desc)
}

func seAt(t *testing.T, e *issueEnv, i *Issue, at int64) {
	t.Helper()
	_, err := e.s.db.Exec(`UPDATE wb_issues SET update_at = $1 WHERE id = $2`, at, i.ID)
	require.NoError(t, err)
}

func seSearch(t *testing.T, e *issueEnv, q string, page, perPage int) []*Issue {
	t.Helper()
	got, err := e.s.SearchIssues(e.ctx, e.team, q, page, perPage)
	require.NoError(t, err, q)
	require.NotNil(t, got, q)
	return got
}

func seIDs(in []*Issue) []string {
	out := []string{}
	for _, i := range in {
		out = append(out, i.ID)
	}
	return out
}

func seTitles(t *testing.T, e *issueEnv, q string) []string {
	t.Helper()
	out := []string{}
	for _, i := range seSearch(t, e, q, 0, 0) {
		out = append(out, i.Title)
	}
	return out
}

func TestSeEscaping(t *testing.T) {
	e := newIssueEnv(t, "SEE")
	for _, title := range []string{`a\b`, `a\\b`, `50%`, `50%%`, `x_y`, `\%lit`, `ab`, `plain`} {
		seNew(t, e, title, "")
	}
	cases := map[string][]string{
		`\`:   {`a\b`, `a\\b`, `\%lit`},
		`\\`:  {`a\\b`},
		`%`:   {`50%`, `50%%`, `\%lit`},
		`%%`:  {`50%%`},
		`_`:   {`x_y`},
		`\%`:  {`\%lit`},
		`a\`:  {`a\b`, `a\\b`}, // trailing backslash must not escape the closing %
		`\b`:  {`a\b`, `a\\b`},
		`a%b`: {},
		`a_b`: {},
	}
	for q, want := range cases {
		assert.ElementsMatch(t, want, seTitles(t, e, q), "q=%q", q)
	}
}

func TestSeWhitespace(t *testing.T) {
	e := newIssueEnv(t, "SEW")
	seNew(t, e, "fix login", "")
	seNew(t, e, "abcdef", "")

	// inner newline/tab is literal, not a space
	assert.Empty(t, seTitles(t, e, "fix\nlogin"))
	assert.Empty(t, seTitles(t, e, "fix\tlogin"))
	assert.Equal(t, []string{"fix login"}, seTitles(t, e, "fix login"))

	// outer whitespace is trimmed: "abc " would not match "abcdef"
	assert.Equal(t, []string{"abcdef"}, seTitles(t, e, " \t\nabc \r\n"))

	// "SEW-1 " trims to a key and ranks SEW-1 first
	got := seSearch(t, e, "SEW-1 ", 0, 0)
	require.Len(t, got, 1)
	assert.Equal(t, int64(1), got[0].Number)
	got = seSearch(t, e, "\tsew-2\n", 0, 0)
	require.Len(t, got, 1)
	assert.Equal(t, "abcdef", got[0].Title)
}

func TestSeKeyOrderExactThenUpdateAt(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	exact := seNew(t, e, "one", "")
	mention := seNew(t, e, "mentions tsk-1 here", "")
	for n := 3; n <= 9; n++ {
		seNew(t, e, "filler", "")
	}
	ten := seNew(t, e, "about TSK-10", "")
	eleven := seNew(t, e, "about TSK-11", "")
	desc := seNew(t, e, "other", "the bug in tsk-1 again")
	seAt(t, e, exact, 1) // oldest, must still be first
	seAt(t, e, mention, 100)
	seAt(t, e, ten, 300)
	seAt(t, e, eleven, 200)
	seAt(t, e, desc, 400)

	for _, q := range []string{"TSK-1", "tsk-1", "Tsk-1"} {
		got := seSearch(t, e, q, 0, 0)
		assert.Equal(t, []string{exact.ID, desc.ID, ten.ID, eleven.ID, mention.ID}, seIDs(got), q)
	}
	// exact key must not also pull TSK-10/TSK-11 by number
	got := seSearch(t, e, "TSK-10", 0, 0)
	assert.Equal(t, []string{ten.ID}, seIDs(got))
}

func TestSeLeadingZeroIsText(t *testing.T) {
	e := newIssueEnv(t, "TLZ")
	seNew(t, e, "one", "")
	ref := seNew(t, e, "see tlz-01 now", "")
	got := seSearch(t, e, "tlz-01", 0, 0)
	assert.Equal(t, []string{ref.ID}, seIDs(got))
	assert.Equal(t, []string{ref.ID}, seIDs(seSearch(t, e, "TLZ-0", 0, 0))) // number 0 is not a key: text only
	assert.Empty(t, seSearch(t, e, "TLZ-00", 0, 0))
}

func TestSeKeyScope(t *testing.T) {
	e := newIssueEnv(t, "SKS")
	gone := seNew(t, e, "SKS-1 self", "")
	require.NoError(t, e.s.DeleteIssue(e.ctx, gone.ID))
	assert.Empty(t, seSearch(t, e, "SKS-1", 0, 0))

	// deleted project, then a new live project with the same identifier
	p := e.project(t, "DED")
	sts := e.statuses(t, p)
	old := seIssue(t, e, p, sts, "old DED-1", "")
	require.NoError(t, e.s.DeleteProject(e.ctx, p.ID))
	assert.Empty(t, seSearch(t, e, "DED-1", 0, 0))
	p2 := e.project(t, "DED")
	sts2 := e.statuses(t, p2)
	fresh := seIssue(t, e, p2, sts2, "fresh", "")
	got := seSearch(t, e, "DED-1", 0, 0)
	assert.Equal(t, []string{fresh.ID}, seIDs(got))
	_ = old

	// same identifier in another team of the same store
	p3 := newProject(model.NewId(), "SKS")
	require.NoError(t, e.s.CreateProject(e.ctx, p3))
	sts3 := e.statuses(t, p3)
	seIssue(t, e, p3, sts3, "foreign SKS-1", "")
	assert.Empty(t, seSearch(t, e, "SKS-1", 0, 0))
	// identifier that only exists in the other team
	p4 := newProject(model.NewId(), "ZZQ")
	require.NoError(t, e.s.CreateProject(e.ctx, p4))
	seIssue(t, e, p4, e.statuses(t, p4), "foreign", "")
	assert.Empty(t, seSearch(t, e, "ZZQ-1", 0, 0))
}

func TestSeLongKeys(t *testing.T) {
	e := newIssueEnv(t, "LNG")
	_, err := e.s.db.Exec(`UPDATE wb_projects SET seq = 999999999999999998 WHERE id = $1`, e.p.ID)
	require.NoError(t, err)
	big := seNew(t, e, "big", "")
	require.Equal(t, int64(999999999999999999), big.Number)

	got := seSearch(t, e, "LNG-999999999999999999", 0, 0) // 18 digits: key
	assert.Equal(t, []string{big.ID}, seIDs(got))

	text := seNew(t, e, "ref LNG-1000000000000000000", "")
	got = seSearch(t, e, "LNG-1000000000000000000", 0, 0) // 19 digits: plain text
	assert.Equal(t, []string{text.ID}, seIDs(got))
	got = seSearch(t, e, "LNG-9223372036854775808", 0, 0) // > MaxInt64: plain text, no error
	assert.Empty(t, got)
}

func TestSeTieOrderStableAcrossPages(t *testing.T) {
	e := newIssueEnv(t, "TIE")
	var all []string
	for k := 0; k < 3; k++ {
		i := seNew(t, e, "tie hit", "")
		seAt(t, e, i, 42)
		all = append(all, i.ID)
	}
	want := sortedCopy(all)
	assert.Equal(t, want, seIDs(seSearch(t, e, "tie", 0, 0)))
	var paged []string
	for p := 0; p < 4; p++ {
		r := seSearch(t, e, "tie", p, 1)
		if p < 3 {
			require.Len(t, r, 1, p)
		} else {
			assert.Empty(t, r)
		}
		paged = append(paged, seIDs(r)...)
	}
	assert.Equal(t, want, paged)
	assert.Equal(t, want[1:2], seIDs(seSearch(t, e, "tie", 1, 1)))
}

func TestSePagingOverflowBoundary(t *testing.T) {
	e := newIssueEnv(t, "POB")
	seNew(t, e, "hit", "")
	for _, c := range []struct{ page, per int }{
		{math.MaxInt, 0}, {math.MaxInt, 200}, {math.MaxInt / 200, 200}, {math.MaxInt/200 + 1, 200},
		{math.MaxInt / 60, -1}, {math.MaxInt/60 + 1, 0}, {math.MaxInt, 201},
	} {
		r, err := e.s.SearchIssues(e.ctx, e.team, "hit", c.page, c.per)
		require.NoError(t, err, c)
		assert.NotNil(t, r, c)
		assert.Empty(t, r, c)
	}
	assert.Len(t, seSearch(t, e, "hit", math.MinInt, 1), 1)
}

func TestSeLengthLimits(t *testing.T) {
	e := newIssueEnv(t, "SLL")
	emoji := strings.Repeat("\U0001F600", 256)
	i := seNew(t, e, emoji, "")
	assert.Equal(t, []string{i.ID}, seIDs(seSearch(t, e, emoji, 0, 0)))
	assert.Equal(t, []string{i.ID}, seIDs(seSearch(t, e, "  "+emoji+"\n", 0, 0))) // trimmed before counting

	for name, q := range map[string]string{
		"257 emoji":     emoji + "\U0001F600",
		"129 combining": strings.Repeat("é", 129), // 258 runes, 129 graphemes
		"empty team":    "",
	} {
		team := e.team
		if name == "empty team" {
			team, q = "", "x"
		}
		_, err := e.s.SearchIssues(e.ctx, team, q, 0, 0)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	_, err := e.s.SearchIssues(e.ctx, e.team, strings.Repeat("é", 128), 0, 0) // 256 runes
	assert.NoError(t, err)
	_, err = e.s.SearchIssues(e.ctx, e.team, "\x00", 0, 0)
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.SearchIssues(e.ctx, e.team, " \x00 ", 0, 0)
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestSeTextForms(t *testing.T) {
	e := newIssueEnv(t, "STF")
	login := seNew(t, e, "LOGIN page", "")
	strasse := seNew(t, e, "Straße", "")
	nfc := seNew(t, e, "café", "")

	assert.Equal(t, []string{login.ID}, seIDs(seSearch(t, e, "login", 0, 0)))
	assert.Equal(t, []string{strasse.ID}, seIDs(seSearch(t, e, "STRAßE", 0, 0)))
	// Observed DB behaviour: ILIKE folds per character, no ß -> ss expansion
	// and no Unicode normalization.
	assert.Empty(t, seSearch(t, e, "STRASSE", 0, 0), "ß vs SS")
	assert.Empty(t, seSearch(t, e, "strasse", 0, 0), "ß vs ss")
	assert.Empty(t, seSearch(t, e, "café", 0, 0), "NFD query vs NFC title")
	_ = nfc
}

func TestSeEmptyDescriptionVsTitle(t *testing.T) {
	e := newIssueEnv(t, "SED")
	byTitle := seNew(t, e, "needle", "")
	byDesc := seNew(t, e, "other", "a needle here")
	seNew(t, e, "empty", "")
	seAt(t, e, byTitle, 10)
	seAt(t, e, byDesc, 20)
	assert.Equal(t, []string{byDesc.ID, byTitle.ID}, seIDs(seSearch(t, e, "NEEDLE", 0, 0)))
	assert.Empty(t, seSearch(t, e, "a needle here x", 0, 0))
}

func TestSeResultShape(t *testing.T) {
	f := newMetaFx(t, "SRS")
	bare := f.newIssue("", "", nil)
	bare.Title = "shape bare"
	require.NoError(t, f.s.CreateIssue(f.ctx, bare))
	full := f.newIssue(f.m.ID, f.c.ID, []string{f.ls[1].ID})
	full.Title = "shape full"
	require.NoError(t, f.s.CreateIssue(f.ctx, full))

	got := seSearch(t, f.issueEnv, "shape", 0, 0)
	require.Len(t, got, 2)
	by := map[string]*Issue{}
	for _, i := range got {
		by[i.ID] = i
	}
	b := by[bare.ID]
	require.NotNil(t, b)
	assert.NotNil(t, b.LabelIDs)
	assert.Equal(t, []string{}, b.LabelIDs)
	assert.Equal(t, "", b.MilestoneID)
	assert.Equal(t, "", b.ComponentID)
	fu := by[full.ID]
	require.NotNil(t, fu)
	assert.Equal(t, f.m.ID, fu.MilestoneID)
	assert.Equal(t, f.c.ID, fu.ComponentID)
	assert.Equal(t, []string{f.ls[1].ID}, fu.LabelIDs)
	assert.Equal(t, f.p.ID, fu.ProjectID)
	assert.Equal(t, int64(2), fu.Number)
	assert.NotZero(t, fu.CreateAt)
	assert.Zero(t, fu.DeleteAt)
}

func TestSePerformanceAndPageSize(t *testing.T) {
	if testing.Short() {
		t.Skip("slow")
	}
	e := newIssueEnv(t, "SPF")
	for k := 0; k < 1000; k++ {
		seNew(t, e, "common word "+model.NewId(), "")
	}
	start := time.Now()
	got := seSearch(t, e, "common", 0, 200)
	assert.Less(t, time.Since(start), budget(2*time.Second))
	assert.Len(t, got, 200)
	assert.Len(t, seSearch(t, e, "common", 0, 201), 200)
	assert.Len(t, seSearch(t, e, "common", 0, 0), 60)
	assert.Len(t, seSearch(t, e, "common", 0, -1), 60)
	assert.Len(t, seSearch(t, e, "common", 4, 200), 200)
	assert.Empty(t, seSearch(t, e, "common", 5, 200))
}

func TestSeConcurrentDeletes(t *testing.T) {
	e := newIssueEnv(t, "SCD")
	var live []*Issue
	for k := 0; k < 40; k++ {
		live = append(live, seNew(t, e, "racing needle", ""))
	}
	var wg sync.WaitGroup
	errs := make(chan error, 1000)
	done := make(chan struct{})
	wg.Add(1)
	go func() {
		defer wg.Done()
		defer close(done)
		for _, i := range live {
			if err := e.s.DeleteIssue(e.ctx, i.ID); err != nil {
				errs <- err
			}
		}
	}()
	for g := 0; g < 3; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				r, err := e.s.SearchIssues(e.ctx, e.team, "needle", 0, 200)
				if err != nil {
					errs <- err
					return
				}
				if r == nil || len(r) > 40 {
					errs <- assert.AnError
					return
				}
				select {
				case <-done:
					return
				default:
				}
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		assert.NoError(t, err)
	}
	assert.Empty(t, seSearch(t, e, "needle", 0, 0))
}
