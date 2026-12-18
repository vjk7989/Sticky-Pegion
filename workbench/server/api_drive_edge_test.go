package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// plugin.go assigns the *store.Store to p.drive in migrateDB; this keeps that
// assignment type-correct without a DB.
var _ driveStore = (*store.Store)(nil)

// edgeDrive wraps the core fakeDrive with per-method counters, per-method
// error injection and an ordered call log shared with the team check.
type edgeDrive struct {
	*fakeDrive
	n      map[string]int
	errs   map[string]error
	log    []string
	nilGet bool
}

func (e *edgeDrive) hit(m string) error {
	e.n[m]++
	e.log = append(e.log, m)
	return e.errs[m]
}

func (e *edgeDrive) CreateDriveFolder(ctx context.Context, d *store.DriveFolder) error {
	if err := e.hit("create"); err != nil {
		return err
	}
	return e.fakeDrive.CreateDriveFolder(ctx, d)
}

func (e *edgeDrive) GetDriveFolder(ctx context.Context, id string) (*store.DriveFolder, error) {
	if err := e.hit("get"); err != nil {
		return nil, err
	}
	if e.nilGet {
		return nil, nil
	}
	return e.fakeDrive.GetDriveFolder(ctx, id)
}

func (e *edgeDrive) PatchDriveFolder(ctx context.Context, id string, p store.DriveFolderPatch) (*store.DriveFolder, error) {
	if err := e.hit("patch"); err != nil {
		return nil, err
	}
	return e.fakeDrive.PatchDriveFolder(ctx, id, p)
}

func (e *edgeDrive) DeleteDriveFolder(ctx context.Context, id string) error {
	if err := e.hit("delete"); err != nil {
		return err
	}
	return e.fakeDrive.DeleteDriveFolder(ctx, id)
}

func (e *edgeDrive) ListDrive(ctx context.Context, team, folder string) (*store.DriveListing, error) {
	if err := e.hit("list"); err != nil {
		return nil, err
	}
	return e.fakeDrive.ListDrive(ctx, team, folder)
}

func (e *edgeDrive) mutations() int { return e.n["create"] + e.n["patch"] + e.n["delete"] }

// deEdgePlugin builds a Plugin whose u1 is (or is not) a member of teamID and
// never a member of drTeam2. Team checks are written into the call log.
func deEdgePlugin(t *testing.T, isMember bool) (*Plugin, *edgeDrive) {
	t.Helper()
	p, api := apiPlugin(t)
	e := &edgeDrive{fakeDrive: newFakeDrive(), n: map[string]int{}, errs: map[string]error{}}
	p.drive = e
	p.blobs = &fakeBlobs{}
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	logPerm := func(mock.Arguments) { e.log = append(e.log, "perm") }
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Run(logPerm).Maybe()
	api.On("HasPermissionToTeam", "u1", drTeam2, model.PermissionViewTeam).Return(false).Run(logPerm).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, e
}

const (
	deList   = "/api/v1/teams/" + teamID + "/drive"
	deCreate = "/api/v1/teams/" + teamID + "/drive/folders"
	deFolder = "/api/v1/drive/folders/" + drFolder
	deFor    = "/api/v1/drive/folders/" + drForeign
)

func deErr(t *testing.T, body string) string {
	t.Helper()
	var m map[string]string
	require.NoError(t, json.Unmarshal([]byte(body), &m), body)
	return m["error"]
}

// ---- routing ----

func TestDriveEdgeWrongMethodIs405LikeDocs(t *testing.T) {
	routes := []struct {
		path    string
		allowed map[string]bool
	}{
		{deList, map[string]bool{"GET": true}},
		{deCreate, map[string]bool{"POST": true}},
		{deFolder, map[string]bool{"PATCH": true, "DELETE": true}},
	}
	// Reference: a docs by-id route with the same method set.
	pd, _ := apiPlugin(t)
	ref := projReq(pd, "PUT", "/api/v1/teamspaces/"+drFolder, "", "")
	require.Equal(t, 405, ref.Code)
	for _, rt := range routes {
		for _, m := range []string{"GET", "POST", "PUT", "PATCH", "DELETE"} {
			if rt.allowed[m] {
				continue
			}
			for _, user := range []string{"", "u1"} {
				t.Run(m+" "+rt.path+" user="+user, func(t *testing.T) {
					p, e := deEdgePlugin(t, true)
					w := projReq(p, m, rt.path, user, `{"name":"x"}`)
					assert.Equal(t, ref.Code, w.Code)
					assert.JSONEq(t, ref.Body.String(), w.Body.String())
					assert.Empty(t, e.log, "no store or team call on a 405")
				})
			}
		}
	}
}

