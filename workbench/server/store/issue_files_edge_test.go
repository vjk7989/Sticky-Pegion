package store

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestIssueFileEdgeInput(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "A")
	for name, want := range map[string]string{ // "" is refused
		strings.Repeat("😀", 255):              strings.Repeat("😀", 255),
		" " + strings.Repeat("é", 255) + "\n": strings.Repeat("é", 255),
		"...":                                 "...",
		"..a":                                 "..a",
		`"q" ü.txt`:                           `"q" ü.txt`,
		strings.Repeat("é", 256):              "",
		"":                                    "",
		".":                                   "",
		" .. ":                                "",
		"../x":                                "",
		"a\x00":                               "",
		"a\nb":                                "",
		"a\x1f":                               "",
		"a\x7f":                               "",
		"a\xff":                               "",
	} {
		f := newIssueFile(i.ID, name)
		err := e.s.CreateIssueFile(e.ctx, f)
		if want == "" {
			assert.ErrorIs(t, err, ErrInvalid, "%q", name)
			continue
		}
		require.NoError(t, err)
		got, err := e.s.GetIssueFile(e.ctx, f.ID)
		require.NoError(t, err)
		assert.Equal(t, want, got.Name)
	}
	before := countRows(t, e.s, "wb_issue_files")
	for want, change := range map[error]func(*IssueFile){
		ErrNotFound: func(f *IssueFile) { f.IssueID = "bad" },
		ErrInvalid:  func(f *IssueFile) { f.CreatedBy = "" },
	} {
		f := newIssueFile(i.ID, "a")
		change(f)
		assert.ErrorIs(t, e.s.CreateIssueFile(e.ctx, f), want)
	}
	f := newIssueFile(i.ID, "a")
	f.FileInfoID = "../x"
	assert.ErrorIs(t, e.s.CreateIssueFile(e.ctx, f), ErrInvalid)
	assert.Equal(t, before, countRows(t, e.s, "wb_issue_files"))
}

func TestIssueFileEdgeListAndDeleteAreExact(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i, other := e.issue(t, "A"), e.issue(t, "B")
	foreign := newIssueFile(other.ID, "same.txt")
	require.NoError(t, e.s.CreateIssueFile(e.ctx, foreign))
	var want []string
	for range 5 {
		f := newIssueFile(i.ID, "same.txt")
		require.NoError(t, e.s.CreateIssueFile(e.ctx, f))
		want = append(want, f.ID)
	}
	// Five in the same millisecond keep one order, the last id first.
	cardEdgeExec(t, e.s.db, `UPDATE wb_issue_files SET create_at = 7`)
	slices.Sort(want)
	slices.Reverse(want)
	require.NoError(t, e.s.DeleteIssueFile(e.ctx, want[1]))
	assert.Equal(t, 1, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_issue_files WHERE id = $1 AND delete_at > 0`, want[1]), "the delete is soft")
	want = slices.Delete(want, 1, 2)
	list, err := e.s.ListIssueFiles(e.ctx, i.ID)
	require.NoError(t, err)
	var got []string
	for _, f := range list {
		got = append(got, f.ID)
	}
	assert.Equal(t, want, got)
	raw, err := json.Marshal(list[0])
	require.NoError(t, err)
	assert.NotContains(t, string(raw), list[0].FileInfoID, "the id of the bytes stays here")
	assert.ErrorIs(t, e.s.DeleteIssueFile(e.ctx, model.NewId()), ErrNotFound)

	issue, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, i.UpdateAt, issue.UpdateAt)
}

func TestIssueFileEdgeDeletedProject(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "A")
	f := newIssueFile(i.ID, "a")
	require.NoError(t, e.s.CreateIssueFile(e.ctx, f))
	require.NoError(t, e.s.DeleteProject(e.ctx, e.p.ID))
	_, err := e.s.GetIssueFile(e.ctx, f.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.ListIssueFiles(e.ctx, i.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, e.s.CheckIssueFileRoom(e.ctx, i.ID), ErrNotFound)
	assert.ErrorIs(t, e.s.CreateIssueFile(e.ctx, newIssueFile(i.ID, "b")), ErrNotFound)
}

// The 50 are the live files of one issue.
func TestIssueFileEdgeCapCounts(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i, other := e.issue(t, "A"), e.issue(t, "B")
	e.fillIssueFiles(t, i.ID, 60)
	cardEdgeExec(t, e.s.db, `UPDATE wb_issue_files SET delete_at = 1`)
	e.fillIssueFiles(t, other.ID, 50)
	e.fillIssueFiles(t, i.ID, 48)

	calls := []func() error{}
	for range 6 {
		calls = append(calls, func() error { return e.s.CreateIssueFile(e.ctx, newIssueFile(i.ID, "f")) })
	}
	assert.Equal(t, 2, surveyEdgeWins(t, surveyEdgeAtOnce(t, calls...), ErrConflict))
	list, err := e.s.ListIssueFiles(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Len(t, list, 50)
}

// An issue deleted while an upload is running takes no file.
func TestIssueFileEdgeIssueDeletedMeanwhile(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "A")
	assert.ErrorIs(t, itEdgeWaits(t, e.s, func() error {
		return e.s.CreateIssueFile(e.ctx, newIssueFile(i.ID, "a"))
	}, `UPDATE wb_issues SET delete_at = 1 WHERE id = $1`, i.ID), ErrNotFound)
	assert.Zero(t, countRows(t, e.s, "wb_issue_files"))
}
