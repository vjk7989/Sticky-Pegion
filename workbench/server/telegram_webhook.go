package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

const (
	tgExpiredReply = "This link has expired. Open Sticky Pigeon and connect again."
	tgFailedReply  = "Something went wrong. Try again."
)

type tgUpdate struct {
	Message *struct {
		Text string `json:"text"`
		Chat struct {
			ID   int64  `json:"id"`
			Type string `json:"type"`
		} `json:"chat"`
	} `json:"message"`
}

// handleTelegramWebhook receives Bot API updates. It is mounted outside
// /api/v1 and is authenticated only by the webhook secret header.
func (p *Plugin) handleTelegramWebhook(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	st := p.tg.Load()
	if st == nil {
		writeError(w, http.StatusServiceUnavailable, "telegram is not configured")
		return
	}
	got := r.Header.Get("X-Telegram-Bot-Api-Secret-Token")
	if subtle.ConstantTimeCompare([]byte(got), []byte(webhookSecret(st.client.token))) != 1 {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	var up tgUpdate
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&up); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "request too large")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if m := up.Message; m != nil && m.Chat.Type == "private" {
		p.tgHandleMessage(st, m.Chat.ID, m.Text)
	}
	w.WriteHeader(http.StatusOK)
}

func (p *Plugin) tgHandleMessage(st *telegramState, chatID int64, text string) {
	fields := strings.Fields(text)
	if len(fields) == 0 {
		return
	}
	cmd, _, _ := strings.Cut(fields[0], "@")
	switch cmd {
	case "/start":
		code := ""
		if len(fields) > 1 {
			code = fields[1]
		}
		p.tgReply(st, chatID, p.tgStart(chatID, code))
	case "/stop":
		if u, appErr := p.API.KVGet(tgUserKey(chatID)); appErr == nil && len(u) > 0 {
			if err := p.tgUnlink(string(u)); err != nil {
				p.API.LogError("workbench: telegram unlink failed", "error", err.Error())
				p.tgReply(st, chatID, tgFailedReply)
				return
			}
		}
		p.tgReply(st, chatID, "Disconnected.")
	}
}

// tgStart redeems a one-time link code and returns the reply text.
func (p *Plugin) tgStart(chatID int64, code string) string {
	if code == "" {
		return tgExpiredReply
	}
	val, appErr := p.API.KVGet(tgCodeKey(code))
	if appErr != nil || len(val) == 0 {
		return tgExpiredReply
	}
	ok, appErr := p.API.KVCompareAndDelete(tgCodeKey(code), val)
	if appErr != nil || !ok {
		return tgExpiredReply
	}
	if err := p.tgLink(string(val), chatID); err != nil {
		p.API.LogError("workbench: telegram link failed", "error", err.Error())
		return tgFailedReply
	}
	return "Connected to Sticky Pigeon."
}

func (p *Plugin) tgReply(st *telegramState, chatID int64, text string) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := st.client.sendMessage(ctx, chatID, text); err != nil {
		p.API.LogError("workbench: telegram reply failed", "error", err.Error())
	}
}
