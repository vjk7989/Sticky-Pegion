package store

import (
	"reflect"
	"sort"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type leadEnv struct {
	*contactEnv
	f     *Funnel
	other *Funnel
	org   *Contact
}

func newLeadEnv(t *testing.T) *leadEnv {
	t.Helper()
	e := newContactEnv(t)
	return &leadEnv{
		contactEnv: e,
		f:          newFunnel(t, e.s, e.team, "Sales", "New", "Won"),
		other:      newFunnel(t, e.s, e.team, "Other", "X"),
		org:        e.contact(t, ContactOrganization, "Acme", ""),
	}
}

func (e *leadEnv) draft() *Lead {
	return &Lead{TeamID: e.team, FunnelID: e.f.ID, StageID: e.f.Stages[0].ID, Title: "Deal", OwnerID: e.user, Status: "open", CreatedBy: e.user}
}

func (e *leadEnv) lead(t *testing.T, mut func(*Lead)) *Lead {
	t.Helper()
	l := e.draft()
	if mut != nil {
		mut(l)
	}
	require.NoError(t, e.s.CreateLead(e.ctx, l))
	return l
}

func (e *leadEnv) getLead(t *testing.T, id string) *Lead {
	t.Helper()
	l, err := e.s.GetLead(e.ctx, id)
	require.NoError(t, err)
	return l
}

func (e *leadEnv) setTimes(t *testing.T, id string, at int64) {
	t.Helper()
	_, err := e.s.db.Exec(`UPDATE wb_leads SET create_at = $2, update_at = $2 WHERE id = $1`, id, at)
	require.NoError(t, err)
}

func assertInvalidField(t *testing.T, err error, field string) {
	t.Helper()
	require.ErrorIs(t, err, ErrInvalid)
	assert.Contains(t, err.Error(), field)
}

// ---- CreateLead ----

func TestLeadEdgeCreateFillsFields(t *testing.T) {
	e := newLeadEnv(t)
	l := e.lead(t, func(l *Lead) { l.Title = "\t Big deal \n" })
	assert.True(t, model.IsValidId(l.ID))
	assert.NotZero(t, l.CreateAt)
	assert.Equal(t, l.CreateAt, l.UpdateAt)
	g := e.getLead(t, l.ID)
	assert.Equal(t, "Big deal", g.Title)
	assert.Equal(t, *l, *g)
}

func TestLeadEdgeCreateTitleBounds(t *testing.T) {
	e := newLeadEnv(t)
	ok255 := strings.Repeat("é", 255)
	l := e.lead(t, func(l *Lead) { l.Title = " " + ok255 + " " })
	assert.Equal(t, ok255, e.getLead(t, l.ID).Title)
	e.lead(t, func(l *Lead) { l.Title = "x" })

	for name, title := range map[string]string{
		"256 runes":       strings.Repeat("é", 256),
		"empty":           "",
		"whitespace only": " \t\n ",
		"NUL":             "a\x00b",
	} {
		t.Run(name, func(t *testing.T) {
			before := countRows(t, e.s, "wb_leads")
			l := e.draft()
			l.Title = title
			assertInvalidField(t, e.s.CreateLead(e.ctx, l), "title")
			assert.Equal(t, before, countRows(t, e.s, "wb_leads"))
		})
	}
}

func TestLeadEdgeCreateFunnelAndStage(t *testing.T) {
	e := newLeadEnv(t)
	foreign := newFunnel(t, e.s, model.NewId(), "Foreign", "S")
	cases := []struct {
		name  string
		mut   func(*Lead)
		field string
	}{
		{"funnel of another team", func(l *Lead) { l.FunnelID, l.StageID = foreign.ID, foreign.Stages[0].ID }, "funnel_id"},
		{"missing funnel", func(l *Lead) { l.FunnelID = model.NewId() }, "funnel_id"},
		{"empty funnel", func(l *Lead) { l.FunnelID = "" }, "funnel_id"},
		{"stage of another funnel", func(l *Lead) { l.StageID = e.other.Stages[0].ID }, "stage_id"},
		{"missing stage", func(l *Lead) { l.StageID = model.NewId() }, "stage_id"},
		{"empty stage", func(l *Lead) { l.StageID = "" }, "stage_id"},
		{"malformed stage", func(l *Lead) { l.StageID = "not-an-id" }, "stage_id"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			l := e.draft()
			c.mut(l)
			assertInvalidField(t, e.s.CreateLead(e.ctx, l), c.field)
		})
	}
	// Second stage of the same funnel is fine.
	e.lead(t, func(l *Lead) { l.StageID = e.f.Stages[1].ID })
}

