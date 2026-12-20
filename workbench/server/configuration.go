package main

import (
	"context"
	"strings"
	"time"
)

type configuration struct {
	TelegramBotToken string
}

type telegramState struct {
	client   *tgClient
	username string
}

// OnConfigurationChange (re)starts the Telegram bot when a token and an https
// Site URL are set. It always returns nil so a bad setting never blocks activation.
func (p *Plugin) OnConfigurationChange() error {
	gen := p.cfgGen.Add(1)
	var cfg configuration
	if err := p.API.LoadPluginConfiguration(&cfg); err != nil {
		p.API.LogError("telegram: load configuration failed", "err", err.Error())
		return nil
	}
	siteURL := ""
	if sc := p.API.GetConfig(); sc != nil && sc.ServiceSettings.SiteURL != nil {
		siteURL = *sc.ServiceSettings.SiteURL
	}
	token := cfg.TelegramBotToken
	if token == "" || !strings.HasPrefix(siteURL, "https://") {
		p.tg.Store(nil)
		return nil
	}
	go func() {
		defer p.recoverHook("telegramSetup")
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		c := newTGClient(p.telegramBase, token)
		username, err := c.getMe(ctx)
		if err == nil {
			err = c.setWebhook(ctx, strings.TrimRight(siteURL, "/")+"/plugins/com.stickypigeon.workbench/webhooks/telegram", webhookSecret(token))
		}
		if p.cfgGen.Load() != gen {
			return // superseded by a newer configuration
		}
		if err != nil {
			p.tg.Store(nil)
			p.API.LogError("telegram setup failed", "err", err.Error())
			return
		}
		p.tg.Store(&telegramState{client: c, username: username})
	}()
	return nil
}
