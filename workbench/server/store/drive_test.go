package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type driveEnv struct {
	s    *Store
	ctx  context.Context
	team string
	user string
}

func newDriveEnv(t *testing.T) *driveEnv {
	t.Helper()
	return &driveEnv{s: newProjectStore(t), ctx: context.Background(), team: model.NewId(), user: model.NewId()}
}

func (e *driveEnv) create(team, parent, name string) (*DriveFolder, error) {
	f := &DriveFolder{TeamID: team, ParentID: parent, Name: name, CreatedBy: e.user}
	err := e.s.CreateDriveFolder(e.ctx, f)
	return f, err
}

func (e *driveEnv) folder(t *testing.T, parent, name string) *DriveFolder {
	t.Helper()
	f, err := e.create(e.team, parent, name)
	require.NoError(t, err)
	return f
}

// chain creates n nested folders under parent and returns them top-down.
func (e *driveEnv) chain(t *testing.T, parent, prefix string, n int) []*DriveFolder {
	t.Helper()
	var out []*DriveFolder
	for i := 1; i <= n; i++ {
		f := e.folder(t, parent, fmt.Sprintf("%s%d", prefix, i))
		out = append(out, f)
		parent = f.ID
	}
	return out
}

func (e *driveEnv) move(id, parent string) (*DriveFolder, error) {
	return e.s.PatchDriveFolder(e.ctx, id, DriveFolderPatch{ParentID: &parent})
}

func (e *driveEnv) rename(id, name string) (*DriveFolder, error) {
	return e.s.PatchDriveFolder(e.ctx, id, DriveFolderPatch{Name: &name})
}

func (e *driveEnv) insertFile(t *testing.T, folderID, name string, deleteAt int64) {
	t.Helper()
	now := model.GetMillis()
	_, err := e.s.db.Exec(`INSERT INTO wb_drive_files (id, team_id, folder_id, name, file_info_id, size, created_by, create_at, update_at, delete_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9)`, model.NewId(), e.team, folderID, name, model.NewId(), 3, e.user, now, deleteAt)
	require.NoError(t, err)
}

func driveNames(fs []*DriveFolder) []string {
	out := make([]string, 0, len(fs))
	for _, f := range fs {
		out = append(out, f.Name)
	}
	return out
}

// ---- names ----

func TestDriveValidNameRejects(t *testing.T) {
	cases := map[string]string{
		"dotdot slash":    "../x",
		"slash":           "a/b",
		"backslash":       `a\b`,
		"nul":             "a\x00b",
		"dot":             ".",
		"dotdot":          "..",
		"dot padded":      "  .  ",
		"blank":           "",
		"whitespace only": " \t\n ",
		"256 chars":       strings.Repeat("a", 256),
		"256 unicode":     strings.Repeat("é", 256),
		"del 0x7f":        "a\x7fb",
		"tab inside":      "a\tb",
		"0x1f":            "a\x1fb",
		"0x01":            "\x01",
		"newline inside":  "a\nb",
	}
	for label, in := range cases {
		t.Run(label, func(t *testing.T) {
			_, err := validDriveName(in)
			assert.ErrorIs(t, err, ErrInvalid, "%q", in)
		})
	}
}

func TestDriveValidNameAccepts(t *testing.T) {
	n, err := validDriveName("  Reports  ")
	require.NoError(t, err)
	assert.Equal(t, "Reports", n)

	n, err = validDriveName(strings.Repeat("a", 255))
	require.NoError(t, err)
	assert.Len(t, n, 255)

	// padding does not count toward the limit
	n, err = validDriveName(" " + strings.Repeat("b", 255) + "\t")
	require.NoError(t, err)
	assert.Len(t, n, 255)

	for _, ok := range []string{"...", ".x", "x.", "a b", "résumé 文件.pdf"} {
		_, err = validDriveName(ok)
		assert.NoError(t, err, "%q", ok)
	}
}

