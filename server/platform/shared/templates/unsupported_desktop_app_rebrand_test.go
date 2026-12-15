// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package templates

import (
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var rebrandDesktopFooterLineRe = regexp.MustCompile(`<span>© \{\{\.Props\.CopyrightYear\}\} Sticky Pigeon</span>`)

// ADR-049 / 3b.1.2a: the source footer uses the existing CopyrightYear prop and
// the legal-line exemption in templates_rebrand_test.go no longer matches it.
func TestRebrandUnsupportedDesktopAppFooterSource(t *testing.T) {
	src := rebrandRead(t, filepath.Join(rebrandTemplateDir(t), "unsupported_desktop_app.html"))

	assert.Len(t, rebrandDesktopFooterLineRe.FindAllString(src, -1), 1, "exactly one new footer line")
	assert.NotRegexp(t, rebrandProductRe, src, "no Mattermost anywhere in the page source")
	for i, line := range strings.Split(src, "\n") {
		assert.False(t, rebrandLegalLineRe.MatchString(line),
			"line %d still matches the legal-line exemption: %q", i+1, line)
	}
	for _, banned := range []string{"Palo Alto", "2015 -", "2015-", "Inc."} {
		assert.NotContains(t, src, banned)
	}
}

// Edge: the template still parses and is defined under its name.
func TestRebrandUnsupportedDesktopAppLoads(t *testing.T) {
	c, err := New(rebrandTemplateDir(t))
	require.NoError(t, err)
	assert.NotNil(t, c.templates.Lookup("unsupported_desktop_app"))
}

// ADR-049 / 3b.1.2a: rendered footer, year boundaries and missing prop.
func TestRebrandRenderUnsupportedDesktopAppFooter(t *testing.T) {
	for name, tc := range map[string]struct {
		props map[string]any
		want  string
	}{
		"current year":      {map[string]any{"CopyrightYear": 2026}, "<span>© 2026 Sticky Pigeon</span>"},
		"lowest 4-digit":    {map[string]any{"CopyrightYear": 1000}, "<span>© 1000 Sticky Pigeon</span>"},
		"highest 4-digit":   {map[string]any{"CopyrightYear": 9999}, "<span>© 9999 Sticky Pigeon</span>"},
		"missing year prop": {map[string]any{}, "Sticky Pigeon</span>"},
		"nil props":         {nil, "Sticky Pigeon</span>"},
	} {
		t.Run(name, func(t *testing.T) {
			out := rebrandRender(t, "unsupported_desktop_app", tc.props)
			assert.Contains(t, out, tc.want)
			assert.Equal(t, 1, strings.Count(out, "Sticky Pigeon</span>"), "one footer copyright line")
			assert.NotRegexp(t, rebrandProductRe, rebrandVisibleText(out))
			assert.NotContains(t, out, "Mattermost Inc")
			assert.NotContains(t, out, "Palo Alto")
			assert.NotContains(t, out, "2015 -")
		})
	}
}
