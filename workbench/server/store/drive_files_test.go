package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (e *driveEnv) newFile(team, folder, name string) (*DriveFile, error) {
	f := &DriveFile{TeamID: team, FolderID: folder, Name: name, MimeType: "text/plain", Size: 3, CreatedBy: e.user, FileInfoID: model.NewId()}
	err := e.s.CreateDriveFile(e.ctx, f)
	return f, err
}

func (e *driveEnv) file(t *testing.T, folder, name string) *DriveFile {
	t.Helper()
	f, err := e.newFile(e.team, folder, name)
	require.NoError(t, err)
	return f
}

func (e *driveEnv) fileRows(t *testing.T) int {
	t.Helper()
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_drive_files WHERE team_id = $1`, e.team).Scan(&n))
	return n
}

func driveFileNames(fs []*DriveFile) []string {
	out := make([]string, 0, len(fs))
	for _, f := range fs {
		out = append(out, f.Name)
	}
	return out
}

// ---- create ----

func TestDriveFileCreateRootAndFolder(t *testing.T) {
	e := newDriveEnv(t)
	root := e.file(t, "", "  root.txt  ")
	assert.True(t, model.IsValidId(root.ID))
	assert.Equal(t, "root.txt", root.Name, "trimmed")
	assert.NotZero(t, root.CreateAt)
	assert.Equal(t, root.CreateAt, root.UpdateAt)

	p := e.folder(t, "", "p")
	in := e.file(t, p.ID, "in.txt")
	got, err := e.s.GetDriveFile(e.ctx, in.ID)
	require.NoError(t, err)
	assert.Equal(t, p.ID, got.FolderID)
	assert.Equal(t, e.team, got.TeamID)
	assert.Equal(t, "text/plain", got.MimeType)
	assert.EqualValues(t, 3, got.Size)
	assert.Equal(t, e.user, got.CreatedBy)

	long := e.file(t, "", strings.Repeat("x", 255))
	assert.Len(t, long.Name, 255, "255 is the upper bound")
}

func TestDriveFileCreateNameRules(t *testing.T) {
	e := newDriveEnv(t)
	for _, bad := range []string{"", "   ", ".", "..", "../x", "a/b", `a\b`, "a\x00b", "a\x7fb", "a\nb", strings.Repeat("x", 256)} {
		_, err := e.newFile(e.team, "", bad)
		assert.ErrorIs(t, err, ErrInvalid, "%q", bad)
	}
	assert.Zero(t, e.fileRows(t), "no row for an invalid name")
}

func TestDriveFileCreateCollision(t *testing.T) {
	e := newDriveEnv(t)
	p := e.folder(t, "", "p")
	e.file(t, p.ID, "Report.PDF")
	_, err := e.newFile(e.team, p.ID, "report.pdf")
	assert.ErrorIs(t, err, ErrConflict)
	_, err = e.newFile(e.team, p.ID, " REPORT.pdf ")
	assert.ErrorIs(t, err, ErrConflict, "trimmed then compared")

	e.file(t, "", "Root")
	_, err = e.newFile(e.team, "", "root")
	assert.ErrorIs(t, err, ErrConflict, "root collision")
}

func TestDriveFileSameNameElsewhereOK(t *testing.T) {
	e := newDriveEnv(t)
	a := e.folder(t, "", "a")
	b := e.folder(t, "", "b")
	e.file(t, a.ID, "x.txt")
	e.file(t, b.ID, "X.txt")
	e.file(t, "", "x.txt")
	e.file(t, "", "A") // same name as folder a
	e.file(t, a.ID, "b")
	_, err := e.newFile(model.NewId(), "", "x.txt")
	assert.NoError(t, err, "other team at root")
}

func TestDriveFileDeletedNameReusable(t *testing.T) {
	e := newDriveEnv(t)
	f := e.file(t, "", "x.txt")
	require.NoError(t, e.s.DeleteDriveFile(e.ctx, f.ID))
	g := e.file(t, "", "X.TXT")
	assert.NotEqual(t, f.ID, g.ID)
}

func TestDriveFileCreateInvalidIDs(t *testing.T) {
	e := newDriveEnv(t)
	for _, bad := range []string{"", "not-an-id", strings.Repeat("a", 27)} {
		f := &DriveFile{TeamID: e.team, Name: "x", CreatedBy: e.user, FileInfoID: bad}
		assert.ErrorIs(t, e.s.CreateDriveFile(e.ctx, f), ErrInvalid, "file_info_id %q", bad)
	}
	assert.ErrorIs(t, e.s.CreateDriveFile(e.ctx, &DriveFile{TeamID: "", Name: "x", CreatedBy: e.user, FileInfoID: model.NewId()}), ErrInvalid)
	assert.ErrorIs(t, e.s.CreateDriveFile(e.ctx, &DriveFile{TeamID: e.team, Name: "x", CreatedBy: "", FileInfoID: model.NewId()}), ErrInvalid)
	_, err := e.newFile(e.team, "not-an-id", "x")
	assert.ErrorIs(t, err, ErrInvalid, "malformed folder id")
	assert.Zero(t, e.fileRows(t))
}

func TestDriveFileCreateBadFolderNoRow(t *testing.T) {
	e := newDriveEnv(t)
	dead := e.folder(t, "", "dead")
	require.NoError(t, e.s.DeleteDriveFolder(e.ctx, dead.ID))
	other, err := e.create(model.NewId(), "", "theirs")
	require.NoError(t, err)
	for label, id := range map[string]string{"missing": model.NewId(), "deleted": dead.ID, "other team": other.ID} {
		_, err := e.newFile(e.team, id, "x.txt")
		assert.Error(t, err, label)
		assert.True(t, errors.Is(err, ErrInvalid) || errors.Is(err, ErrNotFound), "%s: %v", label, err)
	}
	assert.Zero(t, e.fileRows(t), "no row created")
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_drive_files WHERE folder_id = $1`, other.ID).Scan(&n))
	assert.Zero(t, n)
}