func TestDriveCreateNameRules(t *testing.T) {
	e := newDriveEnv(t)

	f := e.folder(t, "", "  Trimmed  ")
	assert.Equal(t, "Trimmed", f.Name)
	assert.True(t, model.IsValidId(f.ID))
	assert.NotZero(t, f.CreateAt)
	assert.Equal(t, f.CreateAt, f.UpdateAt)
	got, err := e.s.GetDriveFolder(e.ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, "Trimmed", got.Name)

	uni := e.folder(t, "", "résumé 文件.pdf")
	got, err = e.s.GetDriveFolder(e.ctx, uni.ID)
	require.NoError(t, err)
	assert.Equal(t, "résumé 文件.pdf", got.Name)

	// 255 multi-byte characters fit VARCHAR(255) and round-trip
	long := strings.Repeat("é", 255)
	lf := e.folder(t, "", long)
	got, err = e.s.GetDriveFolder(e.ctx, lf.ID)
	require.NoError(t, err)
	assert.Equal(t, long, got.Name)

	for _, bad := range []string{"../x", "a/b", `a\b`, "a\x00b", ".", "..", "  ", strings.Repeat("a", 256), "a\x7f"} {
		_, err := e.create(e.team, "", bad)
		assert.ErrorIs(t, err, ErrInvalid, "%q", bad)
	}

	// invalid ids
	_, err = e.create("bad", "", "x")
	assert.ErrorIs(t, err, ErrInvalid)
	err = e.s.CreateDriveFolder(e.ctx, &DriveFolder{TeamID: e.team, Name: "x", CreatedBy: ""})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.create(e.team, "not-an-id", "x")
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.create(e.team, model.NewId(), "x")
	assert.ErrorIs(t, err, ErrInvalid, "unknown parent")
}

func TestDriveRenameInvalidNameLeavesRow(t *testing.T) {
	e := newDriveEnv(t)
	f := e.folder(t, "", "keep")
	_, err := e.rename(f.ID, "a/b")
	assert.ErrorIs(t, err, ErrInvalid)
	got, err := e.s.GetDriveFolder(e.ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, "keep", got.Name)
}

// ---- collisions ----

func TestDriveCollisionCreate(t *testing.T) {
	e := newDriveEnv(t)
	p := e.folder(t, "", "parent")
	e.folder(t, p.ID, "Reports")
	_, err := e.create(e.team, p.ID, "REPORTS")
	assert.ErrorIs(t, err, ErrConflict)
	_, err = e.create(e.team, p.ID, "  reports ")
	assert.ErrorIs(t, err, ErrConflict, "trimmed name collides")

	e.folder(t, "", "Root")
	_, err = e.create(e.team, "", "rOOT")
	assert.ErrorIs(t, err, ErrConflict, "root level")
}

func TestDriveCollisionRename(t *testing.T) {
	e := newDriveEnv(t)
	e.folder(t, "", "Reports")
	b := e.folder(t, "", "B")
	_, err := e.rename(b.ID, "reports")
	assert.ErrorIs(t, err, ErrConflict)
	got, err := e.s.GetDriveFolder(e.ctx, b.ID)
	require.NoError(t, err)
	assert.Equal(t, "B", got.Name)

	// renaming a folder to a case variant of its own name is fine
	r, err := e.rename(b.ID, "b")
	require.NoError(t, err)
	assert.Equal(t, "b", r.Name)
}

func TestDriveCollisionMove(t *testing.T) {
	e := newDriveEnv(t)
	p1 := e.folder(t, "", "p1")
	p2 := e.folder(t, "", "p2")
	e.folder(t, p2.ID, "Reports")
	x := e.folder(t, p1.ID, "reports")
	_, err := e.move(x.ID, p2.ID)
	assert.ErrorIs(t, err, ErrConflict)
	got, err := e.s.GetDriveFolder(e.ctx, x.ID)
	require.NoError(t, err)
	assert.Equal(t, p1.ID, got.ParentID)

	// move to root where the name is taken
	e.folder(t, "", "REPORTS")
	_, err = e.move(x.ID, "")
	assert.ErrorIs(t, err, ErrConflict)
}

func TestDriveSameNameElsewhereOK(t *testing.T) {
	e := newDriveEnv(t)
	p1 := e.folder(t, "", "p1")
	p2 := e.folder(t, "", "p2")
	e.folder(t, p1.ID, "Same")
	e.folder(t, p2.ID, "same")
	e.folder(t, "", "same")
	_, err := e.create(model.NewId(), "", "Same")
	assert.NoError(t, err, "other team")
	// a file with the folder's name does not collide
	e.insertFile(t, p1.ID, "p1x", 0)
	e.folder(t, p1.ID, "p1x")
}

