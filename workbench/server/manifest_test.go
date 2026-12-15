package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/Masterminds/semver/v3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

func loadManifest(t *testing.T) (*model.Manifest, []byte) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "plugin.json"))
	require.NoError(t, err)
	var m model.Manifest
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	require.NoError(t, dec.Decode(&m), "plugin.json must decode strictly into model.Manifest")
	return &m, raw
}

func TestManifestValid(t *testing.T) {
	m, _ := loadManifest(t)
	require.NoError(t, m.IsValid())
	assert.Equal(t, "com.stickypigeon.workbench", m.Id)
	assert.True(t, model.IsValidPluginId(m.Id))
}

func TestManifestVersionSemver(t *testing.T) {
	m, _ := loadManifest(t)
	require.NotEmpty(t, m.Version, "IsValid skips an empty version, so require it here")
	_, err := semver.StrictNewVersion(m.Version)
	require.NoError(t, err)
}

func TestManifestMinServerVersion(t *testing.T) {
	m, _ := loadManifest(t)
	require.NotEmpty(t, m.MinServerVersion)
	minV, err := semver.StrictNewVersion(m.MinServerVersion)
	require.NoError(t, err)
	cur := semver.MustParse(model.CurrentVersion)
	assert.False(t, cur.LessThan(minV), "min_server_version %s > CurrentVersion %s", m.MinServerVersion, model.CurrentVersion)
	ok, err := m.MeetMinServerVersion(model.CurrentVersion)
	require.NoError(t, err)
	assert.True(t, ok)
}

func TestManifestExecutablesAndWebapp(t *testing.T) {
	m, _ := loadManifest(t)
	require.True(t, m.HasServer())
	assert.Equal(t, "server/dist/plugin-linux-amd64", m.GetExecutableForRuntime("linux", "amd64"))
	assert.Equal(t, "server/dist/plugin-windows-amd64.exe", m.GetExecutableForRuntime("windows", "amd64"))
	assert.Empty(t, m.Server.Executable, "no single fallback executable expected")
	assert.Empty(t, m.GetExecutableForRuntime("darwin", "arm64"), "unsupported runtime has no executable")
	// Paths must be relative, forward-slash, with no backslashes (Windows-authored manifests).
	for k, p := range m.Server.Executables {
		assert.NotContains(t, p, `\`, k)
		assert.False(t, filepath.IsAbs(p), k)
	}

	require.True(t, m.HasWebapp())
	assert.Equal(t, "webapp/dist/main.js", m.Webapp.BundlePath)
	assert.True(t, m.HasClient())
}