// ---- get / JSON ----

func TestDriveFileGet(t *testing.T) {
	e := newDriveEnv(t)
	f := e.file(t, "", "x.txt")
	got, err := e.s.GetDriveFile(e.ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, f.FileInfoID, got.FileInfoID)
	assert.Equal(t, *f, *got)

	_, err = e.s.GetDriveFile(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound, "missing")
	_, err = e.s.GetDriveFile(e.ctx, "")
	assert.ErrorIs(t, err, ErrNotFound, "empty id")
	require.NoError(t, e.s.DeleteDriveFile(e.ctx, f.ID))
	_, err = e.s.GetDriveFile(e.ctx, f.ID)
	assert.ErrorIs(t, err, ErrNotFound, "deleted")
}

func TestDriveFileJSONShape(t *testing.T) {
	f := DriveFile{ID: model.NewId(), TeamID: model.NewId(), Name: "x", CreatedBy: model.NewId(), FileInfoID: model.NewId()}
	b, err := json.Marshal(f)
	require.NoError(t, err)
	assert.NotContains(t, string(b), f.FileInfoID)
	var m map[string]any
	require.NoError(t, json.Unmarshal(b, &m))
	assert.NotContains(t, m, "file_info_id")
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	want := []string{"create_at", "created_by", "folder_id", "id", "mime_type", "name", "size", "team_id", "update_at"}
	assert.Equal(t, want, keys, "exactly the §4 File keys")

	// also through a listing
	lb, err := json.Marshal(&DriveListing{Files: []*DriveFile{&f}})
	require.NoError(t, err)
	assert.NotContains(t, string(lb), "file_info_id")
	assert.NotContains(t, string(lb), f.FileInfoID)
}

// ---- patch ----

func TestDriveFilePatchRenameAndMove(t *testing.T) {
	e := newDriveEnv(t)
	a := e.folder(t, "", "a")
	b := e.folder(t, "", "b")
	f := e.file(t, a.ID, "x.txt")

	name := " y.txt "
	got, err := e.s.PatchDriveFile(e.ctx, f.ID, DriveFilePatch{Name: &name})
	require.NoError(t, err)
	assert.Equal(t, "y.txt", got.Name)
	assert.Equal(t, a.ID, got.FolderID)

	got, err = e.s.PatchDriveFile(e.ctx, f.ID, DriveFilePatch{FolderID: &b.ID})
	require.NoError(t, err)
	assert.Equal(t, b.ID, got.FolderID)

	root := ""
	got, err = e.s.PatchDriveFile(e.ctx, f.ID, DriveFilePatch{FolderID: &root})
	require.NoError(t, err)
	assert.Equal(t, "", got.FolderID)

	both := "z.txt"
	got, err = e.s.PatchDriveFile(e.ctx, f.ID, DriveFilePatch{Name: &both, FolderID: &a.ID})
	require.NoError(t, err)

	stored, err := e.s.GetDriveFile(e.ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, "z.txt", stored.Name)
	assert.Equal(t, a.ID, stored.FolderID)
	assert.Equal(t, f.FileInfoID, stored.FileInfoID, "file_info_id unchanged")
	assert.Equal(t, got.UpdateAt, stored.UpdateAt)

	// case-only rename of itself is allowed
	upper := "Z.TXT"
	got, err = e.s.PatchDriveFile(e.ctx, f.ID, DriveFilePatch{Name: &upper})
	require.NoError(t, err)
	assert.Equal(t, "Z.TXT", got.Name)
}

