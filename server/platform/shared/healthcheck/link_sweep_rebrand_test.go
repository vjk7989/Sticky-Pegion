// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package healthcheck

import (
	"go/parser"
	"go/scanner"
	"go/token"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

// This file guards the server Go link sweep (branding/rebrand_links.py go mode). It lives in this
// package only because the package has no DB TestMain; it scans the whole server/ tree.

// linkSweepMatch mirrors COMBINED in branding/rebrand_links.py: a mattermost.com e-mail address or
// an http(s) URL.
var linkSweepMatch = regexp.MustCompile(
	`([A-Za-z0-9._%+-]+)@mattermost\.com(?:[^A-Za-z0-9_.-]|\.[^A-Za-z0-9_-]|\.?$)` +
		`|https?://([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)(:\d+)?((?:[/?#][^\s'"` + "`" + `<>\\)}]*)?)`)

// linkSweepSubs mirrors SUBS in branding/rebrand_links.py.
var linkSweepSubs = map[string]bool{
	"docs": true, "support": true, "developers": true, "api": true, "forum": true, "community": true,
	"community-daily": true, "academy": true, "forms": true, "customers": true, "integrations": true,
	"handbook": true,
}

// linkSweepClassify mirrors classify() in branding/rebrand_links.py. It returns "" for hosts that
// are not Mattermost's, "skip:<label>" for hosts the script deliberately leaves alone, "map" for
// hosts the script rewrites and "unlisted" for Mattermost hosts it neither rewrites nor skips.
func linkSweepClassify(host string) string {
	h := strings.ToLower(host)
	switch {
	case strings.HasSuffix(h, "mattermost.cloud"):
		return "skip:mattermost.cloud"
	case strings.HasSuffix(h, "mymattermost.com"):
		return "skip:mymattermost.com"
	case h != "mattermost.com" && !strings.HasSuffix(h, ".mattermost.com"):
		return ""
	case strings.Contains(h, "push") || strings.HasPrefix(h, "hpns-"):
		return "skip:push/hpns"
	case strings.Contains(h, "api.integrations") || strings.Contains(h, "marketplace.integrations"):
		return "skip:api/marketplace.integrations"
	case strings.HasPrefix(h, "portal.") && strings.Contains(h, "cloud"):
		return "skip:portal cloud"
	case strings.HasPrefix(h, "notices."):
		return "skip:notices"
	case strings.Contains(h, "securityupdatecheck"):
		return "skip:securityupdatecheck"
	case strings.Contains(h, "testchips.cloud"):
		return "skip:testchips.cloud"
	case h == "test.mattermost.com" || strings.HasSuffix(h, ".test.mattermost.com"):
		return "skip:test.mattermost.com"
	case h == "mattermost.com" || h == "www.mattermost.com":
		return "map"
	case linkSweepSubs[strings.TrimSuffix(h, ".mattermost.com")]:
		return "map"
	}
	return "unlisted"
}

// linkSweepSkipFile mirrors skip_file() in branding/rebrand_links.py for .go files.
func linkSweepSkipFile(rel string) bool {
	rel = strings.ReplaceAll(rel, "\\", "/")
	name := rel[strings.LastIndex(rel, "/")+1:]
	if strings.HasSuffix(name, "_test.go") || name == "test_suite.go" {
		return true
	}
	if strings.Contains("/"+rel, "/tests/") {
		return true
	}
	for _, k := range []string{"testdata", "storetest", "searchtest"} {
		if strings.Contains(rel, k) {
			return true
		}
	}
	// The script skips these by name: config.go keeps its own constants (ProductLinkBase and the
	// marketplace/push defaults), push_notification.go holds push hosts, sampledata_util.go
	// generates fake data.
	for _, tail := range []string{"cmd/mmctl/commands/sampledata_util.go", "public/model/config.go",
		"public/model/push_notification.go"} {
		if rel == tail {
			return true
		}
	}
	return false
}

// linkSweepAllowed lists, per file relative to server/, every Mattermost URL or e-mail address the
// sweep deliberately left in a Go string literal although its host is one the script maps or does
// not know. Hosts the script skips by design (push/hpns, cloud portal, notices, ...) are allowed
// everywhere and are not listed. Keep the list exact: a new entry here is a decision, and a
// stale entry fails the test.
var linkSweepAllowed = map[string][]string{
	// Cobra Long help texts in backtick strings: the script reports them for manual edit; they
	// are Phase 2 of the CLI rebrand.
	"cmd/mattermost/commands/root.go": {"https://docs.mattermost.com"},
	"cmd/mmctl/commands/root.go":      {"https://docs.mattermost.com"},
	"cmd/mmctl/commands/channel.go": {
		"https://docs.mattermost.com/administration-guide/configure/environment-configuration-settings#enable-elasticsearch-indexing",
	},
}

type linkSweepHit struct {
	file, value, class string
	line               int
}

func linkSweepServerRoot(t *testing.T) string {
	t.Helper()
	_, self, _, ok := runtime.Caller(0)
	require.True(t, ok)
	root := filepath.Clean(filepath.Join(filepath.Dir(self), "..", "..", ".."))
	gomod, err := os.ReadFile(filepath.Join(root, "go.mod"))
	require.NoError(t, err, "expected server/go.mod at %s", root)
	require.Contains(t, string(gomod), "module github.com/stickypigeon/sticky-pigeon/server")
	return root
}

// linkSweepScanSource returns the Mattermost links found in string literals of src that the script
// would rewrite or report. Comments are ignored, as the script ignores them.
func linkSweepScanSource(rel string, src []byte) []linkSweepHit {
	return linkSweepScan(rel, src, false)
}

// linkSweepScan is linkSweepScanSource; withSkipped also returns the hits on hosts the script
// deliberately skips, with their "skip:<label>" class.
func linkSweepScan(rel string, src []byte, withSkipped bool) []linkSweepHit {
	var hits []linkSweepHit
	fset := token.NewFileSet()
	file := fset.AddFile(rel, -1, len(src))
	var s scanner.Scanner
	s.Init(file, src, func(token.Position, string) {}, 0)
	for {
		pos, tok, lit := s.Scan()
		if tok == token.EOF {
			break
		}
		if tok != token.STRING || !strings.Contains(lit, "mattermost.") {
			continue
		}
		value := lit
		if unq, err := strconv.Unquote(lit); err == nil {
			value = unq
		}
		line := fset.Position(pos).Line
		for _, m := range linkSweepMatch.FindAllStringSubmatch(value, -1) {
			if m[1] != "" {
				hits = append(hits, linkSweepHit{rel, m[1] + "@mattermost.com", "email", line})
				continue
			}
			class := linkSweepClassify(m[2])
			if class == "" || (!withSkipped && strings.HasPrefix(class, "skip:")) {
				continue
			}
			hits = append(hits, linkSweepHit{rel, strings.TrimRight(m[0], ".,;:!?*"), class, line})
		}
	}
	return hits
}

func TestRebrandLinkSweepScannerSelf(t *testing.T) {
	src := "package x\n\n" +
		"// https://mattermost.com/comment-only\n" +
		"/* https://docs.mattermost.com/block-comment */\n" +
		"var a = \"see https://mattermost.com/pl/a.\"\n" +
		"var b = `raw https://docs.mattermost.com/x?y=1#z`\n" +
		"var c = \"https://push.mattermost.com\"\n" +
		"var d = \"https://hpns-de.mattermost.com/\"\n" +
		"var e = \"https://releases.mattermost.com/x\"\n" +
		"var f = \"mail feedback@mattermost.com\"\n" +
		"var g = \"https://mymattermost.com/a https://example.com/b https://x.mattermost.cloud\"\n" +
		"var h = \"https://notmattermost.com/a\"\n" +
		"var i = \"" + "https://stickypigeon.example/pl/a\"\n"
	hits := linkSweepScanSource("x.go", []byte(src))

	var got []string
	for _, h := range hits {
		got = append(got, h.class+" "+h.value+" @"+strconv.Itoa(h.line))
	}
	assert.Equal(t, []string{
		"map https://mattermost.com/pl/a @5",
		"map https://docs.mattermost.com/x?y=1#z @6",
		"unlisted https://releases.mattermost.com/x @9",
		"email feedback@mattermost.com @10",
	}, got)

	t.Run("withSkipped also returns the skipped hosts", func(t *testing.T) {
		var all []string
		for _, h := range linkSweepScan("x.go", []byte(src), true) {
			all = append(all, h.class+" "+h.value+" @"+strconv.Itoa(h.line))
		}
		assert.Equal(t, []string{
			"map https://mattermost.com/pl/a @5",
			"map https://docs.mattermost.com/x?y=1#z @6",
			"skip:push/hpns https://push.mattermost.com @7",
			"skip:push/hpns https://hpns-de.mattermost.com/ @8",
			"unlisted https://releases.mattermost.com/x @9",
			"email feedback@mattermost.com @10",
			"skip:mymattermost.com https://mymattermost.com/a @11",
			"skip:mattermost.cloud https://x.mattermost.cloud @11",
		}, all)
	})

	t.Run("classify boundaries", func(t *testing.T) {
		for host, want := range map[string]string{
			"mattermost.com":                     "map",
			"WWW.Mattermost.COM":                 "map",
			"docs.mattermost.com":                "map",
			"handbook.mattermost.com":            "map",
			"integrations.mattermost.com":        "map",
			"api.integrations.mattermost.com":    "skip:api/marketplace.integrations",
			"releases.mattermost.com":            "unlisted",
			"a.docs.mattermost.com":              "unlisted",
			"push-test.mattermost.com":           "skip:push/hpns",
			"hpns-us.mattermost.com":             "skip:push/hpns",
			"portal.test.cloud.mattermost.com":   "skip:portal cloud",
			"notices.mattermost.com":             "skip:notices",
			"securityupdatecheck.mattermost.com": "skip:securityupdatecheck",
			"test.mattermost.com":                "skip:test.mattermost.com",
			"x.test.mattermost.com":              "skip:test.mattermost.com",
			"mattermost.com.evil.example":        "",
			"notmattermost.com":                  "",
			"stickypigeon.example":               "",
			"":                                   "",
		} {
			assert.Equal(t, want, linkSweepClassify(host), host)
		}
	})

	t.Run("empty source yields nothing", func(t *testing.T) {
		assert.Empty(t, linkSweepScanSource("empty.go", nil))
	})

	t.Run("skip_file mirror", func(t *testing.T) {
		for rel, want := range map[string]bool{
			"channels/app/bot.go":                            false,
			"channels/app/bot_test.go":                       true,
			`channels\app\bot_test.go`:                       true,
			"channels/store/storetest/x.go":                  true,
			"channels/app/testdata/x.go":                     true,
			"tests/x.go":                                     true,
			"public/model/config.go":                         true,
			`public\model\config.go`:                         true,
			"public/model/push_notification.go":              true,
			"public/model/license.go":                        false,
			"cmd/mmctl/commands/sampledata_util.go":          true,
			"channels/app/test_suite.go":                     true,
			"platform/shared/healthcheck/rules/auth/auth.go": false,
		} {
			assert.Equal(t, want, linkSweepSkipFile(rel), rel)
		}
	})
}

// AC1: no non-test Go file under server/ keeps a mattermost.com link in a string literal, apart from
// the hosts the script skips and the exact allowlist above.
func TestRebrandNoMattermostLinksInServerGo(t *testing.T) {
	root := linkSweepServerRoot(t)

	var hits []linkSweepHit
	scanned := 0
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if path != root && (strings.HasPrefix(d.Name(), ".") || d.Name() == "node_modules" || d.Name() == "vendor") {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(d.Name(), ".go") {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		if linkSweepSkipFile(rel) {
			return nil
		}
		src, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		scanned++
		hits = append(hits, linkSweepScanSource(rel, src)...)
		return nil
	})
	require.NoError(t, err)
	require.Greater(t, scanned, 1000, "expected to scan the whole server tree from %s", root)

	found := map[string]map[string]bool{}
	var unexpected []string
	for _, h := range hits {
		if found[h.file] == nil {
			found[h.file] = map[string]bool{}
		}
		found[h.file][h.value] = true
		allowed := false
		for _, v := range linkSweepAllowed[h.file] {
			if v == h.value {
				allowed = true
				break
			}
		}
		if !allowed {
			unexpected = append(unexpected, h.file+":"+strconv.Itoa(h.line)+" ["+h.class+"] "+h.value)
		}
	}
	sort.Strings(unexpected)
	assert.Empty(t, unexpected, "Mattermost links left in Go string literals; rewrite them with model.ProductLinkBase or add them to linkSweepAllowed")

	var stale []string
	for file, values := range linkSweepAllowed {
		for _, v := range values {
			if !found[file][v] {
				stale = append(stale, file+" "+v)
			}
		}
	}
	sort.Strings(stale)
	assert.Empty(t, stale, "linkSweepAllowed entries no longer present; remove them")
}

// linkSweepGoFiles returns every .go file under root, relative to root with forward slashes.
func linkSweepGoFiles(t *testing.T, root string) []string {
	t.Helper()
	var files []string
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if path != root && (strings.HasPrefix(d.Name(), ".") || d.Name() == "node_modules" || d.Name() == "vendor") {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.HasSuffix(d.Name(), ".go") {
			rel, err := filepath.Rel(root, path)
			if err != nil {
				return err
			}
			files = append(files, filepath.ToSlash(rel))
		}
		return nil
	})
	require.NoError(t, err)
	return files
}

