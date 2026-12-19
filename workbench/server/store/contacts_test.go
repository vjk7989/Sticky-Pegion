package store

import (
	"context"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type contactEnv struct {
	s    *Store
	ctx  context.Context
	team string
	user string
}

func newContactEnv(t *testing.T) *contactEnv {
	t.Helper()
	return &contactEnv{s: newProjectStore(t), ctx: context.Background(), team: model.NewId(), user: model.NewId()}
}

func (e *contactEnv) newContact(team, kind, name, org string) (*Contact, error) {
	c := &Contact{TeamID: team, Kind: kind, Name: name, OrganizationID: org, CreatedBy: e.user}
	err := e.s.CreateContact(e.ctx, c)
	return c, err
}

func (e *contactEnv) contact(t *testing.T, kind, name, org string) *Contact {
	t.Helper()
	c, err := e.newContact(e.team, kind, name, org)
	require.NoError(t, err)
	return c
}

func (e *contactEnv) rows(t *testing.T) int {
	t.Helper()
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_contacts`).Scan(&n))
	return n
}

func (e *contactEnv) get(t *testing.T, id string) *Contact {
	t.Helper()
	c, err := e.s.GetContact(e.ctx, id)
	require.NoError(t, err)
	return c
}

func contactNames(cs []*Contact) []string {
	out := make([]string, 0, len(cs))
	for _, c := range cs {
		out = append(out, c.Name)
	}
	return out
}

func strp(s string) *string { return &s }

// ---- create ----

func TestContactCreateSetsIDAndTimes(t *testing.T) {
	e := newContactEnv(t)
	c := &Contact{TeamID: e.team, Kind: ContactPerson, Name: "  Ada  ", Title: " CTO ", Email: " ada@example.com ", Phone: " 555 ", Location: " Paris ", Notes: " hi ", CreatedBy: e.user}
	require.NoError(t, e.s.CreateContact(e.ctx, c))
	assert.True(t, model.IsValidId(c.ID))
	assert.NotZero(t, c.CreateAt)
	assert.Equal(t, c.CreateAt, c.UpdateAt)
	assert.Equal(t, "Ada", c.Name, "trimmed")

	got := e.get(t, c.ID)
	assert.Equal(t, c, got)
	assert.Equal(t, "CTO", got.Title)
	assert.Equal(t, "ada@example.com", got.Email)
	assert.Equal(t, "555", got.Phone)
	assert.Equal(t, "Paris", got.Location)
	assert.Equal(t, "hi", got.Notes)
	assert.Equal(t, e.user, got.CreatedBy)
	assert.Equal(t, e.team, got.TeamID)

	c2 := e.contact(t, ContactOrganization, "Acme", "")
	assert.NotEqual(t, c.ID, c2.ID)
}

func TestContactCreateKind(t *testing.T) {
	e := newContactEnv(t)
	e.contact(t, ContactPerson, "p", "")
	e.contact(t, ContactOrganization, "o", "")
	for _, bad := range []string{"", "Person", "ORGANIZATION", "company", "person ", "org"} {
		_, err := e.newContact(e.team, bad, "x", "")
		assert.ErrorIs(t, err, ErrInvalid, "kind %q", bad)
	}
	assert.Equal(t, 2, e.rows(t))
}

func TestContactCreateBadIDs(t *testing.T) {
	e := newContactEnv(t)
	_, err := e.newContact("", ContactPerson, "x", "")
	assert.ErrorIs(t, err, ErrInvalid, "empty team")
	_, err = e.newContact("short", ContactPerson, "x", "")
	assert.ErrorIs(t, err, ErrInvalid, "bad team id")
	c := &Contact{TeamID: e.team, Kind: ContactPerson, Name: "x"}
	assert.ErrorIs(t, e.s.CreateContact(e.ctx, c), ErrInvalid, "missing created_by")
	assert.Zero(t, e.rows(t))
}

func TestContactCreateNameRules(t *testing.T) {
	e := newContactEnv(t)
	for _, bad := range []string{"", "   ", "\t\n", "a\x00b", "\xff\xfe", strings.Repeat("x", 256), strings.Repeat("é", 256)} {
		_, err := e.newContact(e.team, ContactPerson, bad, "")
		assert.ErrorIs(t, err, ErrInvalid, "%q", bad)
	}
	assert.Zero(t, e.rows(t))

	one := e.contact(t, ContactPerson, "x", "")
	assert.Equal(t, "x", one.Name, "1 rune is the lower bound")
	ascii := e.contact(t, ContactPerson, strings.Repeat("x", 255), "")
	assert.Len(t, ascii.Name, 255)
	runes := e.contact(t, ContactPerson, "  "+strings.Repeat("é", 255)+"  ", "")
	assert.Equal(t, strings.Repeat("é", 255), e.get(t, runes.ID).Name, "255 runes (510 bytes) fit after trim")
}

func TestContactCreateFieldCaps(t *testing.T) {
	e := newContactEnv(t)
	type cap struct {
		name string
		max  int
		set  func(c *Contact, v string)
	}
	caps := []cap{
		{"title", 128, func(c *Contact, v string) { c.Title = v }},
		{"phone", 64, func(c *Contact, v string) { c.Phone = v }},
		{"location", 128, func(c *Contact, v string) { c.Location = v }},
		{"notes", 4000, func(c *Contact, v string) { c.Notes = v }},
	}
	for _, k := range caps {
		ok := &Contact{TeamID: e.team, Kind: ContactPerson, Name: "n", CreatedBy: e.user}
		k.set(ok, strings.Repeat("ü", k.max))
		require.NoError(t, e.s.CreateContact(e.ctx, ok), "%s at %d runes", k.name, k.max)
		assert.Equal(t, strings.Repeat("ü", k.max), reflectField(e.get(t, ok.ID), k.name))

		over := &Contact{TeamID: e.team, Kind: ContactPerson, Name: "n", CreatedBy: e.user}
		k.set(over, strings.Repeat("u", k.max+1))
		assert.ErrorIs(t, e.s.CreateContact(e.ctx, over), ErrInvalid, "%s at %d", k.name, k.max+1)

		nul := &Contact{TeamID: e.team, Kind: ContactPerson, Name: "n", CreatedBy: e.user}
		k.set(nul, "a\x00b")
		assert.ErrorIs(t, e.s.CreateContact(e.ctx, nul), ErrInvalid, "%s NUL", k.name)

		blank := &Contact{TeamID: e.team, Kind: ContactPerson, Name: "n", CreatedBy: e.user}
		k.set(blank, "   ")
		require.NoError(t, e.s.CreateContact(e.ctx, blank), "%s blank is optional", k.name)
		assert.Equal(t, "", reflectField(e.get(t, blank.ID), k.name))
	}
	assert.Equal(t, 2*len(caps), e.rows(t))
}

func reflectField(c *Contact, field string) string {
	switch field {
	case "title":
		return c.Title
	case "phone":
		return c.Phone
	case "location":
		return c.Location
	case "notes":
		return c.Notes
	}
	return "?"
}

func TestContactCreateEmail(t *testing.T) {
	e := newContactEnv(t)
	for _, good := range []string{"", "  ", "a@b.co", "  first.last+tag@example.com  ", strings.Repeat("a", 249) + "@x.io"} {
		c := &Contact{TeamID: e.team, Kind: ContactPerson, Name: "n", Email: good, CreatedBy: e.user}
		assert.NoError(t, e.s.CreateContact(e.ctx, c), "%q", good)
	}
	for _, bad := range []string{"nope", "a@", "@b.co", "a b@c.co", "Bob <bob@x.co>", "<bob@x.co>", "a@b.co\x00", strings.Repeat("a", 250) + "@x.io"} {
		c := &Contact{TeamID: e.team, Kind: ContactPerson, Name: "n", Email: bad, CreatedBy: e.user}
		assert.ErrorIs(t, e.s.CreateContact(e.ctx, c), ErrInvalid, "%q", bad)
	}
	assert.Equal(t, 5, e.rows(t))
}

func TestContactCreateOrganizationLink(t *testing.T) {
	e := newContactEnv(t)
	org := e.contact(t, ContactOrganization, "Acme", "")
	p := e.contact(t, ContactPerson, "Ada", org.ID)
	assert.Equal(t, org.ID, e.get(t, p.ID).OrganizationID, "person -> org same team ok")

	otherOrg, err := e.newContact(model.NewId(), ContactOrganization, "Other", "")
	require.NoError(t, err)
	before := e.rows(t)
	for name, target := range map[string]string{
		"person":         p.ID,
		"other team org": otherOrg.ID,
		"missing id":     model.NewId(),
		"malformed id":   "not-an-id",
		"whitespace id":  " " + org.ID,
	} {
		_, err := e.newContact(e.team, ContactPerson, "x", target)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	_, err = e.newContact(e.team, ContactOrganization, "Sub", org.ID)
	assert.ErrorIs(t, err, ErrInvalid, "organization with organization_id")
	assert.Equal(t, before, e.rows(t), "no row written on rejection")
}

// ---- get / list ----

func TestContactGetMissing(t *testing.T) {
	e := newContactEnv(t)
	for _, id := range []string{model.NewId(), "", "x"} {
		_, err := e.s.GetContact(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, "%q", id)
	}
}

func TestContactListScopeAndOrder(t *testing.T) {
	e := newContactEnv(t)
	empty, err := e.s.ListContacts(e.ctx, e.team)
	require.NoError(t, err)
	assert.NotNil(t, empty, "non-nil for an empty team")
	assert.Empty(t, empty)

	for _, n := range []string{"_b", "B", "a.txt", "a2", "Zed", "ábc"} {
		e.contact(t, ContactPerson, n, "")
	}
	_, err = e.newContact(model.NewId(), ContactPerson, "a1 other team", "")
	require.NoError(t, err)

	list, err := e.s.ListContacts(e.ctx, e.team)
	require.NoError(t, err)
	// lower(name) COLLATE "C": '_'(5f) < 'a'(61); 'a.'(2e) < 'a2'(32); 'b' < 'zed' < 'á'(c3 a1).
	// A locale collation ignores punctuation and gives a2, a.txt, _b/B, ábc, Zed.
	assert.Equal(t, []string{"_b", "a.txt", "a2", "B", "Zed", "ábc"}, contactNames(list))
	for _, c := range list {
		assert.Equal(t, e.team, c.TeamID)
	}

	none, err := e.s.ListContacts(e.ctx, "")
	require.NoError(t, err)
	assert.NotNil(t, none)
	assert.Empty(t, none)
}

func TestContactListTieBreaksByID(t *testing.T) {
	e := newContactEnv(t)
	ids := []string{}
	for _, n := range []string{"dup", "DUP", "Dup"} {
		ids = append(ids, e.contact(t, ContactPerson, n, "").ID)
	}
	list, err := e.s.ListContacts(e.ctx, e.team)
	require.NoError(t, err)
	got := []string{}
	for _, c := range list {
		got = append(got, c.ID)
	}
	want := append([]string(nil), ids...)
	sortStrings(want)
	assert.Equal(t, want, got, "same lower(name) sorts by id")
}

func sortStrings(s []string) {
	for i := 1; i < len(s); i++ {
		for j := i; j > 0 && s[j] < s[j-1]; j-- {
			s[j], s[j-1] = s[j-1], s[j]
		}
	}
}

// ---- patch ----

func TestContactPatchHasNoKind(t *testing.T) {
	_, ok := reflect.TypeOf(ContactPatch{}).FieldByName("Kind")
	assert.False(t, ok, "ContactPatch must not carry Kind")
	_, ok = reflect.TypeOf(ContactPatch{}).FieldByName("TeamID")
	assert.False(t, ok, "ContactPatch must not carry TeamID")
}

func TestContactPatchFields(t *testing.T) {
	e := newContactEnv(t)
	c := e.contact(t, ContactPerson, "Ada", "")
	time.Sleep(2 * time.Millisecond)
	got, err := e.s.PatchContact(e.ctx, c.ID, ContactPatch{Name: strp("  Ada L  "), Email: strp("ada@x.co"), Notes: strp("n")})
	require.NoError(t, err)
	assert.Equal(t, "Ada L", got.Name)
	assert.Equal(t, "ada@x.co", got.Email)
	assert.Equal(t, "n", got.Notes)
	assert.Equal(t, ContactPerson, got.Kind)
	assert.Equal(t, c.CreateAt, got.CreateAt)
	assert.Greater(t, got.UpdateAt, c.UpdateAt)
	assert.Equal(t, got, e.get(t, c.ID))

	for name, p := range map[string]ContactPatch{
		"blank name": {Name: strp("  ")},
		"long name":  {Name: strp(strings.Repeat("x", 256))},
		"nul notes":  {Notes: strp("a\x00")},
		"bad email":  {Email: strp("nope")},
		"long notes": {Notes: strp(strings.Repeat("x", 4001))},
	} {
		_, err := e.s.PatchContact(e.ctx, c.ID, p)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, got, e.get(t, c.ID), "rejected patches leave the row unchanged")

	_, err = e.s.PatchContact(e.ctx, model.NewId(), ContactPatch{Name: strp("x")})
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestContactPatchOrganizationLink(t *testing.T) {
	e := newContactEnv(t)
	org := e.contact(t, ContactOrganization, "Acme", "")
	org2 := e.contact(t, ContactOrganization, "Beta", "")
	p := e.contact(t, ContactPerson, "Ada", org.ID)
	other := e.contact(t, ContactPerson, "Bob", "")
	otherOrg, err := e.newContact(model.NewId(), ContactOrganization, "Far", "")
	require.NoError(t, err)

	moved, err := e.s.PatchContact(e.ctx, p.ID, ContactPatch{OrganizationID: strp(org2.ID)})
	require.NoError(t, err)
	assert.Equal(t, org2.ID, moved.OrganizationID)

	before := e.get(t, p.ID)
	for name, target := range map[string]string{
		"person":         other.ID,
		"self":           p.ID,
		"other team org": otherOrg.ID,
		"missing id":     model.NewId(),
		"malformed":      "zzz",
	} {
		_, err := e.s.PatchContact(e.ctx, p.ID, ContactPatch{OrganizationID: strp(target), Name: strp("Changed")})
		assert.ErrorIs(t, err, ErrInvalid, name)
		assert.Equal(t, before, e.get(t, p.ID), "%s: row unchanged", name)
	}

	cleared, err := e.s.PatchContact(e.ctx, p.ID, ContactPatch{OrganizationID: strp("")})
	require.NoError(t, err)
	assert.Equal(t, "", cleared.OrganizationID, "clearing the link is ok")

	_, err = e.s.PatchContact(e.ctx, org.ID, ContactPatch{OrganizationID: strp(org2.ID)})
	assert.ErrorIs(t, err, ErrInvalid, "organization cannot get an organization_id")
	assert.Equal(t, "", e.get(t, org.ID).OrganizationID)

	renamed, err := e.s.PatchContact(e.ctx, org.ID, ContactPatch{Name: strp("Acme Inc")})
	require.NoError(t, err)
	assert.Equal(t, ContactOrganization, renamed.Kind, "kind never changes")
}

// ---- delete ----

func TestContactDelete(t *testing.T) {
	e := newContactEnv(t)
	assert.ErrorIs(t, e.s.DeleteContact(e.ctx, model.NewId()), ErrNotFound, "missing")
	assert.ErrorIs(t, e.s.DeleteContact(e.ctx, ""), ErrNotFound, "empty id")

	org := e.contact(t, ContactOrganization, "Acme", "")
	keep := e.contact(t, ContactOrganization, "Keep", "")
	a := e.contact(t, ContactPerson, "A", org.ID)
	b := e.contact(t, ContactPerson, "B", org.ID)
	k := e.contact(t, ContactPerson, "K", keep.ID)

	// deleting a person leaves the others alone
	require.NoError(t, e.s.DeleteContact(e.ctx, b.ID))
	_, err := e.s.GetContact(e.ctx, b.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.Equal(t, org.ID, e.get(t, a.ID).OrganizationID)
	assert.Equal(t, org.UpdateAt, e.get(t, org.ID).UpdateAt)
	assert.ErrorIs(t, e.s.DeleteContact(e.ctx, b.ID), ErrNotFound, "second delete")

	time.Sleep(2 * time.Millisecond)
	require.NoError(t, e.s.DeleteContact(e.ctx, org.ID))
	_, err = e.s.GetContact(e.ctx, org.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	ga := e.get(t, a.ID)
	assert.Equal(t, "", ga.OrganizationID, "org delete clears its persons")
	assert.Greater(t, ga.UpdateAt, a.UpdateAt)
	assert.Equal(t, keep.ID, e.get(t, k.ID).OrganizationID, "other org's persons untouched")
	var dangling int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_contacts WHERE organization_id = $1`, org.ID).Scan(&dangling))
	assert.Zero(t, dangling)
	assert.Equal(t, 3, e.rows(t))
}

func TestContactEmailLowercased(t *testing.T) {
	e := newContactEnv(t)
	c := &Contact{TeamID: e.team, Kind: ContactPerson, Name: "Ada", Email: "  Ada@Example.com ", CreatedBy: e.user}
	require.NoError(t, e.s.CreateContact(e.ctx, c))
	assert.Equal(t, "ada@example.com", c.Email)
	assert.Equal(t, "ada@example.com", e.get(t, c.ID).Email, "stored lowercased")

	got, err := e.s.PatchContact(e.ctx, c.ID, ContactPatch{Email: strp("BOB@X.CO")})
	require.NoError(t, err)
	assert.Equal(t, "bob@x.co", got.Email)
	assert.Equal(t, "bob@x.co", e.get(t, c.ID).Email, "patch lowercases too")
}
