package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	cardEdgeMe      = "actoractoractoractoractor1"
	cardEdgeStage   = "stagestagestagestagestage1"
	cardEdgeSecret  = "pq: relation secret_table at /srv/data"
	cardEdgeInvalid = `{"error":"invalid JSON body"}`
	cardEdgePerson  = `{"error":"person is not a team member"}`
)

// cardEdgeStore records every call and returns full objects like the real
// store. saved is the card as stored after a write.
type cardEdgeStore struct {
	calls   []string
	errs    map[string]error
	typ     *store.CardType
	card    *store.Card
	saved   store.Card
	entry   *store.StageEntry
	types   []*store.CardType
	cards   []*store.Card
	gotType *store.CardType
	version int
	gotCard *store.Card
	patch   *store.CardPatch
}

func (f *cardEdgeStore) note(op string, args ...string) error {
	f.calls = append(f.calls, strings.Join(append([]string{op}, args...), " "))
	return f.errs[op]
}

func (f *cardEdgeStore) ListCardTypes(_ context.Context, team string) ([]*store.CardType, error) {
	return f.types, f.note("list-types", team)
}

func (f *cardEdgeStore) GetCardType(_ context.Context, id string) (*store.CardType, error) {
	if err := f.note("get-type", id); err != nil {
		return nil, err
	}
	return f.typ, nil
}

func (f *cardEdgeStore) CreateCardType(_ context.Context, t *store.CardType) error {
	got := *t
	f.gotType = &got
	if err := f.note("create-type"); err != nil {
		return err
	}
	t.ID, t.Version, t.UpdatedBy = cardTypeID, 1, t.CreatedBy
	return nil
}

func (f *cardEdgeStore) PutCardType(_ context.Context, id string, version int, in *store.CardType) (*store.CardType, error) {
	f.gotType, f.version = in, version
	if err := f.note("put-type", id); err != nil {
		return nil, err
	}
	return f.typ, nil
}

func (f *cardEdgeStore) DeleteCardType(_ context.Context, id string) error {
	return f.note("delete-type", id)
}

func (f *cardEdgeStore) ListCards(_ context.Context, id string) ([]*store.Card, error) {
	return f.cards, f.note("list-cards", id)
}

func (f *cardEdgeStore) GetCard(_ context.Context, id string) (*store.Card, error) {
	if err := f.note("get-card", id); err != nil {
		return nil, err
	}
	return f.card, nil
}

func (f *cardEdgeStore) CreateCard(_ context.Context, c *store.Card) (*store.StageEntry, error) {
	got := *c
	f.gotCard = &got
	if err := f.note("create-card"); err != nil {
		return f.entry, err
	}
	*c = f.saved
	return f.entry, nil
}

func (f *cardEdgeStore) PatchCard(_ context.Context, id string, patch store.CardPatch) (*store.Card, *store.StageEntry, error) {
	f.patch = &patch
	if err := f.note("patch-card", id); err != nil {
		return nil, f.entry, err
	}
	saved := f.saved
	return &saved, f.entry, nil
}

func (f *cardEdgeStore) DeleteCard(_ context.Context, id string) error {
	return f.note("delete-card", id)
}

// wrote reports the write calls that reached the store.
func (f *cardEdgeStore) wrote() []string {
	return slices.DeleteFunc(slices.Clone(f.calls), func(c string) bool {
		return strings.HasPrefix(c, "get-") || strings.HasPrefix(c, "list-")
	})
}

type cardEdgeEnv struct {
	p       *Plugin
	st      *cardEdgeStore
	api     *plugintest.API
	members map[string]bool
	asked   []string // users whose team access was checked
	logs    []string
}

// cardEdgeSetup does not mock GetUsersByIds, so an unexpected lookup panics.
func cardEdgeSetup(t *testing.T) *cardEdgeEnv {
	t.Helper()
	p, api := apiPlugin(t)
	e := &cardEdgeEnv{p: p, api: api, members: map[string]bool{cardEdgeMe: true, cardNewID: true}}
	e.st = &cardEdgeStore{
		errs: map[string]error{},
		typ: &store.CardType{ID: cardTypeID, TeamID: teamID, Name: "Permits", Version: 4, Stages: []store.CardStage{}, Fields: []store.CardField{
			{ID: "who", Label: "Owner", Kind: "person", Options: []store.CardOption{}},
			{ID: "who2", Label: "Approver", Kind: "person", Options: []store.CardOption{}},
			{ID: "note", Label: "Note", Kind: "text", Options: []store.CardOption{}},
			{ID: "old", Label: "Old", Kind: "person", Options: []store.CardOption{}, Hidden: true},
		}},
		card: &store.Card{ID: cardID, TypeID: cardTypeID, TeamID: teamID, Title: "Gate", Values: map[string]string{"who": cardLeftID}},
		saved: store.Card{ID: cardID, TypeID: cardTypeID, TeamID: teamID, Title: "Saved title", StageID: cardEdgeStage,
			Values: map[string]string{}, CreatedBy: cardEdgeMe, UpdatedBy: cardEdgeMe},
	}
	p.cards, p.store = e.st, &fakeStore{}
	api.On("HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything).Return(func(user, team string, perm *model.Permission) bool {
		assert.Equal(t, model.PermissionViewTeam.Id, perm.Id, "team membership is the only right")
		e.asked = append(e.asked, user)
		return team == teamID && e.members[user]
	}).Maybe()
	record := func(a mock.Arguments) { e.logs = append(e.logs, fmt.Sprint(a...)) }
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Run(record).Return().Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Run(record).Return().Maybe()
	return e
}

