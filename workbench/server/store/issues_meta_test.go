package store

import (
	"encoding/json"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type metaFx struct {
	*issueEnv
	m  *Milestone
	c  *Component
	ls []*Label
}

func newMetaFx(t *testing.T, ident string) *metaFx {
	t.Helper()
	e := newIssueEnv(t, ident)
	by := model.NewId()
	f := &metaFx{issueEnv: e, m: &Milestone{ProjectID: e.p.ID, Name: "m", CreatedBy: by}, c: &Component{ProjectID: e.p.ID, Name: "c", CreatedBy: by}}
	require.NoError(t, e.s.CreateMilestone(e.ctx, f.m))
	require.NoError(t, e.s.CreateComponent(e.ctx, f.c))
	f.ls = f.labels(t, e.team, 3)
	return f
}

func (f *metaFx) labels(t *testing.T, team string, n int) []*Label {
	t.Helper()
	var out []*Label
	for i := 0; i < n; i++ {
		l := &Label{TeamID: team, Name: model.NewId(), Color: "#000000", CreatedBy: model.NewId()}
		require.NoError(t, f.s.CreateLabel(f.ctx, l))
		out = append(out, l)
	}
	return out
}

func ids(ls []*Label) []string {
	out := []string{}
	for _, l := range ls {
		out = append(out, l.ID)
	}
	sort.Strings(out)
	return out
}

func (f *metaFx) newIssue(milestone, component string, labels []string) *Issue {
	return &Issue{ProjectID: f.p.ID, Title: "t", StatusID: f.sts[0].ID, CreatedBy: model.NewId(), MilestoneID: milestone, ComponentID: component, LabelIDs: labels}
}

func TestIssueMetaDefaultsAndJSON(t *testing.T) {
	e := newIssueEnv(t, "IMD")
	i := e.issue(t, "plain")
	got, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{}, got.LabelIDs)
	assert.Equal(t, "", got.MilestoneID)
	b, err := json.Marshal(got)
	require.NoError(t, err)
	assert.Contains(t, string(b), `"label_ids":[]`)
	assert.Contains(t, string(b), `"milestone_id":""`)
	assert.Contains(t, string(b), `"component_id":""`)
}

func TestIssueCreateWithMeta(t *testing.T) {
	f := newMetaFx(t, "ICM")
	i := f.newIssue(f.m.ID, f.c.ID, []string{f.ls[2].ID, f.ls[0].ID, f.ls[2].ID})
	require.NoError(t, f.s.CreateIssue(f.ctx, i))
	assert.Equal(t, sortedCopy([]string{f.ls[0].ID, f.ls[2].ID}), i.LabelIDs)

	for name, get := range map[string]func() (*Issue, error){
		"id":  func() (*Issue, error) { return f.s.GetIssue(f.ctx, i.ID) },
		"key": func() (*Issue, error) { return f.s.GetIssueByKey(f.ctx, f.team, "ICM-1") },
	} {
		got, err := get()
		require.NoError(t, err, name)
		assert.Equal(t, f.m.ID, got.MilestoneID, name)
		assert.Equal(t, f.c.ID, got.ComponentID, name)
		assert.Equal(t, sortedCopy([]string{f.ls[0].ID, f.ls[2].ID}), got.LabelIDs, name)
	}
	list, err := f.s.ListIssues(f.ctx, f.p.ID, IssueFilter{})
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, f.m.ID, list[0].MilestoneID)
	assert.Len(t, list[0].LabelIDs, 2)
}

func sortedCopy(in []string) []string {
	out := append([]string{}, in...)
	sort.Strings(out)
	return out
}

func TestIssueCreateMetaRejections(t *testing.T) {
	f := newMetaFx(t, "ICR")
	other := f.project(t, "ICS")
	om := &Milestone{ProjectID: other.ID, Name: "om", CreatedBy: model.NewId()}
	oc := &Component{ProjectID: other.ID, Name: "oc", CreatedBy: model.NewId()}
	require.NoError(t, f.s.CreateMilestone(f.ctx, om))
	require.NoError(t, f.s.CreateComponent(f.ctx, oc))
	foreign := f.labels(t, model.NewId(), 1)[0]

	cases := map[string]*Issue{
		"foreign milestone": f.newIssue(om.ID, "", nil),
		"foreign component": f.newIssue("", oc.ID, nil),
		"unknown milestone": f.newIssue(model.NewId(), "", nil),
		"bad milestone id":  f.newIssue("x", "", nil),
		"foreign label":     f.newIssue("", "", []string{f.ls[0].ID, foreign.ID}),
		"unknown label":     f.newIssue("", "", []string{model.NewId()}),
		"bad label id":      f.newIssue("", "", []string{"x"}),
	}
	for name, i := range cases {
		assert.ErrorIs(t, f.s.CreateIssue(f.ctx, i), ErrInvalid, name)
	}
	assert.Equal(t, 0, countRows(t, f.s, "wb_issues"))
	assert.Equal(t, 0, countRows(t, f.s, "wb_issue_labels"))

	// a failed create must not burn an issue number
	i := f.newIssue("", "", nil)
	require.NoError(t, f.s.CreateIssue(f.ctx, i))
	assert.Equal(t, int64(1), i.Number)
}