func TestDriveEdgeMountedUnderAPIV1(t *testing.T) {
	for _, rt := range driveRoutes {
		bare := strings.TrimPrefix(rt.path, "/api/v1")
		for _, path := range []string{bare, "/api/v2" + bare, "/api" + bare} {
			t.Run(rt.name+" "+path, func(t *testing.T) {
				p, e := deEdgePlugin(t, true)
				assert.Equal(t, 404, projReq(p, rt.method, path, "u1", rt.body).Code)
				assert.Empty(t, e.log)
			})
		}
		t.Run(rt.name+" v1", func(t *testing.T) {
			p, _ := deEdgePlugin(t, true)
			assert.Equal(t, rt.ok, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
		})
	}
}

// ---- listing ----

func TestDriveEdgeListRootPassesEmptyFolder(t *testing.T) {
	for _, q := range []string{"", "?folder_id=", "?other=1"} {
		t.Run(q, func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			e.listFold = "sentinel"
			require.Equal(t, 200, projReq(p, "GET", deList+q, "u1", "").Code)
			assert.Equal(t, "", e.listFold)
			assert.Equal(t, teamID, e.listTeam)
		})
	}
}

func TestDriveEdgeListMalformedFolderIs400BeforeStore(t *testing.T) {
	for _, bad := range []string{"bad", drFolder[:25], drFolder + "1", "drfolderdrfolderdrfolder1-", "drfolderdrfolderdrfolder1%20"} {
		t.Run(bad, func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			w := projReq(p, "GET", deList+"?folder_id="+bad, "u1", "")
			assert.Equal(t, 400, w.Code)
			assert.Equal(t, "invalid folder id", deErr(t, w.Body.String()))
			assert.Zero(t, e.n["list"])
		})
	}
}

func TestDriveEdgeListMalformedTeamIs400(t *testing.T) {
	p, e := deEdgePlugin(t, true)
	assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/bad/drive", "u1", "").Code)
	assert.Zero(t, e.n["list"])
}

func TestDriveEdgeListForeignFolderIs404(t *testing.T) {
	p, e := deEdgePlugin(t, true)
	e.errs["list"] = store.ErrNotFound
	w := projReq(p, "GET", deList+"?folder_id="+drForeign, "u1", "")
	assert.Equal(t, 404, w.Code)
	assert.Equal(t, "not found", deErr(t, w.Body.String()))
	assert.Equal(t, 1, e.n["list"])
}

func TestDriveEdgeListNonMemberNeverLists(t *testing.T) {
	p, e := deEdgePlugin(t, false)
	assert.Equal(t, 403, projReq(p, "GET", deList+"?folder_id="+drFolder, "u1", "").Code)
	assert.Zero(t, e.n["list"])
}

func TestDriveEdgeListJSONShapeAtRoot(t *testing.T) {
	p, _ := deEdgePlugin(t, true)
	w := projReq(p, "GET", deList, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
	assert.JSONEq(t, `{"folder":null,"path":[],"folders":[],"files":[]}`, w.Body.String())
}

func TestDriveEdgeListStoreErrorIs500Generic(t *testing.T) {
	p, e := deEdgePlugin(t, true)
	e.errs["list"] = fmt.Errorf("pq: relation wb_drive_folders at /var/lib/x")
	w := projReq(p, "GET", deList, "u1", "")
	assert.Equal(t, 500, w.Code)
	assert.Equal(t, "internal error", deErr(t, w.Body.String()))
}

// ---- create ----

func TestDriveEdgeCreateTeamFromPathAndUserFromHeader(t *testing.T) {
	p, e := deEdgePlugin(t, true)
	req := projReq(p, "POST", deCreate, "  u1 ", `{"name":"N"}`)
	require.Equal(t, 201, req.Code)
	require.NotNil(t, e.created)
	assert.Equal(t, teamID, e.created.TeamID)
	assert.Equal(t, "u1", e.created.CreatedBy)
	assert.Equal(t, "", e.created.ParentID)
}

func TestDriveEdgeCreateBodyCannotSetServerFields(t *testing.T) {
	// The create body is strict like the docs handlers: a field the server
	// owns is an unknown field and is rejected, never applied.
	for _, body := range []string{
		`{"name":"N","team_id":"` + drTeam2 + `"}`,
		`{"name":"N","created_by":"intruder0intruder0intrud1"}`,
		`{"name":"N","id":"` + drMissing + `"}`,
		`{"name":"N","extra":1}`,
	} {
		t.Run(body, func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			w := projReq(p, "POST", deCreate, "u1", body)
			assert.Equal(t, 400, w.Code)
			assert.Equal(t, "invalid JSON body", deErr(t, w.Body.String()))
			assert.Zero(t, e.n["create"])
			assert.Nil(t, e.created)
		})
	}
}

