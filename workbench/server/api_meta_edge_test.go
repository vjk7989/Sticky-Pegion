package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"sync"
	"testing"

	"github.com/lib/pq"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// Edge tests for H4.4: label, milestone and component routes and events.

const (
	amUser    = "amuseramuseramuseramuser12"
	amTeamB   = "amteambamteambamteambamtea"
	amProjA   = "amprojaamprojaamprojaampro" // in teamID
	amProjB   = "amprojbamprojbamprojbampro" // in amTeamB
	amProjDel = "amprojdamprojdamprojdampro" // soft-deleted, in teamID
)

// ---- fakes ----

// amProjects is a projectStore whose GetProject hides soft-deleted projects
// the way store.GetProject does (delete_at = 0 filter, so ErrNotFound).
type amProjects struct {
	projects map[string]*store.Project
	deleted  map[string]bool
}

func (f *amProjects) CreateProject(context.Context, *store.Project) error {
	return errors.New("unused")
}
func (f *amProjects) GetProject(_ context.Context, id string) (*store.Project, error) {
	if f.deleted[id] {
		return nil, store.ErrNotFound
	}
	p, ok := f.projects[id]
	if !ok {
		return nil, store.ErrNotFound
	}
	cp := *p
	return &cp, nil
}
func (f *amProjects) ListProjectsByTeam(context.Context, string) ([]*store.Project, error) {
	return nil, nil
}
func (f *amProjects) ListStatuses(context.Context, string) ([]*store.Status, error) {
	return []*store.Status{}, nil
}

// amMeta is an in-memory metaStore that validates names (1-64 runes, trimmed)
// and enforces a per-scope case-insensitive unique name, like the real store.
type amMeta struct {
	mu         sync.Mutex
	labels     map[string]*store.Label
	milestones map[string]*store.Milestone
	components map[string]*store.Component

	err        error // returned by create, patch and delete
	getErr     error // returned by Get*
	listMErr   error
	listCErr   error
	affected   []string // issue ids returned by Delete*
	mutations  int      // successful creates, patches and deletes
	lastLPatch *store.LabelPatch
	lastMPatch *store.MilestonePatch
}

func amName(v string) (string, error) {
	n := strings.TrimSpace(v)
	if n == "" || len([]rune(n)) > 64 {
		return "", fmt.Errorf("%w: name must be 1-64 characters", store.ErrInvalid)
	}
	return n, nil
}

func (f *amMeta) CreateLabel(_ context.Context, l *store.Label) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return f.err
	}
	n, err := amName(l.Name)
	if err != nil {
		return err
	}
	for _, o := range f.labels {
		if o.TeamID == l.TeamID && strings.EqualFold(o.Name, n) {
			return fmt.Errorf("%w: label name already used", store.ErrConflict)
		}
	}
	l.Name, l.ID, l.CreateAt, l.UpdateAt = n, model.NewId(), 100, 100
	cp := *l
	f.labels[l.ID] = &cp
	f.mutations++
	return nil
}
func (f *amMeta) ListLabels(_ context.Context, team string) ([]*store.Label, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []*store.Label
	for _, l := range f.labels {
		if l.TeamID == team {
			cp := *l
			out = append(out, &cp)
		}
	}
	return out, f.err
}
func (f *amMeta) GetLabel(_ context.Context, id string) (*store.Label, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.getErr != nil {
		return nil, f.getErr
	}
	l, ok := f.labels[id]
	if !ok {
		return nil, store.ErrNotFound
	}
	cp := *l
	return &cp, nil
}
func (f *amMeta) PatchLabel(_ context.Context, id string, p store.LabelPatch) (*store.Label, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.lastLPatch = &p
	if f.err != nil {
		return nil, f.err
	}
	l, ok := f.labels[id]
	if !ok {
		return nil, store.ErrNotFound
	}
	if p.Name != nil {
		n, err := amName(*p.Name)
		if err != nil {
			return nil, err
		}
		l.Name = n
	}
	if p.Color != nil {
		l.Color = *p.Color
	}
	if p.Name != nil || p.Color != nil {
		l.UpdateAt++
	}
	f.mutations++
	cp := *l
	return &cp, nil
}
func (f *amMeta) DeleteLabel(_ context.Context, id string) ([]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return nil, f.err
	}
	delete(f.labels, id)
	f.mutations++
	return f.affected, nil
}

func (f *amMeta) CreateMilestone(_ context.Context, m *store.Milestone) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return f.err
	}
	n, err := amName(m.Name)
	if err != nil {
		return err
	}
	m.Name, m.ID, m.CreateAt, m.UpdateAt = n, model.NewId(), 100, 100
	cp := *m
	f.milestones[m.ID] = &cp
	f.mutations++
	return nil
}
func (f *amMeta) ListMilestones(_ context.Context, proj string) ([]*store.Milestone, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.listMErr != nil {
		return nil, f.listMErr
	}
	var out []*store.Milestone
	for _, m := range f.milestones {
		if m.ProjectID == proj {
			cp := *m
			out = append(out, &cp)
		}
	}
	return out, nil
}
func (f *amMeta) GetMilestone(_ context.Context, id string) (*store.Milestone, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.getErr != nil {
		return nil, f.getErr
	}
	m, ok := f.milestones[id]
	if !ok {
		return nil, store.ErrNotFound
	}
	cp := *m
	return &cp, nil
}
func (f *amMeta) PatchMilestone(_ context.Context, id string, p store.MilestonePatch) (*store.Milestone, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.lastMPatch = &p
	if f.err != nil {
		return nil, f.err
	}
	m, ok := f.milestones[id]
	if !ok {
		return nil, store.ErrNotFound
	}
	if p.Name != nil {
		n, err := amName(*p.Name)
		if err != nil {
			return nil, err
		}
		m.Name = n
	}
	if p.StartAt != nil {
		m.StartAt = *p.StartAt
	}
	if p.TargetAt != nil {
		m.TargetAt = *p.TargetAt
	}
	if p.Name != nil || p.StartAt != nil || p.TargetAt != nil {
		m.UpdateAt++
	}
	f.mutations++
	cp := *m
	return &cp, nil
}
func (f *amMeta) DeleteMilestone(_ context.Context, id string) ([]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return nil, f.err
	}
	delete(f.milestones, id)
	f.mutations++
	return f.affected, nil
}

