package store

import (
	"context"
	"errors"
	"testing"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// pqCode returns the Postgres SQLSTATE of err, or "" when err is not a pq error.
func pqCode(err error) string {
	var pe *pq.Error
	if errors.As(err, &pe) {
		return string(pe.Code)
	}
	return ""
}

const (
	sqlCheckViolation  = "23514"
	sqlUniqueViolation = "23505"
)

func TestContactsHRMigrationAppliesAndIsIdempotent(t *testing.T) {
	s := newProjectStore(t)
	for _, tbl := range []string{"wb_departments", "wb_hr_profiles", "wb_contacts", "wb_time_off"} {
		assert.True(t, edgeTableExists(t, s.db, tbl), tbl)
	}
	var max int64
	require.NoError(t, s.db.QueryRow(`SELECT max(version) FROM wb_schema_migrations`).Scan(&max))
	assert.EqualValues(t, 20, max)

	// re-running is a no-op: same versions, no error, data kept
	_, err := s.db.Exec(`INSERT INTO wb_contacts (id, team_id, kind, name, created_by, create_at, update_at) VALUES ($1,$2,'person','x',$3,1,1)`, model.NewId(), model.NewId(), model.NewId())
	require.NoError(t, err)
	require.NoError(t, s.Migrate(context.Background()))
	require.NoError(t, s.Migrate(context.Background()))
	assert.Equal(t, []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20}, versions(t, s))
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_contacts`).Scan(&n))
	assert.Equal(t, 1, n)
	var name string
	require.NoError(t, s.db.QueryRow(`SELECT name FROM wb_schema_migrations WHERE version = 7`).Scan(&name))
	assert.NotEmpty(t, name)
}

func TestContactsHRMigrationDepartmentChecks(t *testing.T) {
	s := newProjectStore(t)
	team, other := model.NewId(), model.NewId()
	ins := func(id, team, parent, name string) error {
		_, err := s.db.Exec(`INSERT INTO wb_departments (id, team_id, parent_id, name, create_at, update_at) VALUES ($1,$2,$3,$4,1,1)`, id, team, parent, name)
		return err
	}
	self := model.NewId()
	assert.Equal(t, sqlCheckViolation, pqCode(ins(self, team, self, "Self")), "parent_id = id rejected")

	root := model.NewId()
	require.NoError(t, ins(root, team, "", "Eng"), "empty parent ok")
	require.NoError(t, ins(model.NewId(), team, root, "Platform"), "other parent ok")

	assert.Equal(t, sqlUniqueViolation, pqCode(ins(model.NewId(), team, "", "eng")), "lower(name) unique")
	assert.Equal(t, sqlUniqueViolation, pqCode(ins(model.NewId(), team, root, "ENG")), "unique across parents too")
	require.NoError(t, ins(model.NewId(), other, "", "Eng"), "same name in another team ok")
	require.NoError(t, ins(model.NewId(), team, "", "Eng2"), "different name ok")
}

func TestContactsHRMigrationProfileChecks(t *testing.T) {
	s := newProjectStore(t)
	team, u := model.NewId(), model.NewId()
	ins := func(user, manager string) error {
		_, err := s.db.Exec(`INSERT INTO wb_hr_profiles (team_id, user_id, manager_id, update_at) VALUES ($1,$2,$3,1)`, team, user, manager)
		return err
	}
	assert.Equal(t, sqlCheckViolation, pqCode(ins(u, u)), "manager_id = user_id rejected")
	require.NoError(t, ins(u, ""), "no manager ok")
	require.NoError(t, ins(model.NewId(), u), "other manager ok")
	assert.Equal(t, sqlUniqueViolation, pqCode(ins(u, model.NewId())), "(team_id, user_id) is the key")

	var sd *string
	require.NoError(t, s.db.QueryRow(`SELECT to_char(start_date,'YYYY-MM-DD') FROM wb_hr_profiles WHERE user_id=$1`, u).Scan(&sd))
	assert.Nil(t, sd, "start_date defaults to NULL")
}

func TestContactsHRMigrationTimeOffChecks(t *testing.T) {
	s := newProjectStore(t)
	team, u := model.NewId(), model.NewId()
	ins := func(kind, from, to string) error {
		_, err := s.db.Exec(`INSERT INTO wb_time_off (id, team_id, user_id, kind, start_date, end_date, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,$5::date,$6::date,$3,1,1)`,
			model.NewId(), team, u, kind, from, to)
		return err
	}
	assert.Equal(t, sqlCheckViolation, pqCode(ins("vacation", "2027-01-02", "2027-01-01")), "end < start rejected")
	require.NoError(t, ins("vacation", "2027-01-01", "2027-01-01"), "end = start ok")
	require.NoError(t, ins("sick", "2027-01-01", "2027-01-02"))
	require.NoError(t, ins("personal", "2027-01-01", "2027-01-02"))
	require.NoError(t, ins("other", "2027-01-01", "2027-01-02"))
	for _, bad := range []string{"", "Vacation", "holiday", "sick "} {
		assert.Equal(t, sqlCheckViolation, pqCode(ins(bad, "2027-01-01", "2027-01-02")), "kind %q", bad)
	}
}

func TestContactsHRMigrationContactChecks(t *testing.T) {
	s := newProjectStore(t)
	team := model.NewId()
	ins := func(id, kind, org string) error {
		_, err := s.db.Exec(`INSERT INTO wb_contacts (id, team_id, kind, name, organization_id, created_by, create_at, update_at) VALUES ($1,$2,$3,'n',$4,$2,1,1)`, id, team, kind, org)
		return err
	}
	require.NoError(t, ins(model.NewId(), "person", ""))
	require.NoError(t, ins(model.NewId(), "organization", ""))
	for _, bad := range []string{"", "Person", "company", "org"} {
		assert.Equal(t, sqlCheckViolation, pqCode(ins(model.NewId(), bad, "")), "kind %q", bad)
	}
	self := model.NewId()
	assert.Equal(t, sqlCheckViolation, pqCode(ins(self, "person", self)), "organization_id = id rejected")
}
