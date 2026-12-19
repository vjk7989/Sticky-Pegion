package store

import (
	"sort"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type appEnv struct {
	*contactEnv
	v     *Vacancy
	other *Vacancy
	p     *Contact
}

func newAppEnv(t *testing.T) *appEnv {
	t.Helper()
	e := newContactEnv(t)
	return &appEnv{
		contactEnv: e,
		v:          newVacancy(t, e.s, e.team, "Dev", "Applied", "Interview", "Offer"),
		other:      newVacancy(t, e.s, e.team, "Ops", "Applied"),
		p:          e.contact(t, ContactPerson, "Pat", ""),
	}
}

func (e *appEnv) draft() *Application {
	return &Application{TeamID: e.team, VacancyID: e.v.ID, StageID: e.v.Stages[0].ID, CandidateID: e.p.ID, CreatedBy: e.user}
}

func (e *appEnv) app(t *testing.T, mut func(*Application)) *Application {
	t.Helper()
	a := e.draft()
	if mut != nil {
		mut(a)
	}
	require.NoError(t, e.s.CreateApplication(e.ctx, a))
	return a
}

func (e *appEnv) getApp(t *testing.T, id string) *Application {
	t.Helper()
	a, err := e.s.GetApplication(e.ctx, id)
	require.NoError(t, err)
	return a
}

func (e *appEnv) setAppTimes(t *testing.T, id string, at int64) {
	t.Helper()
	_, err := e.s.db.Exec(`UPDATE wb_applications SET create_at = $2, update_at = $2 WHERE id = $1`, id, at)
	require.NoError(t, err)
}

func appIDs(as []*Application) []string {
	out := make([]string, 0, len(as))
	for _, a := range as {
		out = append(out, a.ID)
	}
	return out
}

// ---- CreateApplication ----

func TestApplicationEdgeCreateFillsFields(t *testing.T) {
	e := newAppEnv(t)
	a := e.app(t, nil)
	assert.True(t, model.IsValidId(a.ID))
	assert.NotZero(t, a.CreateAt)
	assert.Equal(t, a.CreateAt, a.UpdateAt)
	assert.Equal(t, ApplicationActive, a.Status)
	assert.Equal(t, *a, *e.getApp(t, a.ID))
}

func TestApplicationEdgeCreateRefsInvalid(t *testing.T) {
	e := newAppEnv(t)
	foreignTeam := model.NewId()
	foreignVac := newVacancy(t, e.s, foreignTeam, "Foreign", "S")
	org := e.contact(t, ContactOrganization, "Acme", "")
	foreignPerson, err := e.newContact(foreignTeam, ContactPerson, "Far", "")
	require.NoError(t, err)

	cases := []struct {
		name  string
		mut   func(*Application)
		field string
	}{
		{"stage of another vacancy", func(a *Application) { a.StageID = e.other.Stages[0].ID }, "stage_id"},
		{"missing stage", func(a *Application) { a.StageID = model.NewId() }, "stage_id"},
		{"empty stage", func(a *Application) { a.StageID = "" }, "stage_id"},
		{"malformed stage", func(a *Application) { a.StageID = "not-an-id" }, "stage_id"},
		{"stage id is the vacancy id", func(a *Application) { a.StageID = e.v.ID }, "stage_id"},
		{"vacancy of another team", func(a *Application) { a.VacancyID, a.StageID = foreignVac.ID, foreignVac.Stages[0].ID }, "vacancy_id"},
		{"missing vacancy", func(a *Application) { a.VacancyID = model.NewId() }, "vacancy_id"},
		{"empty vacancy", func(a *Application) { a.VacancyID = "" }, "vacancy_id"},
		{"malformed vacancy", func(a *Application) { a.VacancyID = "../../etc" }, "vacancy_id"},
		{"candidate is an organization", func(a *Application) { a.CandidateID = org.ID }, "candidate_id"},
		{"candidate of another team", func(a *Application) { a.CandidateID = foreignPerson.ID }, "candidate_id"},
		{"missing candidate", func(a *Application) { a.CandidateID = model.NewId() }, "candidate_id"},
		{"empty candidate", func(a *Application) { a.CandidateID = "" }, "candidate_id"},
		{"malformed candidate", func(a *Application) { a.CandidateID = "C:\\x" }, "candidate_id"},
		{"candidate id is a vacancy id", func(a *Application) { a.CandidateID = e.v.ID }, "candidate_id"},
		{"team of the foreign vacancy", func(a *Application) { a.TeamID = foreignTeam }, "vacancy_id"},
		{"empty team", func(a *Application) { a.TeamID = "" }, "team_id"},
		{"malformed team", func(a *Application) { a.TeamID = "x" }, "team_id"},
		{"empty created_by", func(a *Application) { a.CreatedBy = "" }, "created_by"},
		{"malformed created_by", func(a *Application) { a.CreatedBy = "nope" }, "created_by"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			before := countRows(t, e.s, "wb_applications")
			a := e.draft()
			c.mut(a)
			assertInvalidField(t, e.s.CreateApplication(e.ctx, a), c.field)
			assert.Empty(t, a.ID)
			assert.Equal(t, before, countRows(t, e.s, "wb_applications"))
		})
	}
}