func (f *amMeta) CreateComponent(_ context.Context, c *store.Component) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return f.err
	}
	n, err := amName(c.Name)
	if err != nil {
		return err
	}
	c.Name, c.ID, c.CreateAt, c.UpdateAt = n, model.NewId(), 100, 100
	cp := *c
	f.components[c.ID] = &cp
	f.mutations++
	return nil
}
func (f *amMeta) ListComponents(_ context.Context, proj string) ([]*store.Component, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.listCErr != nil {
		return nil, f.listCErr
	}
	var out []*store.Component
	for _, c := range f.components {
		if c.ProjectID == proj {
			cp := *c
			out = append(out, &cp)
		}
	}
	return out, nil
}
func (f *amMeta) GetComponent(_ context.Context, id string) (*store.Component, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.getErr != nil {
		return nil, f.getErr
	}
	c, ok := f.components[id]
	if !ok {
		return nil, store.ErrNotFound
	}
	cp := *c
	return &cp, nil
}
func (f *amMeta) PatchComponent(_ context.Context, id string, p store.ComponentPatch) (*store.Component, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return nil, f.err
	}
	c, ok := f.components[id]
	if !ok {
		return nil, store.ErrNotFound
	}
	if p.Name != nil {
		n, err := amName(*p.Name)
		if err != nil {
			return nil, err
		}
		c.Name = n
	}
	if p.Name != nil {
		c.UpdateAt++ // the real store bumps update_at only on a change
	}
	f.mutations++
	cp := *c
	return &cp, nil
}
func (f *amMeta) DeleteComponent(_ context.Context, id string) ([]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return nil, f.err
	}
	delete(f.components, id)
	f.mutations++
	return f.affected, nil
}

func (f *amMeta) count() (int, int, int, int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.labels), len(f.milestones), len(f.components), f.mutations
}

// ---- harness ----

type amEvent struct {
	name    string
	payload map[string]any
	teamID  string
	userID  string
}

type amEvents struct {
	mu   sync.Mutex
	list []amEvent
	logs []string
}

func (e *amEvents) all() []amEvent {
	e.mu.Lock()
	defer e.mu.Unlock()
	return append([]amEvent(nil), e.list...)
}

func (e *amEvents) logText() string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return strings.Join(e.logs, "\n")
}

type amEnv struct {
	p         *Plugin
	meta      *amMeta
	projs     *amProjects
	api       *plugintest.API
	ev        *amEvents
	label     *store.Label     // in teamID
	labelB    *store.Label     // in amTeamB, name "SecretOtherLabel"
	milestone *store.Milestone // in amProjA
	component *store.Component // in amProjA
	delMile   *store.Milestone // in amProjDel
	delComp   *store.Component // in amProjDel
	mileB     *store.Milestone // in amProjB
}

// amSetup builds the plugin with amUser a member of exactly the given teams.
func amSetup(t *testing.T, members ...string) *amEnv {
	t.Helper()
	p, api := apiPlugin(t)
	e := &amEnv{p: p, api: api, ev: &amEvents{}}
	e.label = &store.Label{ID: model.NewId(), TeamID: teamID, Name: "Bug", Color: "#ff0000", CreatedBy: amUser, CreateAt: 1, UpdateAt: 1}
	e.labelB = &store.Label{ID: model.NewId(), TeamID: amTeamB, Name: "SecretOtherLabel", Color: "#123456", CreatedBy: "x", CreateAt: 1, UpdateAt: 1}
	e.milestone = &store.Milestone{ID: model.NewId(), ProjectID: amProjA, Name: "v1", CreatedBy: amUser, CreateAt: 1, UpdateAt: 1}
	e.component = &store.Component{ID: model.NewId(), ProjectID: amProjA, Name: "api", CreatedBy: amUser, CreateAt: 1, UpdateAt: 1}
	e.delMile = &store.Milestone{ID: model.NewId(), ProjectID: amProjDel, Name: "gone"}
	e.delComp = &store.Component{ID: model.NewId(), ProjectID: amProjDel, Name: "gone"}
	e.mileB = &store.Milestone{ID: model.NewId(), ProjectID: amProjB, Name: "SecretMilestone"}
	e.meta = &amMeta{
		labels:     map[string]*store.Label{e.label.ID: amCopy(e.label), e.labelB.ID: amCopy(e.labelB)},
		milestones: map[string]*store.Milestone{e.milestone.ID: amCopy(e.milestone), e.delMile.ID: amCopy(e.delMile), e.mileB.ID: amCopy(e.mileB)},
		components: map[string]*store.Component{e.component.ID: amCopy(e.component), e.delComp.ID: amCopy(e.delComp)},
	}
	e.projs = &amProjects{
		projects: map[string]*store.Project{
			amProjA:   {ID: amProjA, TeamID: teamID, Identifier: "AAA", Name: "A"},
			amProjB:   {ID: amProjB, TeamID: amTeamB, Identifier: "BBB", Name: "B"},
			amProjDel: {ID: amProjDel, TeamID: teamID, Identifier: "DEL", Name: "Del", DeleteAt: 5},
		},
		deleted: map[string]bool{amProjDel: true},
	}
	p.meta, p.store = e.meta, e.projs

	for _, team := range members {
		api.On("HasPermissionToTeam", amUser, team, model.PermissionViewTeam).Return(true).Maybe()
	}
	api.On("HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything).Return(false).Maybe()
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		b := a.Get(2).(*model.WebsocketBroadcast)
		pl, _ := a.Get(1).(map[string]any)
		e.ev.mu.Lock()
		e.ev.list = append(e.ev.list, amEvent{name: a.String(0), payload: pl, teamID: b.TeamId, userID: b.UserId})
		e.ev.mu.Unlock()
	}).Return().Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		e.ev.mu.Lock()
		e.ev.logs = append(e.ev.logs, fmt.Sprint(a...))
		e.ev.mu.Unlock()
	}).Return().Maybe()
	return e
}