func TestDriveEdgeUnknownFieldsMatchDocs(t *testing.T) {
	body := `{"name":"N","extra":1}`
	pd, _, _ := docsPlugin(t, true)
	ref := projReq(pd, "POST", "/api/v1/teams/"+teamID+"/teamspaces", "u1", body)
	require.Equal(t, 400, ref.Code, "docs create rejects unknown fields")
	p, e := deEdgePlugin(t, true)
	for _, rt := range []struct{ method, path string }{{"POST", deCreate}, {"PATCH", deFolder}} {
		w := projReq(p, rt.method, rt.path, "u1", body)
		assert.Equal(t, ref.Code, w.Code, rt.method)
		assert.JSONEq(t, ref.Body.String(), w.Body.String(), rt.method)
	}
	assert.Zero(t, e.mutations())
}

func TestDriveEdgeMalformedBodyIs400(t *testing.T) {
	bodies := []string{"", "{", "[]", `"x"`, "null x", `{"name":1}`, `{"parent_id":7}`, `{"name":"a"}{"name":"b"}`, `{"name":"a"} x`}
	for _, body := range bodies {
		t.Run("create "+body, func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			w := projReq(p, "POST", deCreate, "u1", body)
			assert.Equal(t, 400, w.Code)
			assert.Equal(t, "invalid JSON body", deErr(t, w.Body.String()))
			assert.Zero(t, e.mutations())
		})
		t.Run("patch "+body, func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			w := projReq(p, "PATCH", deFolder, "u1", body)
			assert.Equal(t, 400, w.Code)
			assert.Zero(t, e.mutations())
		})
	}
}

// deSized returns `{"name":"aaa…"}` exactly n bytes long.
func deSized(n int) string {
	const pre, post = `{"name":"`, `"}`
	return pre + strings.Repeat("a", n-len(pre)-len(post)) + post
}

func TestDriveEdgeBodyLimitBothSides(t *testing.T) {
	for _, rt := range []struct{ method, path string }{{"POST", deCreate}, {"PATCH", deFolder}} {
		t.Run(rt.method+" at limit", func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			w := projReq(p, rt.method, rt.path, "u1", deSized(maxBodyBytes))
			assert.Less(t, w.Code, 300, w.Body.String())
			assert.Equal(t, 1, e.mutations())
		})
		t.Run(rt.method+" over limit", func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			w := projReq(p, rt.method, rt.path, "u1", deSized(maxBodyBytes+1))
			assert.Equal(t, 413, w.Code)
			assert.Equal(t, "request body too large", deErr(t, w.Body.String()))
			assert.Zero(t, e.mutations())
		})
	}
}

func TestDriveEdgeCreateResponseIsFolderJSON(t *testing.T) {
	p, _ := deEdgePlugin(t, true)
	w := projReq(p, "POST", deCreate, "u1", `{"name":"New","parent_id":"`+drFolder+`"}`)
	require.Equal(t, 201, w.Code)
	assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
	var got map[string]any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	keys := make([]string, 0, len(got))
	for k := range got {
		keys = append(keys, k)
	}
	assert.ElementsMatch(t, []string{"id", "team_id", "parent_id", "name", "created_by", "create_at", "update_at"}, keys)
	assert.Equal(t, "newfoldernewfoldernewfol11", got["id"])
	assert.Equal(t, teamID, got["team_id"])
	assert.Equal(t, drFolder, got["parent_id"])
	assert.Equal(t, "New", got["name"])
	assert.Equal(t, "u1", got["created_by"])
}

func TestDriveEdgeCreateStoreErrors(t *testing.T) {
	for err, code := range map[error]int{
		fmt.Errorf("%w: name is taken", store.ErrConflict): 409,
		fmt.Errorf("%w: parent folder", store.ErrInvalid):  400,
		store.ErrNotFound: 404,
	} {
		t.Run(err.Error(), func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			e.errs["create"] = err
			w := projReq(p, "POST", deCreate, "u1", `{"name":"N"}`)
			assert.Equal(t, code, w.Code)
			if code != 404 {
				assert.Equal(t, err.Error(), deErr(t, w.Body.String()))
			}
		})
	}
}