func (e *cardEdgeEnv) req(method, path, body string) *httptest.ResponseRecorder {
	return projReq(e.p, method, path, cardEdgeMe, body)
}

type cardEdgeRoute struct {
	method, path, body string
	want               int
	load, op           string // op that loads the object, op under test
}

const cardEdgeCardsPath = cardTypePath + "/cards"

func cardEdgeRoutes() []cardEdgeRoute {
	return []cardEdgeRoute{
		{"GET", cardTypesPath, "", 200, "", "list-types"},
		{"POST", cardTypesPath, `{"name":"Permits"}`, 201, "", "create-type"},
		{"PUT", cardTypePath, `{"version":4,"name":"Permits"}`, 200, "get-type", "put-type"},
		{"DELETE", cardTypePath, "", 204, "get-type", "delete-type"},
		{"GET", cardEdgeCardsPath, "", 200, "get-type", "list-cards"},
		{"POST", cardEdgeCardsPath, `{"title":"Gate"}`, 201, "get-type", "create-card"},
		{"GET", cardPath, "", 200, "", "get-card"},
		{"PATCH", cardPath, `{"title":"Gate"}`, 200, "get-card", "patch-card"},
		{"DELETE", cardPath, "", 204, "get-card", "delete-card"},
	}
}

func (r cardEdgeRoute) name() string { return r.method + " " + r.op }

// ---- access ----

func TestCardEdgeAPIAccessBeforeBody(t *testing.T) {
	loadErr := func(err error) func(*cardEdgeEnv) {
		return func(e *cardEdgeEnv) { e.st.errs["get-type"], e.st.errs["get-card"] = err, err }
	}
	const stranger = cardLeftID
	for _, c := range []struct {
		name, user, id string // id replaces the id in the path
		setup          func(*cardEdgeEnv)
		want           int
		loads          bool // only for routes that load an object
	}{
		{"no user", "", "", nil, 401, false},
		{"blank user", " \t", "", nil, 401, false},
		{"no user, no cards", "", "", func(e *cardEdgeEnv) { e.p.cards = nil }, 401, false},
		{"non-member", stranger, "", nil, 403, false},
		{"short id", cardEdgeMe, strings.Repeat("a", 25), nil, 400, false},
		{"long id", cardEdgeMe, strings.Repeat("a", 27), nil, 400, false},
		{"symbol in id", cardEdgeMe, strings.Repeat("a", 25) + "-", nil, 400, false},
		{"bad id, non-member", stranger, "bad", nil, 400, false},
		{"missing", cardEdgeMe, "", loadErr(store.ErrNotFound), 404, true},
		{"missing, non-member", stranger, "", loadErr(store.ErrNotFound), 404, true},
		{"nothing loaded", cardEdgeMe, "", func(e *cardEdgeEnv) { e.st.typ, e.st.card = nil, nil }, 404, true},
		{"load error", cardEdgeMe, "", loadErr(errors.New(cardEdgeSecret)), 500, true},
		{"other team", cardEdgeMe, "", func(e *cardEdgeEnv) { e.st.typ.TeamID, e.st.card.TeamID = cardOtherID, cardOtherID }, 403, true},
		{"nil cards", cardEdgeMe, "", func(e *cardEdgeEnv) { e.p.cards = nil }, 503, false},
		{"nil store", cardEdgeMe, "", func(e *cardEdgeEnv) { e.p.store = nil }, 503, false},
	} {
		for _, rt := range cardEdgeRoutes() {
			if c.loads && rt.path == cardTypesPath {
				continue
			}
			t.Run(c.name+"/"+rt.name(), func(t *testing.T) {
				e := cardEdgeSetup(t)
				if c.setup != nil {
					c.setup(e)
				}
				path := rt.path
				if c.id != "" {
					path = strings.NewReplacer(teamID, c.id, cardTypeID, c.id, cardID, c.id).Replace(path)
				}
				body := &dcEdgeBody{}
				// The team comes from the stored object, never from the query.
				req := httptest.NewRequest(rt.method, path+"?team_id="+teamID, body)
				req.Header.Set("Mattermost-User-ID", c.user)
				w := httptest.NewRecorder()
				e.p.ServeHTTP(nil, w, req)
				assert.Equal(t, c.want, w.Code, w.Body.String())
				assert.NotContains(t, w.Body.String(), "secret")
				assert.False(t, body.read, "the body was read before access was decided")
				for _, call := range e.st.calls {
					assert.True(t, strings.HasPrefix(call, "get-"), "store reached: %s", call)
				}
				if c.want == 400 {
					assert.Empty(t, e.st.calls, "a bad id does not reach the store")
				}
				for _, user := range e.asked {
					assert.Equal(t, c.user, user, "only the caller is looked up")
				}
			})
		}
	}
}