func TestDriveDeletedNameReusable(t *testing.T) {
	e := newDriveEnv(t)
	f := e.folder(t, "", "Gone")
	require.NoError(t, e.s.DeleteDriveFolder(e.ctx, f.ID))
	g := e.folder(t, "", "gone")
	assert.NotEqual(t, f.ID, g.ID)
	// rename into a deleted name too
	h := e.folder(t, "", "h")
	require.NoError(t, e.s.DeleteDriveFolder(e.ctx, e.folder(t, "", "Old").ID))
	_, err := e.rename(h.ID, "old")
	assert.NoError(t, err)
}

// ---- depth and moves ----

func TestDriveDepthLimit(t *testing.T) {
	e := newDriveEnv(t)
	c := e.chain(t, "", "d", 10) // depth 10 accepted
	_, err := e.create(e.team, c[9].ID, "d11")
	assert.ErrorIs(t, err, ErrInvalid)
	// depth 10 is still reachable from depth 9
	_, err = e.create(e.team, c[8].ID, "d10b")
	assert.NoError(t, err)
}

func TestDriveMoveIntoOwnSubtree(t *testing.T) {
	e := newDriveEnv(t)
	c := e.chain(t, "", "m", 3)
	for label, target := range map[string]string{"self": c[0].ID, "child": c[1].ID, "grandchild": c[2].ID} {
		_, err := e.move(c[0].ID, target)
		assert.ErrorIs(t, err, ErrInvalid, label)
	}
	got, err := e.s.GetDriveFolder(e.ctx, c[0].ID)
	require.NoError(t, err)
	assert.Equal(t, "", got.ParentID)
}

func TestDriveMoveSubtreeDepth(t *testing.T) {
	e := newDriveEnv(t)
	deep := e.chain(t, "", "a", 8)
	sub := e.chain(t, "", "s", 3)
	_, err := e.move(sub[0].ID, deep[7].ID) // 8 + 3 = 11
	assert.ErrorIs(t, err, ErrInvalid)
	got, err := e.s.GetDriveFolder(e.ctx, sub[0].ID)
	require.NoError(t, err)
	assert.Equal(t, "", got.ParentID)

	// 7 + 3 = 10 fits
	moved, err := e.move(sub[0].ID, deep[6].ID)
	require.NoError(t, err)
	assert.Equal(t, deep[6].ID, moved.ParentID)
}

func TestDriveMoveOtherTeamOrDeleted(t *testing.T) {
	e := newDriveEnv(t)
	x := e.folder(t, "", "x")
	other, err := e.create(model.NewId(), "", "theirs")
	require.NoError(t, err)
	_, err = e.move(x.ID, other.ID)
	assert.ErrorIs(t, err, ErrInvalid)

	dead := e.folder(t, "", "dead")
	require.NoError(t, e.s.DeleteDriveFolder(e.ctx, dead.ID))
	_, err = e.move(x.ID, dead.ID)
	assert.True(t, errors.Is(err, ErrInvalid) || errors.Is(err, ErrNotFound), "%v", err)
	_, err = e.create(e.team, dead.ID, "child")
	assert.True(t, errors.Is(err, ErrInvalid) || errors.Is(err, ErrNotFound), "%v", err)

	_, err = e.move(x.ID, "not-an-id")
	assert.ErrorIs(t, err, ErrInvalid)

	got, err := e.s.GetDriveFolder(e.ctx, x.ID)
	require.NoError(t, err)
	assert.Equal(t, "", got.ParentID)
}