func TestLeadEdgeCreateCustomer(t *testing.T) {
	e := newLeadEnv(t)
	person := e.contact(t, ContactPerson, "Pat", "")
	foreignOrg, err := e.newContact(model.NewId(), ContactOrganization, "Elsewhere", "")
	require.NoError(t, err)

	assert.Equal(t, "", e.lead(t, nil).CustomerID)
	assert.Equal(t, e.org.ID, e.lead(t, func(l *Lead) { l.CustomerID = e.org.ID }).CustomerID)

	for name, cid := range map[string]string{
		"person":            person.ID,
		"other team's org":  foreignOrg.ID,
		"missing":           model.NewId(),
		"malformed":         "bogus",
		"whitespace padded": " " + e.org.ID,
	} {
		t.Run(name, func(t *testing.T) {
			l := e.draft()
			l.CustomerID = cid
			assertInvalidField(t, e.s.CreateLead(e.ctx, l), "customer_id")
		})
	}
}

func TestLeadEdgeCreateOwnerStatusAndIDs(t *testing.T) {
	e := newLeadEnv(t)
	for _, st := range []string{"open", "won", "lost"} {
		assert.Equal(t, st, e.lead(t, func(l *Lead) { l.Status = st }).Status)
	}
	cases := []struct {
		name  string
		mut   func(*Lead)
		field string
	}{
		{"owner empty", func(l *Lead) { l.OwnerID = "" }, "owner_id"},
		{"owner malformed", func(l *Lead) { l.OwnerID = "abc" }, "owner_id"},
		{"status empty", func(l *Lead) { l.Status = "" }, "status"},
		{"status uppercase", func(l *Lead) { l.Status = "OPEN" }, "status"},
		{"status unknown", func(l *Lead) { l.Status = "pending" }, "status"},
		{"status padded", func(l *Lead) { l.Status = " won" }, "status"},
		{"team malformed", func(l *Lead) { l.TeamID = "x" }, "team_id"},
		{"created_by malformed", func(l *Lead) { l.CreatedBy = "" }, "created_by"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			before := countRows(t, e.s, "wb_leads")
			l := e.draft()
			c.mut(l)
			assertInvalidField(t, e.s.CreateLead(e.ctx, l), c.field)
			assert.Equal(t, before, countRows(t, e.s, "wb_leads"))
		})
	}
}

// ---- PatchLead ----

func TestLeadEdgePatchNilFieldsUnchanged(t *testing.T) {
	e := newLeadEnv(t)
	l := e.lead(t, func(l *Lead) { l.CustomerID = e.org.ID; l.Status = "won" })
	e.setTimes(t, l.ID, 1000)

	p, err := e.s.PatchLead(e.ctx, l.ID, LeadPatch{})
	require.NoError(t, err)
	g := e.getLead(t, l.ID)
	assert.Equal(t, *p, *g)
	assert.Equal(t, l.Title, g.Title)
	assert.Equal(t, l.StageID, g.StageID)
	assert.Equal(t, e.org.ID, g.CustomerID)
	assert.Equal(t, l.OwnerID, g.OwnerID)
	assert.Equal(t, "won", g.Status)

	newOwner := model.NewId()
	p, err = e.s.PatchLead(e.ctx, l.ID, LeadPatch{OwnerID: &newOwner, Title: strp("  Renamed  ")})
	require.NoError(t, err)
	g = e.getLead(t, l.ID)
	assert.Equal(t, *p, *g)
	assert.Equal(t, "Renamed", g.Title)
	assert.Equal(t, newOwner, g.OwnerID)
	assert.Equal(t, e.org.ID, g.CustomerID, "unpatched customer kept")
	assert.Equal(t, "won", g.Status, "unpatched status kept")
	assert.Equal(t, l.StageID, g.StageID, "unpatched stage kept")
}

func TestLeadEdgePatchTimesAndImmutables(t *testing.T) {
	e := newLeadEnv(t)
	l := e.lead(t, nil)
	e.setTimes(t, l.ID, 1000)

	p, err := e.s.PatchLead(e.ctx, l.ID, LeadPatch{Status: strp("lost")})
	require.NoError(t, err)
	g := e.getLead(t, l.ID)
	assert.Greater(t, g.UpdateAt, int64(1000))
	assert.Equal(t, p.UpdateAt, g.UpdateAt)
	assert.Equal(t, int64(1000), g.CreateAt)
	assert.Equal(t, l.CreatedBy, g.CreatedBy)
	assert.Equal(t, l.TeamID, g.TeamID)
	assert.Equal(t, l.FunnelID, g.FunnelID)
	assert.Equal(t, l.ID, g.ID)

	// Clearing the customer with "" is allowed.
	l2 := e.lead(t, func(l *Lead) { l.CustomerID = e.org.ID })
	p, err = e.s.PatchLead(e.ctx, l2.ID, LeadPatch{CustomerID: strp("")})
	require.NoError(t, err)
	assert.Equal(t, "", p.CustomerID)
	assert.Equal(t, "", e.getLead(t, l2.ID).CustomerID)
}

