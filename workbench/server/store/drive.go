package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxDriveDepth    = 10
	maxDriveName     = 255
	driveFolderCols  = `id, team_id, parent_id, name, created_by, create_at, update_at`
	driveFolderColsQ = `f.id, f.team_id, f.parent_id, f.name, f.created_by, f.create_at, f.update_at`
	driveFolderLimit = 5000
)

// DriveFolder is a folder of the team Drive. An empty ParentID is the team root.
type DriveFolder struct {
	ID        string `json:"id"`
	TeamID    string `json:"team_id"`
	ParentID  string `json:"parent_id"`
	Name      string `json:"name"`
	CreatedBy string `json:"created_by"`
	CreateAt  int64  `json:"create_at"`
	UpdateAt  int64  `json:"update_at"`
}

// DriveFolderPatch updates only the non-nil fields.
type DriveFolderPatch struct {
	Name     *string
	ParentID *string
}

// DriveListing is one folder level: the folder (nil at the root), the path
// from the root to it (root excluded), and its child folders and files.
type DriveListing struct {
	Folder  *DriveFolder   `json:"folder"`
	Path    []*DriveFolder `json:"path"`
	Folders []*DriveFolder `json:"folders"`
	Files   []*DriveFile   `json:"files"`
}

func scanDriveFolder(sc interface{ Scan(...any) error }) (*DriveFolder, error) {
	var f DriveFolder
	err := sc.Scan(&f.ID, &f.TeamID, &f.ParentID, &f.Name, &f.CreatedBy, &f.CreateAt, &f.UpdateAt)
	return &f, err
}

// ValidDriveName reports whether v is an acceptable Drive name and returns it trimmed.
func ValidDriveName(v string) (string, error) { return validDriveName(v) }

// validDriveName trims v and rejects names a file system would not accept.
func validDriveName(v string) (string, error) {
	n := strings.TrimSpace(v)
	if n == "" || utf8.RuneCountInString(n) > maxDriveName {
		return "", invalid("name", fmt.Sprintf("must be 1-%d characters", maxDriveName))
	}
	if n == "." || n == ".." {
		return "", invalid("name", "is not allowed")
	}
	for _, r := range n {
		if r == '/' || r == '\\' || r < 0x20 || r == 0x7f {
			return "", invalid("name", "contains a forbidden character")
		}
	}
	return n, validText("name", n)
}

// driveDepth returns the team and tree depth (root level = 1) of a live folder.
func driveDepth(ctx context.Context, q dbq, id string) (team string, depth int, err error) {
	err = q.QueryRowContext(ctx, `WITH RECURSIVE up AS (
			SELECT id, parent_id, team_id, 1 AS d FROM wb_drive_folders WHERE id = $1 AND delete_at = 0
			UNION ALL
			SELECT p.id, p.parent_id, p.team_id, up.d + 1 FROM wb_drive_folders p JOIN up ON p.id = up.parent_id WHERE p.delete_at = 0 AND up.d < 100)
		SELECT (SELECT team_id FROM up WHERE d = 1), max(d) FROM up HAVING count(*) > 0`, id).Scan(&team, &depth)
	return team, depth, notFoundIf(err)
}

// driveSubtree returns the ids of a live folder and its live descendants, and
// the height of the subtree (a leaf is 1).
func driveSubtree(ctx context.Context, q dbq, id string) ([]string, int, error) {
	rows, err := q.QueryContext(ctx, `WITH RECURSIVE sub AS (
			SELECT id, 1 AS d FROM wb_drive_folders WHERE id = $1 AND delete_at = 0
			UNION ALL
			SELECT c.id, sub.d + 1 FROM wb_drive_folders c JOIN sub ON c.parent_id = sub.id WHERE c.delete_at = 0 AND sub.d < 100)
		SELECT id, d FROM sub`, id)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	var ids []string
	height := 0
	for rows.Next() {
		var i string
		var d int
		if err := rows.Scan(&i, &d); err != nil {
			return nil, 0, err
		}
		ids = append(ids, i)
		height = max(height, d)
	}
	return ids, height, rows.Err()
}