func TestApplicationEdgeCreateStatus(t *testing.T) {
	e := newAppEnv(t)
	for _, st := range []string{ApplicationHired, ApplicationRejected, ApplicationActive} {
		v := newVacancy(t, e.s, e.team, "V "+st, "S")
		a := e.app(t, func(a *Application) { a.VacancyID, a.StageID, a.Status = v.ID, v.Stages[0].ID, st })
		assert.Equal(t, st, e.getApp(t, a.ID).Status)
	}
	empty := e.app(t, func(a *Application) { a.Status = "" })
	assert.Equal(t, ApplicationActive, empty.Status)
	assert.Equal(t, ApplicationActive, e.getApp(t, empty.ID).Status)

	for _, st := range []string{"Active", "HIRED", " active", "active ", "open", "won", "withdrawn", "activeX"} {
		t.Run(st, func(t *testing.T) {
			before := countRows(t, e.s, "wb_applications")
			v := newVacancy(t, e.s, e.team, "Bad", "S")
			a := e.draft()
			a.VacancyID, a.StageID, a.Status = v.ID, v.Stages[0].ID, st
			assertInvalidField(t, e.s.CreateApplication(e.ctx, a), "status")
			assert.Equal(t, before, countRows(t, e.s, "wb_applications"))
		})
	}
}

func TestApplicationEdgeCreateDuplicatePair(t *testing.T) {
	e := newAppEnv(t)
	first := e.app(t, nil)
	for name, mut := range map[string]func(*Application){
		"same stage and status": func(*Application) {},
		"different stage":       func(a *Application) { a.StageID = e.v.Stages[2].ID },
		"different status":      func(a *Application) { a.Status = ApplicationRejected },
		"different creator":     func(a *Application) { a.CreatedBy = model.NewId() },
	} {
		t.Run(name, func(t *testing.T) {
			a := e.draft()
			mut(a)
			err := e.s.CreateApplication(e.ctx, a)
			require.ErrorIs(t, err, ErrConflict)
			assert.NotErrorIs(t, err, ErrInvalid)
			assert.Contains(t, err.Error(), "already applied")
			assert.Equal(t, 1, countRows(t, e.s, "wb_applications"))
		})
	}
	assert.Equal(t, *first, *e.getApp(t, first.ID))

	// After deleting the first, the same pair can apply again.
	require.NoError(t, e.s.DeleteApplication(e.ctx, first.ID))
	again := e.app(t, nil)
	assert.NotEqual(t, first.ID, again.ID)
}

func TestApplicationEdgeSameCandidateTwoVacancies(t *testing.T) {
	e := newAppEnv(t)
	a := e.app(t, nil)
	b := e.app(t, func(x *Application) { x.VacancyID, x.StageID = e.other.ID, e.other.Stages[0].ID })
	assert.NotEqual(t, a.ID, b.ID)
	// Two candidates on one vacancy are fine too.
	q := e.contact(t, ContactPerson, "Quinn", "")
	e.app(t, func(x *Application) { x.CandidateID = q.ID })
	list, err := e.s.ListApplications(e.ctx, e.team)
	require.NoError(t, err)
	assert.Len(t, list, 3)
}

// ---- PatchApplication ----