// A refused caller sees the same answer for a good and a bad body, and the
// people named in it are not looked up.
func TestCardEdgeAPIRefusedBodiesTellNothing(t *testing.T) {
	for _, rt := range cardEdgeRoutes() {
		for _, body := range []string{rt.body, "{", `{"values":{"who":"` + cardNewID + `"}}`, strings.Repeat(" ", maxCardTypeBody+1)} {
			e := cardEdgeSetup(t)
			w := projReq(e.p, rt.method, rt.path, cardLeftID, body)
			assert.Equal(t, 403, w.Code, rt.name())
			assert.JSONEq(t, `{"error":"forbidden"}`, w.Body.String(), rt.name())
			assert.Equal(t, []string{cardLeftID}, e.asked, rt.name())
			assert.Empty(t, e.st.wrote(), rt.name())
		}
	}
}

func TestCardEdgeAPIMethods(t *testing.T) {
	e := cardEdgeSetup(t)
	allowed := map[string]bool{}
	for _, rt := range cardEdgeRoutes() {
		allowed[rt.method+rt.path] = true
	}
	n := 0
	for _, path := range []string{cardTypesPath, cardTypePath, cardEdgeCardsPath, cardPath} {
		for _, method := range []string{"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"} {
			if !allowed[method+path] {
				n++
				assert.Equal(t, 405, e.req(method, path, "{}").Code, "%s %s", method, path)
			}
		}
	}
	assert.Equal(t, 4*7-9, n)
	assert.Empty(t, e.st.calls)
}

// A plain member may use all nine routes; no admin right is asked for, and
// each route makes only the store calls it needs, in order.
func TestCardEdgeAPIPlainMemberCalls(t *testing.T) {
	arg := map[string]string{"list-types": " " + teamID, "get-type": " " + cardTypeID, "put-type": " " + cardTypeID, "delete-type": " " + cardTypeID,
		"list-cards": " " + cardTypeID, "get-card": " " + cardID, "patch-card": " " + cardID, "delete-card": " " + cardID}
	for _, rt := range cardEdgeRoutes() {
		t.Run(rt.name(), func(t *testing.T) {
			e := cardEdgeSetup(t)
			w := e.req(rt.method, rt.path, rt.body)
			require.Equal(t, rt.want, w.Code, w.Body.String())
			want := []string{rt.op + arg[rt.op]}
			if rt.load != "" {
				want = append([]string{rt.load + arg[rt.load]}, want...)
			}
			assert.Equal(t, want, e.st.calls)
			assert.Equal(t, []string{cardEdgeMe}, e.asked)
			if rt.want == 204 {
				assert.Empty(t, w.Body.String())
			} else {
				assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
			}
		})
	}
}

// ---- bodies ----