func TestDrivePatchDeletedOrMissing(t *testing.T) {
	e := newDriveEnv(t)
	f := e.folder(t, "", "f")
	require.NoError(t, e.s.DeleteDriveFolder(e.ctx, f.ID))
	_, err := e.rename(f.ID, "g")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.rename(model.NewId(), "g")
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestDrivePatchEmptyKeepsUpdateAt(t *testing.T) {
	e := newDriveEnv(t)
	p := e.folder(t, "", "p")
	f := e.folder(t, p.ID, "f")
	time.Sleep(5 * time.Millisecond)

	got, err := e.s.PatchDriveFolder(e.ctx, f.ID, DriveFolderPatch{})
	require.NoError(t, err)
	assert.Equal(t, f.UpdateAt, got.UpdateAt)

	same, parent := "f", p.ID
	got, err = e.s.PatchDriveFolder(e.ctx, f.ID, DriveFolderPatch{Name: &same, ParentID: &parent})
	require.NoError(t, err)
	assert.Equal(t, f.UpdateAt, got.UpdateAt, "patch to the current values")

	db, err := e.s.GetDriveFolder(e.ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, f.UpdateAt, db.UpdateAt)

	// a real change bumps it
	got, err = e.rename(f.ID, "f2")
	require.NoError(t, err)
	assert.Greater(t, got.UpdateAt, f.UpdateAt)
}

// ---- delete ----

func TestDriveDeleteNonEmpty(t *testing.T) {
	e := newDriveEnv(t)
	p := e.folder(t, "", "p")
	c := e.folder(t, p.ID, "c")
	assert.ErrorIs(t, e.s.DeleteDriveFolder(e.ctx, p.ID), ErrConflict)

	require.NoError(t, e.s.DeleteDriveFolder(e.ctx, c.ID))
	q := e.folder(t, "", "q")
	e.insertFile(t, q.ID, "doc.txt", 0)
	assert.ErrorIs(t, e.s.DeleteDriveFolder(e.ctx, q.ID), ErrConflict)
	_, err := e.s.GetDriveFolder(e.ctx, q.ID)
	assert.NoError(t, err, "still live")

	// a deleted child file does not block
	r := e.folder(t, "", "r")
	e.insertFile(t, r.ID, "old.txt", model.GetMillis())
	assert.NoError(t, e.s.DeleteDriveFolder(e.ctx, r.ID))
	// the parent of a deleted child folder can be deleted
	assert.NoError(t, e.s.DeleteDriveFolder(e.ctx, p.ID))
}

func TestDriveDeleteEmptyThenGone(t *testing.T) {
	e := newDriveEnv(t)
	f := e.folder(t, "", "f")
	require.NoError(t, e.s.DeleteDriveFolder(e.ctx, f.ID))
	_, err := e.s.GetDriveFolder(e.ctx, f.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteDriveFolder(e.ctx, f.ID), ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteDriveFolder(e.ctx, model.NewId()), ErrNotFound)
	_, err = e.s.GetDriveFolder(e.ctx, "")
	assert.ErrorIs(t, err, ErrNotFound)
}

// ---- ListDrive ----

func TestDriveListRoot(t *testing.T) {
	e := newDriveEnv(t)
	l, err := e.s.ListDrive(e.ctx, e.team, "")
	require.NoError(t, err)
	assert.Nil(t, l.Folder)
	assert.NotNil(t, l.Path)
	assert.Empty(t, l.Path)
	assert.NotNil(t, l.Folders)
	assert.Empty(t, l.Folders)
	assert.NotNil(t, l.Files)
	assert.Empty(t, l.Files)

	for _, n := range []string{"B", "a", "C"} {
		e.folder(t, "", n)
	}
	dead := e.folder(t, "", "aa-deleted")
	require.NoError(t, e.s.DeleteDriveFolder(e.ctx, dead.ID))
	nested := e.folder(t, e.folder(t, "", "D").ID, "nested")
	_, err = e.create(model.NewId(), "", "A-other-team")
	require.NoError(t, err)

	l, err = e.s.ListDrive(e.ctx, e.team, "")
	require.NoError(t, err)
	assert.Nil(t, l.Folder)
	assert.Empty(t, l.Path)
	assert.Equal(t, []string{"a", "B", "C", "D"}, driveNames(l.Folders), "lower(name) order, live, own team, one level")
	assert.NotContains(t, driveNames(l.Folders), nested.Name)
	assert.NotNil(t, l.Files)
	assert.Empty(t, l.Files)
}

func TestDriveListNestedPath(t *testing.T) {
	e := newDriveEnv(t)
	c := e.chain(t, "", "lvl", 3)
	e.folder(t, c[2].ID, "y")
	e.folder(t, c[2].ID, "X")

	l, err := e.s.ListDrive(e.ctx, e.team, c[2].ID)
	require.NoError(t, err)
	require.NotNil(t, l.Folder)
	assert.Equal(t, c[2].ID, l.Folder.ID)
	require.Len(t, l.Path, 3)
	for i := range c {
		assert.Equal(t, c[i].ID, l.Path[i].ID, "path[%d]", i)
	}
	assert.Equal(t, []string{"X", "y"}, driveNames(l.Folders))
	assert.NotNil(t, l.Files)

	l, err = e.s.ListDrive(e.ctx, e.team, c[0].ID)
	require.NoError(t, err)
	require.Len(t, l.Path, 1)
	assert.Equal(t, c[0].ID, l.Path[0].ID)
	assert.Equal(t, []string{"lvl2"}, driveNames(l.Folders))
}

func TestDriveListErrors(t *testing.T) {
	e := newDriveEnv(t)
	f := e.folder(t, "", "f")
	require.NoError(t, e.s.DeleteDriveFolder(e.ctx, f.ID))
	_, err := e.s.ListDrive(e.ctx, e.team, f.ID)
	assert.ErrorIs(t, err, ErrNotFound, "deleted")

	other, err := e.create(model.NewId(), "", "theirs")
	require.NoError(t, err)
	_, err = e.s.ListDrive(e.ctx, e.team, other.ID)
	assert.ErrorIs(t, err, ErrNotFound, "other team")

	_, err = e.s.ListDrive(e.ctx, e.team, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound, "unknown")

	for _, bad := range []string{"not-an-id", "../x", strings.Repeat("a", 27)} {
		_, err = e.s.ListDrive(e.ctx, e.team, bad)
		assert.ErrorIs(t, err, ErrInvalid, "%q", bad)
	}
}

// ---- concurrency ----

func TestDriveConcurrentRenameSameName(t *testing.T) {
	e := newDriveEnv(t)
	p := e.folder(t, "", "p")
	for round := 0; round < 15; round++ {
		x := e.folder(t, p.ID, fmt.Sprintf("x%d", round))
		y := e.folder(t, p.ID, fmt.Sprintf("y%d", round))
		target := fmt.Sprintf("Same%d", round)
		start := make(chan struct{})
		errs := make([]error, 2)
		var wg sync.WaitGroup
		for i, id := range []string{x.ID, y.ID} {
			wg.Add(1)
			go func(i int, id string) {
				defer wg.Done()
				<-start
				name := target
				if i == 1 {
					name = strings.ToLower(target)
				}
				_, errs[i] = e.rename(id, name)
			}(i, id)
		}
		close(start)
		wg.Wait()
		ok := 0
		for _, err := range errs {
			if err == nil {
				ok++
				continue
			}
			assert.True(t, errors.Is(err, ErrConflict) || errors.Is(err, ErrRetry), "round %d: %v", round, err)
		}
		assert.Equal(t, 1, ok, "round %d: %v", round, errs)
		var n int
		require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_drive_folders WHERE parent_id=$1 AND lower(name)=lower($2) AND delete_at=0`, p.ID, target).Scan(&n))
		assert.Equal(t, 1, n, "round %d", round)
	}
}

func TestDriveConcurrentCreateChildVsDeleteParent(t *testing.T) {
	e := newDriveEnv(t)
	for round := 0; round < 20; round++ {
		p := e.folder(t, "", fmt.Sprintf("p%d", round))
		start := make(chan struct{})
		var createErr, deleteErr error
		var wg sync.WaitGroup
		wg.Add(2)
		go func() {
			defer wg.Done()
			<-start
			_, createErr = e.create(e.team, p.ID, "child")
		}()
		go func() {
			defer wg.Done()
			<-start
			deleteErr = e.s.DeleteDriveFolder(e.ctx, p.ID)
		}()
		close(start)
		wg.Wait()
		if createErr != nil {
			assert.True(t, errors.Is(createErr, ErrInvalid) || errors.Is(createErr, ErrNotFound) || errors.Is(createErr, ErrRetry), "round %d: %v", round, createErr)
		}
		if deleteErr != nil {
			assert.True(t, errors.Is(deleteErr, ErrConflict) || errors.Is(deleteErr, ErrRetry), "round %d: %v", round, deleteErr)
		}
		assert.False(t, createErr == nil && deleteErr == nil, "round %d: both succeeded", round)
	}
	var orphans int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_drive_folders c JOIN wb_drive_folders p ON c.parent_id = p.id
		WHERE c.delete_at = 0 AND p.delete_at <> 0`).Scan(&orphans))
	assert.Zero(t, orphans, "live child under a deleted parent")
}
