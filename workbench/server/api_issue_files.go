package main

import (
	"context"
	"mime"
	"net/http"
	"strconv"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type issueFileStore interface {
	CheckIssueFileRoom(ctx context.Context, issueID string) error
	CreateIssueFile(ctx context.Context, f *store.IssueFile) error
	ListIssueFiles(ctx context.Context, issueID string) ([]*store.IssueFile, error)
	GetIssueFile(ctx context.Context, id string) (*store.IssueFile, error)
	DeleteIssueFile(ctx context.Context, id string) error
}

// withIssueFiles answers 503 when the issue, file or blob store is not configured.
func (p *Plugin) withIssueFiles(h http.HandlerFunc) http.HandlerFunc {
	return p.withIssues(func(w http.ResponseWriter, r *http.Request) {
		if p.issueFiles == nil || p.blobs == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	})
}

func (p *Plugin) handleListIssueFiles(w http.ResponseWriter, r *http.Request) {
	issue, _ := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	files, err := p.issueFiles.ListIssueFiles(r.Context(), issue.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if files == nil {
		files = []*store.IssueFile{}
	}
	writeJSON(w, http.StatusOK, files)
}

func (p *Plugin) handleUploadIssueFile(w http.ResponseWriter, r *http.Request) {
	issue, proj := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	name, err := store.ValidDriveName(r.URL.Query().Get("name"))
	if err == nil {
		err = p.issueFiles.CheckIssueFileRoom(r.Context(), issue.ID)
	}
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	data, ok := p.readUpload(w, r)
	if !ok {
		return
	}
	infoID, mimeType, err := p.blobs.Put(data, name)
	if err != nil {
		p.API.LogError("workbench: issue file upload failed", "error", err.Error())
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	f := &store.IssueFile{IssueID: issue.ID, Name: name, FileInfoID: infoID,
		MimeType: mimeType, Size: int64(len(data)), CreatedBy: requestUser(r)}
	if err := p.issueFiles.CreateIssueFile(r.Context(), f); err != nil {
		p.API.LogWarn("workbench: issue file row failed, blob orphaned", "file_info_id", infoID, "error", err.Error())
		p.writeStoreError(w, err)
		return
	}
	p.publishIssueDetail(proj.TeamID, issue.ID)
	writeJSON(w, http.StatusCreated, f)
}

// issueFileAccess loads the file, then checks team access through its issue. It
// writes the error and returns nils on failure.
func (p *Plugin) issueFileAccess(w http.ResponseWriter, r *http.Request) (*store.IssueFile, *store.Project) {
	id := mux.Vars(r)["file_id"]
	if !validPathID(w, id, "file") {
		return nil, nil
	}
	f, err := p.issueFiles.GetIssueFile(r.Context(), id)
	if err == nil && f == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil, nil
	}
	issue, proj := p.issueAccess(w, mux.SetURLVars(r, map[string]string{"issue_id": f.IssueID}))
	if issue == nil {
		return nil, nil
	}
	return f, proj
}

// handleDownloadIssueFile sends the file as an attachment only, never to be
// opened in the page.
func (p *Plugin) handleDownloadIssueFile(w http.ResponseWriter, r *http.Request) {
	f, _ := p.issueFileAccess(w, r)
	if f == nil {
		return
	}
	data, err := p.blobs.Get(f.FileInfoID)
	if err != nil {
		p.API.LogError("workbench: issue file download failed", "file_id", f.ID, "error", err.Error())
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

func (p *Plugin) handleDeleteIssueFile(w http.ResponseWriter, r *http.Request) {
	f, proj := p.issueFileAccess(w, r)
	if f == nil {
		return
	}
	if user := requestUser(r); f.CreatedBy != user && !p.isTeamAdmin(user, proj.TeamID) {
		writeError(w, http.StatusForbidden, "forbidden")
		return
	}
	if err := p.issueFiles.DeleteIssueFile(r.Context(), f.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishIssueDetail(proj.TeamID, f.IssueID)
	w.WriteHeader(http.StatusNoContent)
}
