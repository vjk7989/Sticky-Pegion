// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package config

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

func themesConfig(themes []string) *model.Config {
	return &model.Config{ThemeSettings: model.ThemeSettings{AllowedThemes: themes}}
}

func requireAllowedThemesRejected(t *testing.T, appErr *model.AppError) {
	t.Helper()
	require.NotNil(t, appErr)
	require.Equal(t, "app.save_config.allowed_themes.app_error", appErr.Id)
	require.Equal(t, http.StatusBadRequest, appErr.StatusCode)
}

func TestValidateAllowedThemesChangeRebrand(t *testing.T) {
	legacyActive := []string{"denim", "onyx"}

	longUnknown := make([]string, 0, 501)
	for range 500 {
		longUnknown = append(longUnknown, "unknown_theme")
	}
	longUnknownPlusValid := append(append([]string{}, longUnknown...), "sticky_pigeon_dark")

	for _, tc := range []struct {
		name     string
		active   *model.Config
		proposed *model.Config
		invalid  bool
	}{
		// AC1: nil proposed or empty list.
		{"nil proposed, nil active", nil, nil, false},
		{"nil proposed, legacy active", themesConfig(legacyActive), nil, false},
		{"nil list", themesConfig(legacyActive), themesConfig(nil), false},
		{"empty list", themesConfig(legacyActive), themesConfig([]string{}), false},
		{"empty list, nil active", nil, themesConfig([]string{}), false},
		{"only blanks and separators", themesConfig(legacyActive), themesConfig([]string{" ", ",,", "\t\n"}), false},

		// AC2: list equal to the active list.
		{"unchanged legacy built-in list", themesConfig(legacyActive), themesConfig([]string{"denim", "onyx"}), false},
		{"unchanged unknown list", themesConfig([]string{"mystery"}), themesConfig([]string{"mystery"}), false},
		{"unchanged list with raw whitespace", themesConfig([]string{" Quartz\t", ""}), themesConfig([]string{" Quartz\t", ""}), false},

		// AC3: changed list with a new built-in key.
		{"light key", themesConfig(legacyActive), themesConfig([]string{"sticky_pigeon_light"}), false},
		{"dark key", themesConfig(legacyActive), themesConfig([]string{"sticky_pigeon_dark"}), false},
		{"upper case key", themesConfig(legacyActive), themesConfig([]string{"STICKY_PIGEON_LIGHT"}), false},
		{"mixed case key", nil, themesConfig([]string{"Sticky_Pigeon_Dark"}), false},
		{"key padded with tabs and newlines", themesConfig(legacyActive), themesConfig([]string{"\t sticky_pigeon_light \n"}), false},
		{"key with trailing space", nil, themesConfig([]string{"sticky_pigeon_light "}), false},
		{"key between empty comma entries", themesConfig(legacyActive), themesConfig([]string{",,sticky_pigeon_dark,,"}), false},
		{"legacy and new key in one entry", themesConfig(legacyActive), themesConfig([]string{"denim,sticky_pigeon_light"}), false},
		{"new key after unknown entries", nil, themesConfig([]string{"foo", "bar", "sticky_pigeon_dark"}), false},
		{"long unknown list plus one valid key", themesConfig(legacyActive), themesConfig(longUnknownPlusValid), false},
		{"nil active, new key", nil, themesConfig([]string{"sticky_pigeon_light"}), false},

		// AC4: changed list whose keys normalise to the previous keys.
		{"case change of legacy key", themesConfig([]string{"denim"}), themesConfig([]string{"DENIM"}), false},
		{"console trimmed legacy list", themesConfig([]string{" Denim ", "", "Onyx"}), themesConfig([]string{"denim", "onyx"}), false},
		{"legacy list re-split from comma entry", themesConfig([]string{"denim, onyx"}), themesConfig([]string{"denim", "onyx"}), false},
		{"legacy list joined into comma entry", themesConfig([]string{"denim", "onyx"}), themesConfig([]string{" denim ,onyx"}), false},

		// AC5: changed list with no new built-in key.
		{"nil active, legacy list", nil, themesConfig([]string{"denim"}), true},
		{"nil active, all legacy keys", nil, themesConfig([]string{"denim", "sapphire", "quartz", "indigo", "onyx"}), true},
		{"legacy key removed from legacy list", themesConfig(legacyActive), themesConfig([]string{"denim"}), true},
		{"legacy key added to legacy list", themesConfig(legacyActive), themesConfig([]string{"denim", "onyx", "quartz"}), true},
		{"unknown names only", themesConfig(legacyActive), themesConfig([]string{"foo", "bar"}), true},
		{"long unknown list", themesConfig(legacyActive), themesConfig(longUnknown), true},
		{"display name instead of key", themesConfig(legacyActive), themesConfig([]string{"Sticky Pigeon Light"}), true},
		{"display name dark instead of key", nil, themesConfig([]string{"Sticky Pigeon Dark"}), true},
		{"hyphenated key", nil, themesConfig([]string{"sticky-pigeon-light"}), true},
		{"key prefix only", nil, themesConfig([]string{"sticky_pigeon"}), true},
		{"key with suffix", nil, themesConfig([]string{"sticky_pigeon_lights"}), true},
		{"inner whitespace in key", nil, themesConfig([]string{"sticky_pigeon_ light"}), true},
		{"Cyrillic i lookalike", nil, themesConfig([]string{"sticky_pigeon_lіght"}), true},
		{"Cyrillic a lookalike", nil, themesConfig([]string{"sticky_pigeon_dаrk"}), true},
		{"zero width space in key", nil, themesConfig([]string{"sticky_pigeon_\u200bdark"}), true},
		{"legacy list reordered", themesConfig(legacyActive), themesConfig([]string{"onyx", "denim"}), true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			appErr := ValidateAllowedThemesChange(tc.active, tc.proposed)
			if tc.invalid {
				requireAllowedThemesRejected(t, appErr)
			} else {
				require.Nil(t, appErr)
			}
		})
	}

	t.Run("does not mutate inputs", func(t *testing.T) {
		active := []string{" Denim ", ""}
		proposed := []string{"\tSTICKY_PIGEON_DARK ", ",,"}
		require.Nil(t, ValidateAllowedThemesChange(themesConfig(active), themesConfig(proposed)))
		require.Equal(t, []string{" Denim ", ""}, active)
		require.Equal(t, []string{"\tSTICKY_PIGEON_DARK ", ",,"}, proposed)
	})
}

// AC6: the error text names the new keys and none of the removed ones.
func TestAllowedThemesErrorTranslationRebrand(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "i18n", "en.json"))
	require.NoError(t, err)

	var entries []struct {
		ID          string          `json:"id"`
		Translation json.RawMessage `json:"translation"`
	}
	require.NoError(t, json.Unmarshal(data, &entries))

	var found []string
	for _, e := range entries {
		if e.ID == "app.save_config.allowed_themes.app_error" {
			var translation string
			require.NoError(t, json.Unmarshal(e.Translation, &translation))
			found = append(found, translation)
		}
	}
	require.Len(t, found, 1)
	msg := found[0]
	require.Contains(t, msg, "sticky_pigeon_light")
	require.Contains(t, msg, "sticky_pigeon_dark")
	lower := strings.ToLower(msg)
	for _, old := range []string{"denim", "sapphire", "quartz", "indigo", "onyx"} {
		require.NotContains(t, lower, old)
	}
}
