// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package templates

import (
	"html/template"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const rebrandBase = "https://stickypigeon.example"

var (
	rebrandMattermostDomainRe = regexp.MustCompile(`(?i)mattermost\.com`)
	// The only allowed product-name mention: the legal copyright line.
	rebrandLegalLineRe = regexp.MustCompile(`(?i)(©|&copy;).*Mattermost,? Inc\.`)

	rebrandCommentRe  = regexp.MustCompile(`(?s)<!--.*?-->`)
	rebrandBlockRe    = regexp.MustCompile(`(?is)<(style|script|mj-style|mj-attributes)\b[^>]*>.*?</(style|script|mj-style|mj-attributes)>`)
	rebrandActionRe   = regexp.MustCompile(`(?s)\{\{.*?\}\}`)
	rebrandTagRe      = regexp.MustCompile(`(?s)<[^>]*>`)
	rebrandProductRe  = regexp.MustCompile(`(?i)\bmattermost\b`)
	rebrandHrefRe     = regexp.MustCompile(`(?i)href\s*=\s*["']([^"']*)["']`)
	rebrandLearnMore  = regexp.MustCompile(`(?s)href="([^"]*)"[^>]*>\s*\{\{\.Props\.InviteFooterLearnMore\}\}`)
	rebrandSupportRef = regexp.MustCompile(`(?i)support@[a-z0-9.-]+`)
)

func rebrandTemplateDir(t *testing.T) string {
	t.Helper()
	// GetTemplateDirectory (fileutils.FindDir) resolves to this package's own
	// directory, since it is also named "templates"; go test runs in the package
	// dir, so server/templates is three levels up.
	dir, err := filepath.Abs(filepath.Join("..", "..", "..", "templates"))
	require.NoError(t, err)
	_, err = os.Stat(filepath.Join(dir, "invite_body.mjml"))
	require.NoError(t, err, "server/templates not found at %s", dir)
	return dir
}

// rebrandTemplateFiles returns every file under server/templates (partials included).
func rebrandTemplateFiles(t *testing.T, exts ...string) []string {
	t.Helper()
	var files []string
	err := filepath.WalkDir(rebrandTemplateDir(t), func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		if len(exts) == 0 {
			files = append(files, path)
			return nil
		}
		for _, ext := range exts {
			if strings.EqualFold(filepath.Ext(path), ext) {
				files = append(files, path)
				break
			}
		}
		return nil
	})
	require.NoError(t, err)
	require.NotEmpty(t, files)
	return files
}

func rebrandRead(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	require.NoError(t, err)
	// Normalize Windows checkouts (core.autocrlf) so line splitting is stable.
	return strings.ReplaceAll(string(b), "\r\n", "\n")
}

// rebrandVisibleText strips comments, style/script blocks, template actions,
// and tags (with their attributes) so only user-visible text remains.
func rebrandVisibleText(s string) string {
	s = rebrandCommentRe.ReplaceAllString(s, " ")
	s = rebrandBlockRe.ReplaceAllString(s, " ")
	s = rebrandActionRe.ReplaceAllString(s, " ")
	s = rebrandTagRe.ReplaceAllString(s, " ")
	return s
}

// AC1: no template (html, mjml, partials, css, js) mentions mattermost.com in any
// form (http/https/scheme-less/subdomain/mailto/text), except the legal line.
func TestRebrandTemplatesNoMattermostDomain(t *testing.T) {
	for _, path := range rebrandTemplateFiles(t) {
		for i, line := range strings.Split(rebrandRead(t, path), "\n") {
			if rebrandLegalLineRe.MatchString(line) && !rebrandMattermostDomainRe.MatchString(strings.ReplaceAll(line, "Mattermost Inc.", "")) {
				continue
			}
			assert.False(t, rebrandMattermostDomainRe.MatchString(line),
				"%s:%d references mattermost.com: %s", filepath.Base(path), i+1, strings.TrimSpace(line))
		}
	}
}