func TestApplicationEdgePatchMovesAndKeepsImmutable(t *testing.T) {
	e := newAppEnv(t)
	a := e.app(t, nil)
	e.setAppTimes(t, a.ID, 1000)

	stage := e.v.Stages[2].ID
	got, err := e.s.PatchApplication(e.ctx, a.ID, ApplicationPatch{StageID: &stage})
	require.NoError(t, err)
	assert.Equal(t, stage, got.StageID)
	assert.Equal(t, ApplicationActive, got.Status, "nil status leaves the value")
	assert.Greater(t, got.UpdateAt, int64(1000))
	assert.Equal(t, int64(1000), got.CreateAt)
	assert.Equal(t, a.ID, got.ID)
	assert.Equal(t, a.TeamID, got.TeamID)
	assert.Equal(t, a.VacancyID, got.VacancyID)
	assert.Equal(t, a.CandidateID, got.CandidateID)
	assert.Equal(t, a.CreatedBy, got.CreatedBy)
	assert.Equal(t, *got, *e.getApp(t, a.ID))

	hired := ApplicationHired
	got, err = e.s.PatchApplication(e.ctx, a.ID, ApplicationPatch{Status: &hired})
	require.NoError(t, err)
	assert.Equal(t, stage, got.StageID, "nil stage leaves the value")
	assert.Equal(t, ApplicationHired, got.Status)
	assert.Equal(t, *got, *e.getApp(t, a.ID))
}

func TestApplicationEdgePatchEmptyBumpsUpdateAt(t *testing.T) {
	e := newAppEnv(t)
	a := e.app(t, func(a *Application) { a.Status = ApplicationRejected })
	e.setAppTimes(t, a.ID, 5)
	got, err := e.s.PatchApplication(e.ctx, a.ID, ApplicationPatch{})
	require.NoError(t, err)
	assert.Greater(t, got.UpdateAt, int64(5))
	assert.Equal(t, int64(5), got.CreateAt)
	assert.Equal(t, a.StageID, got.StageID)
	assert.Equal(t, ApplicationRejected, got.Status)
}

func TestApplicationEdgePatchEmptyStatusBecomesActive(t *testing.T) {
	e := newAppEnv(t)
	a := e.app(t, func(a *Application) { a.Status = ApplicationHired })
	empty := ""
	got, err := e.s.PatchApplication(e.ctx, a.ID, ApplicationPatch{Status: &empty})
	require.NoError(t, err)
	assert.Equal(t, ApplicationActive, got.Status)
	assert.Equal(t, ApplicationActive, e.getApp(t, a.ID).Status)
}

func TestApplicationEdgePatchRevalidates(t *testing.T) {
	e := newAppEnv(t)
	foreign := newVacancy(t, e.s, model.NewId(), "Foreign", "S")
	a := e.app(t, nil)
	e.setAppTimes(t, a.ID, 42)
	want := e.getApp(t, a.ID)

	str := func(s string) *string { return &s }
	cases := []struct {
		name  string
		p     ApplicationPatch
		field string
	}{
		{"stage of another vacancy", ApplicationPatch{StageID: str(e.other.Stages[0].ID)}, "stage_id"},
		{"stage of another team's vacancy", ApplicationPatch{StageID: str(foreign.Stages[0].ID)}, "stage_id"},
		{"missing stage", ApplicationPatch{StageID: str(model.NewId())}, "stage_id"},
		{"empty stage", ApplicationPatch{StageID: str("")}, "stage_id"},
		{"malformed stage", ApplicationPatch{StageID: str("bad id")}, "stage_id"},
		{"bad status", ApplicationPatch{Status: str("bogus")}, "status"},
		{"bad status with good stage", ApplicationPatch{StageID: str(e.v.Stages[1].ID), Status: str("Hired")}, "status"},
		{"good status with bad stage", ApplicationPatch{StageID: str(e.other.Stages[0].ID), Status: str(ApplicationHired)}, "stage_id"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := e.s.PatchApplication(e.ctx, a.ID, c.p)
			assertInvalidField(t, err, c.field)
			assert.Nil(t, got)
			assert.Equal(t, *want, *e.getApp(t, a.ID), "nothing changed")
		})
	}
}