func TestCardEdgeAPIStrictBodies(t *testing.T) {
	with := func(body, field string) string { return strings.TrimSuffix(body, "}") + "," + field + "}" }
	extra := map[string][]string{
		"create-type": {`"version":1`, `"fields":{}`, `"stages":"New"`, `"stages":["New"]`, `"fields":[{"label":1}]`,
			`"fields":[{"label":"a","kind":"text","hidden":"no"}]`, `"fields":[{"label":"a","kind":"text","required":true}]`,
			`"fields":[{"label":"a","kind":"choice","options":["x"]}]`, `"fields":[{"label":"a","kind":"choice","options":[{"label":"x","color":"red"}]}]`,
			`"stages":[{"name":"New","notify":true}]`},
		"put-type":    {`"version":"4"`, `"version":4.5`, `"version":1e40`, `"id":"` + cardTypeID + `"`, `"stages":{}`, `"fields":[1]`},
		"create-card": {`"stage_id":1`, `"values":[]`, `"values":{"note":1}`, `"values":{"note":true}`, `"values":{"note":["a"]}`, `"values":{"who":{"id":"x"}}`, `"type_id":"` + cardTypeID + `"`, `"stage":"x"`},
		"patch-card":  {`"title":1`, `"stage_id":{}`, `"values":"x"`, `"values":{"note":1}`, `"type_id":"` + cardTypeID + `"`, `"version":1`},
	}
	n := 0
	for _, rt := range cardEdgeRoutes() {
		if rt.body == "" {
			continue
		}
		n++
		ok := rt.body
		bodies := []string{"", " \n", "{", "[]", `"x"`, "1", "[" + ok + "]", ok + ok, ok + " x", ok + "]", ok + "null", ok + " {}", ok + ","}
		for _, f := range append(slices.Clone(extra[rt.op]), `"team_id":"`+teamID+`"`, `"created_by":"`+cardEdgeMe+`"`, `"updated_by":"`+cardEdgeMe+`"`,
			`"can_admin":true`, `"create_at":1`, `"team_id":null`, `"x":null`, `"name":{}`) {
			bodies = append(bodies, with(ok, f))
		}
		e := cardEdgeSetup(t)
		for _, body := range bodies {
			w := e.req(rt.method, rt.path, body)
			assert.Equal(t, 400, w.Code, "%s %s", rt.name(), body)
			assert.JSONEq(t, cardEdgeInvalid, w.Body.String(), "%s %s", rt.name(), body)
		}
		assert.Empty(t, e.st.wrote(), rt.name())
		assert.Equal(t, 200, e.req("GET", cardPath, "").Code, "the environment still works")
	}
	assert.Equal(t, 4, n)
}

// JSON null means "not sent" for a whole key. A null value reads as "", which
// clears it.
func TestCardEdgeAPINullValues(t *testing.T) {
	e := cardEdgeSetup(t)
	require.Equal(t, 200, e.req("PATCH", cardPath, `{"title":null,"stage_id":null,"values":null}`).Code)
	assert.Equal(t, &store.CardPatch{UpdatedBy: cardEdgeMe}, e.st.patch)
	require.Equal(t, 200, e.req("PATCH", cardPath, `null`).Code)
	assert.Equal(t, &store.CardPatch{UpdatedBy: cardEdgeMe}, e.st.patch)
	require.Equal(t, 200, e.req("PATCH", cardPath, `{"values":{"who":null}}`).Code)
	assert.Equal(t, map[string]string{"who": ""}, e.st.patch.Values)
	require.Equal(t, 201, e.req("POST", cardEdgeCardsPath, `{"title":null,"stage_id":null,"values":null}`).Code)
	assert.Equal(t, &store.Card{TypeID: cardTypeID, CreatedBy: cardEdgeMe}, e.st.gotCard)
	require.Equal(t, 201, e.req("POST", cardTypesPath, `{"name":null,"fields":null,"stages":null}`).Code)
	assert.Equal(t, &store.CardType{TeamID: teamID, CreatedBy: cardEdgeMe}, e.st.gotType)
	require.Equal(t, 200, e.req("PUT", cardTypePath, `null`).Code)
	assert.Zero(t, e.st.version, "the store refuses version 0")
}

func TestCardEdgeAPIBodySizeLimit(t *testing.T) {
	for _, c := range []struct {
		method, path, start, end string
		limit, want              int
	}{
		{"POST", cardTypesPath, `{"name":"`, `"}`, 256 << 10, 201},
		{"PUT", cardTypePath, `{"version":4,"name":"`, `"}`, 256 << 10, 200},
		{"POST", cardEdgeCardsPath, `{"title":"x","values":{"note":"`, `"}}`, 64 << 10, 201},
		{"PATCH", cardPath, `{"values":{"note":"`, `"}}`, 64 << 10, 200},
	} {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			e := cardEdgeSetup(t)
			room := c.limit - len(c.start) - len(c.end)
			fits := c.start + strings.Repeat("a", room) + c.end
			require.Len(t, fits, c.limit)
			assert.Equal(t, c.want, e.req(c.method, c.path, fits).Code, "exactly at the limit")
			short := c.start + "a" + c.end
			assert.Equal(t, c.want, e.req(c.method, c.path, short+strings.Repeat(" ", c.limit-len(short))).Code, "padded to the limit")
			require.Len(t, e.st.wrote(), 2)

			for name, body := range map[string]string{
				"one byte over":         c.start + strings.Repeat("a", room+1) + c.end,
				"one byte of padding":   fits + " ",
				"multi-byte characters": c.start + strings.Repeat("語", room/3+1) + c.end,
			} {
				w := e.req(c.method, c.path, body)
				assert.Equal(t, 413, w.Code, name)
				assert.JSONEq(t, `{"error":"request body too large"}`, w.Body.String(), name)
			}
			assert.Len(t, e.st.wrote(), 2)
		})
	}
}