// AC1: every link pointing at the placeholder host uses the exact https base,
// docs links live under /docs/, and support mail goes to support@stickypigeon.example.
func TestRebrandTemplatesPlaceholderLinksWellFormed(t *testing.T) {
	sawPlaceholder := false
	for _, path := range rebrandTemplateFiles(t, ".html", ".mjml") {
		content := rebrandRead(t, path)
		for _, m := range rebrandHrefRe.FindAllStringSubmatch(content, -1) {
			href := m[1]
			if !strings.Contains(strings.ToLower(href), "stickypigeon") {
				continue
			}
			sawPlaceholder = true
			if strings.HasPrefix(href, "mailto:") {
				assert.Equal(t, "mailto:support@stickypigeon.example", href, "%s: bad mailto", filepath.Base(path))
				continue
			}
			assert.True(t, href == rebrandBase || strings.HasPrefix(href, rebrandBase+"/"),
				"%s: placeholder link %q must use base %s", filepath.Base(path), href, rebrandBase)
			if strings.Contains(href, "/install/") || strings.Contains(href, "requirements") {
				assert.True(t, strings.HasPrefix(href, rebrandBase+"/docs/"),
					"%s: docs link %q must live under /docs/", filepath.Base(path), href)
			}
		}
		for _, addr := range rebrandSupportRef.FindAllString(content, -1) {
			assert.Equal(t, "support@stickypigeon.example", strings.TrimSuffix(addr, "."),
				"%s: support address", filepath.Base(path))
		}
	}
	assert.True(t, sawPlaceholder, "expected at least one placeholder link in templates")
}

// AC1 (specific rewritten links in the diff).
func TestRebrandTemplatesRewrittenLinks(t *testing.T) {
	dir := rebrandTemplateDir(t)
	cases := map[string]string{
		"cloud_welcome_email.html": `href="mailto:support@stickypigeon.example"`,
		"invite_body.html":         `href="https://stickypigeon.example"`,
		"invite_body.mjml":         `href="https://stickypigeon.example"`,
		"unsupported_browser.html": `href='https://stickypigeon.example/docs/install/requirements.html#pc-web'`,
	}
	for name, want := range cases {
		t.Run(name, func(t *testing.T) {
			assert.Contains(t, rebrandRead(t, filepath.Join(dir, name)), want)
		})
	}
	// Visible mailto text is rebranded too, not only the href.
	assert.Contains(t, rebrandRead(t, filepath.Join(dir, "cloud_welcome_email.html")), ">support@stickypigeon.example.</a>")
}

// AC2: invite_body.mjml and generated invite_body.html share the footer href.
func TestRebrandInviteBodyMjmlHtmlFooterInSync(t *testing.T) {
	dir := rebrandTemplateDir(t)
	mjml := rebrandLearnMore.FindAllStringSubmatch(rebrandRead(t, filepath.Join(dir, "invite_body.mjml")), -1)
	html := rebrandLearnMore.FindAllStringSubmatch(rebrandRead(t, filepath.Join(dir, "invite_body.html")), -1)
	require.Len(t, mjml, 1, "mjml footer learn-more link")
	require.Len(t, html, 1, "html footer learn-more link")
	assert.Equal(t, mjml[0][1], html[0][1])
	assert.Equal(t, rebrandBase, html[0][1])
}

// AC3: no user-visible "Mattermost" product name in html/mjml templates except
// the legal copyright line. Class names, data-mattermost-* attributes, CSS and
// {{.Props...}} variables are not visible text.
func TestRebrandTemplatesNoVisibleProductName(t *testing.T) {
	for _, path := range rebrandTemplateFiles(t, ".html", ".mjml") {
		var kept []string
		for _, line := range strings.Split(rebrandRead(t, path), "\n") {
			if rebrandLegalLineRe.MatchString(line) {
				continue
			}
			kept = append(kept, line)
		}
		visible := rebrandVisibleText(strings.Join(kept, "\n"))
		for _, m := range rebrandProductRe.FindAllStringIndex(visible, -1) {
			lo, hi := max(0, m[0]-40), min(len(visible), m[1]+40)
			assert.Fail(t, "visible product name",
				"%s: %q", filepath.Base(path), strings.Join(strings.Fields(visible[lo:hi]), " "))
		}
	}
}