// ---- patch ----

func TestDriveEdgePatchPointerSemantics(t *testing.T) {
	type want struct {
		name, parent *string
	}
	s := func(v string) *string { return &v }
	cases := []struct {
		body string
		w    want
	}{
		{`{}`, want{nil, nil}},
		{`{"parent_id":""}`, want{nil, s("")}},
		{`{"parent_id":null}`, want{nil, nil}},
		{`{"name":"x"}`, want{s("x"), nil}},
		{`{"name":""}`, want{s(""), nil}},
		{`{"name":"x","parent_id":"` + drFolder + `"}`, want{s("x"), s(drFolder)}},
	}
	for _, c := range cases {
		t.Run(c.body, func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			e.patch = store.DriveFolderPatch{Name: s("sentinel"), ParentID: s("sentinel")}
			require.Equal(t, 200, projReq(p, "PATCH", deFolder, "u1", c.body).Code)
			require.Equal(t, 1, e.n["patch"])
			assert.Equal(t, c.w.name, e.patch.Name)
			assert.Equal(t, c.w.parent, e.patch.ParentID)
		})
	}
}

func TestDriveEdgePatchOmittedParentDiffersFromEmpty(t *testing.T) {
	p, e := deEdgePlugin(t, true)
	require.Equal(t, 200, projReq(p, "PATCH", deFolder, "u1", `{"name":"x"}`).Code)
	omitted := e.patch.ParentID
	require.Equal(t, 200, projReq(p, "PATCH", deFolder, "u1", `{"name":"x","parent_id":""}`).Code)
	empty := e.patch.ParentID
	assert.Nil(t, omitted)
	require.NotNil(t, empty)
	assert.Equal(t, "", *empty)
}

func TestDriveEdgePatchResponseIsFolder(t *testing.T) {
	p, _ := deEdgePlugin(t, true)
	w := projReq(p, "PATCH", deFolder, "u1", `{"name":"Renamed"}`)
	require.Equal(t, 200, w.Code)
	var f store.DriveFolder
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &f))
	assert.Equal(t, drFolder, f.ID)
	assert.Equal(t, "Renamed", f.Name)
	assert.Equal(t, teamID, f.TeamID)
}

func TestDriveEdgePatchForeignIs403WithoutPatch(t *testing.T) {
	p, e := deEdgePlugin(t, true)
	w := projReq(p, "PATCH", deFor, "u1", `{"name":"x"}`)
	assert.Equal(t, 403, w.Code)
	assert.Equal(t, 1, e.n["get"])
	assert.Zero(t, e.n["patch"])
}

func TestDriveEdgePatchStoreInvalidIs400(t *testing.T) {
	p, e := deEdgePlugin(t, true)
	e.errs["patch"] = fmt.Errorf("%w: folder cannot move into itself", store.ErrInvalid)
	w := projReq(p, "PATCH", deFolder, "u1", `{"parent_id":"`+drFolder+`"}`)
	assert.Equal(t, 400, w.Code)
	assert.Equal(t, "invalid: folder cannot move into itself", deErr(t, w.Body.String()))
}

func TestDriveEdgePatchStoreConflictIs409(t *testing.T) {
	p, e := deEdgePlugin(t, true)
	e.errs["patch"] = fmt.Errorf("%w: name is taken", store.ErrConflict)
	assert.Equal(t, 409, projReq(p, "PATCH", deFolder, "u1", `{"name":"Docs"}`).Code)
}

// ---- delete ----

func TestDriveEdgeDeleteIs204EmptyBody(t *testing.T) {
	p, e := deEdgePlugin(t, true)
	w := projReq(p, "DELETE", deFolder, "u1", "")
	assert.Equal(t, 204, w.Code)
	assert.Empty(t, w.Body.String())
	assert.Equal(t, drFolder, e.deleted)
	assert.Equal(t, 1, e.n["delete"])
}

func TestDriveEdgeDeleteNotEmptyIs409WithMessage(t *testing.T) {
	p, e := deEdgePlugin(t, true)
	// The real store wraps it this way (store/drive.go).
	e.errs["delete"] = fmt.Errorf("%w: %s", store.ErrConflict, "folder is not empty")
	w := projReq(p, "DELETE", deFolder, "u1", "")
	assert.Equal(t, 409, w.Code)
	assert.Contains(t, deErr(t, w.Body.String()), "folder is not empty")
}