// checkDriveParent verifies parentID is empty or a live folder of the team and
// that a subtree of the given height placed under it stays within the limit.
func checkDriveParent(ctx context.Context, q dbq, teamID, parentID string, height int) error {
	if parentID == "" {
		if height > maxDriveDepth {
			return invalid("parent", "tree is too deep")
		}
		return nil
	}
	if !model.IsValidId(parentID) {
		return invalid("parent_id", "must be empty or a valid id")
	}
	team, depth, err := driveDepth(ctx, q, parentID)
	if errors.Is(err, ErrNotFound) {
		return invalid("parent", "does not exist")
	}
	if err != nil {
		return err
	}
	if team != teamID {
		return invalid("parent", "belongs to another team")
	}
	if depth+height > maxDriveDepth {
		return invalid("parent", fmt.Sprintf("tree would be deeper than %d levels", maxDriveDepth))
	}
	return nil
}

// CreateDriveFolder validates f and inserts it. Names are unique per parent
// among live folders, case-insensitively. It fills ID, Name and the timestamps.
func (s *Store) CreateDriveFolder(ctx context.Context, f *DriveFolder) error {
	if !model.IsValidId(f.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(f.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	name, err := validDriveName(f.Name)
	if err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if f.ParentID != "" && model.IsValidId(f.ParentID) {
		// Share-lock the parent so a concurrent delete cannot orphan the new folder.
		if _, err = tx.ExecContext(ctx, `SELECT 1 FROM wb_drive_folders WHERE id = $1 AND delete_at = 0 FOR SHARE`, f.ParentID); err != nil {
			return retryable(err)
		}
	}
	if err = checkDriveParent(ctx, tx, f.TeamID, f.ParentID, 1); err != nil {
		return err
	}
	f.Name, f.ID = name, model.NewId()
	f.CreateAt = model.GetMillis()
	f.UpdateAt = f.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_drive_folders (`+driveFolderCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
		f.ID, f.TeamID, f.ParentID, f.Name, f.CreatedBy, f.CreateAt, f.UpdateAt); err != nil {
		return retryable(metaErr(err, "folder"))
	}
	return tx.Commit()
}

// GetDriveFolder returns a live folder.
func (s *Store) GetDriveFolder(ctx context.Context, id string) (*DriveFolder, error) {
	f, err := scanDriveFolder(s.db.QueryRowContext(ctx, `SELECT `+driveFolderCols+` FROM wb_drive_folders WHERE id = $1 AND delete_at = 0`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return f, nil
}

// PatchDriveFolder renames and/or moves a folder. A move is rejected when the
// target is inside the folder's own subtree or makes the tree too deep.
func (s *Store) PatchDriveFolder(ctx context.Context, id string, p DriveFolderPatch) (*DriveFolder, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	f, err := scanDriveFolder(tx.QueryRowContext(ctx, `SELECT `+driveFolderCols+` FROM wb_drive_folders WHERE id = $1 AND delete_at = 0 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	orig := *f
	if p.Name != nil {
		if f.Name, err = validDriveName(*p.Name); err != nil {
			return nil, err
		}
	}
	if p.ParentID != nil && *p.ParentID != f.ParentID {
		if *p.ParentID == id {
			return nil, invalid("parent", "cannot be the folder itself")
		}
		ids, height, err := driveSubtree(ctx, tx, id)
		if err != nil {
			return nil, err
		}
		for _, sub := range ids {
			if sub == *p.ParentID {
				return nil, invalid("parent", "would create a cycle")
			}
		}
		if err = checkDriveParent(ctx, tx, f.TeamID, *p.ParentID, height); err != nil {
			return nil, err
		}
		f.ParentID = *p.ParentID
	}
	if *f == orig {
		return f, nil
	}
	f.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_drive_folders SET parent_id=$2, name=$3, update_at=$4 WHERE id=$1`, f.ID, f.ParentID, f.Name, f.UpdateAt); err != nil {
		return nil, retryable(metaErr(err, "folder"))
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return f, nil
}

// DeleteDriveFolder soft-deletes a folder; it is ErrConflict while live
// folders or files remain inside.
func (s *Store) DeleteDriveFolder(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var one string
	if err = tx.QueryRowContext(ctx, `SELECT id FROM wb_drive_folders WHERE id = $1 AND delete_at = 0 FOR UPDATE`, id).Scan(&one); err != nil {
		return notFoundIf(err)
	}
	var n int
	if err = tx.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM wb_drive_folders WHERE parent_id = $1 AND delete_at = 0)
		+ (SELECT count(*) FROM wb_drive_files WHERE folder_id = $1 AND delete_at = 0)`, id).Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return fmt.Errorf("%w: %s", ErrConflict, "folder is not empty")
	}
	now := model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_drive_folders SET delete_at = $2, update_at = $2 WHERE id = $1`, id, now); err != nil {
		return err
	}
	return tx.Commit()
}

// ListDrive lists one folder level of a team (folderID empty = root). The
// folder must be live and belong to the team, else ErrNotFound.
func (s *Store) ListDrive(ctx context.Context, teamID, folderID string) (*DriveListing, error) {
	l := &DriveListing{Path: []*DriveFolder{}, Folders: []*DriveFolder{}, Files: []*DriveFile{}}
	if folderID != "" {
		if !model.IsValidId(folderID) {
			return nil, invalid("folder_id", "must be empty or a valid id")
		}
		rows, err := s.db.QueryContext(ctx, `WITH RECURSIVE up AS (
				SELECT id, parent_id, 1 AS d FROM wb_drive_folders WHERE id = $1 AND team_id = $2 AND delete_at = 0
				UNION ALL
				SELECT p.id, p.parent_id, up.d + 1 FROM wb_drive_folders p JOIN up ON p.id = up.parent_id WHERE p.delete_at = 0 AND p.team_id = $2 AND up.d < 100)
			SELECT `+driveFolderColsQ+` FROM wb_drive_folders f JOIN up ON up.id = f.id ORDER BY up.d DESC`, folderID, teamID)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			f, err := scanDriveFolder(rows)
			if err != nil {
				_ = rows.Close()
				return nil, err
			}
			l.Path = append(l.Path, f)
		}
		err = rows.Err()
		_ = rows.Close()
		if err != nil {
			return nil, err
		}
		if len(l.Path) == 0 {
			return nil, ErrNotFound
		}
		l.Folder = l.Path[len(l.Path)-1]
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+driveFolderCols+` FROM wb_drive_folders
		WHERE team_id = $1 AND parent_id = $2 AND delete_at = 0 ORDER BY lower(name) COLLATE "C", id LIMIT $3`, teamID, folderID, driveFolderLimit)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		f, err := scanDriveFolder(rows)
		if err != nil {
			_ = rows.Close()
			return nil, err
		}
		l.Folders = append(l.Folders, f)
	}
	err = rows.Err()
	_ = rows.Close()
	if err != nil {
		return nil, err
	}
	frows, err := s.db.QueryContext(ctx, `SELECT `+driveFileCols+` FROM wb_drive_files
		WHERE team_id = $1 AND folder_id = $2 AND delete_at = 0 ORDER BY lower(name) COLLATE "C", id LIMIT $3`, teamID, folderID, driveFolderLimit)
	if err != nil {
		return nil, err
	}
	defer frows.Close()
	for frows.Next() {
		f, err := scanDriveFile(frows)
		if err != nil {
			return nil, err
		}
		l.Files = append(l.Files, f)
	}
	return l, frows.Err()
}