func TestApplicationEdgePatchCandidateGone(t *testing.T) {
	e := newAppEnv(t)
	a := e.app(t, nil)
	require.NoError(t, e.s.DeleteContact(e.ctx, e.p.ID))
	_, err := e.s.PatchApplication(e.ctx, a.ID, ApplicationPatch{})
	assert.ErrorIs(t, err, ErrNotFound, "the application went with the person")
}

func TestApplicationEdgeUnknownIDs(t *testing.T) {
	e := newAppEnv(t)
	e.app(t, nil)
	before := countRows(t, e.s, "wb_applications")
	hired := ApplicationHired
	for name, id := range map[string]string{
		"random":     model.NewId(),
		"empty":      "",
		"malformed":  "not-an-id",
		"vacancy id": e.v.ID,
	} {
		t.Run(name, func(t *testing.T) {
			_, err := e.s.PatchApplication(e.ctx, id, ApplicationPatch{Status: &hired})
			assert.ErrorIs(t, err, ErrNotFound)
			assert.ErrorIs(t, e.s.DeleteApplication(e.ctx, id), ErrNotFound)
			_, err = e.s.GetApplication(e.ctx, id)
			assert.ErrorIs(t, err, ErrNotFound)
		})
	}
	assert.Equal(t, before, countRows(t, e.s, "wb_applications"))
}

func TestApplicationEdgeDeleteOnlyThatOne(t *testing.T) {
	e := newAppEnv(t)
	a := e.app(t, nil)
	b := e.app(t, func(x *Application) { x.VacancyID, x.StageID = e.other.ID, e.other.Stages[0].ID })
	require.NoError(t, e.s.DeleteApplication(e.ctx, a.ID))
	assert.Equal(t, *b, *e.getApp(t, b.ID))
	assert.ErrorIs(t, e.s.DeleteApplication(e.ctx, a.ID), ErrNotFound)
}

// ---- ListApplications ----

func TestApplicationEdgeListScopedAndNeverNil(t *testing.T) {
	e := newAppEnv(t)
	for _, team := range []string{e.team, model.NewId(), ""} {
		list, err := e.s.ListApplications(e.ctx, team)
		require.NoError(t, err)
		require.NotNil(t, list)
		assert.Empty(t, list)
	}

	mine := e.app(t, nil)
	foreignTeam := model.NewId()
	fv := newVacancy(t, e.s, foreignTeam, "F", "S")
	fp, err := e.newContact(foreignTeam, ContactPerson, "Far", "")
	require.NoError(t, err)
	theirs := &Application{TeamID: foreignTeam, VacancyID: fv.ID, StageID: fv.Stages[0].ID, CandidateID: fp.ID, CreatedBy: e.user}
	require.NoError(t, e.s.CreateApplication(e.ctx, theirs))

	list, err := e.s.ListApplications(e.ctx, e.team)
	require.NoError(t, err)
	assert.Equal(t, []string{mine.ID}, appIDs(list))
	assert.Equal(t, *mine, *list[0])
	list, err = e.s.ListApplications(e.ctx, foreignTeam)
	require.NoError(t, err)
	assert.Equal(t, []string{theirs.ID}, appIDs(list))
}

func TestApplicationEdgeListOrder(t *testing.T) {
	e := newAppEnv(t)
	var apps []*Application
	for i := 0; i < 5; i++ {
		p := e.contact(t, ContactPerson, "P", "")
		apps = append(apps, e.app(t, func(a *Application) { a.CandidateID = p.ID }))
	}
	// apps[0] newest; apps[1..4] share create_at so id breaks the tie.
	e.setAppTimes(t, apps[0].ID, 300)
	for _, a := range apps[1:] {
		e.setAppTimes(t, a.ID, 100)
	}
	tied := appIDs(apps[1:])
	sort.Strings(tied)
	want := append(tied, apps[0].ID)

	list, err := e.s.ListApplications(e.ctx, e.team)
	require.NoError(t, err)
	assert.Equal(t, want, appIDs(list))

	// update_at does not affect order.
	stage := e.v.Stages[1].ID
	_, err = e.s.PatchApplication(e.ctx, tied[0], ApplicationPatch{StageID: &stage})
	require.NoError(t, err)
	list, err = e.s.ListApplications(e.ctx, e.team)
	require.NoError(t, err)
	assert.Equal(t, want, appIDs(list))
}

