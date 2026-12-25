package main

import (
	"errors"
	"io"
	"mime"
	"net/http"
	"strconv"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// blobStore keeps the bytes of Drive files.
type blobStore interface {
	Put(data []byte, name string) (fileInfoID, mimeType string, err error)
	Get(fileInfoID string) ([]byte, error)
}

// pluginBlobs stores blobs in Mattermost file storage.
type pluginBlobs struct{ p *Plugin }

func (b pluginBlobs) Put(data []byte, name string) (string, string, error) {
	info, appErr := b.p.API.UploadFile(data, "", name)
	if appErr != nil {
		return "", "", appErr
	}
	return info.Id, info.MimeType, nil
}

func (b pluginBlobs) Get(id string) ([]byte, error) {
	data, appErr := b.p.API.GetFile(id)
	if appErr != nil {
		return nil, appErr
	}
	return data, nil
}

// readUpload reads a raw upload body of at most the server's maximum file size.
// It writes the error and returns false when the body is too large, unreadable
// or empty.
func (p *Plugin) readUpload(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	limit := int64(100 << 20)
	if cfg := p.API.GetConfig(); cfg != nil && cfg.FileSettings.MaxFileSize != nil {
		limit = *cfg.FileSettings.MaxFileSize
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "file is too large")
			return nil, false
		}
		writeError(w, http.StatusBadRequest, "could not read body")
		return nil, false
	}
	if len(data) == 0 {
		writeError(w, http.StatusBadRequest, "file is empty")
		return nil, false
	}
	return data, true
}

// driveFileAccess validates the file id, loads the file, then checks team
// membership. It writes the error and returns nil on failure.
func (p *Plugin) driveFileAccess(w http.ResponseWriter, r *http.Request) *store.DriveFile {
	id := mux.Vars(r)["file_id"]
	if !validPathID(w, id, "file") {
		return nil
	}
	f, err := p.drive.GetDriveFile(r.Context(), id)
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

// liveTeamFolder answers 404 unless folderID (when set) is a folder of teamID.
func (p *Plugin) liveTeamFolder(w http.ResponseWriter, r *http.Request, teamID, folderID string) bool {
	if folderID == "" {
		return true
	}
	if !validPathID(w, folderID, "folder") {
		return false
	}
	f, err := p.drive.GetDriveFolder(r.Context(), folderID)
	if err == nil && (f == nil || f.TeamID != teamID) {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return false
	}
	return true
}

func (p *Plugin) handleUploadDriveFile(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	folderID := r.URL.Query().Get("folder_id")
	name, err := store.ValidDriveName(r.URL.Query().Get("name"))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if !p.liveTeamFolder(w, r, teamID, folderID) {
		return
	}
	data, ok := p.readUpload(w, r)
	if !ok {
		return
	}
	infoID, mimeType, err := p.blobs.Put(data, name)
	if err != nil {
		p.API.LogError("workbench: drive upload failed", "error", err.Error())
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	f := &store.DriveFile{TeamID: teamID, FolderID: folderID, Name: name, FileInfoID: infoID,
		MimeType: mimeType, Size: int64(len(data)), CreatedBy: requestUser(r)}
	if err := p.drive.CreateDriveFile(r.Context(), f); err != nil {
		p.API.LogWarn("workbench: drive file row failed, blob orphaned", "file_info_id", infoID, "error", err.Error())
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, f)
}

func (p *Plugin) handleDownloadDriveFile(w http.ResponseWriter, r *http.Request) {
	f := p.driveFileAccess(w, r)
	if f == nil {
		return
	}
	data, err := p.blobs.Get(f.FileInfoID)
	if err != nil {
		p.API.LogError("workbench: drive download failed", "file_id", f.ID, "error", err.Error())
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	disp := mime.FormatMediaType("attachment", map[string]string{"filename": f.Name})
	if disp == "" {
		disp = "attachment"
	}
	h := w.Header()
	h.Set("Content-Type", "application/octet-stream")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Disposition", disp)
	h.Set("Content-Length", strconv.Itoa(len(data)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (p *Plugin) handlePatchDriveFile(w http.ResponseWriter, r *http.Request) {
	f := p.driveFileAccess(w, r)
	if f == nil {
		return
	}
	var body struct {
		Name     *string `json:"name"`
		FolderID *string `json:"folder_id"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	if body.FolderID != nil && !p.liveTeamFolder(w, r, f.TeamID, *body.FolderID) {
		return
	}
	out, err := p.drive.PatchDriveFile(r.Context(), f.ID, store.DriveFilePatch{Name: body.Name, FolderID: body.FolderID})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (p *Plugin) handleDeleteDriveFile(w http.ResponseWriter, r *http.Request) {
	f := p.driveFileAccess(w, r)
	if f == nil {
		return
	}
	if err := p.drive.DeleteDriveFile(r.Context(), f.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
