package main

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type fakeSearch struct {
	team, q       string
	page, perPage int
	calls         int
	res           []*store.Issue
	err           error
}

func (f *fakeSearch) SearchIssues(_ context.Context, team, q string, page, perPage int) ([]*store.Issue, error) {
	f.calls++
	f.team, f.q, f.page, f.perPage = team, q, page, perPage
	return f.res, f.err
}

var searchPath = fmt.Sprintf("/api/v1/teams/%s/issues/search", teamID)

func searchPlugin(t *testing.T, isMember bool) (*Plugin, *fakeSearch, interface {
	On(string, ...any) *mock.Call
}) {
	p, api := apiPlugin(t)
	fs := &fakeSearch{}
	p.search = fs
	p.store = &fakeStore{}
	member(api, isMember)
	return p, fs, api
}

func TestSearchRouteAuth(t *testing.T) {
	p, api := apiPlugin(t) // no permission lookup before 405 / 401 / 503
	fs := &fakeSearch{}
	p.search, p.store = fs, &fakeStore{}
	_ = api
	for _, m := range []string{"POST", "PATCH", "PUT", "DELETE"} {
		assert.Equal(t, 405, projReq(p, m, searchPath+"?q=x", "", "").Code, m)
		assert.Equal(t, 405, projReq(p, m, searchPath+"?q=x", "u1", "").Code, m)
	}
	assert.Equal(t, 401, projReq(p, "GET", searchPath+"?q=x", "", "").Code)
	assert.Zero(t, fs.calls)

	p, fs, _ = searchPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "GET", searchPath+"?q=x", "u1", "").Code)
	assert.Zero(t, fs.calls)

	p, _ = apiPlugin(t)
	p.store = &fakeStore{}
	assert.Equal(t, 503, projReq(p, "GET", searchPath+"?q=x", "u1", "").Code)
}

func TestSearchRouteValidation(t *testing.T) {
	p, fs, _ := searchPlugin(t, true)
	for _, q := range []string{"", "?q=", "?q=%20%20", "?page=1", "?q=x&page=-1", "?q=x&page=a", "?q=x&per_page=-5", "?q=x&per_page=1.5"} {
		assert.Equal(t, 400, projReq(p, "GET", searchPath+q, "u1", "").Code, q)
	}
	assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/short/issues/search?q=x", "u1", "").Code)
	assert.Zero(t, fs.calls)
}

func TestSearchRouteSuccess(t *testing.T) {
	p, fs, _ := searchPlugin(t, true)
	w := projReq(p, "GET", searchPath+"?q=login", "u1", "")
	require.Equal(t, http.StatusOK, w.Code)
	assert.JSONEq(t, `[]`, w.Body.String())
	assert.Equal(t, teamID, fs.team)
	assert.Equal(t, "login", fs.q)
	assert.Zero(t, fs.page)
	assert.Zero(t, fs.perPage)

	fs.res = []*store.Issue{{ID: "i2", Title: "second", LabelIDs: []string{}}, {ID: "i1", Title: "first", LabelIDs: []string{"l"}}}
	w = projReq(p, "GET", searchPath+"?q=%20ABC-1%20&page=2&per_page=5", "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, "ABC-1", fs.q)
	assert.Equal(t, 2, fs.page)
	assert.Equal(t, 5, fs.perPage)
	assert.Regexp(t, `^\[\{"id":"i2".*"label_ids":\[\].*\{"id":"i1".*"label_ids":\["l"\]`, w.Body.String())
}

func TestSearchRouteStoreErrors(t *testing.T) {
	for name, c := range map[string]struct {
		err  error
		want int
	}{
		"invalid": {fmt.Errorf("%w: q must be 1-256 characters", store.ErrInvalid), 400},
		"retry":   {store.ErrRetry, 409},
	} {
		p, fs, _ := searchPlugin(t, true)
		fs.err = c.err
		assert.Equal(t, c.want, projReq(p, "GET", searchPath+"?q=x", "u1", "").Code, name)
	}
}
