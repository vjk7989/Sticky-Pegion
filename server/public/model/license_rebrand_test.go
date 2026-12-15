// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package model

import (
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// AC4: the license renewal link is built from ProductLinkBase and keeps its /renew/ path.
func TestRebrandLicenseRenewalLink(t *testing.T) {
	assert.Equal(t, ProductLinkBase+"/renew/", LicenseRenewalLink)
	assert.Equal(t, "https://stickypigeon.example/renew/", LicenseRenewalLink)
	assert.NotContains(t, strings.ToLower(LicenseRenewalLink), "mattermost")

	u, err := url.Parse(LicenseRenewalLink)
	require.NoError(t, err)
	assert.Equal(t, "https", u.Scheme)
	assert.Equal(t, "stickypigeon.example", u.Host)
	assert.Empty(t, u.Port())
	assert.Nil(t, u.User)
	assert.Equal(t, "/renew/", u.Path, "trailing slash of the old link must be preserved")
	assert.Empty(t, u.RawQuery)
	assert.Empty(t, u.Fragment)
	assert.NotContains(t, strings.TrimPrefix(LicenseRenewalLink, "https://"), "//", "no empty path segment after the host")
}

// The base must not end in "/" or every ProductLinkBase+"/..." link gets a "//" after the host.
func TestRebrandLicenseProductLinkBaseNoTrailingSlash(t *testing.T) {
	require.NotEmpty(t, ProductLinkBase)
	assert.False(t, strings.HasSuffix(ProductLinkBase, "/"))
	u, err := url.Parse(ProductLinkBase)
	require.NoError(t, err)
	assert.Equal(t, "https", u.Scheme)
	assert.Equal(t, "stickypigeon.example", u.Host)
	assert.Empty(t, u.Path)
}
