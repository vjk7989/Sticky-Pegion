// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package report

import (
	"bytes"
	"math"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/shared/i18n"
)

// pigeonPaths are the path data of the pigeon mark in
// webapp/channels/src/components/pigeon_loader/__fixtures__/pigeon.svg.
var pigeonPaths = []string{
	"M31.5 23.5c-2.5-9.5-9-16.5-17-20-.7 3-.5 5.5.3 8-.8 2-.2 4.5 1 6.5-.2 2.5 1.2 5.5 3.7 7.5 3.5 2.5 9.5 1.5 12-2z",
	"M32 8.5a8.5 8.5 0 0 1 8.5 8.5c0 2.2-.6 4-1.5 5.5 2.5 7-3.5 16-14.5 16-5.5 0-10-1.8-13-4.5l-7.5.5q-1.5-3.5-1.5-7l9.5-1c3.5-3.5 7.5-5.2 11-5.7.3-1.3.5-2.5.5-3.8A8.5 8.5 0 0 1 32 8.5zM37.5 15.5a3 3 0 1 0-6 0 3 3 0 1 0 6 0zM26.8 11.2q-2.8-1.8-3.3-5 2.7 0 4.8 2-.5-2 .2-3.7 2.5 1.5 3 4.3zM39.6 14.5q4 .3 5.9 3.3-3 1.7-5.8 1.5z",
	"M23.6 18.6c4.5 3.4 10.5 4 16.2 1.3l-.7 3.1c-5.5 2.5-12 1.8-16-1.7z",
	"M29.5 24.5c-2.5-9.5-9-16.5-17-20-.7 3-.5 5.5.3 8-.8 2-.2 4.5 1 6.5-.2 2.5 1.2 5.5 3.7 7.5 3.5 2.5 9.5 1.5 12-2z",
}

var (
	fontFamilyRe = regexp.MustCompile(`font-family:\s*([^;}]+)`)
	logoRe       = regexp.MustCompile(`(?s)<svg class="logo"[^>]*>.*?</svg>`)
	productRe    = regexp.MustCompile(`<div class="product">([^<]*)</div>`)
	bannerBgRe   = regexp.MustCompile(`\.banner \{ background: (#[0-9A-Fa-f]{6});`)
	titleRe      = regexp.MustCompile(`<title>([^<]*)</title>`)
)

type brandingCase struct {
	name string
	list *model.HealthFindingList
	opts Options
}

func brandingCases() []brandingCase {
	emptyCompany := testOptions()
	emptyCompany.Company = ""

	strippedCompany := testOptions()
	strippedCompany.Company = " . . "

	return []brandingCase{
		{"every_section", &model.HealthFindingList{EvaluatedAt: evaluatedAt.UnixMilli(), Findings: everySectionFindings()}, testOptions()},
		{"no_options", &model.HealthFindingList{EvaluatedAt: evaluatedAt.UnixMilli()}, Options{T: i18n.T, Location: time.UTC, GeneratedAt: generatedAt}},
		{"not_evaluated", &model.HealthFindingList{}, testOptions()},
		{"empty_company", &model.HealthFindingList{EvaluatedAt: evaluatedAt.UnixMilli(), Findings: mutedAndResolvedFindings()}, emptyCompany},
		{"stripped_company", &model.HealthFindingList{EvaluatedAt: evaluatedAt.UnixMilli(), Findings: everySectionFindings()[3:]}, strippedCompany},
	}
}

func renderBrandingHTML(t *testing.T, list *model.HealthFindingList, opts Options) string {
	t.Helper()
	var html bytes.Buffer
	require.NoError(t, Build(list, opts).WriteHTML(&html))
	return html.String()
}

func TestBrandingProductAndLogo(t *testing.T) {
	for _, tc := range brandingCases() {
		t.Run(tc.name, func(t *testing.T) {
			html := renderBrandingHTML(t, tc.list, tc.opts)

			products := productRe.FindAllStringSubmatch(html, -1)
			require.Len(t, products, 1, "exactly one product label")
			assert.Equal(t, "Sticky Pigeon", products[0][1])

			logos := logoRe.FindAllString(html, -1)
			require.Len(t, logos, 1, "exactly one banner logo")
			logo := logos[0]
			assert.Contains(t, logo, `viewBox="0 0 48 48"`)
			for _, d := range pigeonPaths {
				assert.Contains(t, logo, `d="`+d+`"`, "pigeon path missing from logo")
			}
			assert.Contains(t, logo, `<circle cx="35.2" cy="15.6" r="1.6"/>`, "pigeon eye missing")

			assert.NotContains(t, html, "M396.9", "Mattermost logo path must be gone")
		})
	}
}

