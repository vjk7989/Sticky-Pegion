// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package web

import (
	"fmt"
	"html"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

// defaultTitleTag is the exact string root() looks for in root.html.
func defaultTitleTag() string {
	return fmt.Sprintf("<title>%s</title>", html.EscapeString(model.TeamSettingsDefaultSiteName))
}

// writeFakeRootHTML writes ./client/root.html (the cwd is the test resource dir) and restores
// whatever was there before.
func writeFakeRootHTML(t *testing.T, contents string) {
	t.Helper()
	require.NoError(t, os.MkdirAll("./client", 0777))
	rootPath := "./client/root.html"
	previous, readErr := os.ReadFile(rootPath)
	t.Cleanup(func() {
		if readErr == nil {
			_ = os.WriteFile(rootPath, previous, 0600)
		} else {
			_ = os.Remove(rootPath)
		}
	})
	require.NoError(t, os.WriteFile(rootPath, []byte(contents), 0600))
}

func getRoot(t *testing.T, th *TestHelper) string {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, "/", nil)
	require.NoError(t, err)
	res := httptest.NewRecorder()
	th.Web.MainRouter.ServeHTTP(res, req)
	require.Equal(t, http.StatusOK, res.Code)
	return res.Body.String()
}

func TestRebrandWebappRootHTMLTitleMatchesDefaultSiteName(t *testing.T) {
	_, thisFile, _, ok := runtime.Caller(0)
	require.True(t, ok)
	rootHTMLPath := filepath.Join(filepath.Dir(thisFile), "..", "..", "..", "webapp", "channels", "src", "root.html")

	contents, err := os.ReadFile(rootHTMLPath)
	require.NoError(t, err, "webapp root.html not found at %s", rootHTMLPath)

	assert.Equal(t, "<title>Sticky Pigeon</title>", defaultTitleTag())
	assert.Contains(t, string(contents), defaultTitleTag(),
		"server substitutes the OpenGraph title only when root.html carries exactly this tag")
	assert.Equal(t, 1, strings.Count(string(contents), "<title>"), "root.html should have a single <title>")
}

func TestRebrandRootTitleSubstitution(t *testing.T) {
	th := Setup(t).InitPlugins()

	rootHTML := func(title string) string {
		return "<html>\n<head>\n\t" + title + "\n</head>\n</html>"
	}

	t.Run("custom site name and description replace the default title", func(t *testing.T) {
		writeFakeRootHTML(t, rootHTML(defaultTitleTag()))
		th.App.UpdateConfig(func(cfg *model.Config) {
			*cfg.TeamSettings.SiteName = "Acme & <Co>"
			*cfg.TeamSettings.CustomDescriptionText = `Chat "here"`
		})
		t.Cleanup(func() {
			th.App.UpdateConfig(func(cfg *model.Config) {
				*cfg.TeamSettings.SiteName = model.TeamSettingsDefaultSiteName
				*cfg.TeamSettings.CustomDescriptionText = ""
			})
		})

		body := getRoot(t, th)
		assert.NotContains(t, body, defaultTitleTag())
		assert.Contains(t, body, "<title>Acme &amp; &lt;Co&gt;</title>")
		assert.Contains(t, body, `<meta property="og:description" content="Chat &#34;here&#34;" />`)
	})

	t.Run("description alone is injected after the default title", func(t *testing.T) {
		writeFakeRootHTML(t, rootHTML(defaultTitleTag()))
		th.App.UpdateConfig(func(cfg *model.Config) {
			*cfg.TeamSettings.SiteName = ""
			*cfg.TeamSettings.CustomDescriptionText = "Team chat"
		})
		t.Cleanup(func() {
			th.App.UpdateConfig(func(cfg *model.Config) {
				*cfg.TeamSettings.SiteName = model.TeamSettingsDefaultSiteName
				*cfg.TeamSettings.CustomDescriptionText = ""
			})
		})

		body := getRoot(t, th)
		assert.Contains(t, body, defaultTitleTag()+`<meta property="og:description" content="Team chat" />`)
	})

	t.Run("default site name and no description leave root.html unchanged", func(t *testing.T) {
		fake := rootHTML(defaultTitleTag())
		writeFakeRootHTML(t, fake)
		th.App.UpdateConfig(func(cfg *model.Config) {
			*cfg.TeamSettings.SiteName = model.TeamSettingsDefaultSiteName
			*cfg.TeamSettings.CustomDescriptionText = ""
		})

		assert.Equal(t, fake, getRoot(t, th))
	})

	t.Run("a stale build titled Mattermost is not rewritten", func(t *testing.T) {
		fake := rootHTML("<title>Mattermost</title>")
		writeFakeRootHTML(t, fake)
		th.App.UpdateConfig(func(cfg *model.Config) {
			*cfg.TeamSettings.SiteName = "Acme"
		})
		t.Cleanup(func() {
			th.App.UpdateConfig(func(cfg *model.Config) {
				*cfg.TeamSettings.SiteName = model.TeamSettingsDefaultSiteName
			})
		})

		assert.Equal(t, fake, getRoot(t, th))
	})
}
