package main

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const tgSnippetRunes = 140

func tgKindLabel(kind string) string {
	switch kind {
	case "mention":
		return "mention"
	case "reply":
		return "reply"
	case "issue":
		return "issue update"
	case "doc":
		return "document mention"
	case "event":
		return "event update"
	case "card":
		return "card update"
	case "survey":
		return "survey"
	}
	return "notification"
}

// forwardTelegram sends a short Telegram notice for an inbox item to the
// user's linked chat. Only the kind, a snippet and an inbox link leave the server.
func (p *Plugin) forwardTelegram(userID string, it *store.InboxItem) {
	defer p.recoverHook("forwardTelegram")
	st := p.tg.Load()
	if st == nil {
		return
	}
	chat, ok := p.tgChat(userID)
	if !ok {
		return
	}
	lines := []string{"New " + tgKindLabel(it.Kind) + " in Sticky Pigeon"}
	if sn := strings.TrimSpace(it.Snippet); sn != "" {
		if r := []rune(sn); len(r) > tgSnippetRunes {
			sn = string(r[:tgSnippetRunes]) + "…"
		}
		lines = append(lines, sn)
	}
	siteURL := ""
	if sc := p.API.GetConfig(); sc != nil && sc.ServiceSettings.SiteURL != nil {
		siteURL = strings.TrimRight(*sc.ServiceSettings.SiteURL, "/")
	}
	if siteURL != "" {
		link := siteURL
		if it.TeamID != "" {
			if team, appErr := p.API.GetTeam(it.TeamID); appErr == nil && team != nil {
				link = siteURL + "/" + team.Name + "/inbox"
			}
		}
		lines = append(lines, link)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	code, err := st.client.sendMessage(ctx, chat, strings.Join(lines, "\n"))
	if err == nil {
		return
	}
	if code == http.StatusForbidden {
		if uerr := p.tgUnlink(userID); uerr != nil {
			p.API.LogError("telegram unlink failed", "err", uerr.Error())
		}
		return
	}
	p.API.LogError("telegram send failed", "err", err.Error())
}