// The store gets what was sent plus the owner fields from the request, and
// nothing else. The user header is trimmed.
func TestCardEdgeAPIServerSetsOwners(t *testing.T) {
	const parts = `"name":" Permits ","fields":[{"id":"f1","label":"Size","kind":"choice","hidden":true,"options":[{"id":"o1","label":"S"},{"label":"L"}]}],"stages":[{"id":"s1","name":"New"},{"name":"Done"}]}`
	fields := []store.CardField{{ID: "f1", Label: "Size", Kind: "choice", Hidden: true, Options: []store.CardOption{{ID: "o1", Label: "S"}, {Label: "L"}}}}
	stages := []store.CardStage{{ID: "s1", Name: "New"}, {Name: "Done"}}
	e := cardEdgeSetup(t)
	user := "  " + cardEdgeMe + " "

	w := projReq(e.p, "POST", cardTypesPath, user, "{"+parts)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Equal(t, &store.CardType{TeamID: teamID, CreatedBy: cardEdgeMe, Name: " Permits ", Fields: fields, Stages: stages}, e.st.gotType)

	require.Equal(t, 200, projReq(e.p, "PUT", cardTypePath, user, `{"version":4,`+parts).Code)
	assert.Equal(t, 4, e.st.version)
	assert.Equal(t, &store.CardType{UpdatedBy: cardEdgeMe, Name: " Permits ", Fields: fields, Stages: stages}, e.st.gotType)

	require.Equal(t, 201, projReq(e.p, "POST", cardEdgeCardsPath, user, `{"title":" Gate ","stage_id":"s1","values":{"note":" n "}}`).Code)
	assert.Equal(t, &store.Card{TypeID: cardTypeID, CreatedBy: cardEdgeMe, Title: " Gate ", StageID: "s1", Values: map[string]string{"note": " n "}}, e.st.gotCard)

	empty, stage := "", "s2"
	require.Equal(t, 200, projReq(e.p, "PATCH", cardPath, user, `{"title":"","stage_id":"s2","values":{"note":""}}`).Code)
	assert.Equal(t, &store.CardPatch{Title: &empty, StageID: &stage, Values: map[string]string{"note": ""}, UpdatedBy: cardEdgeMe}, e.st.patch)
	require.Equal(t, 200, projReq(e.p, "PATCH", cardPath, user, `{"stage_id":""}`).Code)
	assert.Equal(t, &store.CardPatch{StageID: &empty, UpdatedBy: cardEdgeMe}, e.st.patch, "an empty stage is sent, a missing title is not")
}

// ---- people ----