func amCopy[T any](v *T) *T { cp := *v; return &cp }

func (e *amEnv) req(method, path, body string) (int, string, http.Header) {
	w := projReq(e.p, method, path, amUser, body)
	return w.Code, w.Body.String(), w.Header()
}

type amRoute struct {
	name, method, path, body string
	ok                       int
	event                    string
}

// routes lists the ten routes against the seeded objects in teamID / amProjA.
func (e *amEnv) routes() []amRoute {
	return []amRoute{
		{"list labels", "GET", "/api/v1/teams/" + teamID + "/labels", "", 200, ""},
		{"create label", "POST", "/api/v1/teams/" + teamID + "/labels", `{"name":"Feature","color":"#00ff00"}`, 201, "label_created"},
		{"patch label", "PATCH", "/api/v1/labels/" + e.label.ID, `{"name":"Defect"}`, 200, "label_updated"},
		{"delete label", "DELETE", "/api/v1/labels/" + e.label.ID, "", 204, "label_deleted"},
		{"create milestone", "POST", "/api/v1/projects/" + amProjA + "/milestones", `{"name":"v2","start_at":1,"target_at":2}`, 201, "milestone_created"},
		{"patch milestone", "PATCH", "/api/v1/milestones/" + e.milestone.ID, `{"target_at":7}`, 200, "milestone_updated"},
		{"delete milestone", "DELETE", "/api/v1/milestones/" + e.milestone.ID, "", 204, "milestone_deleted"},
		{"create component", "POST", "/api/v1/projects/" + amProjA + "/components", `{"name":"web"}`, 201, "component_created"},
		{"patch component", "PATCH", "/api/v1/components/" + e.component.ID, `{"name":"core"}`, 200, "component_updated"},
		{"delete component", "DELETE", "/api/v1/components/" + e.component.ID, "", 204, "component_deleted"},
	}
}

func amKeys(m map[string]any) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func amDecode(t *testing.T, body string) map[string]any {
	t.Helper()
	var m map[string]any
	require.NoError(t, json.Unmarshal([]byte(body), &m), body)
	return m
}

// ---- method, auth, readiness ----

func TestAmWrongMethodIs405BeforeAuthAndReadiness(t *testing.T) {
	e := amSetup(t, teamID)
	e.p.meta = nil
	wrong := map[string][]string{
		"/api/v1/teams/" + teamID + "/labels":         {"PUT", "PATCH", "DELETE", "OPTIONS"},
		"/api/v1/labels/" + e.label.ID:                {"GET", "POST", "PUT"},
		"/api/v1/projects/" + amProjA + "/milestones": {"GET", "PATCH", "DELETE"},
		"/api/v1/milestones/" + e.milestone.ID:        {"GET", "POST", "PUT"},
		"/api/v1/projects/" + amProjA + "/components": {"GET", "PATCH", "DELETE"},
		"/api/v1/components/" + e.component.ID:        {"GET", "POST", "PUT"},
	}
	for path, methods := range wrong {
		for _, m := range methods {
			for _, user := range []string{"", amUser} {
				w := projReq(e.p, m, path, user, `{"name":"x"}`)
				assert.Equal(t, 405, w.Code, "%s %s user=%q", m, path, user)
				assert.JSONEq(t, `{"error":"method not allowed"}`, w.Body.String())
				assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
			}
		}
	}
	assert.Empty(t, e.ev.all())
}

func TestAmWhitespaceUserIs401AndNilMetaIs503EvenForNonMember(t *testing.T) {
	e := amSetup(t) // member of nothing
	for _, rt := range e.routes() {
		for _, user := range []string{" ", "\t"} {
			w := projReq(e.p, rt.method, rt.path, user, rt.body)
			assert.Equal(t, 401, w.Code, rt.name)
			assert.JSONEq(t, `{"error":"unauthorized"}`, w.Body.String())
		}
	}
	e.p.meta = nil
	for _, rt := range e.routes() {
		code, body, _ := e.req(rt.method, rt.path, rt.body)
		assert.Equal(t, 503, code, rt.name)
		assert.JSONEq(t, `{"error":"workbench is not ready"}`, body)
	}
	assert.Empty(t, e.ev.all())
}

// ---- access and ids ----

// A non-member touching a label that exists gets 403 and never sees it; a
// missing label is 404. The 403/404 split tells a caller whether a label id
// exists (same model as projects: ids are random, nothing else leaks).
func TestAmLabelAccessOrdering(t *testing.T) {
	e := amSetup(t, teamID)
	for _, m := range []string{"PATCH", "DELETE"} {
		body := `{"name":"hijack"}`
		if m == "DELETE" {
			body = ""
		}
		code, resp, _ := e.req(m, "/api/v1/labels/"+e.labelB.ID, body)
		assert.Equal(t, 403, code, m)
		assert.JSONEq(t, `{"error":"forbidden"}`, resp)
		assert.NotContains(t, resp, "SecretOtherLabel")
		assert.NotContains(t, resp, amTeamB)

		code, resp, _ = e.req(m, "/api/v1/labels/"+model.NewId(), body)
		assert.Equal(t, 404, code, m)
		assert.JSONEq(t, `{"error":"not found"}`, resp)
	}
	l, err := e.meta.GetLabel(context.Background(), e.labelB.ID)
	require.NoError(t, err)
	assert.Equal(t, "SecretOtherLabel", l.Name)
	assert.Nil(t, e.meta.lastLPatch, "PatchLabel must not run for a non-member")
	_, _, _, muts := e.meta.count()
	assert.Zero(t, muts)
	assert.Empty(t, e.ev.all())
}

