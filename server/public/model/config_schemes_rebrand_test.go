// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package model

import (
	"encoding/json"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ADR-011/012: the desktop/mobile auth scheme is stickypigeonauth://, listed first, with the legacy
// mmauth:// and mmauthbeta:// schemes kept so existing app builds still complete SSO.
func TestSchemesRebrandDefaultAppCustomURLSchemes(t *testing.T) {
	expected := []string{"stickypigeonauth://", "mmauth://", "mmauthbeta://"}

	t.Run("exact list and order", func(t *testing.T) {
		require.Equal(t, expected, GetDefaultAppCustomURLSchemes())
	})

	t.Run("new scheme is first", func(t *testing.T) {
		assert.Equal(t, "stickypigeonauth://", GetDefaultAppCustomURLSchemes()[0])
	})

	t.Run("legacy schemes are kept", func(t *testing.T) {
		schemes := GetDefaultAppCustomURLSchemes()
		assert.Contains(t, schemes, "mmauth://")
		assert.Contains(t, schemes, "mmauthbeta://")
	})

	t.Run("no duplicates", func(t *testing.T) {
		seen := map[string]bool{}
		for _, s := range GetDefaultAppCustomURLSchemes() {
			assert.False(t, seen[s], "duplicate scheme %q", s)
			seen[s] = true
		}
	})

	t.Run("returns a fresh slice each call", func(t *testing.T) {
		first := GetDefaultAppCustomURLSchemes()
		first[0] = "tampered://"
		assert.Equal(t, expected, GetDefaultAppCustomURLSchemes())
	})

	t.Run("each default entry is a lowercase scheme URL of the form x://", func(t *testing.T) {
		for _, s := range GetDefaultAppCustomURLSchemes() {
			require.True(t, strings.HasSuffix(s, "://"), "%q must end with ://", s)
			name := strings.TrimSuffix(s, "://")
			require.NotEmpty(t, name, "%q has an empty scheme", s)
			assert.Equal(t, strings.ToLower(s), s, "%q must be lowercase", s)
			assert.NotContains(t, name, "/", "%q", s)

			u, err := url.Parse(s + "callback?token=abc")
			require.NoError(t, err, "%q", s)
			assert.Equal(t, name, u.Scheme, "%q", s)
		}
	})

	t.Run("no default entry is an http(s) or mattermost deep-link scheme", func(t *testing.T) {
		for _, s := range GetDefaultAppCustomURLSchemes() {
			assert.NotEqual(t, "http://", s)
			assert.NotEqual(t, "https://", s)
			assert.NotEqual(t, "mattermost://", s)
			assert.NotEqual(t, "stickypigeon://", s, "the deep-link scheme is not an auth scheme")
		}
	})
}

func TestSchemesRebrandSetDefaults(t *testing.T) {
	t.Run("empty config gets the default list", func(t *testing.T) {
		c := &Config{}
		c.SetDefaults()
		assert.Equal(t, GetDefaultAppCustomURLSchemes(), c.NativeAppSettings.AppCustomURLSchemes)
	})

	t.Run("empty NativeAppSettings gets the default list", func(t *testing.T) {
		s := &NativeAppSettings{}
		s.SetDefaults()
		assert.Equal(t, []string{"stickypigeonauth://", "mmauth://", "mmauthbeta://"}, s.AppCustomURLSchemes)
	})

	t.Run("an admin's explicit list is kept", func(t *testing.T) {
		s := &NativeAppSettings{AppCustomURLSchemes: []string{"customauth://"}}
		s.SetDefaults()
		assert.Equal(t, []string{"customauth://"}, s.AppCustomURLSchemes)
	})

	t.Run("an admin's legacy-only list is not upgraded", func(t *testing.T) {
		s := &NativeAppSettings{AppCustomURLSchemes: []string{"mmauth://", "mmauthbeta://"}}
		s.SetDefaults()
		assert.Equal(t, []string{"mmauth://", "mmauthbeta://"}, s.AppCustomURLSchemes)
	})

	t.Run("an explicit empty list stays empty (only nil is defaulted)", func(t *testing.T) {
		s := &NativeAppSettings{AppCustomURLSchemes: []string{}}
		s.SetDefaults()
		assert.NotNil(t, s.AppCustomURLSchemes)
		assert.Empty(t, s.AppCustomURLSchemes)
	})

	t.Run("SetDefaults is idempotent", func(t *testing.T) {
		c := &Config{}
		c.SetDefaults()
		c.SetDefaults()
		assert.Equal(t, GetDefaultAppCustomURLSchemes(), c.NativeAppSettings.AppCustomURLSchemes)
	})

	t.Run("two configs do not share the default slice", func(t *testing.T) {
		c1 := &Config{}
		c1.SetDefaults()
		c2 := &Config{}
		c2.SetDefaults()
		c1.NativeAppSettings.AppCustomURLSchemes[0] = "tampered://"
		assert.Equal(t, "stickypigeonauth://", c2.NativeAppSettings.AppCustomURLSchemes[0])
	})

	t.Run("JSON: missing or null field gets defaults, empty array and custom list are kept", func(t *testing.T) {
		cases := []struct {
			name     string
			body     string
			expected []string
		}{
			{"missing", `{"NativeAppSettings":{}}`, GetDefaultAppCustomURLSchemes()},
			{"null", `{"NativeAppSettings":{"AppCustomURLSchemes":null}}`, GetDefaultAppCustomURLSchemes()},
			{"empty array", `{"NativeAppSettings":{"AppCustomURLSchemes":[]}}`, []string{}},
			{"custom", `{"NativeAppSettings":{"AppCustomURLSchemes":["a://","mmauth://"]}}`, []string{"a://", "mmauth://"}},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				c := &Config{}
				require.NoError(t, json.Unmarshal([]byte(tc.body), c))
				c.SetDefaults()
				assert.Equal(t, tc.expected, c.NativeAppSettings.AppCustomURLSchemes)
			})
		}
	})
}

func TestSchemesRebrandIsValid(t *testing.T) {
	t.Run("default config with the default scheme list is valid", func(t *testing.T) {
		c := &Config{}
		c.SetDefaults()
		require.Equal(t, GetDefaultAppCustomURLSchemes(), c.NativeAppSettings.AppCustomURLSchemes)
		assert.Nil(t, c.IsValid())
	})

	t.Run("an explicit empty list is valid", func(t *testing.T) {
		c := &Config{}
		c.SetDefaults()
		c.NativeAppSettings.AppCustomURLSchemes = []string{}
		assert.Nil(t, c.IsValid())
	})

	t.Run("a legacy-only list is valid", func(t *testing.T) {
		c := &Config{}
		c.SetDefaults()
		c.NativeAppSettings.AppCustomURLSchemes = []string{"mmauth://", "mmauthbeta://"}
		assert.Nil(t, c.IsValid())
	})
}
