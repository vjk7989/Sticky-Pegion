package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const tgTestToken = "SECRET123"

func TestTelegramClientRequest(t *testing.T) {
	var gotPath, gotMethod string
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath, gotMethod = r.URL.Path, r.Method
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
		_, _ = io.WriteString(w, `{"ok":true,"result":{"username":"pigeon_bot"}}`)
	}))
	defer srv.Close()

	c := newTGClient(srv.URL, tgTestToken)
	name, err := c.getMe(context.Background())
	require.NoError(t, err)
	assert.Equal(t, "pigeon_bot", name)
	assert.Equal(t, "/bot"+tgTestToken+"/getMe", gotPath)
	assert.Equal(t, http.MethodPost, gotMethod)

	code, err := c.sendMessage(context.Background(), 42, "hi")
	require.NoError(t, err)
	assert.Equal(t, 200, code)
	assert.Equal(t, "/bot"+tgTestToken+"/sendMessage", gotPath)
	assert.EqualValues(t, 42, gotBody["chat_id"])
	assert.Equal(t, "hi", gotBody["text"])
	assert.Equal(t, map[string]any{"is_disabled": true}, gotBody["link_preview_options"])

	require.NoError(t, c.setWebhook(context.Background(), "https://x/y", "sec"))
	assert.Equal(t, "/bot"+tgTestToken+"/setWebhook", gotPath)
	assert.Equal(t, "https://x/y", gotBody["url"])
	assert.Equal(t, "sec", gotBody["secret_token"])
	assert.Equal(t, []any{"message"}, gotBody["allowed_updates"])
}

func TestTelegramClientDefaultBase(t *testing.T) {
	assert.Equal(t, telegramAPI, newTGClient("", "t").base)
}

func TestTelegramClientErrors(t *testing.T) {
	t.Run("ok false", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, `{"ok":false,"description":"nope"}`)
		}))
		defer srv.Close()
		code, err := newTGClient(srv.URL, tgTestToken).sendMessage(context.Background(), 1, "x")
		require.Error(t, err)
		assert.Equal(t, 200, code)
		assert.NotContains(t, err.Error(), tgTestToken)
	})
	t.Run("non-2xx", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer srv.Close()
		code, err := newTGClient(srv.URL, tgTestToken).sendMessage(context.Background(), 1, "x")
		require.Error(t, err)
		assert.Equal(t, 500, code)
		assert.NotContains(t, err.Error(), tgTestToken)
	})
	t.Run("unreachable", func(t *testing.T) {
		_, err := newTGClient("http://127.0.0.1:1", tgTestToken).sendMessage(context.Background(), 1, "x")
		require.Error(t, err)
		assert.NotContains(t, err.Error(), tgTestToken)
		assert.NotContains(t, err.Error(), "127.0.0.1")
	})
	t.Run("oversize response", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, `{"ok":true,"result":"`)
			_, _ = io.WriteString(w, strings.Repeat("a", 2<<20))
			_, _ = io.WriteString(w, `"}`)
		}))
		defer srv.Close()
		_, err := newTGClient(srv.URL, tgTestToken).sendMessage(context.Background(), 1, "x")
		require.Error(t, err)
		assert.NotContains(t, err.Error(), tgTestToken)
	})
}

func TestTelegramWebhookSecret(t *testing.T) {
	a := webhookSecret("tokA")
	assert.Equal(t, a, webhookSecret("tokA"))
	assert.Len(t, a, 64)
	assert.Regexp(t, "^[0-9a-f]{64}$", a)
	assert.NotEqual(t, a, webhookSecret("tokB"))
}

func TestTGKeys(t *testing.T) {
	assert.Equal(t, "tgcode_abc", tgCodeKey("abc"))
	assert.Equal(t, "tgchat_u1", tgChatKey("u1"))
	assert.Equal(t, "tguser_-100", tgUserKey(-100))
}

func TestTGLinkMovesChat(t *testing.T) {
	p, api := apiPlugin(t)
	api.On("KVGet", "tgchat_B").Return(nil, nil)
	api.On("KVGet", "tguser_7").Return([]byte("A"), nil)
	api.On("KVDelete", "tgchat_A").Return(nil)
	api.On("KVSet", "tgchat_B", []byte("7")).Return(nil)
	api.On("KVSet", "tguser_7", []byte("B")).Return(nil)
	require.NoError(t, p.tgLink("B", 7))
}

func TestTGLinkRelinkRemovesOldChat(t *testing.T) {
	p, api := apiPlugin(t)
	api.On("KVGet", "tgchat_U").Return([]byte("1"), nil)
	api.On("KVDelete", "tguser_1").Return(nil)
	api.On("KVGet", "tguser_2").Return(nil, nil)
	api.On("KVSet", "tgchat_U", []byte("2")).Return(nil)
	api.On("KVSet", "tguser_2", []byte("U")).Return(nil)
	require.NoError(t, p.tgLink("U", 2))
}

func TestTGChat(t *testing.T) {
	p, api := apiPlugin(t)
	api.On("KVGet", "tgchat_ok").Return([]byte("-55"), nil)
	api.On("KVGet", "tgchat_bad").Return([]byte("x"), nil)
	api.On("KVGet", "tgchat_none").Return(nil, nil)
	id, ok := p.tgChat("ok")
	assert.True(t, ok)
	assert.EqualValues(t, -55, id)
	_, ok = p.tgChat("bad")
	assert.False(t, ok)
	_, ok = p.tgChat("none")
	assert.False(t, ok)
}

func TestTGUnlink(t *testing.T) {
	t.Run("not linked", func(t *testing.T) {
		p, api := apiPlugin(t)
		api.On("KVGet", "tgchat_U").Return(nil, nil)
		assert.NoError(t, p.tgUnlink("U"))
	})
	t.Run("linked", func(t *testing.T) {
		p, api := apiPlugin(t)
		api.On("KVGet", "tgchat_U").Return([]byte("9"), nil)
		api.On("KVDelete", "tguser_9").Return(nil)
		api.On("KVDelete", "tgchat_U").Return(nil)
		assert.NoError(t, p.tgUnlink("U"))
	})
}