func TestDriveFilePatchBadTarget(t *testing.T) {
	e := newDriveEnv(t)
	a := e.folder(t, "", "a")
	f := e.file(t, a.ID, "x.txt")
	dead := e.folder(t, "", "dead")
	require.NoError(t, e.s.DeleteDriveFolder(e.ctx, dead.ID))
	other, err := e.create(model.NewId(), "", "theirs")
	require.NoError(t, err)
	missing, malformed := model.NewId(), "not-an-id"
	for label, id := range map[string]*string{"deleted": &dead.ID, "other team": &other.ID, "missing": &missing, "malformed": &malformed} {
		_, err := e.s.PatchDriveFile(e.ctx, f.ID, DriveFilePatch{FolderID: id})
		assert.True(t, errors.Is(err, ErrInvalid) || errors.Is(err, ErrNotFound), "%s: %v", label, err)
	}
	bad := "a/b"
	_, err = e.s.PatchDriveFile(e.ctx, f.ID, DriveFilePatch{Name: &bad})
	assert.ErrorIs(t, err, ErrInvalid)
	stored, err := e.s.GetDriveFile(e.ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, a.ID, stored.FolderID)
	assert.Equal(t, "x.txt", stored.Name)
	assert.Equal(t, f.UpdateAt, stored.UpdateAt)
}

func TestDriveFilePatchCollision(t *testing.T) {
	e := newDriveEnv(t)
	a := e.folder(t, "", "a")
	e.file(t, a.ID, "Taken.txt")
	f := e.file(t, a.ID, "x.txt")
	name := "taken.TXT"
	_, err := e.s.PatchDriveFile(e.ctx, f.ID, DriveFilePatch{Name: &name})
	assert.ErrorIs(t, err, ErrConflict, "rename")

	g := e.file(t, "", "TAKEN.txt")
	_, err = e.s.PatchDriveFile(e.ctx, g.ID, DriveFilePatch{FolderID: &a.ID})
	assert.ErrorIs(t, err, ErrConflict, "move")

	h := e.file(t, "", "other.txt")
	_, err = e.s.PatchDriveFile(e.ctx, h.ID, DriveFilePatch{Name: &name, FolderID: &a.ID})
	assert.ErrorIs(t, err, ErrConflict, "rename+move")

	stored, err := e.s.GetDriveFile(e.ctx, g.ID)
	require.NoError(t, err)
	assert.Equal(t, "", stored.FolderID, "move rolled back")
	// a file named like a folder in the target is fine
	folderName := "a"
	_, err = e.s.PatchDriveFile(e.ctx, h.ID, DriveFilePatch{Name: &folderName})
	assert.NoError(t, err)
}

func TestDriveFilePatchNoopKeepsUpdateAt(t *testing.T) {
	e := newDriveEnv(t)
	a := e.folder(t, "", "a")
	f := e.file(t, a.ID, "x.txt")
	time.Sleep(5 * time.Millisecond)
	same, padded, folder := "x.txt", "  x.txt ", a.ID
	for label, p := range map[string]DriveFilePatch{
		"empty":       {},
		"same name":   {Name: &same},
		"padded name": {Name: &padded},
		"same folder": {FolderID: &folder},
		"both same":   {Name: &same, FolderID: &folder},
	} {
		got, err := e.s.PatchDriveFile(e.ctx, f.ID, p)
		require.NoError(t, err, label)
		assert.Equal(t, f.UpdateAt, got.UpdateAt, label)
	}
	stored, err := e.s.GetDriveFile(e.ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, f.UpdateAt, stored.UpdateAt)
}

func TestDriveFilePatchDeletedOrMissing(t *testing.T) {
	e := newDriveEnv(t)
	f := e.file(t, "", "x.txt")
	require.NoError(t, e.s.DeleteDriveFile(e.ctx, f.ID))
	name := "y.txt"
	_, err := e.s.PatchDriveFile(e.ctx, f.ID, DriveFilePatch{Name: &name})
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.PatchDriveFile(e.ctx, f.ID, DriveFilePatch{})
	assert.ErrorIs(t, err, ErrNotFound, "empty patch on a deleted file")
	_, err = e.s.PatchDriveFile(e.ctx, model.NewId(), DriveFilePatch{Name: &name})
	assert.ErrorIs(t, err, ErrNotFound)
}

// ---- delete ----