func TestBrandingFonts(t *testing.T) {
	for _, tc := range brandingCases() {
		t.Run(tc.name, func(t *testing.T) {
			html := renderBrandingHTML(t, tc.list, tc.opts)

			decls := fontFamilyRe.FindAllStringSubmatch(html, -1)
			// body, h1/h2, code, section count and the print page counter.
			require.GreaterOrEqual(t, len(decls), 5, "expected every font-family declaration to render")

			sawMono := false
			for _, decl := range decls {
				value := strings.TrimSpace(decl[1])
				first := strings.TrimSpace(strings.SplitN(value, ",", 2)[0])
				assert.Contains(t, []string{`"IBM Plex Sans"`, `"IBM Plex Mono"`}, first, "font stack %q must start with IBM Plex", value)
				if first == `"IBM Plex Mono"` {
					sawMono = true
					assert.Contains(t, value, "monospace", "mono stack must fall back to monospace")
				}
				assert.NotContains(t, value, "Open Sans")
				assert.NotContains(t, value, "Metropolis")
			}
			assert.True(t, sawMono, "code font must be IBM Plex Mono")

			lower := strings.ToLower(html)
			assert.NotContains(t, lower, "open sans")
			assert.NotContains(t, lower, "metropolis")
			assert.NotContains(t, lower, "@import")
			assert.NotContains(t, lower, "@font-face")
			assert.NotContains(t, lower, "fonts.googleapis")
			assert.NotRegexp(t, `url\(`, styleBlock(t, html), "no external resource in the stylesheet")
		})
	}
}

func TestBrandingAccentColour(t *testing.T) {
	for _, tc := range brandingCases() {
		t.Run(tc.name, func(t *testing.T) {
			html := renderBrandingHTML(t, tc.list, tc.opts)

			assert.NotContains(t, strings.ToLower(html), "#1e325c", "old navy must be gone")

			m := bannerBgRe.FindStringSubmatch(html)
			require.NotNil(t, m, "screen banner background not found")
			assert.Equal(t, "#205dc2", strings.ToLower(m[1]))
			assert.GreaterOrEqual(t, contrastWithWhite(t, m[1]), 4.5, "white text on the banner must reach 4.5:1")

			style := styleBlock(t, html)
			idx := strings.Index(style, "@media print {")
			require.GreaterOrEqual(t, idx, 0, "print block missing")
			printCSS := style[idx:]
			assert.Contains(t, printCSS, "border-bottom: 2px solid #205DC2", "print banner rule keeps the accent")
			assert.Contains(t, printCSS, ".banner .logo { fill: #205DC2; }", "print logo keeps the accent")
		})
	}
}

func TestBrandingFileNameFallback(t *testing.T) {
	const stamp = "_2026-11-18T09-50"
	for _, tc := range []struct {
		company string
		want    string
	}{
		{"", "mm_site_health_sticky-pigeon" + stamp},
		{"   ", "mm_site_health_sticky-pigeon" + stamp},
		{" . . ", "mm_site_health_sticky-pigeon" + stamp},
		{".", "mm_site_health_sticky-pigeon" + stamp},
		// One surviving character is enough to drop the fallback.
		{" .a. ", "mm_site_health_a" + stamp},
		{"-", "mm_site_health_-" + stamp},
		// Invalid characters become underscores, not nothing, so no fallback.
		{"/", "mm_site_health__" + stamp},
	} {
		t.Run(strconv.Quote(tc.company), func(t *testing.T) {
			opts := testOptions()
			opts.Company = tc.company
			list := &model.HealthFindingList{EvaluatedAt: evaluatedAt.UnixMilli()}

			r := Build(list, opts)
			assert.Equal(t, tc.want, r.FileName)
			assert.NotContains(t, r.FileName, "mattermost")

			html := renderBrandingHTML(t, list, opts)
			m := titleRe.FindStringSubmatch(html)
			require.NotNil(t, m)
			assert.Equal(t, tc.want, m[1], "HTML title carries the file name")
		})
	}
}

func styleBlock(t *testing.T, html string) string {
	t.Helper()
	start := strings.Index(html, "<style>")
	end := strings.Index(html, "</style>")
	require.True(t, start >= 0 && end > start, "style block missing")
	return html[start:end]
}

// contrastWithWhite returns the WCAG 2 contrast ratio of white on hex (#rrggbb).
func contrastWithWhite(t *testing.T, hex string) float64 {
	t.Helper()
	v, err := strconv.ParseUint(strings.TrimPrefix(hex, "#"), 16, 32)
	require.NoError(t, err)
	channel := func(c uint64) float64 {
		s := float64(c) / 255
		if s <= 0.03928 {
			return s / 12.92
		}
		return math.Pow((s+0.055)/1.055, 2.4)
	}
	l := 0.2126*channel(v>>16&0xff) + 0.7152*channel(v>>8&0xff) + 0.0722*channel(v&0xff)
	return 1.05 / (l + 0.05)
}