func TestIssueLabelLimit(t *testing.T) {
	f := newMetaFx(t, "ILL")
	ls := f.labels(t, f.team, 21)
	assert.ErrorIs(t, f.s.CreateIssue(f.ctx, f.newIssue("", "", ids(ls))), ErrInvalid)
	assert.ErrorIs(t, f.s.CreateIssue(f.ctx, f.newIssue("", "", append(ids(ls), ids(ls)...))), ErrInvalid)
	i := f.newIssue("", "", ids(ls[:20]))
	require.NoError(t, f.s.CreateIssue(f.ctx, i))
	assert.Len(t, i.LabelIDs, 20)
	// 21 entries but only 20 distinct: deduped, accepted
	j := f.newIssue("", "", append(ids(ls[:20]), ls[0].ID))
	require.NoError(t, f.s.CreateIssue(f.ctx, j))
	assert.Len(t, j.LabelIDs, 20)

	extra := ls[20].ID
	all := append(ids(ls[:20]), extra)
	_, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &all})
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestIssuePatchMeta(t *testing.T) {
	f := newMetaFx(t, "IPM")
	i := f.issue(t, "x")
	time.Sleep(2 * time.Millisecond)

	lab := []string{f.ls[1].ID, f.ls[0].ID}
	p, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{MilestoneID: &f.m.ID, ComponentID: &f.c.ID, LabelIDs: &lab})
	require.NoError(t, err)
	assert.Equal(t, f.m.ID, p.MilestoneID)
	assert.Equal(t, f.c.ID, p.ComponentID)
	assert.Equal(t, sortedCopy(lab), p.LabelIDs)
	assert.Greater(t, p.UpdateAt, i.UpdateAt)
	got, err := f.s.GetIssue(f.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, p, got)

	// same values (label order differs, duplicates) do not bump
	time.Sleep(2 * time.Millisecond)
	same := []string{f.ls[0].ID, f.ls[1].ID, f.ls[0].ID}
	q, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{MilestoneID: &f.m.ID, ComponentID: &f.c.ID, LabelIDs: &same})
	require.NoError(t, err)
	assert.Equal(t, p.UpdateAt, q.UpdateAt)
	got, _ = f.s.GetIssue(f.ctx, i.ID)
	assert.Equal(t, p.UpdateAt, got.UpdateAt)

	// replace labels: drop one, add one
	repl := []string{f.ls[1].ID, f.ls[2].ID}
	r, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &repl})
	require.NoError(t, err)
	assert.Equal(t, sortedCopy(repl), r.LabelIDs)
	assert.Greater(t, r.UpdateAt, p.UpdateAt)
	assert.Equal(t, 2, countRows(t, f.s, "wb_issue_labels"))

	// a title patch alongside same meta still bumps (existing semantics)
	time.Sleep(2 * time.Millisecond)
	title := "y"
	s, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{Title: &title, MilestoneID: &f.m.ID})
	require.NoError(t, err)
	assert.Greater(t, s.UpdateAt, r.UpdateAt)

	// clear each
	empty, none := []string{}, ""
	time.Sleep(2 * time.Millisecond)
	c, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{MilestoneID: &none})
	require.NoError(t, err)
	assert.Equal(t, "", c.MilestoneID)
	assert.Equal(t, f.c.ID, c.ComponentID)
	c, err = f.s.PatchIssue(f.ctx, i.ID, IssuePatch{ComponentID: &none})
	require.NoError(t, err)
	assert.Equal(t, "", c.ComponentID)
	c, err = f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &empty})
	require.NoError(t, err)
	assert.Equal(t, []string{}, c.LabelIDs)
	assert.Equal(t, 0, countRows(t, f.s, "wb_issue_labels"))
}