// linkSweepSkippedHosts is the exact set of Mattermost hosts the script deliberately skips that
// non-test Go string literals still use, as "<class> <host>". A new skipped host is a decision.
// Today there are none: the push/hpns, marketplace and similar hosts live only in the files the
// script skips by name (see linkSweepSkippedFileLinks).
var linkSweepSkippedHosts = []string{}

// AC1: the hosts allowed everywhere because the script skips them are an exact list too.
func TestRebrandSkippedHostsExact(t *testing.T) {
	root := linkSweepServerRoot(t)
	seen := map[string]bool{}
	for _, rel := range linkSweepGoFiles(t, root) {
		if linkSweepSkipFile(rel) {
			continue
		}
		src, err := os.ReadFile(filepath.Join(root, rel))
		require.NoError(t, err)
		for _, h := range linkSweepScan(rel, src, true) {
			if !strings.HasPrefix(h.class, "skip:") {
				continue
			}
			u := linkSweepMatch.FindStringSubmatch(h.value)
			require.NotNil(t, u, h.value)
			seen[h.class+" "+strings.ToLower(u[2])] = true
		}
	}
	got := make([]string, 0, len(seen))
	for k := range seen {
		got = append(got, k)
	}
	sort.Strings(got)
	assert.Equal(t, linkSweepSkippedHosts, got)
}