// AC3 guard: the visible-text stripper must not hide real text and must hide markup.
func TestRebrandVisibleTextStripper(t *testing.T) {
	in := `<div class='mattermost-app' data-mattermost-click='{{.Props.Mattermost}}'>Hi</div>` +
		`<style>.mattermost-app{}</style><!-- Mattermost --><script>var mattermost;</script>` +
		`<h1>Mattermost Export</h1>`
	out := rebrandVisibleText(in)
	assert.Equal(t, 1, len(rebrandProductRe.FindAllString(out, -1)), "only the <h1> text is visible: %q", out)
	assert.Empty(t, rebrandProductRe.FindAllString(rebrandVisibleText(`<p>{{.Props.MattermostName}}</p><a data-mattermost-hover="x">ok</a>`), -1))
	assert.True(t, rebrandLegalLineRe.MatchString(`<span>© {{.Props.CopyrightYear}} Mattermost Inc.</span>`))
	assert.True(t, rebrandLegalLineRe.MatchString(`&copy; 2026 Mattermost, Inc.`))
	assert.False(t, rebrandLegalLineRe.MatchString(`<span>Mattermost Inc.</span>`), "no © means not the legal line")
}

// AC4: the server loader parses every *.html template without error.
func TestRebrandTemplatesLoad(t *testing.T) {
	c, err := New(rebrandTemplateDir(t))
	require.NoError(t, err)
	require.NotNil(t, c)
	for _, name := range []string{"invite_body", "cloud_welcome_email", "unsupported_browser"} {
		assert.NotNil(t, c.templates.Lookup(name), "template %s not defined", name)
	}
}

func rebrandRender(t *testing.T, name string, props map[string]any) string {
	t.Helper()
	c, err := New(rebrandTemplateDir(t))
	require.NoError(t, err)
	out, err := c.RenderToString(name, Data{Props: props, HTML: map[string]template.HTML{}})
	require.NoError(t, err)
	return out
}

// AC4: invite_body renders with minimal props (both the illustration branch and
// the empty-posts message branch) and emits the new footer href.
func TestRebrandRenderInviteBody(t *testing.T) {
	for name, props := range map[string]map[string]any{
		"nil props":       nil,
		"minimal":         {"SiteURL": "http://localhost:8065", "InviteFooterLearnMore": "Learn more"},
		"message no post": {"Message": "hi", "Posts": []any{}, "InviteFooterLearnMore": "Learn more"},
	} {
		t.Run(name, func(t *testing.T) {
			out := rebrandRender(t, "invite_body", props)
			assert.Contains(t, out, `href="https://stickypigeon.example"`)
			assert.NotRegexp(t, rebrandMattermostDomainRe, out)
		})
	}
}

// AC4: cloud_welcome_email renders with minimal props and emits the new mailto.
func TestRebrandRenderCloudWelcomeEmail(t *testing.T) {
	for name, props := range map[string]map[string]any{
		"nil props": nil,
		"minimal":   {"WorkSpacePath": "http://localhost:8065", "GettingStartedQuestions": "Questions?"},
	} {
		t.Run(name, func(t *testing.T) {
			out := rebrandRender(t, "cloud_welcome_email", props)
			assert.Contains(t, out, `href="mailto:support@stickypigeon.example"`)
			assert.Contains(t, out, `support@stickypigeon.example.</a>`)
			assert.NotRegexp(t, rebrandMattermostDomainRe, out)
		})
	}
}

// AC4: unsupported_browser renders and emits the new docs link.
func TestRebrandRenderUnsupportedBrowser(t *testing.T) {
	out := rebrandRender(t, "unsupported_browser", map[string]any{"LearnMoreString": "Learn more"})
	assert.Contains(t, out, `https://stickypigeon.example/docs/install/requirements.html#pc-web`)
	assert.NotRegexp(t, rebrandMattermostDomainRe, out)
}
