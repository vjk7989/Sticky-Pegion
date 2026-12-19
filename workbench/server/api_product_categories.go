package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// productCategoryStore is the part of store.Store the product category handlers use.
type productCategoryStore interface {
	ListCategories(ctx context.Context, teamID string) ([]*store.ProductCategory, error)
	GetCategory(ctx context.Context, id string) (*store.ProductCategory, error)
	CreateCategory(ctx context.Context, c *store.ProductCategory) error
	RenameCategory(ctx context.Context, id, name string) (*store.ProductCategory, error)
	DeleteCategory(ctx context.Context, id string) error
}

// withProductCategories answers 503 when the product category store is not configured.
func (p *Plugin) withProductCategories(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.productCategories == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// categoryAccess validates the id, loads the category, then checks the user is in
// its team. It writes the error and returns nil on failure.
func (p *Plugin) categoryAccess(w http.ResponseWriter, r *http.Request, id string) *store.ProductCategory {
	if !validPathID(w, id, "category") {
		return nil
	}
	c, err := p.productCategories.GetCategory(r.Context(), id)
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

type categoryBody struct {
	Name string `json:"name"`
}

func (p *Plugin) handleListCategories(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	list, err := p.productCategories.ListCategories(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.ProductCategory{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (p *Plugin) handleCreateCategory(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body categoryBody
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	c := &store.ProductCategory{TeamID: teamID, Name: body.Name}
	if err := p.productCategories.CreateCategory(r.Context(), c); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, c)
}

func (p *Plugin) handleRenameCategory(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["category_id"]
	if p.categoryAccess(w, r, id) == nil {
		return
	}
	var body categoryBody
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	c, err := p.productCategories.RenameCategory(r.Context(), id, body.Name)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (p *Plugin) handleDeleteCategory(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["category_id"]
	if p.categoryAccess(w, r, id) == nil {
		return
	}
	if err := p.productCategories.DeleteCategory(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