func TestCardEdgeAPIPeople(t *testing.T) {
	invalid := fmt.Errorf("%w: values holds an unknown field", store.ErrInvalid)
	const okPatch, okCreate, refused = 200, 201, 400
	for _, c := range []struct {
		name, method string
		values       map[string]string
		stored       map[string]string // nil keeps who = the former member
		storeErr     error
		want         int
		asked        []string // looked up besides the caller
	}{
		{"create, member", "POST", map[string]string{"who": cardNewID}, nil, nil, okCreate, []string{cardNewID}},
		{"create, caller", "POST", map[string]string{"who": cardEdgeMe}, nil, nil, okCreate, []string{cardEdgeMe}},
		{"create, outsider", "POST", map[string]string{"who": cardGoneID}, nil, nil, refused, []string{cardGoneID}},
		{"create, former member", "POST", map[string]string{"who": cardLeftID}, nil, nil, refused, []string{cardLeftID}},
		{"create, same person twice", "POST", map[string]string{"who": cardNewID, "who2": cardNewID}, nil, nil, okCreate, []string{cardNewID}},
		{"create, two people", "POST", map[string]string{"who": cardNewID, "who2": cardEdgeMe}, nil, nil, okCreate, []string{cardNewID, cardEdgeMe}},
		{"create, second is an outsider", "POST", map[string]string{"who": cardNewID, "who2": cardGoneID}, nil, nil, refused, []string{cardNewID, cardGoneID}},
		{"create, empty", "POST", map[string]string{"who": "", "who2": ""}, nil, nil, okCreate, nil},
		{"create, not an id", "POST", map[string]string{"who": "bob"}, nil, nil, refused, nil},
		{"create, 27 characters", "POST", map[string]string{"who": cardNewID + "1"}, nil, nil, refused, nil},
		{"create, spaces around the id", "POST", map[string]string{"who": " " + cardNewID}, nil, nil, refused, nil},
		{"create, blank", "POST", map[string]string{"who": " "}, nil, nil, refused, nil},
		{"create, outsider id in a text field", "POST", map[string]string{"note": cardGoneID}, nil, nil, okCreate, nil},
		{"create, unknown field", "POST", map[string]string{"nope": cardGoneID}, nil, invalid, refused, nil},
		{"patch, former member unchanged", "PATCH", map[string]string{"who": cardLeftID}, nil, nil, okPatch, nil},
		{"patch, former member kept, other field set", "PATCH", map[string]string{"who": cardLeftID, "who2": cardNewID}, nil, nil, okPatch, []string{cardNewID}},
		{"patch, former member not sent", "PATCH", map[string]string{"note": "n"}, nil, nil, okPatch, nil},
		{"patch, former member cleared", "PATCH", map[string]string{"who": ""}, nil, nil, okPatch, nil},
		{"patch, changed to a member", "PATCH", map[string]string{"who": cardNewID}, nil, nil, okPatch, []string{cardNewID}},
		{"patch, changed to a former member", "PATCH", map[string]string{"who": cardLeftID}, map[string]string{"who": cardNewID}, nil, refused, []string{cardLeftID}},
		{"patch, former member set on an empty card", "PATCH", map[string]string{"who": cardLeftID}, map[string]string{}, nil, refused, []string{cardLeftID}},
		{"patch, former member copied to another field", "PATCH", map[string]string{"who2": cardLeftID}, nil, nil, refused, []string{cardLeftID}},
		{"patch, former member kept and copied", "PATCH", map[string]string{"who": cardLeftID, "who2": cardLeftID}, nil, nil, refused, []string{cardLeftID}},
		{"patch, fields swapped", "PATCH", map[string]string{"who": cardLeftID, "who2": cardNewID}, map[string]string{"who": cardNewID, "who2": cardLeftID}, nil, refused, []string{cardLeftID}},
		{"patch, outsider id in a text field", "PATCH", map[string]string{"note": cardGoneID}, nil, nil, okPatch, nil},
		{"patch, unknown field", "PATCH", map[string]string{"nope": cardGoneID}, nil, invalid, refused, nil},
	} {
		t.Run(c.name, func(t *testing.T) {
			e := cardEdgeSetup(t)
			if c.stored != nil {
				e.st.card.Values = c.stored
			}
			path := cardPath
			if c.method == "POST" {
				path = cardEdgeCardsPath
			}
			e.st.errs["create-card"], e.st.errs["patch-card"] = c.storeErr, c.storeErr
			body, err := json.Marshal(map[string]any{"title": "Gate", "values": c.values})
			require.NoError(t, err)
			w := e.req(c.method, path, string(body))
			require.Equal(t, c.want, w.Code, w.Body.String())
			assert.Equal(t, append([]string{cardEdgeMe}, c.asked...), e.asked)
			switch {
			case c.storeErr != nil:
				assert.JSONEq(t, `{"error":"`+c.storeErr.Error()+`"}`, w.Body.String())
			case c.want == refused:
				assert.JSONEq(t, cardEdgePerson, w.Body.String(), "the answer does not repeat the id")
				assert.Empty(t, e.st.wrote())
			case c.method == "POST":
				assert.Equal(t, c.values, e.st.gotCard.Values)
			default:
				assert.Equal(t, c.values, e.st.patch.Values)
			}
		})
	}
}

// A value for a hidden field is refused, whoever it names.
func TestCardEdgeAPIHiddenPersonField(t *testing.T) {
	for _, id := range []string{cardNewID, cardGoneID} {
		for method, path := range map[string]string{"POST": cardEdgeCardsPath, "PATCH": cardPath} {
			e := cardEdgeSetup(t)
			err := fmt.Errorf("%w: values holds an unknown field", store.ErrInvalid)
			e.st.errs["create-card"], e.st.errs["patch-card"] = err, err
			w := e.req(method, path, `{"title":"Gate","values":{"old":"`+id+`"}}`)
			assert.Equal(t, 400, w.Code, "%s %s", method, id)
			assert.NotContains(t, w.Body.String(), id)
		}
	}
}

