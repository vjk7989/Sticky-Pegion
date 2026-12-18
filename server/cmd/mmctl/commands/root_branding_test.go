// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package commands

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	brandedRootShort = "Remote client for Sticky Pigeon, the open source, self-hosted team messaging server"
	brandedRootLong  = "Sticky Pigeon offers workplace messaging across web, PC and phones with archiving, search and integration with your existing systems."
)

func TestRootCmdBranding(t *testing.T) {
	t.Run("use stays mmctl", func(t *testing.T) {
		assert.Equal(t, "mmctl", RootCmd.Use)
		assert.Equal(t, "mmctl", RootCmd.Name())
	})

	t.Run("short", func(t *testing.T) {
		assert.Equal(t, brandedRootShort, RootCmd.Short)
		assert.NotContains(t, RootCmd.Short, "Slack")
		assert.NotContains(t, RootCmd.Short, "Mattermost")
	})

	t.Run("long", func(t *testing.T) {
		assert.Equal(t, brandedRootLong, RootCmd.Long)
		assert.NotContains(t, RootCmd.Long, "Mattermost")
		assert.NotContains(t, RootCmd.Long, "docs.mattermost.com")
		assert.NotContains(t, RootCmd.Long, "Slack")
		assert.Equal(t, strings.TrimSpace(RootCmd.Long), RootCmd.Long, "no stray leading/trailing whitespace")
	})
}

func readMmctlDocs(t *testing.T) map[string]string {
	t.Helper()
	paths, err := filepath.Glob(filepath.Join(commandsPackageDir(t), "..", "docs", "*.rst"))
	require.NoError(t, err)
	require.NotEmpty(t, paths, "no .rst files found under server/cmd/mmctl/docs")

	docs := make(map[string]string, len(paths))
	for _, p := range paths {
		b, err := os.ReadFile(p)
		require.NoError(t, err)
		// Normalise CRLF from a Windows checkout so the checks are line-ending agnostic.
		docs[filepath.Base(p)] = strings.ReplaceAll(string(b), "\r\n", "\n")
	}
	return docs
}

func TestMmctlDocsBranding(t *testing.T) {
	docs := readMmctlDocs(t)

	t.Run("mmctl.rst header and synopsis match RootCmd", func(t *testing.T) {
		root, ok := docs["mmctl.rst"]
		require.True(t, ok, "mmctl.rst missing")
		assert.Contains(t, root, "\nmmctl\n-----\n\n"+RootCmd.Short+"\n\nSynopsis\n")
		assert.Contains(t, root, "\n\n"+RootCmd.Long+"\n\nOptions\n")
		assert.Equal(t, brandedRootShort, RootCmd.Short)
		assert.Equal(t, brandedRootLong, RootCmd.Long)
	})

	t.Run("no Slack alternative tagline or old root description in any doc", func(t *testing.T) {
		for name, content := range docs {
			assert.NotContains(t, content, "Slack-"+"alternative", name) // split so the literal never matches a repo grep
			assert.NotContains(t, content, "Documentation available at https://docs.mattermost.com", name)
			assert.NotContains(t, content, "Mattermost offers workplace messaging", name)
		}
	})

	t.Run("every SEE ALSO link to the root uses the new Short", func(t *testing.T) {
		prefix := "* `mmctl <mmctl.rst>`_ \t - "
		seen, topLevel := 0, 0
		for name, content := range docs {
			// Direct children of the root (mmctl_<cmd>.rst) link back to it.
			if strings.Count(name, "_") == 1 {
				topLevel++
			}
			for line := range strings.SplitSeq(content, "\n") {
				if !strings.HasPrefix(line, "* `mmctl <mmctl.rst>`_") {
					continue
				}
				seen++
				assert.Equal(t, prefix+brandedRootShort, line, name)
			}
		}
		require.NotZero(t, topLevel)
		assert.Equal(t, topLevel, seen)
	})

	t.Run("config default uses forward slashes", func(t *testing.T) {
		const docsConfigLine = `path to the configuration file (default "$XDG_CONFIG_HOME/mmctl/config")`
		seen := 0
		for name, content := range docs {
			for line := range strings.SplitSeq(content, "\n") {
				if !strings.Contains(line, "--config string") {
					continue
				}
				seen++
				assert.NotContains(t, line, `\`, "%s: backslash in --config default (Windows-generated docs)", name)
				assert.Contains(t, line, docsConfigLine, name)
			}
		}
		// Every doc carries --config exactly once (own or inherited options).
		assert.Equal(t, len(docs), seen)
	})
}