func TestIssuePatchMetaRejections(t *testing.T) {
	f := newMetaFx(t, "IPR")
	other := f.project(t, "IPS")
	om := &Milestone{ProjectID: other.ID, Name: "om", CreatedBy: model.NewId()}
	oc := &Component{ProjectID: other.ID, Name: "oc", CreatedBy: model.NewId()}
	require.NoError(t, f.s.CreateMilestone(f.ctx, om))
	require.NoError(t, f.s.CreateComponent(f.ctx, oc))
	foreign := []string{f.labels(t, model.NewId(), 1)[0].ID}
	unknown := []string{model.NewId()}
	i := f.issue(t, "x")
	bad := "zz"

	for name, p := range map[string]IssuePatch{
		"foreign milestone": {MilestoneID: &om.ID},
		"foreign component": {ComponentID: &oc.ID},
		"foreign label":     {LabelIDs: &foreign},
		"unknown label":     {LabelIDs: &unknown},
		"bad milestone":     {MilestoneID: &bad},
	} {
		_, err := f.s.PatchIssue(f.ctx, i.ID, p)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	got, err := f.s.GetIssue(f.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, i.UpdateAt, got.UpdateAt)
}

func TestIssueMetaDeleteReflected(t *testing.T) {
	f := newMetaFx(t, "IMX")
	i := f.newIssue(f.m.ID, f.c.ID, ids(f.ls[:2]))
	require.NoError(t, f.s.CreateIssue(f.ctx, i))

	_, err := f.s.DeleteMilestone(f.ctx, f.m.ID)
	require.NoError(t, err)
	_, err = f.s.DeleteComponent(f.ctx, f.c.ID)
	require.NoError(t, err)
	_, err = f.s.DeleteLabel(f.ctx, f.ls[0].ID)
	require.NoError(t, err)
	got, err := f.s.GetIssue(f.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, "", got.MilestoneID)
	assert.Equal(t, "", got.ComponentID)
	assert.Equal(t, []string{f.ls[1].ID}, got.LabelIDs)
}

// raceRounds runs a and b together 20 times and fails on a deadlock-class
// error or when all rounds exceed the time budget.
func raceRounds(t *testing.T, round func(i int) (a, b func() error)) {
	t.Helper()
	done := make(chan struct{})
	go func() {
		defer close(done)
		for r := 0; r < 20; r++ {
			fa, fb := round(r)
			start := make(chan struct{})
			errs := make([]error, 2)
			var wg sync.WaitGroup
			for k, fn := range []func() error{fa, fb} {
				wg.Add(1)
				go func() {
					defer wg.Done()
					<-start
					errs[k] = fn()
				}()
			}
			close(start)
			wg.Wait()
			for _, err := range errs {
				if err != nil {
					assert.NotErrorIs(t, err, ErrRetry, "deadlock in round %d", r)
				}
			}
			if t.Failed() {
				return
			}
		}
	}()
	select {
	case <-done:
	case <-time.After(budget(10 * time.Second)):
		t.Fatal("concurrent rounds did not finish in time (deadlock?)")
	}
}

func TestConcurrentLabelDeleteVsPatch(t *testing.T) {
	f := newMetaFx(t, "CLD")
	raceRounds(t, func(int) (func() error, func() error) {
		l := f.labels(t, f.team, 1)[0]
		i := f.issue(t, "x")
		return func() error {
				_, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &[]string{l.ID}})
				if err != nil {
					assert.ErrorIs(t, err, ErrInvalid)
				}
				return err
			}, func() error {
				_, err := f.s.DeleteLabel(f.ctx, l.ID)
				assert.NoError(t, err)
				return err
			}
	})
	var dangling int
	require.NoError(t, f.s.db.QueryRow(`SELECT count(*) FROM wb_issue_labels il LEFT JOIN wb_labels l ON l.id = il.label_id WHERE l.id IS NULL`).Scan(&dangling))
	assert.Zero(t, dangling)
	assert.Equal(t, 0, countRows(t, f.s, "wb_issue_labels"))
}

func TestConcurrentMilestoneDeleteVsPatch(t *testing.T) {
	f := newMetaFx(t, "CMD")
	kinds := []struct {
		name  string
		mk    func() string
		patch func(id string) IssuePatch
		del   func(id string) error
		col   string
	}{
		{"milestone", func() string {
			m := &Milestone{ProjectID: f.p.ID, Name: model.NewId(), CreatedBy: model.NewId()}
			require.NoError(t, f.s.CreateMilestone(f.ctx, m))
			return m.ID
		}, func(id string) IssuePatch { return IssuePatch{MilestoneID: &id} },
			func(id string) error { _, err := f.s.DeleteMilestone(f.ctx, id); return err }, "milestone_id"},
		{"component", func() string {
			c := &Component{ProjectID: f.p.ID, Name: model.NewId(), CreatedBy: model.NewId()}
			require.NoError(t, f.s.CreateComponent(f.ctx, c))
			return c.ID
		}, func(id string) IssuePatch { return IssuePatch{ComponentID: &id} },
			func(id string) error { _, err := f.s.DeleteComponent(f.ctx, id); return err }, "component_id"},
	}
	for _, k := range kinds {
		t.Run(k.name, func(t *testing.T) {
			var issues []string
			raceRounds(t, func(int) (func() error, func() error) {
				id := k.mk()
				i := f.issue(t, "x")
				issues = append(issues, i.ID)
				return func() error {
						_, err := f.s.PatchIssue(f.ctx, i.ID, k.patch(id))
						if err != nil {
							assert.ErrorIs(t, err, ErrInvalid)
						}
						return err
					}, func() error {
						err := k.del(id)
						assert.NoError(t, err)
						return err
					}
			})
			var dangling int
			require.NoError(t, f.s.db.QueryRow(`SELECT count(*) FROM wb_issues WHERE `+k.col+` <> ''`).Scan(&dangling))
			assert.Zero(t, dangling, "issue left pointing at a deleted "+k.name)
		})
	}
}
