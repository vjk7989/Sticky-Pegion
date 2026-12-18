// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package mfa

import (
	"fmt"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stickypigeon/sticky-pigeon/server/channels/store/storetest/mocks"
)

func TestRebrandGetIssuerFromURL(t *testing.T) {
	cases := []struct {
		name     string
		input    string
		expected string
	}{
		{"empty falls back to brand", "", "Sticky+Pigeon"},
		{"whitespace falls back to brand", " \t ", "Sticky+Pigeon"},
		{"localhost with port", "http://localhost:8065", url.QueryEscape("localhost:8065")},
		{"https with subpath", "https://chat.example.com/sub", url.QueryEscape("chat.example.com/sub")},
		{"port and user-info kept verbatim", "https://user:pw@chat.example.com:8443", url.QueryEscape("user:pw@chat.example.com:8443")},
		{"invalid url is escaped not rejected", "ht!tp://%%bad url", url.QueryEscape("ht!tp://%%bad url")},
		{"legacy Mattermost host stays host-derived", "https://mattermost.example.com", url.QueryEscape("mattermost.example.com")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := getIssuerFromURL(c.input)
			assert.Equal(t, c.expected, got)
		})
	}

	t.Run("fallback never mentions Mattermost", func(t *testing.T) {
		got := getIssuerFromURL("")
		assert.NotContains(t, strings.ToLower(got), "mattermost")
		unescaped, err := url.QueryUnescape(got)
		require.NoError(t, err)
		assert.Equal(t, "Sticky Pigeon", unescaped)
	})
}

func TestRebrandOtpauthURI(t *testing.T) {
	const email = "sample@sample.com"
	const secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"

	cases := []struct {
		name       string
		siteURL    string
		wantLink   string
		wantIssuer string // decoded issuer query param
		wantLabel  string // decoded label path, without the leading "/"
	}{
		{
			"empty site url uses %20 in label",
			"",
			"otpauth://totp/Sticky%20Pigeon:" + email + "?secret=" + secret + "&issuer=Sticky+Pigeon",
			"Sticky Pigeon", "Sticky Pigeon:" + email,
		},
		{
			"whitespace site url same as empty",
			"   ",
			"otpauth://totp/Sticky%20Pigeon:" + email + "?secret=" + secret + "&issuer=Sticky+Pigeon",
			"Sticky Pigeon", "Sticky Pigeon:" + email,
		},
		{
			"localhost unchanged",
			"http://localhost:8065",
			"otpauth://totp/localhost%3A8065:" + email + "?secret=" + secret + "&issuer=localhost%3A8065",
			"localhost:8065", "localhost:8065:" + email,
		},
		{
			"subpath unchanged",
			"https://chat.example.com/sub",
			"otpauth://totp/chat.example.com%2Fsub:" + email + "?secret=" + secret + "&issuer=chat.example.com%2Fsub",
			"chat.example.com/sub", "chat.example.com/sub:" + email,
		},
		{
			"literal plus in host stays %2B, not turned into a space",
			"https://a+b.example.com",
			"otpauth://totp/a%2Bb.example.com:" + email + "?secret=" + secret + "&issuer=a%2Bb.example.com",
			"a+b.example.com", "a+b.example.com:" + email,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			link := buildAuthLink(getIssuerFromURL(c.siteURL), email, secret)
			assert.Equal(t, c.wantLink, link)

			u, err := url.Parse(link)
			require.NoError(t, err)
			assert.Equal(t, "otpauth", u.Scheme)
			assert.Equal(t, "totp", u.Host)
			assert.Equal(t, "/"+c.wantLabel, u.Path)

			q := u.Query()
			assert.Equal(t, c.wantIssuer, q.Get("issuer"))
			assert.Equal(t, secret, q.Get("secret"))
			assert.NotContains(t, link, "Mattermost")
		})
	}

	t.Run("empty issuer and email still build a parseable link", func(t *testing.T) {
		link := buildAuthLink("", "", secret)
		assert.Equal(t, "otpauth://totp/:?secret="+secret+"&issuer=", link)
		_, err := url.Parse(link)
		require.NoError(t, err)
	})
}

func TestRebrandGenerateSecretEmptySiteURLValidates(t *testing.T) {
	userID := model.NewId()

	var stored string
	storeMock := mocks.UserStore{}
	storeMock.On("UpdateMfaSecret", userID, mock.AnythingOfType("string")).Return(func(_ string, s string) error {
		stored = s
		return nil
	})

	secret, img, err := New(&storeMock).GenerateSecret("", "user@example.com", userID)
	require.NoError(t, err)
	require.NotEmpty(t, img)
	require.Len(t, secret, 32)
	require.Equal(t, secret, stored)

	code := fmt.Sprintf("%06d", ComputeCode(secret, time.Now().UTC().Unix()/30))

	usMock := mocks.UserStore{}
	usMock.On("GetMfaUsedTimestamps", userID).Return([]int{}, nil).Once()
	usMock.On("StoreMfaUsedTimestamps", userID, mock.AnythingOfType("[]int")).Return(nil).Once()

	ok, err := New(&usMock).ValidateToken(&model.User{Id: userID, MfaSecret: secret}, code)
	require.NoError(t, err)
	require.True(t, ok)

	t.Run("wrong code rejected", func(t *testing.T) {
		bad := fmt.Sprintf("%06d", (ComputeCode(secret, time.Now().UTC().Unix()/30)+1)%1000000)
		us := mocks.UserStore{}
		us.On("GetMfaUsedTimestamps", userID).Return([]int{}, nil).Once()
		us.On("StoreMfaUsedTimestamps", userID, mock.AnythingOfType("[]int")).Return(nil).Maybe()
		ok, err := New(&us).ValidateToken(&model.User{Id: userID, MfaSecret: secret}, bad)
		require.NoError(t, err)
		require.False(t, ok)
	})
}