// linkSweepSkippedFileLinks lists, per file the script skips by name, every Mattermost link or
// e-mail address it holds in a string literal (skipped hosts included). Keep it exact.
// sampledata_util.go builds guest@sample.mattermost.com style fake addresses with Sprintf; those are
// not @mattermost.com addresses and so are not listed.
var linkSweepSkippedFileLinks = map[string][]string{
	"public/model/config.go": {
		"email support-advisor@mattermost.com",                                              // MmSupportAdvisorAddress
		"skip:api/marketplace.integrations https://marketplace.integrations.mattermost.com", // PluginSettingsOldMarketplaceURL
	},
	"public/model/push_notification.go": {
		"skip:push/hpns https://ap.push.mattermost.com",
		"skip:push/hpns https://eu.push.mattermost.com",
		"skip:push/hpns https://global.push.mattermost.com",
		"skip:push/hpns https://hpns-de.mattermost.com",
		"skip:push/hpns https://push.mattermost.com",
		"skip:push/hpns https://us.push.mattermost.com",
	},
}

// AC1: the files the script skips by name keep only their known Mattermost links.
func TestRebrandScriptSkippedFilesExact(t *testing.T) {
	root := linkSweepServerRoot(t)
	got := map[string][]string{}
	for _, rel := range []string{"public/model/config.go", "public/model/push_notification.go", "cmd/mmctl/commands/sampledata_util.go"} {
		src, err := os.ReadFile(filepath.Join(root, rel))
		require.NoError(t, err, rel)
		for _, h := range linkSweepScan(rel, src, true) {
			got[rel] = append(got[rel], h.class+" "+h.value)
		}
		sort.Strings(got[rel])
	}
	assert.Equal(t, linkSweepSkippedFileLinks, got)
}