func TestAmMilestoneAndComponentInForeignProjectIs403WithoutLeak(t *testing.T) {
	e := amSetup(t, teamID)
	for _, m := range []string{"PATCH", "DELETE"} {
		body := `{"name":"x"}`
		if m == "DELETE" {
			body = ""
		}
		code, resp, _ := e.req(m, "/api/v1/milestones/"+e.mileB.ID, body)
		assert.Equal(t, 403, code, m)
		assert.NotContains(t, resp, "SecretMilestone")
	}
	for _, kind := range []string{"milestones", "components"} {
		code, _, _ := e.req("POST", "/api/v1/projects/"+amProjB+"/"+kind, `{"name":"x"}`)
		assert.Equal(t, 403, code, kind)
	}
	_, _, _, muts := e.meta.count()
	assert.Zero(t, muts)
	assert.Empty(t, e.ev.all())
}

func TestAmCannotCreateOrListLabelsInForeignTeam(t *testing.T) {
	e := amSetup(t, teamID)
	before, _, _, _ := e.meta.count()
	code, body, _ := e.req("POST", "/api/v1/teams/"+amTeamB+"/labels", `{"name":"Sneaky","color":"#000000"}`)
	assert.Equal(t, 403, code)
	assert.JSONEq(t, `{"error":"forbidden"}`, body)
	code, body, _ = e.req("GET", "/api/v1/teams/"+amTeamB+"/labels", "")
	assert.Equal(t, 403, code)
	assert.NotContains(t, body, "SecretOtherLabel")
	after, _, _, _ := e.meta.count()
	assert.Equal(t, before, after)
	assert.Empty(t, e.ev.all())
}

// The store hides soft-deleted projects, so a milestone or component in one
// cannot be edited or deleted (404) and nothing can be created in it (404).
func TestAmSoftDeletedProjectIs404(t *testing.T) {
	e := amSetup(t, teamID)
	cases := []struct{ method, path, body string }{
		{"PATCH", "/api/v1/milestones/" + e.delMile.ID, `{"name":"x"}`},
		{"DELETE", "/api/v1/milestones/" + e.delMile.ID, ""},
		{"PATCH", "/api/v1/components/" + e.delComp.ID, `{"name":"x"}`},
		{"DELETE", "/api/v1/components/" + e.delComp.ID, ""},
		{"POST", "/api/v1/projects/" + amProjDel + "/milestones", `{"name":"x"}`},
		{"POST", "/api/v1/projects/" + amProjDel + "/components", `{"name":"x"}`},
	}
	for _, c := range cases {
		code, body, _ := e.req(c.method, c.path, c.body)
		assert.Equal(t, 404, code, "%s %s", c.method, c.path)
		assert.JSONEq(t, `{"error":"not found"}`, body)
	}
	_, nm, nc, muts := e.meta.count()
	assert.Zero(t, muts)
	assert.Equal(t, 3, nm)
	assert.Equal(t, 2, nc)
	assert.Empty(t, e.ev.all())
}

// Ids of the wrong length are 400 before any lookup. model.IsValidId accepts
// any 26 letters or digits, so an upper-case id is NOT rejected: it falls
// through to the lookup (404) or the team permission check (403), and never
// case-folds onto an existing lowercase id.
func TestAmMalformedPathIDs(t *testing.T) {
	e := amSetup(t, teamID)
	short := strings.Repeat("a", 25)
	long := strings.Repeat("a", 27)
	type tmpl struct {
		method, prefix, suffix, body, msg string
		upper                             int
	}
	for _, tp := range []tmpl{
		{"GET", "/api/v1/teams/", "/labels", "", "invalid team id", 403},
		{"POST", "/api/v1/teams/", "/labels", `{"name":"x","color":"#000000"}`, "invalid team id", 403},
		{"PATCH", "/api/v1/labels/", "", `{"name":"x"}`, "invalid label id", 404},
		{"DELETE", "/api/v1/labels/", "", "", "invalid label id", 404},
		{"POST", "/api/v1/projects/", "/milestones", `{"name":"x"}`, "invalid project id", 404},
		{"PATCH", "/api/v1/milestones/", "", `{"name":"x"}`, "invalid milestone id", 404},
		{"DELETE", "/api/v1/milestones/", "", "", "invalid milestone id", 404},
		{"POST", "/api/v1/projects/", "/components", `{"name":"x"}`, "invalid project id", 404},
		{"PATCH", "/api/v1/components/", "", `{"name":"x"}`, "invalid component id", 404},
		{"DELETE", "/api/v1/components/", "", "", "invalid component id", 404},
	} {
		for _, id := range []string{short, long, ""} {
			code, body, _ := e.req(tp.method, tp.prefix+id+tp.suffix, tp.body)
			if id == "" {
				// an empty segment matches no route
				assert.Equal(t, 404, code, "%s %s<empty>%s", tp.method, tp.prefix, tp.suffix)
				continue
			}
			assert.Equal(t, 400, code, "%s %s%s%s", tp.method, tp.prefix, id, tp.suffix)
			assert.JSONEq(t, `{"error":"`+tp.msg+`"}`, body)
		}
		for _, id := range []string{"ABCDEFGHIJKLMNOPQRSTUVWXYZ", strings.ToUpper(e.label.ID), strings.ToUpper(e.milestone.ID), strings.ToUpper(e.component.ID), strings.ToUpper(teamID), strings.ToUpper(amProjA)} {
			code, _, _ := e.req(tp.method, tp.prefix+id+tp.suffix, tp.body)
			assert.Equal(t, tp.upper, code, "upper %s %s%s%s", tp.method, tp.prefix, id, tp.suffix)
		}
		// An encoded slash is decoded by mux before matching, so the path has
		// an extra segment, matches no route and is 404 (not 400).
		code, body, _ := e.req(tp.method, tp.prefix+"aaaaaaaaaaaaa%2Faaaaaaaaaaaa"+tp.suffix, tp.body)
		assert.Equal(t, 404, code, "%s encoded slash", tp.method)
		assert.JSONEq(t, `{"error":"not found"}`, body)
	}
	_, _, _, muts := e.meta.count()
	assert.Zero(t, muts)
	assert.Empty(t, e.ev.all())
}

// ---- request bodies ----