func TestDriveFileDeleteSoft(t *testing.T) {
	e := newDriveEnv(t)
	f := e.file(t, "", "x.txt")
	keep := e.file(t, "", "keep.txt")
	require.NoError(t, e.s.DeleteDriveFile(e.ctx, f.ID))

	_, err := e.s.GetDriveFile(e.ctx, f.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	l, err := e.s.ListDrive(e.ctx, e.team, "")
	require.NoError(t, err)
	assert.Equal(t, []string{keep.Name}, driveFileNames(l.Files))

	var deleteAt int64
	var fileInfo string
	require.NoError(t, e.s.db.QueryRow(`SELECT delete_at, file_info_id FROM wb_drive_files WHERE id = $1`, f.ID).Scan(&deleteAt, &fileInfo))
	assert.NotZero(t, deleteAt, "row kept, soft-deleted")
	assert.Equal(t, f.FileInfoID, fileInfo)

	assert.ErrorIs(t, e.s.DeleteDriveFile(e.ctx, f.ID), ErrNotFound, "second delete")
	assert.ErrorIs(t, e.s.DeleteDriveFile(e.ctx, model.NewId()), ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteDriveFile(e.ctx, ""), ErrNotFound)
}

// ---- ListDrive ----

func TestDriveFileList(t *testing.T) {
	e := newDriveEnv(t)
	p := e.folder(t, "", "p")
	l, err := e.s.ListDrive(e.ctx, e.team, p.ID)
	require.NoError(t, err)
	assert.NotNil(t, l.Files)
	assert.Empty(t, l.Files)

	for _, n := range []string{"b.txt", "A.txt", "c.txt", "B2.txt"} {
		e.file(t, p.ID, n)
	}
	gone := e.file(t, p.ID, "aa-gone.txt")
	require.NoError(t, e.s.DeleteDriveFile(e.ctx, gone.ID))
	e.file(t, "", "root.txt")
	sub := e.folder(t, p.ID, "sub")
	e.file(t, sub.ID, "deep.txt")
	theirs, err := e.create(model.NewId(), "", "theirs")
	require.NoError(t, err)
	_, err = e.newFile(theirs.TeamID, "", "aaa-other-team.txt")
	require.NoError(t, err)
	// a file and a folder with the same name
	e.folder(t, p.ID, "c.txt")

	l, err = e.s.ListDrive(e.ctx, e.team, p.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{"A.txt", "b.txt", "B2.txt", "c.txt"}, driveFileNames(l.Files), "lower(name), live, this folder")
	assert.Equal(t, []string{"c.txt", "sub"}, driveNames(l.Folders))
	for _, f := range l.Files {
		assert.Equal(t, e.team, f.TeamID)
		assert.Equal(t, p.ID, f.FolderID)
		assert.True(t, model.IsValidId(f.FileInfoID), "store keeps file_info_id")
	}

	l, err = e.s.ListDrive(e.ctx, e.team, "")
	require.NoError(t, err)
	assert.Equal(t, []string{"root.txt"}, driveFileNames(l.Files), "root only, own team")
}

// ---- folder delete interplay ----

func TestDriveFileBlocksFolderDelete(t *testing.T) {
	e := newDriveEnv(t)
	p := e.folder(t, "", "p")
	f := e.file(t, p.ID, "x.txt")
	assert.ErrorIs(t, e.s.DeleteDriveFolder(e.ctx, p.ID), ErrConflict)
	_, err := e.s.GetDriveFolder(e.ctx, p.ID)
	require.NoError(t, err)

	// moving the file out also unblocks
	q := e.folder(t, "", "q")
	g := e.file(t, q.ID, "y.txt")
	root := ""
	_, err = e.s.PatchDriveFile(e.ctx, g.ID, DriveFilePatch{FolderID: &root})
	require.NoError(t, err)
	assert.NoError(t, e.s.DeleteDriveFolder(e.ctx, q.ID))

	require.NoError(t, e.s.DeleteDriveFile(e.ctx, f.ID))
	assert.NoError(t, e.s.DeleteDriveFolder(e.ctx, p.ID))
}

// ---- concurrency ----

func TestDriveFileConcurrentCreateVsDeleteFolder(t *testing.T) {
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
			_, createErr = e.newFile(e.team, p.ID, "upload.bin")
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
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_drive_files f JOIN wb_drive_folders p ON f.folder_id = p.id
		WHERE f.delete_at = 0 AND p.delete_at <> 0`).Scan(&orphans))
	assert.Zero(t, orphans, "live file under a deleted folder")
}

func TestDriveFileConcurrentCreateSameName(t *testing.T) {
	e := newDriveEnv(t)
	p := e.folder(t, "", "p")
	for round := 0; round < 15; round++ {
		target := fmt.Sprintf("Same%d.txt", round)
		start := make(chan struct{})
		errs := make([]error, 2)
		var wg sync.WaitGroup
		for i := 0; i < 2; i++ {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				<-start
				name := target
				if i == 1 {
					name = strings.ToLower(target)
				}
				_, errs[i] = e.newFile(e.team, p.ID, name)
			}(i)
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
		require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_drive_files WHERE folder_id=$1 AND lower(name)=lower($2) AND delete_at=0`, p.ID, target).Scan(&n))
		assert.Equal(t, 1, n, "round %d", round)
	}
}
