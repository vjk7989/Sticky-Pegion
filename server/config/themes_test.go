// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package config

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

func TestValidateAllowedThemesChange(t *testing.T) {
	active := &model.Config{ThemeSettings: model.ThemeSettings{AllowedThemes: []string{" legacy ", ""}}}
	require.Nil(t, ValidateAllowedThemesChange(active, nil))

	for _, tc := range []struct {
		name    string
		themes  []string
		invalid bool
	}{
		{"empty list", []string{}, false},
		{"only separators and whitespace", []string{"", " , \t", " "}, false},
		{"sticky_pigeon_light", []string{" Sticky_Pigeon_Light "}, false},
		{"sticky_pigeon_dark", []string{"STICKY_PIGEON_DARK"}, false},
		{"mixed recognized and unknown", []string{"unknown", "  Sticky_Pigeon_Dark "}, false},
		{"comma-separated array entry", []string{"unknown, Sticky_Pigeon_Light"}, false},
		{"new list with only removed built-in keys", []string{" Denim ", "onyx"}, true},
		{"unchanged legacy list", []string{" legacy ", ""}, false},
		{"legacy list after console formatting", []string{"legacy"}, false},
		{"changed all-unknown list", []string{"default", "", "missing"}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := &model.Config{ThemeSettings: model.ThemeSettings{AllowedThemes: tc.themes}}
			err := ValidateAllowedThemesChange(active, cfg)
			if tc.invalid {
				require.NotNil(t, err)
				require.Equal(t, "app.save_config.allowed_themes.app_error", err.Id)
				require.Equal(t, http.StatusBadRequest, err.StatusCode)
			} else {
				require.Nil(t, err)
			}
		})
	}

	t.Run("resubmitted legacy built-in list", func(t *testing.T) {
		legacy := &model.Config{ThemeSettings: model.ThemeSettings{AllowedThemes: []string{" Denim ", ""}}}
		cfg := &model.Config{ThemeSettings: model.ThemeSettings{AllowedThemes: []string{"denim"}}}
		require.Nil(t, ValidateAllowedThemesChange(legacy, cfg))
	})
}