// linkSweepBaseConcat finds `[model.]ProductLinkBase + "suffix"` in source, tolerating gofmt's
// spacing either way. The suffix group is the raw string literal body.
var linkSweepBaseConcat = regexp.MustCompile(`(?:model\.)?ProductLinkBase\s*\+\s*"([^"]*)"`)

// linkSweepRewritten lists, in source order, the suffix of every ProductLinkBase link the sweep
// wrote into the channels files and public/model/license.go. A suffix starting with a space is the
// bare base embedded in a sentence.
var linkSweepRewritten = map[string][]string{
	"channels/app/bot.go": {"/pl/default-bot-accounts"},
	"channels/app/email/email.go": {
		"/integrations/", "/pl/download-apps", "/contact-sales/", "/contact-sales/",
	},
	"channels/app/platform/license.go": {" required to unlock enterprise features."},
	"channels/app/server.go":           {"/pl/configure-site-url"},
	"channels/web/handlers.go": {
		"/docs/configure/environment-configuration-settings.html#maximum-payload-size",
	},
	"channels/web/unsupported_browser.go": {
		"/pl/download-apps",
		"/docs/install/desktop.html#mac-os-x-10-9",
		"/pl/download-apps",
		"/docs/install/desktop.html#windows-10-windows-8-1-windows-7",
	},
	"public/model/license.go": {"/renew/"},
}

