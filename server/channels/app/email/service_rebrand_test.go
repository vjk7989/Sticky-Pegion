// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package email

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/mattermost/mattermost/server/public/model"
)

func TestRebrandLicenseSkuNameEdges(t *testing.T) {
	tests := []struct {
		name             string
		license          *model.License
		expectedSku      string
		expectedPrefixed string
	}{
		{"nil license", nil, "Sticky Pigeon", "Sticky Pigeon"},
		{"empty sku", &model.License{SkuName: ""}, "Sticky Pigeon", "Sticky Pigeon"},
		{"upstream Mattermost Professional", &model.License{SkuName: "Mattermost Professional"}, "Professional", "Sticky Pigeon Professional"},
		{"upstream Mattermost Entry", &model.License{SkuName: "Mattermost Entry"}, "Entry", "Sticky Pigeon Entry"},
		{"short lowercase name", &model.License{SkuName: "professional"}, "professional", "Sticky Pigeon professional"},
		{"trailing space after upstream prefix is trimmed", &model.License{SkuName: "Mattermost Professional "}, "Professional", "Sticky Pigeon Professional"},
		{"sku equal to brand collapses to bare brand", &model.License{SkuName: "Sticky Pigeon"}, "Sticky Pigeon", "Sticky Pigeon"},

		{"already-branded sku is doubled (won't fix)", &model.License{SkuName: "Sticky Pigeon Enterprise"}, "Sticky Pigeon Enterprise", "Sticky Pigeon Sticky Pigeon Enterprise"},
		{"surrounding spaces trimmed then prefix stripped", &model.License{SkuName: " Mattermost Professional "}, "Professional", "Sticky Pigeon Professional"},
		{"leading space before prefix", &model.License{SkuName: " Mattermost Professional"}, "Professional", "Sticky Pigeon Professional"},
		{"bare Mattermost falls back to brand", &model.License{SkuName: "Mattermost"}, "Sticky Pigeon", "Sticky Pigeon"},
		{"bare MATTERMOST upper case falls back to brand", &model.License{SkuName: "MATTERMOST"}, "Sticky Pigeon", "Sticky Pigeon"},
		{"Mattermost with trailing spaces falls back to brand", &model.License{SkuName: "Mattermost   "}, "Sticky Pigeon", "Sticky Pigeon"},
		{"whitespace-only sku falls back to brand", &model.License{SkuName: "   "}, "Sticky Pigeon", "Sticky Pigeon"},
		{"lowercase upstream prefix stripped, tier case kept", &model.License{SkuName: "mattermost entry"}, "entry", "Sticky Pigeon entry"},
		{"multiple spaces after prefix", &model.License{SkuName: "Mattermost   Professional"}, "Professional", "Sticky Pigeon Professional"},
		// Pinned as-is: not a leading "Mattermost" word, so the output keeps it.
		{"MattermostPlus is not a prefix word", &model.License{SkuName: "MattermostPlus"}, "MattermostPlus", "Sticky Pigeon MattermostPlus"},
		// Finding (unrealistic SKU): only the first word is stripped.
		{"only one leading Mattermost word stripped", &model.License{SkuName: "Mattermost Mattermost"}, "Mattermost", "Sticky Pigeon Mattermost"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			es := &Service{license: func() *model.License { return tt.license }}
			assert.Equal(t, tt.expectedSku, es.getLicenseSkuName())
			assert.Equal(t, tt.expectedPrefixed, es.getPrefixedLicenseSkuName())
		})
	}
}

func TestRebrandLicenseSkuNameNeverMattermost(t *testing.T) {
	// Realistic SKUs issued by the license server, bare or upstream-prefixed.
	skus := []string{
		"", "Professional", "Enterprise", "Enterprise Advanced", "Entry", "E10", "E20",
		"Mattermost Professional", "Mattermost Enterprise", "Mattermost Enterprise Advanced", "Mattermost Entry",
		"Mattermost", "MATTERMOST", "mattermost entry", " Mattermost Professional ", "Mattermost   ", "   ",
	}
	for _, sku := range skus {
		t.Run("sku="+sku, func(t *testing.T) {
			es := &Service{license: func() *model.License { return &model.License{SkuName: sku} }}
			assert.NotContains(t, strings.ToLower(es.getLicenseSkuName()), "mattermost")
			assert.NotContains(t, strings.ToLower(es.getPrefixedLicenseSkuName()), "mattermost")
		})
	}
}

func TestRebrandGetConfigSiteName(t *testing.T) {
	tests := []struct {
		name     string
		siteName string
		expected string
	}{
		{"empty falls back to brand", "", "Sticky Pigeon"},
		{"custom name", "Acme", "Acme"},
		{"legacy Mattermost shown as-is", "Mattermost", "Mattermost"},
		// Finding: whitespace-only is returned verbatim, not treated as empty.
		{"whitespace only returned verbatim", "   ", "   "},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cfg := &model.Config{}
			cfg.SetDefaults()
			cfg.TeamSettings.SiteName = model.NewPointer(tt.siteName)
			es := &Service{config: func() *model.Config { return cfg }}
			assert.Equal(t, tt.expected, es.getConfigSiteName())
		})
	}
}
