package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// driveStore is the part of store.Store the Drive handlers use.
type driveStore interface {
	CreateDriveFolder(ctx context.Context, f *store.DriveFolder) error
	GetDriveFolder(ctx context.Context, id string) (*store.DriveFolder, error)
	PatchDriveFolder(ctx context.Context, id string, p store.DriveFolderPatch) (*store.DriveFolder, error)
	DeleteDriveFolder(ctx context.Context, id string) error
	ListDrive(ctx context.Context, teamID, folderID string) (*store.DriveListing, error)
	CreateDriveFile(ctx context.Context, f *store.DriveFile) error
	GetDriveFile(ctx context.Context, id string) (*store.DriveFile, error)
	PatchDriveFile(ctx context.Context, id string, p store.DriveFilePatch) (*store.DriveFile, error)
	DeleteDriveFile(ctx context.Context, id string) error
}

// withDrive answers 503 when the Drive store is not configured.
func (p *Plugin) withDrive(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.drive == nil || p.blobs == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// driveFolderAccess validates the folder id, loads the folder, then checks the
// user is in its team. It writes the error and returns nil on failure.
func (p *Plugin) driveFolderAccess(w http.ResponseWriter, r *http.Request, folderID string) *store.DriveFolder {
	if !validPathID(w, folderID, "folder") {
		return nil
	}
	f, err := p.drive.GetDriveFolder(r.Context(), folderID)
	if err == nil && f == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, f.TeamID) {
		return nil
	}
	return f
}

func (p *Plugin) handleListDrive(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	folderID := r.URL.Query().Get("folder_id")
	if folderID != "" && !validPathID(w, folderID, "folder") {
		return
	}
	l, err := p.drive.ListDrive(r.Context(), teamID, folderID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, l)
}

func (p *Plugin) handleCreateDriveFolder(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body struct {
		Name     string `json:"name"`
		ParentID string `json:"parent_id"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	f := &store.DriveFolder{TeamID: teamID, ParentID: body.ParentID, Name: body.Name, CreatedBy: requestUser(r)}
	if err := p.drive.CreateDriveFolder(r.Context(), f); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, f)
}

func (p *Plugin) handlePatchDriveFolder(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["folder_id"]
	if p.driveFolderAccess(w, r, id) == nil {
		return
	}
	var body struct {
		Name     *string `json:"name"`
		ParentID *string `json:"parent_id"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	f, err := p.drive.PatchDriveFolder(r.Context(), id, store.DriveFolderPatch{Name: body.Name, ParentID: body.ParentID})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, f)
}

func (p *Plugin) handleDeleteDriveFolder(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["folder_id"]
	if p.driveFolderAccess(w, r, id) == nil {
		return
	}
	if err := p.drive.DeleteDriveFolder(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
