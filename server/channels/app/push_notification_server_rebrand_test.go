// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package app

import (
	"errors"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

// legacyTPNSURL is the Mattermost test push server that GenericNotificationServer used to hold.
const legacyTPNSURL = "https://push-test.mattermost.com"

func TestRebrandPushNotificationServerNoAutoSwitch(t *testing.T) {
	// Not parallel: subtests mutate the license and shared config.
	th := Setup(t)

	licenseWithMHPNS := model.NewTestLicense("mhpns")
	licenseWithoutMHPNS := model.NewTestLicense()
	licenseWithoutMHPNS.Features.MHPNS = model.NewPointer(false)

	tests := []struct {
		name           string
		license        *model.License
		initialServer  string
		expectedServer string
	}{
		{
			name:           "entitled license keeps an empty server empty",
			license:        licenseWithMHPNS,
			initialServer:  "",
			expectedServer: "",
		},
		{
			name:           "entitled license does not promote the legacy TPNS URL to MHPNS",
			license:        licenseWithMHPNS,
			initialServer:  legacyTPNSURL,
			expectedServer: legacyTPNSURL,
		},
		{
			name:           "entitled license keeps a custom server",
			license:        licenseWithMHPNS,
			initialServer:  "https://push.example",
			expectedServer: "https://push.example",
		},
		{
			name:           "unentitled license reverts MHPNS Global to empty",
			license:        licenseWithoutMHPNS,
			initialServer:  model.MHPNSGlobal,
			expectedServer: "",
		},
		{
			name:           "removed license reverts a regional MHPNS endpoint to empty",
			license:        nil,
			initialServer:  model.MHPNSEU,
			expectedServer: "",
		},
		{
			name:           "unentitled license keeps the legacy TPNS URL",
			license:        licenseWithoutMHPNS,
			initialServer:  legacyTPNSURL,
			expectedServer: legacyTPNSURL,
		},
		{
			name:           "unentitled license keeps an empty server empty",
			license:        licenseWithoutMHPNS,
			initialServer:  "",
			expectedServer: "",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			th.App.Srv().SetLicense(nil)
			th.App.UpdateConfig(func(cfg *model.Config) {
				*cfg.EmailSettings.PushNotificationServer = tc.initialServer
				*cfg.EmailSettings.SendPushNotifications = true
			})

			// SetLicense fires the license listener, which runs the sync.
			th.App.Srv().SetLicense(tc.license)
			assert.Equal(t, tc.expectedServer, *th.App.Config().EmailSettings.PushNotificationServer)

			// The startup / leader-change path must agree with the listener path.
			th.Server.syncPushNotificationServerWithLicense()
			assert.Equal(t, tc.expectedServer, *th.App.Config().EmailSettings.PushNotificationServer)
			assert.True(t, *th.App.Config().EmailSettings.SendPushNotifications, "SendPushNotifications must never be modified")
		})
	}

	t.Run("repeated license events leave an empty server empty", func(t *testing.T) {
		th.App.UpdateConfig(func(cfg *model.Config) {
			*cfg.EmailSettings.PushNotificationServer = ""
		})
		for range 3 {
			th.App.Srv().SetLicense(nil)
			th.App.Srv().SetLicense(licenseWithMHPNS)
		}
		assert.Equal(t, "", *th.App.Config().EmailSettings.PushNotificationServer)
	})
}

func TestRebrandPushNotificationServerEnvOverride(t *testing.T) {
	// Not parallel: t.Setenv.
	t.Setenv("MM_EMAILSETTINGS_PUSHNOTIFICATIONSERVER", "https://push.example")

	th := Setup(t)
	assert.Equal(t, "https://push.example", *th.App.Config().EmailSettings.PushNotificationServer,
		"env override must apply over the empty default")

	th.App.Srv().SetLicense(model.NewTestLicense("mhpns"))
	th.Server.syncPushNotificationServerWithLicense()
	assert.Equal(t, "https://push.example", *th.App.Config().EmailSettings.PushNotificationServer)

	th.App.Srv().SetLicense(nil)
	assert.Equal(t, "https://push.example", *th.App.Config().EmailSettings.PushNotificationServer)
}

// recordingTransport records each request and fails it without touching the network.
type recordingTransport struct {
	mut  sync.Mutex
	urls []string
	host []string
}

func (rt *recordingTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	rt.mut.Lock()
	defer rt.mut.Unlock()
	rt.urls = append(rt.urls, req.URL.String())
	rt.host = append(rt.host, req.URL.Host)
	return nil, errors.New("recordingTransport: network disabled in test")
}

func (rt *recordingTransport) snapshot() (urls, hosts []string) {
	rt.mut.Lock()
	defer rt.mut.Unlock()
	return append([]string(nil), rt.urls...), append([]string(nil), rt.host...)
}

func TestRebrandSecurityUpdateCheckHasNoEndpoint(t *testing.T) {
	require.Equal(t, "", PropSecurityURL, "security update check must not point at a remote endpoint")

	setup := func(t *testing.T, alertEnabled bool) *TestHelper {
		th := Setup(t)
		th.App.UpdateConfig(func(cfg *model.Config) { *cfg.ServiceSettings.EnableSecurityFixAlert = alertEnabled })
		_, err := th.App.Srv().Store().System().PermanentDeleteByName(model.SystemLastSecurityTime)
		require.NoError(t, err)
		return th
	}

	t.Run("default config makes no request", func(t *testing.T) {
		th := Setup(t)
		require.False(t, *th.App.Config().ServiceSettings.EnableSecurityFixAlert,
			"EnableSecurityFixAlert must default to false")
		_, err := th.App.Srv().Store().System().PermanentDeleteByName(model.SystemLastSecurityTime)
		require.NoError(t, err)

		rt := &recordingTransport{}
		th.Server.doSecurityUpdateCheck(PropSecurityURL, &http.Client{Transport: rt, Timeout: time.Second})

		urls, _ := rt.snapshot()
		assert.Empty(t, urls)
	})

	t.Run("alert disabled makes no request", func(t *testing.T) {
		th := setup(t, false)
		rt := &recordingTransport{}
		th.Server.doSecurityUpdateCheck(PropSecurityURL, &http.Client{Transport: rt, Timeout: time.Second})

		urls, _ := rt.snapshot()
		assert.Empty(t, urls)
	})

	t.Run("alert enabled with the empty endpoint never addresses a remote host", func(t *testing.T) {
		th := setup(t, true)
		rt := &recordingTransport{}
		th.Server.doSecurityUpdateCheck(PropSecurityURL, &http.Client{Transport: rt, Timeout: time.Second})

		urls, hosts := rt.snapshot()
		for i, host := range hosts {
			assert.Empty(t, host, "request %q addressed a remote host", urls[i])
		}
	})

	t.Run("public entry point returns promptly when enabled", func(t *testing.T) {
		th := setup(t, true)
		done := make(chan struct{})
		go func() {
			th.Server.DoSecurityUpdateCheck()
			close(done)
		}()
		select {
		case <-done:
		case <-time.After(securityUpdateCheckTimeout):
			require.FailNow(t, "DoSecurityUpdateCheck waited on the network with an empty endpoint")
		}
	})
}

func TestRebrandSentryHasNoDSN(t *testing.T) {
	assert.Equal(t, "", SentryDSN, "sentry must not have a built-in DSN")

	cfg := &model.Config{}
	cfg.SetDefaults()
	assert.False(t, *cfg.LogSettings.EnableDiagnostics)
	assert.False(t, *cfg.LogSettings.EnableSentry, "sentry init is gated on EnableDiagnostics && EnableSentry")
}