// The field kinds of a patched card come from the card's own type, which can be
// deleted between the two reads.
func TestCardEdgeAPIPatchTypeLoad(t *testing.T) {
	const body = `{"values":{"who":"` + cardNewID + `"}}`
	for err, want := range map[error]int{store.ErrNotFound: 404, errors.New(cardEdgeSecret): 500} {
		e := cardEdgeSetup(t)
		e.st.errs["get-type"] = err
		w := e.req("PATCH", cardPath, body)
		assert.Equal(t, want, w.Code)
		assert.NotContains(t, w.Body.String(), "secret")
		assert.Equal(t, []string{"get-card " + cardID, "get-type " + cardTypeID}, e.st.calls)
		assert.Equal(t, []string{cardEdgeMe}, e.asked)
	}
	e := cardEdgeSetup(t)
	e.st.errs["get-type"] = errors.New("not needed")
	for _, body := range []string{`{}`, `{"values":{}}`, `{"stage_id":"s1"}`} {
		assert.Equal(t, 200, e.req("PATCH", cardPath, body).Code, "the type is not needed for %s", body)
	}
}

// ---- answers ----

func TestCardEdgeAPIStoreErrors(t *testing.T) {
	for _, c := range []struct {
		name string
		err  error
		want int
		body string
		logs int
	}{
		{"invalid", fmt.Errorf("%w: name must be 1-64 characters", store.ErrInvalid), 400, "invalid: name must be 1-64 characters", 0},
		{"conflict", fmt.Errorf("%w: this type still has cards", store.ErrConflict), 409, store.ErrConflict.Error() + ": this type still has cards", 0},
		{"retry", fmt.Errorf("%w: %s", store.ErrRetry, cardEdgeSecret), 409, "please retry", 0},
		{"not found", fmt.Errorf("%w: %s", store.ErrNotFound, cardEdgeSecret), 404, "not found", 0},
		{"unknown", errors.New(cardEdgeSecret), 500, "internal error", 1},
		{"cancelled", context.Canceled, 500, "internal error", 1},
	} {
		for _, rt := range cardEdgeRoutes() {
			t.Run(c.name+"/"+rt.name(), func(t *testing.T) {
				e := cardEdgeSetup(t)
				e.st.errs[rt.op] = c.err
				w := e.req(rt.method, rt.path, rt.body)
				assert.Equal(t, c.want, w.Code)
				want, err := json.Marshal(map[string]string{"error": c.body})
				require.NoError(t, err)
				assert.JSONEq(t, string(want), w.Body.String())
				assert.Len(t, e.logs, c.logs, "only an unexpected error is logged")
			})
		}
	}
}

func TestCardEdgeAPIEmptyLists(t *testing.T) {
	for _, path := range []string{cardTypesPath, cardEdgeCardsPath} {
		for _, empty := range []bool{false, true} {
			e := cardEdgeSetup(t)
			if empty {
				e.st.types, e.st.cards = []*store.CardType{}, []*store.Card{}
			}
			w := e.req("GET", path, "")
			assert.Equal(t, 200, w.Code)
			assert.Equal(t, "[]", strings.TrimSpace(w.Body.String()), path)
		}
	}
}

// Every type and card answer has exactly the keys the web app declares, zero
// values included, with [] and {} instead of null.
func TestCardEdgeAPIJSONKeys(t *testing.T) {
	typeKeys, cardKeys := dcEdgeTSKeys(t, "CardType"), dcEdgeTSKeys(t, "Card")
	e := cardEdgeSetup(t)
	e.st.typ.Fields = append(e.st.typ.Fields, store.CardField{ID: "f", Kind: "choice", Options: []store.CardOption{{}}})
	e.st.typ.Stages = []store.CardStage{{}}
	bareType := &store.CardType{Fields: []store.CardField{}, Stages: []store.CardStage{}}
	bareCard := &store.Card{Values: map[string]string{}}
	e.st.types, e.st.cards = []*store.CardType{e.st.typ, bareType}, []*store.Card{e.st.card, bareCard}

	for _, rt := range cardEdgeRoutes() {
		if rt.want == 204 {
			continue
		}
		body := rt.body
		if rt.op == "create-type" {
			body = `{"name":"x","fields":[],"stages":[]}`
		}
		w := e.req(rt.method, rt.path, body)
		require.Equal(t, rt.want, w.Code, w.Body.String())
		assert.NotContains(t, w.Body.String(), "null", rt.name())
		list := []json.RawMessage{w.Body.Bytes()}
		if strings.HasPrefix(rt.op, "list-") {
			list = nil
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &list))
			require.Len(t, list, 2, "in store order")
		}
		for _, raw := range list {
			m, keys := dcEdgeKeys(t, raw)
			if strings.HasSuffix(rt.path, "/cards") || rt.path == cardPath {
				assert.Equal(t, cardKeys, keys, rt.name())
				assert.Contains(t, string(m["values"]), "{", rt.name())
				continue
			}
			assert.Equal(t, typeKeys, keys, rt.name())
			for name, list := range map[string]string{"CardField": "fields", "CardStage": "stages"} {
				var parts []json.RawMessage
				require.NoError(t, json.Unmarshal(m[list], &parts))
				for _, part := range parts {
					sub, subKeys := dcEdgeKeys(t, part)
					assert.Equal(t, dcEdgeTSKeys(t, name), subKeys)
					var options []json.RawMessage
					if name == "CardField" {
						require.NoError(t, json.Unmarshal(sub["options"], &options))
					}
					for _, o := range options {
						_, optionKeys := dcEdgeKeys(t, o)
						assert.Equal(t, dcEdgeTSKeys(t, "CardOption"), optionKeys)
					}
				}
			}
		}
	}
}

