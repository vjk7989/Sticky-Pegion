package store

import (
	"strconv"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestIssueTemplateCRUD(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	label := &Label{TeamID: e.team, Name: "bug", Color: "#ff0000", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateLabel(e.ctx, label))

	got, err := e.s.ListIssueTemplates(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.Equal(t, []*IssueTemplate{}, got)

	tmpl := &IssueTemplate{ProjectID: e.p.ID, Name: " Bug ", Title: " Crash ", Description: "steps", Priority: 2, LabelIDs: []string{label.ID, label.ID}, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssueTemplate(e.ctx, tmpl))
	assert.Equal(t, "Bug", tmpl.Name)
	assert.Equal(t, "Crash", tmpl.Title)
	assert.Equal(t, []string{label.ID}, tmpl.LabelIDs)
	stored, err := e.s.GetIssueTemplate(e.ctx, tmpl.ID)
	require.NoError(t, err)
	assert.Equal(t, tmpl, stored)

	dup := &IssueTemplate{ProjectID: e.p.ID, Name: "BUG", CreatedBy: model.NewId()}
	assert.ErrorIs(t, e.s.CreateIssueTemplate(e.ctx, dup), ErrConflict)
	other := &IssueTemplate{ProjectID: e.p.ID, Name: "Other", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssueTemplate(e.ctx, other))
	assert.Equal(t, []string{}, other.LabelIDs)
	name := "bug"
	_, err = e.s.PatchIssueTemplate(e.ctx, other.ID, IssueTemplatePatch{Name: &name})
	assert.ErrorIs(t, err, ErrConflict)

	same, err := e.s.PatchIssueTemplate(e.ctx, tmpl.ID, IssueTemplatePatch{})
	require.NoError(t, err)
	assert.Equal(t, tmpl, same)
	title, priority := "", 4
	patched, err := e.s.PatchIssueTemplate(e.ctx, tmpl.ID, IssueTemplatePatch{Title: &title, Priority: &priority})
	require.NoError(t, err)
	assert.Empty(t, patched.Title)
	assert.Equal(t, 4, patched.Priority)
	assert.Equal(t, []string{label.ID}, patched.LabelIDs)

	// A deleted label is no longer returned.
	_, err = e.s.DeleteLabel(e.ctx, label.ID)
	require.NoError(t, err)
	got, err = e.s.ListIssueTemplates(e.ctx, e.p.ID)
	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, []string{}, got[0].LabelIDs)

	require.NoError(t, e.s.DeleteIssueTemplate(e.ctx, tmpl.ID))
	assert.ErrorIs(t, e.s.DeleteIssueTemplate(e.ctx, tmpl.ID), ErrNotFound)
	_, err = e.s.GetIssueTemplate(e.ctx, tmpl.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.PatchIssueTemplate(e.ctx, tmpl.ID, IssueTemplatePatch{})
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestIssueTemplateInvalidAndCap(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	foreign := &Label{TeamID: model.NewId(), Name: "far", Color: "#ff0000", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateLabel(e.ctx, foreign))
	valid := func() *IssueTemplate {
		return &IssueTemplate{ProjectID: e.p.ID, Name: "n", CreatedBy: model.NewId()}
	}
	for name, mutate := range map[string]func(*IssueTemplate){
		"project":       func(v *IssueTemplate) { v.ProjectID = "a\x00" },
		"creator":       func(v *IssueTemplate) { v.CreatedBy = "" },
		"no name":       func(v *IssueTemplate) { v.Name = " " },
		"nul name":      func(v *IssueTemplate) { v.Name = "a\x00" },
		"long title":    func(v *IssueTemplate) { v.Title = strings.Repeat("é", 257) },
		"bad title":     func(v *IssueTemplate) { v.Title = "\xff" },
		"long text":     func(v *IssueTemplate) { v.Description = strings.Repeat("é", maxTemplateDescription+1) },
		"nul text":      func(v *IssueTemplate) { v.Description = "a\x00" },
		"priority":      func(v *IssueTemplate) { v.Priority = 5 },
		"nul label":     func(v *IssueTemplate) { v.LabelIDs = []string{"a\x00"} },
		"foreign label": func(v *IssueTemplate) { v.LabelIDs = []string{foreign.ID} },
	} {
		v := valid()
		mutate(v)
		assert.ErrorIs(t, e.s.CreateIssueTemplate(e.ctx, v), ErrInvalid, name)
	}
	_, err := e.s.ListIssueTemplates(e.ctx, "a\x00")
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.GetIssueTemplate(e.ctx, "a\x00")
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.PatchIssueTemplate(e.ctx, "a\x00", IssueTemplatePatch{})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.ErrorIs(t, e.s.DeleteIssueTemplate(e.ctx, "a\x00"), ErrInvalid)
	missing := valid()
	missing.ProjectID = model.NewId()
	assert.ErrorIs(t, e.s.CreateIssueTemplate(e.ctx, missing), ErrNotFound)

	for n := range maxIssueTemplates {
		v := valid()
		v.Name = strconv.Itoa(n)
		require.NoError(t, e.s.CreateIssueTemplate(e.ctx, v))
	}
	assert.ErrorIs(t, e.s.CreateIssueTemplate(e.ctx, valid()), ErrConflict)
}
