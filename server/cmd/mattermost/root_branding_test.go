// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package main

// These tests live in package main, not in package commands, because the
// commands package TestMain starts a database-backed test helper.

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/stickypigeon/sticky-pigeon/server/cmd/mattermost/commands"
)

func TestMattermostRootCmdBranding(t *testing.T) {
	t.Run("use is unchanged", func(t *testing.T) {
		assert.Equal(t, "mattermost", commands.RootCmd.Use)
	})

	t.Run("short", func(t *testing.T) {
		assert.Equal(t, "Open source, self-hosted team messaging", commands.RootCmd.Short)
		assert.NotContains(t, commands.RootCmd.Short, "Slack")
		assert.NotContains(t, commands.RootCmd.Short, "Mattermost")
	})

	t.Run("long", func(t *testing.T) {
		assert.Equal(t,
			"Sticky Pigeon offers workplace messaging across web, PC and phones with archiving, search and integration with your existing systems.",
			commands.RootCmd.Long)
		assert.NotContains(t, commands.RootCmd.Long, "Mattermost")
		assert.NotContains(t, commands.RootCmd.Long, "docs.mattermost.com")
	})
}

// checkForRootUser only logs when euid is 0, which cannot happen on Windows or
// in a normal CI run, so the warning text is checked in the source.
func TestMattermostRootUserWarningBranding(t *testing.T) {
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, filepath.Join("commands", "root.go"), nil, 0)
	require.NoError(t, err)

	var fn *ast.FuncDecl
	for _, d := range f.Decls {
		if fd, ok := d.(*ast.FuncDecl); ok && fd.Name.Name == "checkForRootUser" {
			fn = fd
		}
	}
	require.NotNil(t, fn, "checkForRootUser not found in commands/root.go")

	var lits []string
	ast.Inspect(fn, func(n ast.Node) bool {
		if bl, ok := n.(*ast.BasicLit); ok && bl.Kind == token.STRING {
			s, err := strconv.Unquote(bl.Value)
			require.NoError(t, err)
			lits = append(lits, s)
		}
		return true
	})

	require.Equal(t, []string{"Running Sticky Pigeon as root is not recommended. Please use a non-root user."}, lits)
}

// No text file under server/ carries the old "Slack alternative" tagline.
// Walks the tree instead of using git, so it works without a .git directory.
func TestNoSlackAlternativeTaglineInServer(t *testing.T) {
	// server/ module directory, relative to this package.
	const serverRoot = "../.."
	// Split so this file's own source never matches.
	needle := "Slack-" + "alternative"
	textExts := map[string]bool{
		".go": true, ".md": true, ".rst": true, ".json": true, ".yml": true, ".yaml": true,
		".txt": true, ".html": true, ".tmpl": true, ".sh": true,
	}
	clientDir := filepath.Join(serverRoot, "client") // gitignored webapp dist symlink/dir

	scanned := 0
	err := filepath.WalkDir(serverRoot, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if p == clientDir {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			switch d.Name() {
			case ".git", "node_modules", "testdata":
				return filepath.SkipDir
			}
			return nil
		}
		if !textExts[filepath.Ext(d.Name())] {
			return nil
		}
		src, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		scanned++
		if strings.Contains(string(src), needle) {
			t.Errorf("%s contains %q", filepath.ToSlash(p), needle)
		}
		return nil
	})
	require.NoError(t, err)
	// Guards against a wrong root silently scanning nothing.
	require.GreaterOrEqual(t, scanned, 1000, "expected to scan the whole server module")
}
