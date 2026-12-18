// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package rules

import (
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stickypigeon/sticky-pigeon/server/platform/shared/healthcheck"
)

// rebrandThirdPartyDocs lists, by rule code, the docs links that are not Mattermost's and so stay
// as they are. Keep it exact.
var rebrandThirdPartyDocs = map[string]string{
	"DB_POSTS_DEAD_TUPLES": "https://www.postgresql.org/docs/current/routine-vacuuming.html",
}

// rebrandExpectedDocsPaths is every distinct ProductLinkBase docs link the registered rules use,
// as the path (with query and fragment) after the base. The old docs.mattermost.com links keep
// their path under /docs, the mattermost.com/pl links keep /pl.
var rebrandExpectedDocsPaths = []string{
	"/docs/administration-guide/configure/authentication-configuration-settings.html#require-email-verification",
	"/docs/administration-guide/configure/environment-configuration-settings.html#database",
	"/docs/administration-guide/manage/admin/postgres-migration.html",
	"/docs/administration-guide/onboard/sso-saml.html",
	"/docs/deployment-guide/mobile/configure-microsoft-intune-mam.html",
	"/docs/deployment-guide/software-hardware-requirements.html",
	"/docs/product-overview/mattermost-server-releases.html",
	"/pl/compliance-export",
	"/pl/compliance-monitoring",
	"/pl/configure-ad-ldap-query-timeout",
	"/pl/configure-session-lengths",
	"/pl/configure-site-url",
	"/pl/data-retention-policy",
	"/pl/high-availability-cluster",
	"/pl/setup-elasticsearch",
	"/pl/setup-ldap",
	"/pl/setup-push-notifications",
}

// assertRebrandProductLink checks that link is a well-formed https link on the placeholder host
// built from model.ProductLinkBase.
func assertRebrandProductLink(t *testing.T, link string) {
	t.Helper()
	require.True(t, strings.HasPrefix(link, model.ProductLinkBase+"/"), "%q does not start with ProductLinkBase/", link)
	assert.NotContains(t, strings.ToLower(link), "mattermost.com")
	assert.False(t, strings.ContainsAny(link, " \t\r\n"), "%q contains whitespace", link)
	assert.NotContains(t, strings.TrimPrefix(link, "https://"), "//", "%q has an empty path segment after the host", link)

	u, err := url.Parse(link)
	require.NoError(t, err)
	assert.Equal(t, "https", u.Scheme)
	assert.Equal(t, "stickypigeon.example", u.Host)
	assert.Empty(t, u.Port())
	assert.Nil(t, u.User)
	assert.True(t, strings.HasPrefix(u.Path, "/"), "%q has no absolute path", link)
	assert.NotEqual(t, "/", u.Path, "%q points at the bare base", link)
}

func TestRebrandProductLinkBaseShape(t *testing.T) {
	assert.Equal(t, "https://stickypigeon.example", model.ProductLinkBase)
	assert.False(t, strings.HasSuffix(model.ProductLinkBase, "/"), "a trailing slash would double up with the /pl and /docs paths")
}

// AC3: every registered rule's docs link points at ProductLinkBase, or is an allowlisted
// third-party link, or is empty.
func TestRebrandRuleDocsURLs(t *testing.T) {
	registry := healthcheck.Builtin()
	require.Greater(t, registry.Len(), 0)

	seenProduct := map[string]bool{}
	seenThirdParty := map[string]bool{}
	withDocs := 0
	for _, rule := range registry.Rules() {
		t.Run(rule.Code, func(t *testing.T) {
			link := rule.DocsURL
			assert.NotContains(t, strings.ToLower(link), "mattermost.com")
			assert.NotContains(t, strings.ToLower(link), "mattermost.cloud")
			if link == "" {
				return
			}
			withDocs++
			if want, ok := rebrandThirdPartyDocs[rule.Code]; ok {
				assert.Equal(t, want, link)
				seenThirdParty[rule.Code] = true
				return
			}
			assertRebrandProductLink(t, link)
			seenProduct[strings.TrimPrefix(link, model.ProductLinkBase)] = true
		})
	}
	require.Greater(t, withDocs, len(rebrandExpectedDocsPaths), "expected most rules to carry a docs link")

	var gotPaths []string
	for p := range seenProduct {
		gotPaths = append(gotPaths, p)
	}
	slices.Sort(gotPaths)
	assert.Equal(t, rebrandExpectedDocsPaths, gotPaths, "the distinct ProductLinkBase docs paths changed")

	for code := range rebrandThirdPartyDocs {
		assert.True(t, seenThirdParty[code], "allowlisted third-party rule %s is not registered or has another link", code)
	}
}

// Fragments must survive the rewrite: they deep-link into long settings pages.
func TestRebrandRuleDocsURLFragments(t *testing.T) {
	registry := healthcheck.Builtin()
	for code, fragment := range map[string]string{
		"DB_POSTS_DEAD_TUPLES": "", // third party, no fragment
	} {
		rule, ok := registry.Get(code)
		require.True(t, ok, code)
		u, err := url.Parse(rule.DocsURL)
		require.NoError(t, err)
		assert.Equal(t, fragment, u.Fragment, code)
	}

	fragments := map[string]bool{}
	for _, rule := range registry.Rules() {
		if !strings.HasPrefix(rule.DocsURL, model.ProductLinkBase) {
			continue
		}
		u, err := url.Parse(rule.DocsURL)
		require.NoError(t, err)
		if u.Fragment != "" {
			fragments[u.Fragment] = true
		}
		assert.Empty(t, u.RawQuery, "%s: unexpected query in %q", rule.Code, rule.DocsURL)
	}
	assert.Equal(t, map[string]bool{"database": true, "require-email-verification": true}, fragments)
}

// The rendered finding is what the API and mmctl show: a firing finding carries the rule's link
// unchanged, a resolved one carries none.
func TestRebrandRenderedFindingDocsURL(t *testing.T) {
	registry := healthcheck.Builtin()
	identity := func(id string, _ ...any) string { return id }
	for _, rule := range registry.Rules() {
		if !strings.HasPrefix(rule.DocsURL, model.ProductLinkBase) {
			continue
		}
		firing := (&model.HealthFinding{State: "firing"}).Render(identity, rule.RuleText)
		require.NotNil(t, firing)
		assert.Equal(t, rule.DocsURL, firing.DocsURL, rule.Code)

		resolved := (&model.HealthFinding{State: "resolved"}).Render(identity, rule.RuleText)
		require.NotNil(t, resolved)
		assert.Empty(t, resolved.DocsURL, rule.Code)
	}
}
