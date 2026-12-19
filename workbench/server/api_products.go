package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// productStore is the part of store.Store the product handlers use.
type productStore interface {
	ListProducts(ctx context.Context, teamID string) ([]*store.Product, error)
	GetProduct(ctx context.Context, id string) (*store.Product, error)
	CreateProduct(ctx context.Context, p *store.Product) error
	PutProduct(ctx context.Context, id string, in *store.Product) (*store.Product, error)
	DeleteProduct(ctx context.Context, id string) error
}

// withProducts answers 503 when the product store is not configured.
func (p *Plugin) withProducts(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.products == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// productAccess validates the id, loads the product, then checks the user is in
// its team. It writes the error and returns nil on failure.
func (p *Plugin) productAccess(w http.ResponseWriter, r *http.Request, id string) *store.Product {
	if !validPathID(w, id, "product") {
		return nil
	}
	pr, err := p.products.GetProduct(r.Context(), id)
	if err == nil && pr == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, pr.TeamID) {
		return nil
	}
	return pr
}

type productBody struct {
	Name       string `json:"name"`
	CategoryID string `json:"category_id"`
	Variants   []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		SKU  string `json:"sku"`
	} `json:"variants"`
}

// product builds the store row; keepIDs is false on create, where variant ids are ignored.
func (b productBody) product(keepIDs bool) *store.Product {
	vs := make([]*store.ProductVariant, 0, len(b.Variants))
	for _, v := range b.Variants {
		pv := &store.ProductVariant{Name: v.Name, SKU: v.SKU}
		if keepIDs {
			pv.ID = v.ID
		}
		vs = append(vs, pv)
	}
	return &store.Product{Name: b.Name, CategoryID: b.CategoryID, Variants: vs}
}

func (p *Plugin) handleListProducts(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	list, err := p.products.ListProducts(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.Product{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (p *Plugin) handleCreateProduct(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body productBody
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	pr := body.product(false)
	pr.TeamID = teamID
	if err := p.products.CreateProduct(r.Context(), pr); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, pr)
}

func (p *Plugin) handlePutProduct(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["product_id"]
	if p.productAccess(w, r, id) == nil {
		return
	}
	var body productBody
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	pr, err := p.products.PutProduct(r.Context(), id, body.product(true))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, pr)
}

func (p *Plugin) handleDeleteProduct(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["product_id"]
	if p.productAccess(w, r, id) == nil {
		return
	}
	if err := p.products.DeleteProduct(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