// The create and patch answers are the card as the store saved it.
func TestCardEdgeAPIAnswersWithSavedCard(t *testing.T) {
	want, err := json.Marshal(cardEdgeSetup(t).st.saved)
	require.NoError(t, err)
	for _, c := range [][3]string{{"POST", cardEdgeCardsPath, `{"title":"sent"}`}, {"PATCH", cardPath, `{"title":"sent"}`}} {
		w := cardEdgeSetup(t).req(c[0], c[1], c[2])
		assert.JSONEq(t, string(want), w.Body.String(), c[0])
	}
}

// ---- inbox ----

// Card items follow the card's team only: a readable channel on the item does
// not show it, and a missing one does not hide it.
func TestCardEdgeAPIInboxTeamScope(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	ixPerms(api)
	fi.unread = 9
	full := &store.InboxItem{ID: "full", UserID: "u1", Kind: "card", TeamID: teamID, CardID: cardID, CardTitle: "Lease", ActorID: cardEdgeMe, Snippet: "Moved to Signed", CreateAt: 5, ReadAt: 6}
	gone := &store.InboxItem{ID: "gone", UserID: "u1", Kind: "card", TeamID: teamID, CardID: cardID, Snippet: "Created in New"}
	fi.items = []*store.InboxItem{
		{ID: "x1", Kind: "card", TeamID: ibTeam2, ChannelID: ibChanOK, CardID: cardID, CardTitle: "Hidden lease"},
		full,
		{ID: "x2", Kind: "card", ChannelID: ibChanOK, CardID: cardID, CardTitle: "Hidden lease"},
		{ID: "chan", Kind: "card", TeamID: teamID, ChannelID: ibChanNo, CardID: cardID},
		{ID: "x3", Kind: "cards", TeamID: teamID, CardID: cardID},
		gone,
	}
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	got := ixDecode(t, w.Body.Bytes())
	require.Equal(t, []string{"full", "chan", "gone"}, ixIDs(got.Items))
	assert.Equal(t, *full, got.Items[0])
	assert.Equal(t, *gone, got.Items[2], "a deleted card stays listed, without a title")
	assert.Equal(t, 9, got.Unread)
	assert.NotContains(t, w.Body.String(), "Hidden lease")
}

func TestCardEdgeAPIInboxJSONKeys(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	ixPerms(api)
	known := dcEdgeTSKeys(t, "InboxItem")
	// Every field is set, so omitempty drops none.
	fi.items = []*store.InboxItem{{ID: "a", UserID: "a", Kind: "card", TeamID: teamID, ChannelID: "a", PostID: "a", RootID: "a", ActivityID: "a", ActorID: "a",
		Snippet: "a", CreateAt: 1, ReadAt: 1, IssueKey: "a", IssueTitle: "a", Changes: json.RawMessage(`{}`), ActivityKind: "a", DocID: "a", DocTitle: "a",
		EventID: "a", EventTitle: "a", EventStartAt: 1, CardID: "a", CardTitle: "a", SurveyID: "a", SurveyTitle: "a"}, {ID: "b", Kind: "card", TeamID: teamID, CardID: cardID}}
	w := projReq(p, http.MethodGet, inboxPath, "u1", "")
	require.Equal(t, 200, w.Code)
	var page struct {
		Items []json.RawMessage `json:"items"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &page))
	require.Len(t, page.Items, 2)
	_, keys := dcEdgeKeys(t, page.Items[0])
	assert.Equal(t, known, keys)
	bare, _ := dcEdgeKeys(t, page.Items[1])
	assert.JSONEq(t, `"`+teamID+`"`, string(bare["team_id"]), "the link needs the team")
	assert.JSONEq(t, `"`+cardID+`"`, string(bare["card_id"]))
}
