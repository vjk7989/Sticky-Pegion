// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package model

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestProductRailFeatureFlagDefaults(t *testing.T) {
	t.Run("FeatureFlags.SetDefaults sets ProductRail to true", func(t *testing.T) {
		f := &FeatureFlags{}
		f.SetDefaults()
		require.True(t, f.ProductRail)
		require.Equal(t, "true", f.ToMap()["ProductRail"])
	})

	t.Run("ToMap reports false when ProductRail is false", func(t *testing.T) {
		f := &FeatureFlags{}
		f.SetDefaults()
		f.ProductRail = false
		require.Equal(t, "false", f.ToMap()["ProductRail"])
	})

	t.Run("ToMap value is exactly the lowercase string true, not 1 or True", func(t *testing.T) {
		f := &FeatureFlags{}
		f.SetDefaults()
		v, ok := f.ToMap()["ProductRail"]
		require.True(t, ok, "ProductRail key must be present in ToMap")
		require.Equal(t, "true", v)
	})

	t.Run("zero-value FeatureFlags reports ProductRail false", func(t *testing.T) {
		f := &FeatureFlags{}
		require.False(t, f.ProductRail)
		require.Equal(t, "false", f.ToMap()["ProductRail"])
	})

	t.Run("SetDefaults is idempotent for ProductRail", func(t *testing.T) {
		f := &FeatureFlags{}
		f.SetDefaults()
		f.SetDefaults()
		require.True(t, f.ProductRail)
	})
}

func TestProductRailConfigSetDefaults(t *testing.T) {
	t.Run("empty Config gets ProductRail true", func(t *testing.T) {
		c := &Config{}
		c.SetDefaults()
		require.NotNil(t, c.FeatureFlags)
		require.True(t, c.FeatureFlags.ProductRail)
		require.Equal(t, "true", c.FeatureFlags.ToMap()["ProductRail"])
	})

	t.Run("config JSON without FeatureFlags gets ProductRail true", func(t *testing.T) {
		c := ConfigFromJSON(strings.NewReader(`{}`))
		require.NotNil(t, c)
		c.SetDefaults()
		require.True(t, c.FeatureFlags.ProductRail)
	})

	t.Run("config JSON with FeatureFlags null gets ProductRail true", func(t *testing.T) {
		c := ConfigFromJSON(strings.NewReader(`{"FeatureFlags":null}`))
		require.NotNil(t, c)
		c.SetDefaults()
		require.True(t, c.FeatureFlags.ProductRail)
	})

	t.Run("explicit ProductRail false in config JSON is not overwritten by SetDefaults", func(t *testing.T) {
		c := ConfigFromJSON(strings.NewReader(`{"FeatureFlags":{"ProductRail":false}}`))
		require.NotNil(t, c)
		c.SetDefaults()
		require.False(t, c.FeatureFlags.ProductRail)
		require.Equal(t, "false", c.FeatureFlags.ToMap()["ProductRail"])
	})

	t.Run("explicit ProductRail false survives a second SetDefaults", func(t *testing.T) {
		c := ConfigFromJSON(strings.NewReader(`{"FeatureFlags":{"ProductRail":false}}`))
		c.SetDefaults()
		c.SetDefaults()
		require.False(t, c.FeatureFlags.ProductRail)
	})

	t.Run("explicit ProductRail true in config JSON stays true", func(t *testing.T) {
		c := ConfigFromJSON(strings.NewReader(`{"FeatureFlags":{"ProductRail":true}}`))
		c.SetDefaults()
		require.True(t, c.FeatureFlags.ProductRail)
	})

	// Edge: Config.SetDefaults fills FeatureFlags only when the whole object is
	// nil. A present-but-empty FeatureFlags object keeps the Go zero value.
	// This asserts current behaviour, which predates H0.2.
	t.Run("empty FeatureFlags object in config JSON leaves ProductRail false", func(t *testing.T) {
		c := ConfigFromJSON(strings.NewReader(`{"FeatureFlags":{}}`))
		c.SetDefaults()
		require.False(t, c.FeatureFlags.ProductRail)
	})

	t.Run("defaults survive a JSON round trip", func(t *testing.T) {
		c := &Config{}
		c.SetDefaults()
		data, err := json.Marshal(c)
		require.NoError(t, err)

		c2 := ConfigFromJSON(bytes.NewReader(data))
		require.NotNil(t, c2)
		c2.SetDefaults()
		require.True(t, c2.FeatureFlags.ProductRail)
	})

	t.Run("false survives a JSON round trip", func(t *testing.T) {
		c := &Config{}
		c.SetDefaults()
		c.FeatureFlags.ProductRail = false
		data, err := json.Marshal(c)
		require.NoError(t, err)

		c2 := ConfigFromJSON(bytes.NewReader(data))
		c2.SetDefaults()
		require.False(t, c2.FeatureFlags.ProductRail)
	})

	t.Run("Clone keeps ProductRail value", func(t *testing.T) {
		c := ConfigFromJSON(strings.NewReader(`{"FeatureFlags":{"ProductRail":false}}`))
		c.SetDefaults()
		require.False(t, c.Clone().FeatureFlags.ProductRail)

		d := &Config{}
		d.SetDefaults()
		require.True(t, d.Clone().FeatureFlags.ProductRail)
	})
}
