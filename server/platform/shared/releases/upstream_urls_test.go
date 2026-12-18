// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package releases

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// serverRoot is the server/ module directory, relative to this package.
const serverRoot = "../../.."

// The upstream strings are split so this file never matches its own scan.
var upstreamURLFragments = []string{
	"repos/" + "mattermost",
	"raw.githubusercontent.com/" + "mattermost",
}

func TestLatestURLPointsAtFork(t *testing.T) {
	assert.Equal(t, "https://api.github.com/repos/stickypigeon/sticky-pigeon/releases/latest", LatestURL)
}

// The loadtest slash command package needs a database for its tests, so its
// sample-file base URL is pinned here at the source level.
func TestLoadtestSampleBaseURLPointsAtFork(t *testing.T) {
	src, err := os.ReadFile(filepath.Join(serverRoot, "channels", "app", "slashcommands", "command_loadtest.go"))
	require.NoError(t, err)
	code := strings.ReplaceAll(string(src), "\r\n", "\n")

	const forkBase = `url = "https://raw.githubusercontent.com/stickypigeon/sticky-pigeon/master/server/tests/" + url`
	assert.Equal(t, 2, strings.Count(code, forkBase), "URLCommand and JSONCommand must both use the fork base")

	// Only relative paths are rewritten; absolute http(s) URLs pass through untouched.
	const guard = "if !strings.HasPrefix(url, \"http\") {\n\t\t" + forkBase
	assert.Equal(t, 2, strings.Count(code, guard), "the fork base must only apply to non-http input")

	assert.Equal(t, 1, strings.Count(code, forkBase+"\n\n\t\tif path.Ext(url) == \"\" {\n\t\t\turl += \".md\""), "URLCommand defaults to .md")
	assert.Equal(t, 1, strings.Count(code, forkBase+"\n\n\t\tif path.Ext(url) == \"\" {\n\t\t\turl += \".json\""), "JSONCommand defaults to .json")

	for _, frag := range upstreamURLFragments {
		assert.False(t, strings.Contains(code, frag), "command_loadtest.go still references %q", frag)
	}
}

func TestNoUpstreamGitHubURLsInServerGoFiles(t *testing.T) {
	scanned := 0
	err := filepath.WalkDir(serverRoot, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			switch d.Name() {
			case "testdata", "node_modules", ".git":
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(d.Name(), ".go") {
			return nil
		}
		src, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		scanned++
		for _, frag := range upstreamURLFragments {
			if strings.Contains(string(src), frag) {
				t.Errorf("%s references %q", filepath.ToSlash(p), frag)
			}
		}
		return nil
	})
	require.NoError(t, err)
	// Guards against a wrong root silently scanning nothing.
	require.Greater(t, scanned, 1000, "expected to scan the whole server module")
}
