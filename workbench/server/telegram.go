package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"time"
)

const telegramAPI = "https://api.telegram.org"

type tgClient struct {
	base, token string
	hc          *http.Client
}

func newTGClient(base, token string) *tgClient {
	if base == "" {
		base = telegramAPI
	}
	return &tgClient{base: base, token: token, hc: &http.Client{Timeout: 10 * time.Second}}
}

// call posts JSON to a Bot API method. Errors never include the request URL
// (it contains the bot token).
func (c *tgClient) call(ctx context.Context, method string, in, out any) (int, error) {
	body, err := json.Marshal(in)
	if err != nil {
		return 0, fmt.Errorf("telegram %s: bad request", method)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.base+"/bot"+c.token+"/"+method, bytes.NewReader(body))
	if err != nil {
		return 0, fmt.Errorf("telegram %s: request failed", method)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.hc.Do(req)
	if err != nil {
		return 0, fmt.Errorf("telegram %s: request failed", method)
	}
	defer resp.Body.Close()
	code := resp.StatusCode
	if code < 200 || code > 299 {
		return code, fmt.Errorf("telegram %s: status %d", method, code)
	}
	var env struct {
		OK          bool            `json:"ok"`
		Result      json.RawMessage `json:"result"`
		Description string          `json:"description"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&env); err != nil {
		return code, fmt.Errorf("telegram %s: bad response", method)
	}
	if !env.OK {
		return code, fmt.Errorf("telegram %s: not ok", method)
	}
	if out != nil {
		if err := json.Unmarshal(env.Result, out); err != nil {
			return code, fmt.Errorf("telegram %s: bad response", method)
		}
	}
	return code, nil
}

func (c *tgClient) getMe(ctx context.Context) (string, error) {
	var me struct {
		Username string `json:"username"`
	}
	if _, err := c.call(ctx, "getMe", struct{}{}, &me); err != nil {
		return "", err
	}
	return me.Username, nil
}

func (c *tgClient) setWebhook(ctx context.Context, url, secret string) error {
	_, err := c.call(ctx, "setWebhook", map[string]any{
		"url":             url,
		"secret_token":    secret,
		"allowed_updates": []string{"message"},
	}, nil)
	return err
}

func (c *tgClient) sendMessage(ctx context.Context, chatID int64, text string) (int, error) {
	return c.call(ctx, "sendMessage", map[string]any{
		"chat_id":              chatID,
		"text":                 text,
		"link_preview_options": map[string]any{"is_disabled": true},
	}, nil)
}

func webhookSecret(token string) string {
	m := hmac.New(sha256.New, []byte(token))
	m.Write([]byte("workbench-telegram-webhook"))
	return hex.EncodeToString(m.Sum(nil))
}

func tgCodeKey(code string) string   { return "tgcode_" + code }
func tgChatKey(userID string) string { return "tgchat_" + userID }
func tgUserKey(chatID int64) string  { return "tguser_" + strconv.FormatInt(chatID, 10) }

func (p *Plugin) tgChat(userID string) (int64, bool) {
	id, ok, err := p.tgChatErr(userID)
	return id, ok && err == nil
}

// tgChatErr is tgChat that reports a KV read error. A missing key or an
// unparsable value is (0, false, nil).
func (p *Plugin) tgChatErr(userID string) (int64, bool, error) {
	b, appErr := p.API.KVGet(tgChatKey(userID))
	if appErr != nil {
		return 0, false, appErr
	}
	if len(b) == 0 {
		return 0, false, nil
	}
	id, err := strconv.ParseInt(string(b), 10, 64)
	if err != nil {
		return 0, false, nil
	}
	return id, true, nil
}

func (p *Plugin) tgLink(userID string, chatID int64) error {
	old, hadOld, err := p.tgChatErr(userID)
	if err != nil {
		return err
	}
	other, appErr := p.API.KVGet(tgUserKey(chatID))
	if appErr != nil {
		return appErr
	}
	if hadOld && old != chatID {
		if appErr := p.API.KVDelete(tgUserKey(old)); appErr != nil {
			return appErr
		}
	}
	if o := string(other); o != "" && o != userID {
		if appErr := p.API.KVDelete(tgChatKey(o)); appErr != nil {
			return appErr
		}
	}
	if appErr := p.API.KVSet(tgChatKey(userID), []byte(strconv.FormatInt(chatID, 10))); appErr != nil {
		return appErr
	}
	if appErr := p.API.KVSet(tgUserKey(chatID), []byte(userID)); appErr != nil {
		return appErr
	}
	return nil
}

func (p *Plugin) tgUnlink(userID string) error {
	chat, ok, err := p.tgChatErr(userID)
	if err != nil {
		return err
	}
	if !ok {
		return nil
	}
	if appErr := p.API.KVDelete(tgUserKey(chat)); appErr != nil {
		return appErr
	}
	if appErr := p.API.KVDelete(tgChatKey(userID)); appErr != nil {
		return appErr
	}
	return nil
}
