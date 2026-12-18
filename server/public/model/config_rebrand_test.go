// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package model

import (
	"encoding/json"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// newDefaultedConfig returns an empty config with SetDefaults applied, as a fresh install sees it.
func newDefaultedConfig(t *testing.T) *Config {
	t.Helper()
	c := &Config{}
	c.SetDefaults()
	return c
}

func TestRebrandConfigDefaults(t *testing.T) {
	t.Run("site name defaults to the product name", func(t *testing.T) {
		c := newDefaultedConfig(t)
		assert.Equal(t, "Sticky Pigeon", TeamSettingsDefaultSiteName)
		assert.Equal(t, TeamSettingsDefaultSiteName, *c.TeamSettings.SiteName)
	})

	t.Run("push notification server defaults to empty", func(t *testing.T) {
		c := newDefaultedConfig(t)
		assert.Equal(t, "", GenericNotificationServer)
		assert.Equal(t, "", *c.EmailSettings.PushNotificationServer)
	})

	t.Run("send push notifications defaults to false on a fresh install", func(t *testing.T) {
		c := newDefaultedConfig(t)
		assert.False(t, *c.EmailSettings.SendPushNotifications)
	})

	t.Run("send push notifications defaults to false on an existing install", func(t *testing.T) {
		c := &Config{}
		c.ServiceSettings.SiteURL = NewPointer("https://chat.example")
		c.SetDefaults()
		assert.False(t, *c.EmailSettings.SendPushNotifications)
		assert.Equal(t, "", *c.EmailSettings.PushNotificationServer)
	})

	t.Run("notices are off and have no URL", func(t *testing.T) {
		c := newDefaultedConfig(t)
		assert.False(t, *c.AnnouncementSettings.AdminNoticesEnabled)
		assert.False(t, *c.AnnouncementSettings.UserNoticesEnabled)
		assert.Equal(t, "", *c.AnnouncementSettings.NoticesURL)
	})

	t.Run("marketplace is off and has no URL", func(t *testing.T) {
		c := newDefaultedConfig(t)
		assert.False(t, *c.PluginSettings.EnableMarketplace)
		assert.False(t, *c.PluginSettings.EnableRemoteMarketplace)
		assert.Equal(t, "", *c.PluginSettings.MarketplaceURL)
	})

	t.Run("cloud CWS URLs are empty", func(t *testing.T) {
		c := newDefaultedConfig(t)
		assert.Equal(t, "", *c.CloudSettings.CWSURL)
		assert.Equal(t, "", *c.CloudSettings.CWSAPIURL)
		assert.Equal(t, "", CloudSettingsDefaultCwsURL)
		assert.Equal(t, "", CloudSettingsDefaultCwsAPIURL)
		assert.Equal(t, "", CloudSettingsDefaultCwsURLTest)
		assert.Equal(t, "", CloudSettingsDefaultCwsAPIURLTest)
	})

	t.Run("security fix alert, diagnostics and sentry are off", func(t *testing.T) {
		c := newDefaultedConfig(t)
		assert.False(t, *c.ServiceSettings.EnableSecurityFixAlert)
		assert.False(t, *c.LogSettings.EnableDiagnostics)
		// EnableSentry inherits EnableDiagnostics when unset.
		assert.False(t, *c.LogSettings.EnableSentry)
	})

	t.Run("product links point at ProductLinkBase", func(t *testing.T) {
		require.Equal(t, "https://stickypigeon.example", ProductLinkBase)
		c := newDefaultedConfig(t)

		links := map[string]string{
			"SupportSettings.TermsOfServiceLink":       *c.SupportSettings.TermsOfServiceLink,
			"SupportSettings.PrivacyPolicyLink":        *c.SupportSettings.PrivacyPolicyLink,
			"SupportSettings.AboutLink":                *c.SupportSettings.AboutLink,
			"SupportSettings.HelpLink":                 *c.SupportSettings.HelpLink,
			"SupportSettings.ReportAProblemLink":       *c.SupportSettings.ReportAProblemLink,
			"NativeAppSettings.AppDownloadLink":        *c.NativeAppSettings.AppDownloadLink,
			"NativeAppSettings.AndroidAppDownloadLink": *c.NativeAppSettings.AndroidAppDownloadLink,
			"NativeAppSettings.IosAppDownloadLink":     *c.NativeAppSettings.IosAppDownloadLink,
		}
		for name, link := range links {
			assert.True(t, strings.HasPrefix(link, ProductLinkBase+"/pl/"), "%s = %q", name, link)
			assert.True(t, IsValidHTTPURL(link), "%s = %q is not a valid HTTP URL", name, link)

			u, err := url.Parse(link)
			require.NoError(t, err, name)
			assert.Equal(t, "https", u.Scheme, name)
			assert.Equal(t, "stickypigeon.example", u.Host, name)
			assert.True(t, strings.HasPrefix(u.Path, "/pl/"), "%s path = %q", name, u.Path)
			assert.Empty(t, u.RawQuery, name)
		}
	})

	t.Run("no default value points at mattermost.com", func(t *testing.T) {
		c := newDefaultedConfig(t)
		b, err := json.Marshal(c)
		require.NoError(t, err)

		var hits []string
		for field := range strings.SplitSeq(string(b), ",") {
			if strings.Contains(strings.ToLower(field), "mattermost.com") {
				hits = append(hits, field)
			}
		}
		assert.Empty(t, hits, "default config still references mattermost.com")
	})

	t.Run("old marketplace URL constant is kept for migration", func(t *testing.T) {
		assert.Equal(t, "https://marketplace.integrations.mattermost.com", PluginSettingsOldMarketplaceURL)
	})
}

func TestRebrandConfigSetDefaultsKeepsExplicitValues(t *testing.T) {
	t.Run("explicit values survive SetDefaults", func(t *testing.T) {
		c := &Config{}
		c.ServiceSettings.SiteURL = NewPointer("https://chat.example")
		c.EmailSettings.SendPushNotifications = NewPointer(true)
		c.EmailSettings.PushNotificationServer = NewPointer("https://push.example")
		c.TeamSettings.SiteName = NewPointer("Acme")
		c.LogSettings.EnableDiagnostics = NewPointer(true)
		c.PluginSettings.EnableMarketplace = NewPointer(true)
		c.PluginSettings.EnableRemoteMarketplace = NewPointer(true)
		c.PluginSettings.MarketplaceURL = NewPointer("https://marketplace.example")
		c.AnnouncementSettings.AdminNoticesEnabled = NewPointer(true)
		c.AnnouncementSettings.UserNoticesEnabled = NewPointer(true)
		c.AnnouncementSettings.NoticesURL = NewPointer("https://notices.example/")
		c.ServiceSettings.EnableSecurityFixAlert = NewPointer(true)
		c.SupportSettings.HelpLink = NewPointer("https://help.example/")

		c.SetDefaults()

		assert.True(t, *c.EmailSettings.SendPushNotifications)
		assert.Equal(t, "https://push.example", *c.EmailSettings.PushNotificationServer)
		assert.Equal(t, "Acme", *c.TeamSettings.SiteName)
		assert.True(t, *c.LogSettings.EnableDiagnostics)
		assert.True(t, *c.LogSettings.EnableSentry, "EnableSentry follows an explicit EnableDiagnostics=true")
		assert.True(t, *c.PluginSettings.EnableMarketplace)
		assert.True(t, *c.PluginSettings.EnableRemoteMarketplace)
		assert.Equal(t, "https://marketplace.example", *c.PluginSettings.MarketplaceURL)
		assert.True(t, *c.AnnouncementSettings.AdminNoticesEnabled)
		assert.True(t, *c.AnnouncementSettings.UserNoticesEnabled)
		assert.Equal(t, "https://notices.example/", *c.AnnouncementSettings.NoticesURL)
		assert.True(t, *c.ServiceSettings.EnableSecurityFixAlert)
		assert.Equal(t, "https://help.example/", *c.SupportSettings.HelpLink)
	})

	t.Run("existing install keeps its mattermost.com values", func(t *testing.T) {
		c := &Config{}
		c.ServiceSettings.SiteURL = NewPointer("https://chat.example")
		c.EmailSettings.PushNotificationServer = NewPointer("https://push-test.mattermost.com")
		c.AnnouncementSettings.NoticesURL = NewPointer("https://notices.mattermost.com/")
		c.SupportSettings.HelpLink = NewPointer("https://mattermost.com/pl/help/")

		c.SetDefaults()

		assert.Equal(t, "https://push-test.mattermost.com", *c.EmailSettings.PushNotificationServer)
		assert.Equal(t, "https://notices.mattermost.com/", *c.AnnouncementSettings.NoticesURL)
		assert.Equal(t, "https://mattermost.com/pl/help/", *c.SupportSettings.HelpLink)
	})

	t.Run("SetDefaults is idempotent", func(t *testing.T) {
		c1 := newDefaultedConfig(t)
		// A second pass sees SiteURL set and generates FileSettings.PublicLinkSalt; that
		// predates the rebrand and is not a phone-home default, so leave it out of the compare.
		salt := func(c *Config) { c.FileSettings.PublicLinkSalt = NewPointer("") }
		salt(c1)
		b1, err := json.Marshal(c1)
		require.NoError(t, err)

		c1.SetDefaults()
		salt(c1)
		b2, err := json.Marshal(c1)
		require.NoError(t, err)
		assert.JSONEq(t, string(b1), string(b2))
	})
}

func TestRebrandConfigJSONEmptyVersusMissing(t *testing.T) {
	load := func(t *testing.T, raw string) *Config {
		t.Helper()
		var c Config
		require.NoError(t, json.Unmarshal([]byte(raw), &c))
		c.SetDefaults()
		return &c
	}

	t.Run("missing fields take the new defaults", func(t *testing.T) {
		c := load(t, `{}`)
		assert.Equal(t, TeamSettingsDefaultSiteName, *c.TeamSettings.SiteName)
		assert.Equal(t, "", *c.EmailSettings.PushNotificationServer)
		assert.Equal(t, "", *c.AnnouncementSettings.NoticesURL)
		assert.Equal(t, "", *c.PluginSettings.MarketplaceURL)
		assert.False(t, *c.PluginSettings.EnableMarketplace)
	})

	t.Run("explicit empty site name falls back to the default", func(t *testing.T) {
		c := load(t, `{"TeamSettings":{"SiteName":""}}`)
		assert.Equal(t, TeamSettingsDefaultSiteName, *c.TeamSettings.SiteName)
	})

	t.Run("explicit empty URLs stay empty", func(t *testing.T) {
		c := load(t, `{
			"ServiceSettings":{"SiteURL":"https://chat.example"},
			"EmailSettings":{"PushNotificationServer":""},
			"AnnouncementSettings":{"NoticesURL":""},
			"PluginSettings":{"MarketplaceURL":""}
		}`)
		assert.Equal(t, "", *c.EmailSettings.PushNotificationServer)
		assert.Equal(t, "", *c.AnnouncementSettings.NoticesURL)
		assert.Equal(t, "", *c.PluginSettings.MarketplaceURL)
	})

	t.Run("explicit empty terms of service link falls back to the ProductLinkBase default", func(t *testing.T) {
		c := load(t, `{"SupportSettings":{"TermsOfServiceLink":""}}`)
		assert.Equal(t, SupportSettingsDefaultTermsOfServiceLink, *c.SupportSettings.TermsOfServiceLink)
		assert.True(t, strings.HasPrefix(*c.SupportSettings.TermsOfServiceLink, ProductLinkBase))
	})

	t.Run("old marketplace URL migrates to the empty default", func(t *testing.T) {
		c := load(t, `{"PluginSettings":{"MarketplaceURL":"`+PluginSettingsOldMarketplaceURL+`"}}`)
		assert.Equal(t, "", *c.PluginSettings.MarketplaceURL)
	})

	t.Run("explicit false booleans stay false and explicit true stays true", func(t *testing.T) {
		c := load(t, `{
			"ServiceSettings":{"SiteURL":"https://chat.example"},
			"EmailSettings":{"SendPushNotifications":true},
			"LogSettings":{"EnableDiagnostics":true,"EnableSentry":false},
			"PluginSettings":{"EnableMarketplace":true,"EnableRemoteMarketplace":false}
		}`)
		assert.True(t, *c.EmailSettings.SendPushNotifications)
		assert.True(t, *c.LogSettings.EnableDiagnostics)
		assert.False(t, *c.LogSettings.EnableSentry)
		assert.True(t, *c.PluginSettings.EnableMarketplace)
		assert.False(t, *c.PluginSettings.EnableRemoteMarketplace)
	})
}

func TestRebrandConfigIsValidWithEmptyURLDefaults(t *testing.T) {
	t.Run("default config is valid", func(t *testing.T) {
		c := newDefaultedConfig(t)
		assert.Nil(t, c.IsValid())
	})

	t.Run("push disabled with empty server is valid", func(t *testing.T) {
		c := newDefaultedConfig(t)
		*c.EmailSettings.SendPushNotifications = false
		*c.EmailSettings.PushNotificationServer = ""
		assert.Nil(t, c.IsValid())
	})

	t.Run("push enabled with empty server is accepted by IsValid", func(t *testing.T) {
		// Documents current behaviour: IsValid has no rule tying SendPushNotifications to a
		// server URL; the send path skips pushes when the server is empty.
		c := newDefaultedConfig(t)
		*c.EmailSettings.SendPushNotifications = true
		*c.EmailSettings.PushNotificationServer = ""
		assert.Nil(t, c.IsValid())
	})

	t.Run("marketplace enabled with empty URL is accepted by IsValid", func(t *testing.T) {
		c := newDefaultedConfig(t)
		*c.PluginSettings.EnableMarketplace = true
		*c.PluginSettings.MarketplaceURL = ""
		assert.Nil(t, c.IsValid())
	})

	t.Run("notices enabled with empty URL is accepted by IsValid", func(t *testing.T) {
		c := newDefaultedConfig(t)
		*c.AnnouncementSettings.AdminNoticesEnabled = true
		*c.AnnouncementSettings.NoticesURL = ""
		assert.Nil(t, c.IsValid())
	})
}

func TestDefaultAppCustomURLSchemesStickyPigeonFirst(t *testing.T) {
	require.Equal(t, []string{"stickypigeonauth://", "mmauth://", "mmauthbeta://"}, GetDefaultAppCustomURLSchemes())
}