// ---- access order ----

func TestDriveEdgeByIDLoadsThenTeamChecks(t *testing.T) {
	for _, rt := range []struct{ method, mut, body string }{{"PATCH", "patch", `{"name":"x"}`}, {"DELETE", "delete", ""}} {
		t.Run(rt.method+" member", func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			require.Less(t, projReq(p, rt.method, deFolder, "u1", rt.body).Code, 300)
			assert.Equal(t, []string{"get", "perm", rt.mut}, e.log)
		})
		t.Run(rt.method+" non-member", func(t *testing.T) {
			p, e := deEdgePlugin(t, false)
			assert.Equal(t, 403, projReq(p, rt.method, deFolder, "u1", rt.body).Code)
			assert.Equal(t, []string{"get", "perm"}, e.log)
			assert.Zero(t, e.mutations())
		})
		t.Run(rt.method+" foreign team", func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			assert.Equal(t, 403, projReq(p, rt.method, deFor, "u1", rt.body).Code)
			assert.Equal(t, []string{"get", "perm"}, e.log)
			assert.Zero(t, e.mutations())
		})
		t.Run(rt.method+" missing folder is 404 not 403", func(t *testing.T) {
			p, e := deEdgePlugin(t, false)
			assert.Equal(t, 404, projReq(p, rt.method, "/api/v1/drive/folders/"+drMissing, "u1", rt.body).Code)
			assert.Equal(t, []string{"get"}, e.log)
		})
		t.Run(rt.method+" nil folder without error is 404", func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			e.nilGet = true
			assert.Equal(t, 404, projReq(p, rt.method, deFolder, "u1", rt.body).Code)
			assert.Zero(t, e.mutations())
		})
		t.Run(rt.method+" get store error is 500", func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			e.errs["get"] = fmt.Errorf("boom")
			assert.Equal(t, 500, projReq(p, rt.method, deFolder, "u1", rt.body).Code)
			assert.Zero(t, e.mutations())
		})
	}
}

func TestDriveEdgePatchAccessBeforeBody(t *testing.T) {
	// A foreign folder with a malformed body is 403, not 400: access is
	// checked before the body is decoded.
	p, e := deEdgePlugin(t, true)
	assert.Equal(t, 403, projReq(p, "PATCH", deFor, "u1", "{").Code)
	assert.Zero(t, e.n["patch"])
}

func TestDriveEdgeCreateNonMemberNeverCreates(t *testing.T) {
	p, e := deEdgePlugin(t, false)
	assert.Equal(t, 403, projReq(p, "POST", deCreate, "u1", `{"name":"N"}`).Code)
	assert.Equal(t, []string{"perm"}, e.log)
	// A team in the path the user is not in, even if they are a member elsewhere.
	p2, e2 := deEdgePlugin(t, true)
	assert.Equal(t, 403, projReq(p2, "POST", "/api/v1/teams/"+drTeam2+"/drive/folders", "u1", `{"name":"N"}`).Code)
	assert.Zero(t, e2.mutations())
}

// ---- readiness (plugin.go wiring) ----

func TestDriveEdgeNilDriveIs503Everywhere(t *testing.T) {
	for _, rt := range driveRoutes {
		t.Run(rt.name, func(t *testing.T) {
			// A plugin that never ran migrateDB: no stores at all.
			p, _ := apiPlugin(t)
			w := projReq(p, rt.method, rt.path, "u1", rt.body)
			assert.Equal(t, http.StatusServiceUnavailable, w.Code)
			assert.Equal(t, "workbench is not ready", deErr(t, w.Body.String()))
			// Core store wired but drive not: still 503.
			p.store = &fakeStore{}
			assert.Equal(t, http.StatusServiceUnavailable, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			// No user still gives 401 first.
			assert.Equal(t, http.StatusUnauthorized, projReq(p, rt.method, rt.path, "", rt.body).Code)
		})
	}
}

func TestDriveEdgeNilCoreStoreIs503WithoutMutation(t *testing.T) {
	for _, rt := range driveRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, e := deEdgePlugin(t, true)
			p.store = nil
			assert.Equal(t, http.StatusServiceUnavailable, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			assert.Zero(t, e.mutations())
			assert.Zero(t, e.n["list"])
		})
	}
}