func TestLeadEdgePatchHasNoFunnelField(t *testing.T) {
	_, ok := reflect.TypeOf(LeadPatch{}).FieldByName("FunnelID")
	assert.False(t, ok, "the funnel of a lead must not be patchable")
}

func TestLeadEdgePatchRevalidates(t *testing.T) {
	e := newLeadEnv(t)
	person := e.contact(t, ContactPerson, "Pat", "")
	foreignOrg, err := e.newContact(model.NewId(), ContactOrganization, "Elsewhere", "")
	require.NoError(t, err)
	l := e.lead(t, func(l *Lead) { l.CustomerID = e.org.ID })
	e.setTimes(t, l.ID, 1000)
	want := e.getLead(t, l.ID)

	cases := []struct {
		name  string
		p     LeadPatch
		field string
	}{
		{"stage of another funnel", LeadPatch{StageID: strp(e.other.Stages[0].ID)}, "stage_id"},
		{"missing stage", LeadPatch{StageID: strp(model.NewId())}, "stage_id"},
		{"customer person", LeadPatch{CustomerID: strp(person.ID)}, "customer_id"},
		{"customer other team", LeadPatch{CustomerID: strp(foreignOrg.ID)}, "customer_id"},
		{"blank title", LeadPatch{Title: strp("   ")}, "title"},
		{"long title", LeadPatch{Title: strp(strings.Repeat("a", 256))}, "title"},
		{"NUL title", LeadPatch{Title: strp("a\x00")}, "title"},
		{"bad status", LeadPatch{Status: strp("closed")}, "status"},
		{"bad owner", LeadPatch{OwnerID: strp("")}, "owner_id"},
		// A valid field alongside an invalid one must not be half-applied.
		{"valid title with bad status", LeadPatch{Title: strp("New"), Status: strp("x")}, "status"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, err := e.s.PatchLead(e.ctx, l.ID, c.p)
			assertInvalidField(t, err, c.field)
			assert.Equal(t, *want, *e.getLead(t, l.ID), "row unchanged after rejected patch")
		})
	}
}