func TestAmBodyRejections(t *testing.T) {
	e := amSetup(t, teamID)
	labels := "/api/v1/teams/" + teamID + "/labels"
	lbl := "/api/v1/labels/" + e.label.ID
	mpost := "/api/v1/projects/" + amProjA + "/milestones"
	mile := "/api/v1/milestones/" + e.milestone.ID
	cpost := "/api/v1/projects/" + amProjA + "/components"
	comp := "/api/v1/components/" + e.component.ID
	cases := []struct{ name, method, path, body string }{
		{"empty POST label", "POST", labels, ""},
		{"empty POST milestone", "POST", mpost, ""},
		{"empty POST component", "POST", cpost, ""},
		{"empty PATCH label", "PATCH", lbl, ""},
		{"empty PATCH milestone", "PATCH", mile, ""},
		{"empty PATCH component", "PATCH", comp, ""},
		{"whitespace-only POST", "POST", labels, "   \n"},
		{"unknown field beside valid POST", "POST", labels, `{"name":"a","color":"#000000","team_id":"` + amTeamB + `"}`},
		{"unknown field beside valid PATCH", "PATCH", lbl, `{"name":"a","team_id":"` + amTeamB + `"}`},
		{"project_id smuggled into milestone", "PATCH", mile, `{"project_id":"` + amProjB + `"}`},
		{"created_by smuggled", "POST", cpost, `{"name":"a","created_by":"evil"}`},
		{"color number POST", "POST", labels, `{"name":"a","color":5}`},
		{"color number PATCH", "PATCH", lbl, `{"color":5}`},
		{"name number", "PATCH", comp, `{"name":5}`},
		{"start_at string POST", "POST", mpost, `{"name":"a","start_at":"x"}`},
		{"start_at string PATCH", "PATCH", mile, `{"start_at":"x"}`},
		{"target_at float", "PATCH", mile, `{"target_at":1.5}`},
		{"target_at overflow", "POST", mpost, `{"name":"a","target_at":1e30}`},
		{"name object", "POST", cpost, `{"name":{}}`},
		{"two objects", "PATCH", comp, `{"name":"a"}{"name":"b"}`},
	}
	for _, c := range cases {
		code, body, hdr := e.req(c.method, c.path, c.body)
		assert.Equal(t, 400, code, c.name)
		assert.JSONEq(t, `{"error":"invalid JSON body"}`, body, c.name)
		assert.Equal(t, "application/json", hdr.Get("Content-Type"), c.name)
	}
	_, _, _, muts := e.meta.count()
	assert.Zero(t, muts)
	assert.Empty(t, e.ev.all())
}

// `{}` and `null` on PATCH change nothing yet still answer 200 and publish an
// *_updated event: the handler cannot tell a no-op patch from a real one.
func TestAmEmptyAndNullPatchIsNoOp200(t *testing.T) {
	for _, body := range []string{`{}`, `null`, `{"name":null}`, `{"name":null,"color":null}`} {
		t.Run(body, func(t *testing.T) {
			e := amSetup(t, teamID)
			code, resp, _ := e.req("PATCH", "/api/v1/labels/"+e.label.ID, body)
			require.Equal(t, 200, code, resp)
			got := amDecode(t, resp)
			assert.Equal(t, "Bug", got["name"])
			assert.Equal(t, "#ff0000", got["color"])
			require.NotNil(t, e.meta.lastLPatch)
			assert.Nil(t, e.meta.lastLPatch.Name, "null name is treated as absent")
			assert.Nil(t, e.meta.lastLPatch.Color)
			// A patch that changes nothing announces nothing.
			assert.Empty(t, e.ev.all())
		})
	}
	t.Run("a real change still publishes", func(t *testing.T) {
		e := amSetup(t, teamID)
		code, resp, _ := e.req("PATCH", "/api/v1/labels/"+e.label.ID, `{"name":"Renamed"}`)
		require.Equal(t, 200, code, resp)
		evs := e.ev.all()
		require.Len(t, evs, 1)
		assert.Equal(t, "label_updated", evs[0].name)
	})
	t.Run("milestone null fields are absent", func(t *testing.T) {
		e := amSetup(t, teamID)
		code, _, _ := e.req("PATCH", "/api/v1/milestones/"+e.milestone.ID, `{"start_at":null,"target_at":null}`)
		require.Equal(t, 200, code)
		assert.Nil(t, e.meta.lastMPatch.StartAt)
		assert.Nil(t, e.meta.lastMPatch.TargetAt)
	})
}

// A null body or null name on POST decodes to the zero value and is left to
// store validation (here an empty name is ErrInvalid, so 400).
func TestAmNullBodyAndNullNameOnPostReachStoreValidation(t *testing.T) {
	e := amSetup(t, teamID)
	for _, c := range []struct{ path, body string }{
		{"/api/v1/teams/" + teamID + "/labels", `null`},
		{"/api/v1/teams/" + teamID + "/labels", `{"name":null,"color":"#ff0000"}`},
		{"/api/v1/projects/" + amProjA + "/milestones", `null`},
		{"/api/v1/projects/" + amProjA + "/components", `{"name":null}`},
		{"/api/v1/projects/" + amProjA + "/components", `{"name":"   "}`},
	} {
		code, body, _ := e.req("POST", c.path, c.body)
		assert.Equal(t, 400, code, "%s %s", c.path, c.body)
		assert.Contains(t, body, "name must be 1-64 characters")
	}
	assert.Empty(t, e.ev.all())
}

func TestAmNameLengthBoundary(t *testing.T) {
	e := amSetup(t, teamID)
	labels := "/api/v1/teams/" + teamID + "/labels"
	code, _, _ := e.req("POST", labels, `{"name":"`+strings.Repeat("a", 64)+`","color":"#000000"}`)
	assert.Equal(t, 201, code, "64 runes")
	code, _, _ = e.req("POST", labels, `{"name":"`+strings.Repeat("é", 64)+`","color":"#000000"}`)
	assert.Equal(t, 201, code, "64 multibyte runes")
	code, body, _ := e.req("POST", labels, `{"name":"`+strings.Repeat("b", 65)+`","color":"#000000"}`)
	assert.Equal(t, 400, code, "65 runes")
	assert.JSONEq(t, `{"error":"invalid input: name must be 1-64 characters"}`, amFixInvalid(body))
	code, _, _ = e.req("PATCH", "/api/v1/components/"+e.component.ID, `{"name":"`+strings.Repeat("c", 5000)+`"}`)
	assert.Equal(t, 400, code, "huge name")
	evs := e.ev.all()
	assert.Len(t, evs, 2, "only the two successful creates publish")
}

