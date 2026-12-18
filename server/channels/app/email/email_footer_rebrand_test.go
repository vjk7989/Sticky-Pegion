// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package email

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/shared/i18n"
	"github.com/stickypigeon/sticky-pigeon/server/channels/utils/fileutils"
)

const rebrandFooterID = "api.templates.email_footer_v2"

// The catalogs are in server/i18n; fileutils.FindDir locates it from any working directory.
func rebrandI18nDir(t *testing.T) string {
	t.Helper()
	dir, found := fileutils.FindDir("i18n")
	require.True(t, found, "server/i18n directory not found")
	_, err := os.Stat(filepath.Join(dir, "en.json"))
	require.NoError(t, err, "en.json not found in i18n dir %s", dir)
	return dir
}

type rebrandCatalogEntry struct {
	ID          string          `json:"id"`
	Translation json.RawMessage `json:"translation"`
	Description string          `json:"description"`
}

func rebrandEnCatalog(t *testing.T) []rebrandCatalogEntry {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(rebrandI18nDir(t), "en.json"))
	require.NoError(t, err)
	var entries []rebrandCatalogEntry
	require.NoError(t, json.Unmarshal(b, &entries))
	require.NotEmpty(t, entries)
	return entries
}

// ADR-049 / 3b.1.2a: the raw en.json entry.
func TestRebrandEmailFooterV2Catalog(t *testing.T) {
	entries := rebrandEnCatalog(t)

	idx := -1
	for i, e := range entries {
		if e.ID == rebrandFooterID {
			require.Equal(t, -1, idx, "duplicate id %s", rebrandFooterID)
			idx = i
		}
	}
	require.NotEqual(t, -1, idx, "id %s missing", rebrandFooterID)
	e := entries[idx]
	var translation string
	require.NoError(t, json.Unmarshal(e.Translation, &translation), "footer translation must be a string")

	assert.Equal(t, "© {{ .CurrentYear }} Sticky Pigeon", translation)
	assert.NotContains(t, translation, "Mattermost")
	assert.NotContains(t, translation, "Palo Alto")
	assert.NotContains(t, translation, "2015")

	// Description updated: non-empty, no longer the upstream company/address wording.
	assert.NotEmpty(t, strings.TrimSpace(e.Description))
	assert.Contains(t, e.Description, "CurrentYear")
	assert.NotContains(t, e.Description, "Mattermost")
	assert.NotContains(t, e.Description, "address should remain unchanged")

	// Key order unchanged: same neighbours as upstream, and the catalog stays sorted.
	require.Greater(t, idx, 0)
	require.Less(t, idx, len(entries)-1)
	assert.Equal(t, "api.templates.email_footer", entries[idx-1].ID)
	assert.Equal(t, "api.templates.email_info1", entries[idx+1].ID)
	for i := 1; i < len(entries); i++ {
		assert.LessOrEqual(t, entries[i-1].ID, entries[i].ID, "en.json out of order at index %d", i)
	}
}

// ADR-049 / 3b.1.2a: the footer renders through i18n with CurrentYear the way
// email.go passes it (map[string]any{"CurrentYear": time.Now().Year()}).
func TestRebrandEmailFooterV2Renders(t *testing.T) {
	tFuncFor, err := i18n.GetTranslationFuncForDir(rebrandI18nDir(t))
	require.NoError(t, err)
	T := tFuncFor("en")

	t.Run("current year as email.go passes it", func(t *testing.T) {
		year := time.Now().Year()
		out := T(rebrandFooterID, map[string]any{"CurrentYear": year})
		assert.Equal(t, "© "+strconv.Itoa(year)+" Sticky Pigeon", out)
		assert.Regexp(t, regexp.MustCompile(`^© \d{4} Sticky Pigeon$`), out)
		assert.NotContains(t, out, "{{")
		assert.NotContains(t, out, "Mattermost")
		assert.NotContains(t, out, "Palo Alto")
		assert.NotContains(t, out, "2015 -")
	})

	for name, year := range map[string]int{"lowest 4-digit": 1000, "highest 4-digit": 9999} {
		t.Run(name, func(t *testing.T) {
			assert.Equal(t, "© "+strconv.Itoa(year)+" Sticky Pigeon", T(rebrandFooterID, map[string]any{"CurrentYear": year}))
		})
	}

	t.Run("missing CurrentYear does not leak the template or upstream text", func(t *testing.T) {
		out := T(rebrandFooterID, map[string]any{})
		assert.NotContains(t, out, "{{")
		assert.Contains(t, out, "Sticky Pigeon")
		assert.NotContains(t, out, "Mattermost")
	})

	t.Run("unknown locale falls back to the en footer", func(t *testing.T) {
		out := tFuncFor("xx")(rebrandFooterID, map[string]any{"CurrentYear": 2026})
		assert.Equal(t, "© 2026 Sticky Pigeon", out)
	})
}