// ---- DeleteContact ----

func TestApplicationEdgeDeletePersonRemovesOnlyTheirs(t *testing.T) {
	e := newAppEnv(t)
	q := e.contact(t, ContactPerson, "Quinn", "")
	p1 := e.app(t, nil)
	p2 := e.app(t, func(a *Application) { a.VacancyID, a.StageID = e.other.ID, e.other.Stages[0].ID })
	q1 := e.app(t, func(a *Application) { a.CandidateID = q.ID })
	q2 := e.app(t, func(a *Application) { a.CandidateID, a.VacancyID, a.StageID = q.ID, e.other.ID, e.other.Stages[0].ID })

	require.NoError(t, e.s.DeleteContact(e.ctx, e.p.ID))
	for _, id := range []string{p1.ID, p2.ID} {
		_, err := e.s.GetApplication(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound)
	}
	assert.Equal(t, *q1, *e.getApp(t, q1.ID))
	assert.Equal(t, *q2, *e.getApp(t, q2.ID))
	assert.Equal(t, 2, countRows(t, e.s, "wb_applications"))
	_, err := e.s.GetContact(e.ctx, e.p.ID)
	assert.ErrorIs(t, err, ErrNotFound)

	// Missing contact: not found, applications untouched.
	assert.ErrorIs(t, e.s.DeleteContact(e.ctx, e.p.ID), ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteContact(e.ctx, model.NewId()), ErrNotFound)
	assert.Equal(t, 2, countRows(t, e.s, "wb_applications"))

	// The vacancy that only held the deleted person's application can now go.
	require.NoError(t, e.s.DeleteApplication(e.ctx, q1.ID))
	require.NoError(t, e.s.DeleteVacancy(e.ctx, e.v.ID))
}

func TestApplicationEdgeDeleteOrganizationKeepsApplications(t *testing.T) {
	e := newAppEnv(t)
	org := e.contact(t, ContactOrganization, "Acme", "")
	member := e.contact(t, ContactPerson, "Member", org.ID)
	f := newFunnel(t, e.s, e.team, "Sales", "New")
	lead := &Lead{TeamID: e.team, FunnelID: f.ID, StageID: f.Stages[0].ID, CustomerID: org.ID, Title: "Deal", OwnerID: e.user, Status: "open", CreatedBy: e.user}
	require.NoError(t, e.s.CreateLead(e.ctx, lead))
	a := e.app(t, func(x *Application) { x.CandidateID = member.ID })
	b := e.app(t, nil)

	require.NoError(t, e.s.DeleteContact(e.ctx, org.ID))

	assert.Equal(t, *a, *e.getApp(t, a.ID))
	assert.Equal(t, *b, *e.getApp(t, b.ID))
	assert.Equal(t, "", e.get(t, member.ID).OrganizationID)
	l, err := e.s.GetLead(e.ctx, lead.ID)
	require.NoError(t, err)
	assert.Equal(t, "", l.CustomerID)
	_, err = e.s.GetContact(e.ctx, org.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

// ---- DeleteVacancy cross-check ----

func TestApplicationEdgeVacancyWithApplicationsConflicts(t *testing.T) {
	e := newAppEnv(t)
	a := e.app(t, nil)
	err := e.s.DeleteVacancy(e.ctx, e.v.ID)
	require.ErrorIs(t, err, ErrConflict)
	v, err := e.s.GetVacancy(e.ctx, e.v.ID)
	require.NoError(t, err)
	assert.Len(t, v.Stages, 3)
	assert.Equal(t, *a, *e.getApp(t, a.ID))

	// Patching it to rejected still blocks the delete.
	rej := ApplicationRejected
	_, err = e.s.PatchApplication(e.ctx, a.ID, ApplicationPatch{Status: &rej})
	require.NoError(t, err)
	assert.ErrorIs(t, e.s.DeleteVacancy(e.ctx, e.v.ID), ErrConflict)

	require.NoError(t, e.s.DeleteApplication(e.ctx, a.ID))
	require.NoError(t, e.s.DeleteVacancy(e.ctx, e.v.ID))
	assert.Zero(t, countRows(t, e.s, "wb_vacancy_stages WHERE vacancy_id = '"+e.v.ID+"'"))
}