// amFixInvalid normalises the ErrInvalid prefix so the test does not depend on
// the sentinel's exact wording.
func amFixInvalid(body string) string {
	var m map[string]string
	if json.Unmarshal([]byte(body), &m) != nil {
		return body
	}
	msg := m["error"]
	if i := strings.Index(msg, "name must"); i >= 0 {
		msg = "invalid input: " + msg[i:]
	}
	out, _ := json.Marshal(map[string]string{"error": msg})
	return string(out)
}

func TestAmBodySizeLimit(t *testing.T) {
	base := `{"name":"Edge","color":"#ff0000"}`
	atLimit := base + strings.Repeat(" ", maxBodyBytes-len(base))
	require.Len(t, atLimit, maxBodyBytes)
	e := amSetup(t, teamID)
	labels := "/api/v1/teams/" + teamID + "/labels"
	code, body, _ := e.req("POST", labels, atLimit)
	assert.Equal(t, 201, code, "exactly at the limit: %s", body)

	code, body, hdr := e.req("POST", labels, atLimit+" ")
	assert.Equal(t, 413, code, "one byte over")
	assert.JSONEq(t, `{"error":"request body too large"}`, body)
	assert.Equal(t, "application/json", hdr.Get("Content-Type"))

	patch := `{"name":"Edge2"}`
	code, _, _ = e.req("PATCH", "/api/v1/labels/"+e.label.ID, patch+strings.Repeat(" ", maxBodyBytes-len(patch)+1))
	assert.Equal(t, 413, code, "PATCH one byte over")
	assert.Len(t, e.ev.all(), 1, "only the at-limit create publishes")
}

// ---- response shape ----

func TestAmCreateReturns201FullObjectAndDeleteReturns204Empty(t *testing.T) {
	e := amSetup(t, teamID)
	code, body, hdr := e.req("POST", "/api/v1/teams/"+teamID+"/labels", `{"name":"  Feature  ","color":"#00FF00"}`)
	require.Equal(t, 201, code, body)
	assert.Equal(t, "application/json", hdr.Get("Content-Type"))
	got := amDecode(t, body)
	assert.Equal(t, []string{"color", "create_at", "created_by", "id", "name", "team_id", "update_at"}, amKeys(got))
	assert.True(t, model.IsValidId(got["id"].(string)))
	assert.Equal(t, teamID, got["team_id"])
	assert.Equal(t, "Feature", got["name"], "store-normalised name is returned")
	assert.Equal(t, amUser, got["created_by"])
	assert.Equal(t, float64(100), got["create_at"])

	code, body, _ = e.req("POST", "/api/v1/projects/"+amProjA+"/milestones", `{"name":"m","start_at":3,"target_at":4}`)
	require.Equal(t, 201, code)
	got = amDecode(t, body)
	assert.Equal(t, []string{"create_at", "created_by", "id", "name", "project_id", "start_at", "target_at", "update_at"}, amKeys(got))
	assert.Equal(t, amProjA, got["project_id"])

	code, body, _ = e.req("POST", "/api/v1/projects/"+amProjA+"/components", `{"name":"c"}`)
	require.Equal(t, 201, code)
	assert.Equal(t, []string{"create_at", "created_by", "id", "name", "project_id", "update_at"}, amKeys(amDecode(t, body)))

	for _, path := range []string{"/api/v1/labels/" + e.label.ID, "/api/v1/milestones/" + e.milestone.ID, "/api/v1/components/" + e.component.ID} {
		code, body, _ = e.req("DELETE", path, "")
		assert.Equal(t, 204, code, path)
		assert.Empty(t, body, path)
		// a second delete of the same id is 404
		code, _, _ = e.req("DELETE", path, "")
		assert.Equal(t, 404, code, path)
	}
}

func TestAmContentTypeIsJSONOnEveryJSONResponse(t *testing.T) {
	e := amSetup(t, teamID)
	labels := "/api/v1/teams/" + teamID + "/labels"
	check := func(name string, code int, hdr http.Header, body string) {
		t.Helper()
		assert.Equal(t, "application/json", hdr.Get("Content-Type"), "%s (%d)", name, code)
		assert.True(t, json.Valid([]byte(body)), "%s body %q", name, body)
	}
	c, b, h := e.req("GET", labels, "")
	assert.Equal(t, 200, c)
	check("list", c, h, b)
	c, b, h = e.req("POST", labels, `{"name":"x","color":"#000000"}`)
	assert.Equal(t, 201, c)
	check("create", c, h, b)
	c, b, h = e.req("POST", labels, `{"name":"x","color":"#000000"}`)
	assert.Equal(t, 409, c)
	check("conflict", c, h, b)
	c, b, h = e.req("PATCH", "/api/v1/labels/"+e.labelB.ID, `{}`)
	assert.Equal(t, 403, c)
	check("forbidden", c, h, b)
	c, b, h = e.req("PATCH", "/api/v1/labels/"+model.NewId(), `{}`)
	assert.Equal(t, 404, c)
	check("not found", c, h, b)
	e.meta.err = errors.New("boom")
	c, b, h = e.req("PATCH", "/api/v1/labels/"+e.label.ID, `{}`)
	assert.Equal(t, 500, c)
	check("internal", c, h, b)
}

