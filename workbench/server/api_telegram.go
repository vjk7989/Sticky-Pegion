package main

import (
	"net/http"

	"github.com/mattermost/mattermost/server/public/model"
)

func (p *Plugin) handleTelegramStatus(w http.ResponseWriter, r *http.Request) {
	_, connected := p.tgChat(requestUser(r))
	writeJSON(w, http.StatusOK, map[string]bool{"enabled": p.tg.Load() != nil, "connected": connected})
}

func (p *Plugin) handleTelegramLink(w http.ResponseWriter, r *http.Request) {
	st := p.tg.Load()
	if st == nil {
		writeError(w, http.StatusServiceUnavailable, "telegram is not configured")
		return
	}
	code := model.NewId()
	if appErr := p.API.KVSetWithExpiry(tgCodeKey(code), []byte(requestUser(r)), 600); appErr != nil {
		p.API.LogError("workbench: telegram link code failed", "error", appErr.Error())
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"url": "https://t.me/" + st.username + "?start=" + code})
}

func (p *Plugin) handleTelegramUnlink(w http.ResponseWriter, r *http.Request) {
	if err := p.tgUnlink(requestUser(r)); err != nil {
		p.API.LogError("workbench: telegram unlink failed", "error", err.Error())
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