// AC2, AC5: the rewritten links are built from ProductLinkBase, parse as https on the placeholder
// host with no "//" after it, and keep the old path, query and fragment (docs.* under /docs).
func TestRebrandSweptLinksUseProductLinkBase(t *testing.T) {
	require.Equal(t, "https://stickypigeon.example", model.ProductLinkBase)
	root := linkSweepServerRoot(t)
	for rel, want := range linkSweepRewritten {
		t.Run(rel, func(t *testing.T) {
			src, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(rel)))
			require.NoError(t, err)
			var got []string
			for _, m := range linkSweepBaseConcat.FindAllStringSubmatch(string(src), -1) {
				got = append(got, m[1])
			}
			require.Equal(t, want, got)

			assert.Empty(t, linkSweepScanSource(rel, src), "Mattermost link left in a string literal")

			for _, suffix := range got {
				link := model.ProductLinkBase + strings.Fields(suffix + " x")[0]
				if strings.HasPrefix(suffix, " ") {
					link = model.ProductLinkBase
				}
				assert.NotContains(t, strings.TrimPrefix(link, "https://"), "//", link)
				u, err := url.Parse(link)
				require.NoError(t, err, link)
				assert.Equal(t, "https", u.Scheme, link)
				assert.Equal(t, "stickypigeon.example", u.Host, link)
				assert.Empty(t, u.RawQuery, link)
				if link != model.ProductLinkBase {
					assert.True(t, strings.HasPrefix(u.Path, "/"), link)
					assert.NotEqual(t, "/docs", u.Path, link)
				}
			}
		})
	}

	t.Run("docs host maps under /docs keeping path and fragment", func(t *testing.T) {
		// The old docs.mattermost.com links, by file, and what they must become.
		for old, rel := range map[string]string{
			"https://docs.mattermost.com/configure/environment-configuration-settings.html#maximum-payload-size": "channels/web/handlers.go",
			"https://docs.mattermost.com/install/desktop.html#mac-os-x-10-9":                                     "channels/web/unsupported_browser.go",
			"https://docs.mattermost.com/install/desktop.html#windows-10-windows-8-1-windows-7":                  "channels/web/unsupported_browser.go",
		} {
			ou, err := url.Parse(old)
			require.NoError(t, err)
			want := "/docs" + ou.Path + "#" + ou.Fragment
			assert.Contains(t, linkSweepRewritten[rel], want, old)
			nu, err := url.Parse(model.ProductLinkBase + want)
			require.NoError(t, err)
			assert.Equal(t, ou.Fragment, nu.Fragment)
			assert.Equal(t, "/docs"+ou.Path, nu.Path)
		}
	})

	t.Run("support email uses the placeholder domain", func(t *testing.T) {
		src, err := os.ReadFile(filepath.Join(root, "channels", "app", "email", "email.go"))
		require.NoError(t, err)
		assert.Contains(t, string(src), `"feedback@stickypigeon.example"`)
		assert.NotContains(t, string(src), "feedback@mattermost.com")
	})

	t.Run("unsupported_browser.go imports model", func(t *testing.T) {
		path := filepath.Join(root, "channels", "web", "unsupported_browser.go")
		f, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.ImportsOnly)
		require.NoError(t, err)
		var imports []string
		for _, imp := range f.Imports {
			p, err := strconv.Unquote(imp.Path.Value)
			require.NoError(t, err)
			imports = append(imports, p)
		}
		assert.Contains(t, imports, "github.com/mattermost/mattermost/server/public/model")
	})
}