func TestAmErrorBodiesHideInternals(t *testing.T) {
	pqErr := &pq.Error{Code: "42P01", Message: `relation "wb_labels" does not exist`, Detail: "SELECT id FROM wb_labels WHERE team_id = $1", Table: "wb_labels"}
	cases := []struct {
		name     string
		err      error
		code     int
		body     string
		inLog    bool
		getPhase bool
	}{
		{"wrapped pq error", fmt.Errorf("insert label: %w", pqErr), 500, `{"error":"internal error"}`, true, false},
		{"pq error on load", fmt.Errorf("get: %w", pqErr), 500, `{"error":"internal error"}`, true, true},
		{"retry wrapping pq deadlock", fmt.Errorf("%w: %w", store.ErrRetry, &pq.Error{Code: "40P01", Message: "deadlock detected on wb_issue_labels"}), 409, `{"error":"please retry"}`, false, false},
		{"plain error", errors.New("sql: connection refused to wb_db"), 500, `{"error":"internal error"}`, true, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e := amSetup(t, teamID)
			for _, rt := range e.routes() {
				if c.getPhase && rt.method != "PATCH" && rt.method != "DELETE" {
					continue
				}
				if c.getPhase {
					e.meta.getErr = c.err
				} else {
					e.meta.err = c.err
				}
				code, body, hdr := e.req(rt.method, rt.path, rt.body)
				assert.Equal(t, c.code, code, rt.name)
				assert.JSONEq(t, c.body, body, rt.name)
				assert.Equal(t, "application/json", hdr.Get("Content-Type"))
				for _, leak := range []string{"wb_", "SELECT", "pq", "relation", "deadlock", "sql"} {
					assert.NotContains(t, body, leak, rt.name)
				}
			}
			if c.inLog {
				assert.Contains(t, e.ev.logText(), "wb_", "internal detail goes to the server log")
			}
			assert.Empty(t, e.ev.all())
		})
	}
}

// ---- events ----

func TestAmEventPayloadsHaveExactlyTheDocumentedKeys(t *testing.T) {
	labelKeys := []string{"color", "create_at", "created_by", "id", "name", "team_id", "update_at"}
	mileKeys := []string{"create_at", "created_by", "id", "name", "project_id", "start_at", "target_at", "update_at"}
	compKeys := []string{"create_at", "created_by", "id", "name", "project_id", "update_at"}
	e0 := amSetup(t, teamID)
	for i, rt := range e0.routes() {
		if rt.event == "" {
			continue
		}
		t.Run(rt.event, func(t *testing.T) {
			e := amSetup(t, teamID)
			rt := e.routes()[i]
			code, body, _ := e.req(rt.method, rt.path, rt.body)
			require.Equal(t, rt.ok, code, body)
			evs := e.ev.all()
			require.Len(t, evs, 1)
			ev := evs[0]
			assert.Equal(t, rt.event, ev.name)
			assert.Equal(t, teamID, ev.teamID)
			assert.Empty(t, ev.userID)
			switch rt.event {
			case "label_deleted":
				assert.Equal(t, map[string]any{"label_id": e.label.ID, "team_id": teamID}, ev.payload)
			case "milestone_deleted":
				assert.Equal(t, map[string]any{"milestone_id": e.milestone.ID, "project_id": amProjA}, ev.payload)
			case "component_deleted":
				assert.Equal(t, map[string]any{"component_id": e.component.ID, "project_id": amProjA}, ev.payload)
			default:
				key, keys := "label", labelKeys
				if strings.HasPrefix(rt.event, "milestone") {
					key, keys = "milestone", mileKeys
				} else if strings.HasPrefix(rt.event, "component") {
					key, keys = "component", compKeys
				}
				assert.Equal(t, []string{key}, amKeys(ev.payload))
				ent, ok := ev.payload[key].(map[string]any)
				require.True(t, ok, "entity is a plain map after wirePayload: %T", ev.payload[key])
				assert.Equal(t, keys, amKeys(ent))
				// the event entity is the same object the response returns
				assert.Equal(t, amDecode(t, body), ent)
			}
		})
	}
}

// Milestone and component events go to the project's team (from
// projectAccess), label events to the label's team; never to the empty team.
func TestAmEventsGoToTheOwningTeam(t *testing.T) {
	e := amSetup(t, teamID, amTeamB)
	compB := &store.Component{ID: model.NewId(), ProjectID: amProjB, Name: "b"}
	e.meta.components[compB.ID] = amCopy(compB)
	steps := []struct{ method, path, body string }{
		{"POST", "/api/v1/projects/" + amProjB + "/milestones", `{"name":"x"}`},
		{"PATCH", "/api/v1/milestones/" + e.mileB.ID, `{"name":"y"}`},
		{"DELETE", "/api/v1/milestones/" + e.mileB.ID, ""},
		{"POST", "/api/v1/projects/" + amProjB + "/components", `{"name":"x"}`},
		{"PATCH", "/api/v1/components/" + compB.ID, `{"name":"y"}`},
		{"DELETE", "/api/v1/components/" + compB.ID, ""},
		{"POST", "/api/v1/teams/" + amTeamB + "/labels", `{"name":"x","color":"#000000"}`},
		{"PATCH", "/api/v1/labels/" + e.labelB.ID, `{"name":"y"}`},
		{"DELETE", "/api/v1/labels/" + e.labelB.ID, ""},
	}
	for _, s := range steps {
		code, body, _ := e.req(s.method, s.path, s.body)
		require.Less(t, code, 300, "%s %s: %s", s.method, s.path, body)
	}
	evs := e.ev.all()
	require.Len(t, evs, len(steps))
	for _, ev := range evs {
		assert.Equal(t, amTeamB, ev.teamID, ev.name)
		assert.NotEqual(t, teamID, ev.teamID)
	}
}

