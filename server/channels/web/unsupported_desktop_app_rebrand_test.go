// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package web

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

// An old desktop app: GetDesktopAppVersion reads the "Mattermost/<ver>" token.
const rebrandOldDesktopUA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.5481.177 Electron/23.1.2 Safari/537.36 Mattermost/5.3.1"

var rebrandDesktopFooterRe = regexp.MustCompile(`<span>© (\d+) Sticky Pigeon</span>`)

// ADR-049 / 3b.1.2a: CopyrightYear prop is the current year as an int.
func TestRebrandUnsupportedDesktopAppCopyrightYearProp(t *testing.T) {
	th := Setup(t)

	before := time.Now().Year()
	data := renderUnsupportedDesktopApp(th.Context, th.App.Config(), "5.3.1", "/")
	after := time.Now().Year()

	year, ok := data.Props["CopyrightYear"].(int)
	require.True(t, ok, "CopyrightYear should be an int, got %T", data.Props["CopyrightYear"])
	assert.True(t, year == before || year == after, "CopyrightYear %d should be the current year", year)
	assert.Len(t, strconv.Itoa(year), 4, "year should render as 4 digits")
}

// ADR-049 / 3b.1.2a: the page served to an outdated desktop app carries the
// "© <year> Sticky Pigeon" footer and no upstream legal line or address.
func TestRebrandUnsupportedDesktopAppFooterServed(t *testing.T) {
	th := Setup(t).InitPlugins()

	th.App.UpdateConfig(func(cfg *model.Config) {
		*cfg.ServiceSettings.MinimumDesktopAppVersion = "99.0.0"
	})
	t.Cleanup(func() {
		th.App.UpdateConfig(func(cfg *model.Config) {
			*cfg.ServiceSettings.MinimumDesktopAppVersion = ""
		})
	})

	req, err := http.NewRequest(http.MethodGet, "/", nil)
	require.NoError(t, err)
	req.Header.Set("User-Agent", rebrandOldDesktopUA)

	before := time.Now().Year()
	res := httptest.NewRecorder()
	th.Web.MainRouter.ServeHTTP(res, req)
	after := time.Now().Year()

	require.Equal(t, http.StatusOK, res.Code)
	body := res.Body.String()

	m := rebrandDesktopFooterRe.FindAllStringSubmatch(body, -1)
	require.Len(t, m, 1, "exactly one footer copyright line expected")
	assert.Len(t, m[0][1], 4, "year should render as 4 digits")
	assert.True(t, m[0][1] == strconv.Itoa(before) || m[0][1] == strconv.Itoa(after),
		"footer year %s should be the current year", m[0][1])
	assert.Contains(t, body, fmt.Sprintf("© %s Sticky Pigeon", m[0][1]))

	for _, banned := range []string{"Mattermost Inc", "Mattermost, Inc", "Palo Alto", "Geng Road", "2015 -", "2015-"} {
		assert.NotContains(t, body, banned)
	}
}

// Edge: a current desktop app (version >= minimum) does not get the page.
func TestRebrandUnsupportedDesktopAppNotServedWhenCompatible(t *testing.T) {
	th := Setup(t).InitPlugins()

	th.App.UpdateConfig(func(cfg *model.Config) {
		*cfg.ServiceSettings.MinimumDesktopAppVersion = "5.3.1"
	})
	t.Cleanup(func() {
		th.App.UpdateConfig(func(cfg *model.Config) {
			*cfg.ServiceSettings.MinimumDesktopAppVersion = ""
		})
	})

	writeFakeRootHTML(t, "<html><head>"+defaultTitleTag()+"</head></html>")

	req, err := http.NewRequest(http.MethodGet, "/", nil)
	require.NoError(t, err)
	req.Header.Set("User-Agent", rebrandOldDesktopUA)
	res := httptest.NewRecorder()
	th.Web.MainRouter.ServeHTTP(res, req)

	require.Equal(t, http.StatusOK, res.Code)
	assert.NotRegexp(t, rebrandDesktopFooterRe, res.Body.String())
}
