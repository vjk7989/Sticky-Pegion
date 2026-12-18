// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package templates

import (
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ADR-055 / 3b.4.31-34: email templates stay light and use literal hex, with
// the upstream brand colours remapped to the Sticky Pigeon palette.

var (
	// Every upstream colour that ADR-055 remaps; none may survive.
	emailColourOldHex = []string{
		"#1C58D9", "#2389D7", "#1C6FBC", "#2962FF", "#1E53E6",
		"#145DBF", "#1E325C",
		"#6DA4EB",
		"#3F4350", "#3D3C40",
	}
	// rgb(28,88,217), rgba(63,67,80,a), rgba(61,60,64,a), with or without spaces.
	emailColourOldRGBRe = regexp.MustCompile(
		`(?i)rgba?\(\s*(28\s*,\s*88\s*,\s*217|63\s*,\s*67\s*,\s*80|61\s*,\s*60\s*,\s*64)\s*[,)]`)
	emailColourNewRGBARe = regexp.MustCompile(`(?i)rgba\(\s*51\s*,\s*51\s*,\s*51\s*,\s*([0-9.]+)\s*\)`)
	emailColourHexRe     = regexp.MustCompile(`(?i)#[0-9a-f]{6}\b`)

	// The new palette (ADR-055).
	emailColourBrandHex = map[string]bool{
		"#205DC2": true, "#1C52AB": true, "#5190EC": true, "#333333": true,
	}
)

func emailColourRel(t *testing.T, path string) string {
	t.Helper()
	rel, err := filepath.Rel(rebrandTemplateDir(t), path)
	require.NoError(t, err)
	return filepath.ToSlash(rel)
}

// Edge 1: no upstream hex (any case) or rgb/rgba form left in any template,
// partials included.
func TestEmailColourNoUpstreamLeft(t *testing.T) {
	files := rebrandTemplateFiles(t, ".html", ".mjml", ".css")
	var sawPartial bool
	for _, f := range files {
		rel := emailColourRel(t, f)
		if strings.HasPrefix(rel, "partials/") {
			sawPartial = true
		}
		src := strings.ToUpper(rebrandRead(t, f))
		for _, old := range emailColourOldHex {
			assert.NotContains(t, src, old, "%s still has upstream colour %s", rel, old)
		}
		assert.Empty(t, emailColourOldRGBRe.FindAllString(src, -1), "%s still has upstream rgb/rgba", rel)
	}
	assert.True(t, sawPartial, "the walk must reach partials/")
}

// Edge 1b: the matchers catch every spelling they are meant to catch, and do
// not flag the new values.
func TestEmailColourMatchers(t *testing.T) {
	for _, s := range []string{
		"rgb(28, 88, 217)", "rgb(28,88,217)", "RGB( 28 ,88, 217 )",
		"rgba(63,67,80,0.1)", "rgba(63, 67, 80, 0.56)",
		"rgba(61,60,64,0.7)", "rgba( 61 , 60 , 64 , .08 )",
	} {
		assert.Regexp(t, emailColourOldRGBRe, s)
	}
	for _, s := range []string{
		"rgb(32, 93, 194)", "rgba(51,51,51,0.7)", "rgba(51, 51, 51, 0.08)",
		"rgba(0, 0, 0, 0.12)", "rgba(163, 67, 80, 0.1)", "rgb(28, 88, 2170)",
	} {
		assert.NotRegexp(t, emailColourOldRGBRe, s)
	}
	assert.NotContains(t, strings.ToUpper("color: #1c58d9;"), "#205DC2")
	assert.Contains(t, strings.ToUpper("color: #1c58d9;"), "#1C58D9", "lowercase hex is caught via upper-casing")
}

// Edge 2: the mapping landed on representative selectors.
func TestEmailColourMappingPreserved(t *testing.T) {
	const (
		inviteButton     = "text-decoration: none; background-color: #205DC2; font-weight: 600;"
		inviteOutlineBtn = "box-sizing: border-box; color: #205DC2; padding: 12px 20px;"
		styleLink        = ".emailBody a{\n  text-decoration: none !important;\n  color: #205DC2;"
		styleButton      = ".button a {\n  background-color: #205DC2 !important;"
		styleFooterLink  = ".footerInfo a {\n  color: #205DC2 !important;"
		resetText        = "font-size: 16px; line-height: 24px; color: #333333;"
		cloudWelcomeLink = `style="text-decoration: none; color: #5190EC;"`
		unsupportedAlpha = "color: rgba(51,51,51,0.7);"
	)
	for _, tc := range []struct {
		file, want string
		min        int
	}{
		{"invite_body.html", inviteButton, 1},
		{"invite_body.html", inviteOutlineBtn, 1},
		{"partials/style.css", styleLink, 1},
		{"partials/style.css", styleButton, 1},
		{"partials/style.css", styleFooterLink, 1},
		{"reset_body.html", resetText, 1},
		{"cloud_welcome_email.html", cloudWelcomeLink, 3},
		{"unsupported_browser.html", unsupportedAlpha, 1},
	} {
		t.Run(tc.file+"/"+tc.want, func(t *testing.T) {
			src := rebrandRead(t, filepath.Join(rebrandTemplateDir(t), filepath.FromSlash(tc.file)))
			assert.GreaterOrEqual(t, strings.Count(src, tc.want), tc.min)
		})
	}
	// #1C52AB (the old #145DBF / #1E325C) is used somewhere.
	var dark int
	for _, f := range rebrandTemplateFiles(t, ".html", ".mjml", ".css") {
		dark += strings.Count(strings.ToUpper(rebrandRead(t, f)), "#1C52AB")
	}
	assert.Positive(t, dark, "#1C52AB must be present after remapping #145DBF/#1E325C")
}

// Edge 3: every brand hex in a .mjml source also appears in its built .html twin.
func TestEmailColourSourceBuiltParity(t *testing.T) {
	dir := rebrandTemplateDir(t)
	for _, base := range []string{"invite_body", "license_notification", "ip_filters_changed"} {
		t.Run(base, func(t *testing.T) {
			mjml := strings.ToUpper(rebrandRead(t, filepath.Join(dir, base+".mjml")))
			html := strings.ToUpper(rebrandRead(t, filepath.Join(dir, base+".html")))
			var brand int
			for _, hex := range emailColourHexRe.FindAllString(mjml, -1) {
				if !emailColourBrandHex[hex] {
					continue
				}
				brand++
				assert.Contains(t, html, hex, "%s.mjml uses %s but %s.html does not", base, hex, base)
			}
			assert.Positive(t, brand, "%s.mjml should carry at least one brand hex", base)
		})
	}
}

// Edge 4: rgba(51,51,51,a) keeps the alpha values of the old 63,67,80 / 61,60,64 forms.
func TestEmailColourAlphaPreserved(t *testing.T) {
	// From the upstream rgba(63,67,80,a) and rgba(61,60,64,a) occurrences.
	expected := []string{"0.08", "0.1", "0.16", "0.2", "0.56", "0.64", "0.7", "0.72"}
	expectedCount := map[string]int{
		"0.08": 20, "0.1": 2, "0.16": 3, "0.2": 10, "0.56": 27, "0.64": 27, "0.7": 1, "0.72": 1,
	}
	got := map[string]int{}
	for _, f := range rebrandTemplateFiles(t, ".html", ".mjml", ".css") {
		for _, m := range emailColourNewRGBARe.FindAllStringSubmatch(rebrandRead(t, f), -1) {
			got[m[1]]++
		}
	}
	keys := make([]string, 0, len(got))
	for k := range got {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	assert.ElementsMatch(t, expected, keys, "alpha set changed")
	assert.Equal(t, expectedCount, got, "alpha occurrence counts changed")
}

// Edge 5: only colour values changed; template actions are intact.
func TestEmailColourPlaceholdersIntact(t *testing.T) {
	// `{{` counts per file, taken from HEAD before the recolour.
	expected := map[string]int{
		"cloud_welcome_email.html":                           32,
		"deactivate_body.html":                               8,
		"email_change_body.html":                             8,
		"email_change_verify_body.html":                      13,
		"email_footer.html":                                  4,
		"email_info.html":                                    9,
		"globalrelay_compliance_export.html":                 14,
		"globalrelay_compliance_export_message.html":         18,
		"globalrelay_compliance_export_participant_row.html": 10,
		"invite_body.html":                                   37,
		"invite_body.mjml":                                   9,
		"ip_filters_changed.html":                            21,
		"ip_filters_changed.mjml":                            13,
		"license_notification.html":                          13,
		"license_notification.mjml":                          11,
		"messages_notification.html":                         83,
		"messages_notification.mjml":                         6,
		"mfa_change_body.html":                               8,
		"partials/email_footer.mjml":                         2,
		"partials/header.mjml":                               4,
		"partials/header_verify.mjml":                        9,
		"partials/logo.mjml":                                 1,
		"partials/message_attachment.css":                    0,
		"partials/message_attachment.html":                   49,
		"partials/message_attachment_styles.mjml":            0,
		"partials/message_avatar_col.mjml":                   1,
		"partials/message_button.mjml":                       4,
		"partials/questions_footer.mjml":                     6,
		"partials/sender_info_col.mjml":                      14,
		"partials/style.css":                                 0,
		"partials/style.mjml":                                0,
		"partials/verify.mjml":                               3,
		"password_change_body.html":                          8,
		"reset_body.html":                                    17,
		"reset_body.mjml":                                    2,
		"signin_change_body.html":                            8,
		"unsupported_browser.html":                           42,
		"unsupported_desktop_app.html":                       27,
		"verify_body.html":                                   23,
		"verify_body.mjml":                                   0,
		"warn_metric_ack.html":                               26,
		"welcome_body.html":                                  24,
		"welcome_body.mjml":                                  7,
	}
	got := map[string]int{}
	for _, f := range rebrandTemplateFiles(t, ".html", ".mjml", ".css") {
		src := rebrandRead(t, f)
		got[emailColourRel(t, f)] = strings.Count(src, "{{")
		assert.Equal(t, strings.Count(src, "{{"), strings.Count(src, "}}"),
			"%s has unbalanced template braces", emailColourRel(t, f))
	}
	assert.Equal(t, expected, got)

	// The recoloured templates still parse.
	_, err := New(rebrandTemplateDir(t))
	require.NoError(t, err)
}

// Edge 6: the walk covers only server/templates; user-theme JSON in the import
// tests (import_*_test.go) is out of scope and is never visited.
func TestEmailColourScopeExcludesImportFixtures(t *testing.T) {
	dir := rebrandTemplateDir(t)
	assert.Equal(t, "templates", filepath.Base(dir))
	for _, f := range rebrandTemplateFiles(t, ".html", ".mjml", ".css") {
		rel, err := filepath.Rel(dir, f)
		require.NoError(t, err)
		assert.False(t, strings.HasPrefix(rel, ".."), "%s is outside server/templates", f)
		assert.NotEqual(t, ".go", filepath.Ext(f))
		assert.False(t, strings.HasPrefix(filepath.Base(f), "import_"), "%s is an import fixture", f)
	}
}
