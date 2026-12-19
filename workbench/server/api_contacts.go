package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// contactStore is the part of store.Store the contact handlers use.
type contactStore interface {
	ListContacts(ctx context.Context, teamID string) ([]*store.Contact, error)
	GetContact(ctx context.Context, id string) (*store.Contact, error)
	CreateContact(ctx context.Context, c *store.Contact) error
	PatchContact(ctx context.Context, id string, p store.ContactPatch) (*store.Contact, error)
	DeleteContact(ctx context.Context, id string) error
}

// withContacts answers 503 when the contact store is not configured.
func (p *Plugin) withContacts(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.contacts == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// contactAccess validates the id, loads the contact, then checks the user is
// in its team. It writes the error and returns nil on failure.
func (p *Plugin) contactAccess(w http.ResponseWriter, r *http.Request, id string) *store.Contact {
	if !validPathID(w, id, "contact") {
		return nil
	}
	c, err := p.contacts.GetContact(r.Context(), id)
	if err == nil && c == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, c.TeamID) {
		return nil
	}
	return c
}

func (p *Plugin) handleListContacts(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	list, err := p.contacts.ListContacts(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.Contact{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (p *Plugin) handleCreateContact(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body struct {
		Kind           string `json:"kind"`
		Name           string `json:"name"`
		OrganizationID string `json:"organization_id"`
		Title          string `json:"title"`
		Email          string `json:"email"`
		Phone          string `json:"phone"`
		Location       string `json:"location"`
		Notes          string `json:"notes"`
	}
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	c := &store.Contact{
		TeamID: teamID, Kind: body.Kind, Name: body.Name, OrganizationID: body.OrganizationID,
		Title: body.Title, Email: body.Email, Phone: body.Phone, Location: body.Location, Notes: body.Notes,
		CreatedBy: requestUser(r),
	}
	if err := p.contacts.CreateContact(r.Context(), c); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, c)
}

func (p *Plugin) handlePatchContact(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["contact_id"]
	if p.contactAccess(w, r, id) == nil {
		return
	}
	var body struct {
		Name           *string `json:"name"`
		OrganizationID *string `json:"organization_id"`
		Title          *string `json:"title"`
		Email          *string `json:"email"`
		Phone          *string `json:"phone"`
		Location       *string `json:"location"`
		Notes          *string `json:"notes"`
	}
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	c, err := p.contacts.PatchContact(r.Context(), id, store.ContactPatch{
		Name: body.Name, OrganizationID: body.OrganizationID, Title: body.Title, Email: body.Email,
		Phone: body.Phone, Location: body.Location, Notes: body.Notes,
	})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (p *Plugin) handleDeleteContact(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["contact_id"]
	if p.contactAccess(w, r, id) == nil {
		return
	}
	if err := p.contacts.DeleteContact(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
