package store

import (
	"context"

	"github.com/mattermost/mattermost/server/public/model"
)

const driveFileCols = `id, team_id, folder_id, name, mime_type, size, created_by, create_at, update_at, file_info_id`

// DriveFile is a file of the team Drive. FileInfoID points at the stored bytes
// and is never sent to clients.
type DriveFile struct {
	ID         string `json:"id"`
	TeamID     string `json:"team_id"`
	FolderID   string `json:"folder_id"`
	Name       string `json:"name"`
	MimeType   string `json:"mime_type"`
	Size       int64  `json:"size"`
	CreatedBy  string `json:"created_by"`
	CreateAt   int64  `json:"create_at"`
	UpdateAt   int64  `json:"update_at"`
	FileInfoID string `json:"-"`
}

// DriveFilePatch updates only the non-nil fields.
type DriveFilePatch struct {
	Name     *string
	FolderID *string
}

func scanDriveFile(sc interface{ Scan(...any) error }) (*DriveFile, error) {
	var f DriveFile
	err := sc.Scan(&f.ID, &f.TeamID, &f.FolderID, &f.Name, &f.MimeType, &f.Size, &f.CreatedBy, &f.CreateAt, &f.UpdateAt, &f.FileInfoID)
	return &f, err
}

// lockDriveFolder share-locks folderID (empty = root) and checks it is a live
// folder of the team, so a concurrent delete cannot orphan the file.
func lockDriveFolder(ctx context.Context, q dbq, teamID, folderID string) error {
	if folderID == "" {
		return nil
	}
	if !model.IsValidId(folderID) {
		return invalid("folder_id", "must be empty or a valid id")
	}
	var team string
	if err := q.QueryRowContext(ctx, `SELECT team_id FROM wb_drive_folders WHERE id = $1 AND delete_at = 0 FOR SHARE`, folderID).Scan(&team); err != nil {
		if nf := notFoundIf(err); nf == ErrNotFound {
			return invalid("folder", "does not exist")
		}
		return retryable(err)
	}
	if team != teamID {
		return invalid("folder", "belongs to another team")
	}
	return nil
}

// CreateDriveFile validates f and inserts it. Names are unique per folder
// among live files, case-insensitively. It fills ID, Name and the timestamps.
func (s *Store) CreateDriveFile(ctx context.Context, f *DriveFile) error {
	if !model.IsValidId(f.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(f.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	if !model.IsValidId(f.FileInfoID) {
		return invalid("file_info_id", "must be a valid id")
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
	if err = lockDriveFolder(ctx, tx, f.TeamID, f.FolderID); err != nil {
		return err
	}
	f.Name, f.ID = name, model.NewId()
	f.CreateAt = model.GetMillis()
	f.UpdateAt = f.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_drive_files (`+driveFileCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
		f.ID, f.TeamID, f.FolderID, f.Name, f.MimeType, f.Size, f.CreatedBy, f.CreateAt, f.UpdateAt, f.FileInfoID); err != nil {
		return retryable(metaErr(err, "file"))
	}
	return tx.Commit()
}

// GetDriveFile returns a live file, including FileInfoID.
func (s *Store) GetDriveFile(ctx context.Context, id string) (*DriveFile, error) {
	f, err := scanDriveFile(s.db.QueryRowContext(ctx, `SELECT `+driveFileCols+` FROM wb_drive_files WHERE id = $1 AND delete_at = 0`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return f, nil
}

// PatchDriveFile renames and/or moves a file. The target folder must be live
// and in the file's team. A patch that changes nothing leaves update_at alone.
func (s *Store) PatchDriveFile(ctx context.Context, id string, p DriveFilePatch) (*DriveFile, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	f, err := scanDriveFile(tx.QueryRowContext(ctx, `SELECT `+driveFileCols+` FROM wb_drive_files WHERE id = $1 AND delete_at = 0 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	orig := *f
	if p.Name != nil {
		if f.Name, err = validDriveName(*p.Name); err != nil {
			return nil, err
		}
	}
	if p.FolderID != nil && *p.FolderID != f.FolderID {
		if err = lockDriveFolder(ctx, tx, f.TeamID, *p.FolderID); err != nil {
			return nil, err
		}
		f.FolderID = *p.FolderID
	}
	if *f == orig {
		return f, nil
	}
	f.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_drive_files SET folder_id=$2, name=$3, update_at=$4 WHERE id=$1`, f.ID, f.FolderID, f.Name, f.UpdateAt); err != nil {
		return nil, retryable(metaErr(err, "file"))
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return f, nil
}

// DeleteDriveFile soft-deletes a file. The stored bytes are left in place.
func (s *Store) DeleteDriveFile(ctx context.Context, id string) error {
	now := model.GetMillis()
	res, err := s.db.ExecContext(ctx, `UPDATE wb_drive_files SET delete_at = $2, update_at = $2 WHERE id = $1 AND delete_at = 0`, id, now)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrNotFound
	}
	return nil
}