func TestAmNoEventOnFailure(t *testing.T) {
	type fail struct {
		name  string
		setup func(e *amEnv)
		body  string // "" keeps the route body
		code  int
	}
	fails := []fail{
		{"conflict", func(e *amEnv) { e.meta.err = fmt.Errorf("%w: name already used", store.ErrConflict) }, "", 409},
		{"invalid", func(e *amEnv) { e.meta.err = fmt.Errorf("%w: bad", store.ErrInvalid) }, "", 400},
		{"retry", func(e *amEnv) { e.meta.err = store.ErrRetry }, "", 409},
		{"store not found", func(e *amEnv) { e.meta.err = store.ErrNotFound }, "", 404},
		{"load not found", func(e *amEnv) { e.meta.getErr = store.ErrNotFound }, "", 404},
		{"bad body", func(*amEnv) {}, `{"bogus":true}`, 400},
		{"forbidden", func(e *amEnv) {
			e.api.ExpectedCalls = nil
			e.api.On("HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything).Return(false)
			e.api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
				e.ev.mu.Lock()
				e.ev.list = append(e.ev.list, amEvent{name: a.String(0)})
				e.ev.mu.Unlock()
			}).Return().Maybe()
		}, "", 403},
	}
	e0 := amSetup(t, teamID)
	for i, rt := range e0.routes() {
		if rt.event == "" {
			continue
		}
		for _, f := range fails {
			if f.name == "load not found" && rt.method == "POST" {
				continue
			}
			if f.name == "bad body" && rt.method == "DELETE" {
				continue
			}
			t.Run(rt.name+"/"+f.name, func(t *testing.T) {
				e := amSetup(t, teamID)
				f.setup(e)
				rt := e.routes()[i]
				body := rt.body
				if f.body != "" {
					body = f.body
				}
				code, resp, _ := e.req(rt.method, rt.path, body)
				assert.Equal(t, f.code, code, resp)
				assert.Empty(t, e.ev.all())
			})
		}
	}
}

// Delete returns the affected issue ids from the store; the handler still
// answers 204 with no body and sends only the *_deleted event.
func TestAmDeleteWithAffectedIssuesSendsOnlyTheDeletedEvent(t *testing.T) {
	e0 := amSetup(t, teamID)
	for i, rt := range e0.routes() {
		if rt.method != "DELETE" {
			continue
		}
		t.Run(rt.name, func(t *testing.T) {
			e := amSetup(t, teamID)
			e.meta.affected = []string{model.NewId(), model.NewId(), model.NewId()}
			rt := e.routes()[i]
			code, body, _ := e.req(rt.method, rt.path, "")
			assert.Equal(t, 204, code)
			assert.Empty(t, body)
			evs := e.ev.all()
			require.Len(t, evs, 1)
			assert.Equal(t, rt.event, evs[0].name)
			for _, id := range e.meta.affected {
				assert.NotContains(t, fmt.Sprint(evs[0].payload), id)
			}
		})
	}
}

// ---- project detail ----

func TestAmProjectDetailMetaArraysAndFailures(t *testing.T) {
	path := "/api/v1/projects/" + amProjA
	t.Run("nil lists are []", func(t *testing.T) {
		e := amSetup(t, teamID)
		e.meta.milestones, e.meta.components = map[string]*store.Milestone{}, map[string]*store.Component{}
		code, body, _ := e.req("GET", path, "")
		require.Equal(t, 200, code)
		var m map[string]json.RawMessage
		require.NoError(t, json.Unmarshal([]byte(body), &m))
		assert.Equal(t, "[]", string(m["milestones"]))
		assert.Equal(t, "[]", string(m["components"]))
	})
	t.Run("nil meta gives []", func(t *testing.T) {
		e := amSetup(t, teamID)
		e.p.meta = nil
		code, body, _ := e.req("GET", path, "")
		require.Equal(t, 200, code)
		var m map[string]json.RawMessage
		require.NoError(t, json.Unmarshal([]byte(body), &m))
		assert.Equal(t, "[]", string(m["milestones"]))
		assert.Equal(t, "[]", string(m["components"]))
	})
	t.Run("only own project items", func(t *testing.T) {
		e := amSetup(t, teamID)
		code, body, _ := e.req("GET", path, "")
		require.Equal(t, 200, code)
		var m struct {
			Milestones []store.Milestone `json:"milestones"`
			Components []store.Component `json:"components"`
		}
		require.NoError(t, json.Unmarshal([]byte(body), &m))
		require.Len(t, m.Milestones, 1)
		assert.Equal(t, e.milestone.ID, m.Milestones[0].ID)
		require.Len(t, m.Components, 1)
		assert.Equal(t, e.component.ID, m.Components[0].ID)
	})
	for _, c := range []struct {
		name string
		set  func(*amMeta)
		code int
		body string
	}{
		{"milestones fail", func(f *amMeta) { f.listMErr = errors.New("pq: SELECT FROM wb_milestones") }, 500, `{"error":"internal error"}`},
		{"components fail", func(f *amMeta) { f.listCErr = errors.New("pq: SELECT FROM wb_components") }, 500, `{"error":"internal error"}`},
		{"components retry", func(f *amMeta) { f.listCErr = store.ErrRetry }, 409, `{"error":"please retry"}`},
	} {
		t.Run(c.name, func(t *testing.T) {
			e := amSetup(t, teamID)
			c.set(e.meta)
			code, body, _ := e.req("GET", path, "")
			assert.Equal(t, c.code, code)
			assert.JSONEq(t, c.body, body, "no partial JSON")
			assert.NotContains(t, body, "project")
		})
	}
}

// ---- concurrency ----

func TestAmConcurrentSameLabelName(t *testing.T) {
	e := amSetup(t, teamID)
	const n = 20
	codes := make([]int, n)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			name := "Race"
			if i%2 == 1 {
				name = "race" // case-insensitive duplicate
			}
			codes[i], _, _ = e.req("POST", "/api/v1/teams/"+teamID+"/labels", `{"name":"`+name+`","color":"#000000"}`)
		}(i)
	}
	close(start)
	wg.Wait()
	created, conflicts := 0, 0
	for _, c := range codes {
		switch c {
		case 201:
			created++
		case 409:
			conflicts++
		}
	}
	assert.Equal(t, 1, created, "%v", codes)
	assert.Equal(t, n-1, conflicts, "%v", codes)
	evs := e.ev.all()
	require.Len(t, evs, 1)
	assert.Equal(t, "label_created", evs[0].name)
}