func TestLeadEdgePatchUnknownID(t *testing.T) {
	e := newLeadEnv(t)
	_, err := e.s.PatchLead(e.ctx, model.NewId(), LeadPatch{})
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.PatchLead(e.ctx, "", LeadPatch{Title: strp("x")})
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetLead(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
}

// ---- ListLeads ----

func TestLeadEdgeListOrderAndTeamScope(t *testing.T) {
	e := newLeadEnv(t)
	a := e.lead(t, nil)
	b := e.lead(t, nil)
	c := e.lead(t, nil)
	d := e.lead(t, nil)
	// a newest; b, c, d share a create_at so they sort by id.
	e.setTimes(t, a.ID, 3000)
	for _, l := range []*Lead{b, c, d} {
		e.setTimes(t, l.ID, 2000)
	}
	tied := []string{b.ID, c.ID, d.ID}
	sort.Strings(tied)

	otherTeam := model.NewId()
	of := newFunnel(t, e.s, otherTeam, "Theirs", "S")
	require.NoError(t, e.s.CreateLead(e.ctx, &Lead{TeamID: otherTeam, FunnelID: of.ID, StageID: of.Stages[0].ID, Title: "Theirs", OwnerID: e.user, Status: "open", CreatedBy: e.user}))

	list, err := e.s.ListLeads(e.ctx, e.team)
	require.NoError(t, err)
	ids := make([]string, 0, len(list))
	for _, l := range list {
		assert.Equal(t, e.team, l.TeamID)
		ids = append(ids, l.ID)
	}
	assert.Equal(t, append(tied, a.ID), ids)

	none, err := e.s.ListLeads(e.ctx, model.NewId())
	require.NoError(t, err)
	assert.NotNil(t, none)
	assert.Empty(t, none)
}

func TestLeadEdgeListCap(t *testing.T) {
	e := newLeadEnv(t)
	_, err := e.s.db.Exec(`INSERT INTO wb_leads (id, team_id, funnel_id, stage_id, title, owner_id, status, created_by, create_at, update_at)
		SELECT lpad(i::text, 26, '0'), $1, $2, $3, 'L', $4, 'open', $4, i, i FROM generate_series(1, 5001) AS i`,
		e.team, e.f.ID, e.f.Stages[0].ID, e.user)
	require.NoError(t, err)
	list, err := e.s.ListLeads(e.ctx, e.team)
	require.NoError(t, err)
	require.Len(t, list, 5000)
	assert.Equal(t, int64(1), list[0].CreateAt)
	assert.Equal(t, int64(5000), list[4999].CreateAt, "the oldest 5000 are kept")
}

// ---- DeleteLead ----

func TestLeadEdgeDelete(t *testing.T) {
	e := newLeadEnv(t)
	assert.ErrorIs(t, e.s.DeleteLead(e.ctx, model.NewId()), ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteLead(e.ctx, ""), ErrNotFound)
	l := e.lead(t, nil)
	keep := e.lead(t, nil)
	require.NoError(t, e.s.DeleteLead(e.ctx, l.ID))
	assert.ErrorIs(t, e.s.DeleteLead(e.ctx, l.ID), ErrNotFound)
	e.getLead(t, keep.ID)
	assert.Equal(t, 1, countRows(t, e.s, "wb_leads"))
}

// ---- DeleteContact ----

func TestLeadEdgeDeleteOrganizationClearsItsLeads(t *testing.T) {
	e := newLeadEnv(t)
	other := e.contact(t, ContactOrganization, "Other Co", "")
	member := e.contact(t, ContactPerson, "Member", e.org.ID)
	l1 := e.lead(t, func(l *Lead) { l.CustomerID = e.org.ID })
	l2 := e.lead(t, func(l *Lead) { l.CustomerID = e.org.ID; l.StageID = e.f.Stages[1].ID })
	lo := e.lead(t, func(l *Lead) { l.CustomerID = other.ID })
	ln := e.lead(t, nil)
	for _, l := range []*Lead{l1, l2, lo, ln} {
		e.setTimes(t, l.ID, 1000)
	}

	require.NoError(t, e.s.DeleteContact(e.ctx, e.org.ID))

	for _, l := range []*Lead{l1, l2} {
		g := e.getLead(t, l.ID)
		assert.Equal(t, "", g.CustomerID)
		assert.Greater(t, g.UpdateAt, int64(1000))
		assert.Equal(t, int64(1000), g.CreateAt)
		assert.Equal(t, l.StageID, g.StageID)
		assert.Equal(t, l.Title, g.Title)
	}
	g := e.getLead(t, lo.ID)
	assert.Equal(t, other.ID, g.CustomerID)
	assert.Equal(t, int64(1000), g.UpdateAt, "other customer's lead untouched")
	assert.Equal(t, int64(1000), e.getLead(t, ln.ID).UpdateAt, "lead without customer untouched")

	// H8 behaviour: the person's org link is cleared.
	assert.Equal(t, "", e.get(t, member.ID).OrganizationID)
	_, err := e.s.GetContact(e.ctx, e.org.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestLeadEdgeDeletePersonChangesNoLead(t *testing.T) {
	e := newLeadEnv(t)
	person := e.contact(t, ContactPerson, "Pat", e.org.ID)
	l := e.lead(t, func(l *Lead) { l.CustomerID = e.org.ID })
	ln := e.lead(t, nil)
	e.setTimes(t, l.ID, 1000)
	e.setTimes(t, ln.ID, 1000)
	// A raw row pointing at the person (impossible through the API) must
	// also be left alone: only organizations clear leads.
	_, err := e.s.db.Exec(`UPDATE wb_leads SET customer_id = $2 WHERE id = $1`, ln.ID, person.ID)
	require.NoError(t, err)

	require.NoError(t, e.s.DeleteContact(e.ctx, person.ID))

	g := e.getLead(t, l.ID)
	assert.Equal(t, e.org.ID, g.CustomerID)
	assert.Equal(t, int64(1000), g.UpdateAt)
	gn := e.getLead(t, ln.ID)
	assert.Equal(t, person.ID, gn.CustomerID)
	assert.Equal(t, int64(1000), gn.UpdateAt)
	e.get(t, e.org.ID)
}

func TestLeadEdgeDeleteOrganizationOfOtherTeamLeadsScoped(t *testing.T) {
	// An organization with no leads deletes cleanly and touches no lead.
	e := newLeadEnv(t)
	lonely := e.contact(t, ContactOrganization, "Lonely", "")
	l := e.lead(t, func(l *Lead) { l.CustomerID = e.org.ID })
	e.setTimes(t, l.ID, 1000)
	require.NoError(t, e.s.DeleteContact(e.ctx, lonely.ID))
	g := e.getLead(t, l.ID)
	assert.Equal(t, e.org.ID, g.CustomerID)
	assert.Equal(t, int64(1000), g.UpdateAt)
	assert.ErrorIs(t, e.s.DeleteContact(e.ctx, lonely.ID), ErrNotFound)
}
