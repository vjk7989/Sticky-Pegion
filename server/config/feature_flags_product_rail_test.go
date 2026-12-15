// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package config

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

func TestProductRailEnvironmentOverride(t *testing.T) {
	t.Run("MM_FEATUREFLAGS_PRODUCTRAIL=false overrides the true default", func(t *testing.T) {
		in := defaultConfig()
		require.True(t, in.FeatureFlags.ProductRail)

		out := applyEnvironmentMap(in, map[string]string{"MM_FEATUREFLAGS_PRODUCTRAIL": "false"})
		require.False(t, out.FeatureFlags.ProductRail)
		// The input is cloned, not mutated.
		require.True(t, in.FeatureFlags.ProductRail)
	})

	t.Run("MM_FEATUREFLAGS_PRODUCTRAIL=true keeps true", func(t *testing.T) {
		out := applyEnvironmentMap(defaultConfig(), map[string]string{"MM_FEATUREFLAGS_PRODUCTRAIL": "true"})
		require.True(t, out.FeatureFlags.ProductRail)
	})

	t.Run("no env var keeps the default", func(t *testing.T) {
		out := applyEnvironmentMap(defaultConfig(), map[string]string{})
		require.True(t, out.FeatureFlags.ProductRail)
	})

	t.Run("env false is reported as false in the client config", func(t *testing.T) {
		out := applyEnvironmentMap(defaultConfig(), map[string]string{"MM_FEATUREFLAGS_PRODUCTRAIL": "false"})
		props := GenerateClientConfig(out, "", nil)
		require.Equal(t, "false", props["FeatureFlagProductRail"])
	})
}

func TestProductRailClientConfig(t *testing.T) {
	t.Run("default config exposes FeatureFlagProductRail true", func(t *testing.T) {
		props := GenerateClientConfig(defaultConfig(), "", nil)
		require.Equal(t, "true", props["FeatureFlagProductRail"])
	})

	t.Run("explicit false exposes FeatureFlagProductRail false", func(t *testing.T) {
		cfg := modifiedDefault(func(c *model.Config) { c.FeatureFlags.ProductRail = false })
		props := GenerateClientConfig(cfg, "", nil)
		require.Equal(t, "false", props["FeatureFlagProductRail"])
	})

	t.Run("limited (pre-login) client config does not leak the flag", func(t *testing.T) {
		props := GenerateLimitedClientConfig(defaultConfig(), "", nil)
		_, ok := props["FeatureFlagProductRail"]
		require.False(t, ok)
	})
}
