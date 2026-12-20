package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

const tgEdgeToken = "987654:EDGE-token_Zx"

// tgEdgeNoToken asserts that s carries neither the token nor its /bot<token>
// URL segment.
func tgEdgeNoToken(t *testing.T, s string) {
	t.Helper()
	assert.NotContains(t, s, tgEdgeToken)
	assert.NotContains(t, s, "EDGE-token")
	assert.NotContains(t, s, "/bot")
}

func tgEdgeServe(t *testing.T, h http.HandlerFunc) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return srv
}

// --- request shape -----------------------------------------------------------

func TestTelegramEdgeAlwaysPostJSONToBotPath(t *testing.T) {
	type got struct{ method, path, ctype string }
	var mu sync.Mutex
	var seen []got
	srv := tgEdgeServe(t, func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, got{r.Method, r.URL.Path, r.Header.Get("Content-Type")})
		mu.Unlock()
		_, _ = io.WriteString(w, `{"ok":true,"result":{"username":"b"}}`)
	})
	c := newTGClient(srv.URL, tgEdgeToken)
	ctx := context.Background()
	_, err := c.getMe(ctx)
	require.NoError(t, err)
	require.NoError(t, c.setWebhook(ctx, "https://x/y", "s"))
	_, err = c.sendMessage(ctx, -1001234567890, "hi")
	require.NoError(t, err)

	require.Len(t, seen, 3)
	for i, m := range []string{"getMe", "setWebhook", "sendMessage"} {
		assert.Equal(t, http.MethodPost, seen[i].method, m)
		assert.Equal(t, "/bot"+tgEdgeToken+"/"+m, seen[i].path, m)
		assert.Equal(t, "application/json", seen[i].ctype, m)
	}
}

func TestTelegramEdgeSendMessageNegativeChatID(t *testing.T) {
	var raw []byte
	srv := tgEdgeServe(t, func(w http.ResponseWriter, r *http.Request) {
		raw, _ = io.ReadAll(r.Body)
		_, _ = io.WriteString(w, `{"ok":true,"result":{}}`)
	})
	_, err := newTGClient(srv.URL, tgEdgeToken).sendMessage(context.Background(), -1001234567890, "")
	require.NoError(t, err)
	// chat_id must go out as an exact JSON integer, not a float.
	assert.Contains(t, string(raw), `"chat_id":-1001234567890`)
	assert.NotContains(t, string(raw), "parse_mode")
}

func TestTelegramEdgeClientTimeout(t *testing.T) {
	c := newTGClient("http://example.invalid", tgEdgeToken)
	assert.Equal(t, 10*time.Second, c.hc.Timeout)
	assert.Equal(t, tgEdgeToken, c.token)
	assert.Equal(t, "http://example.invalid", c.base)
}

// --- token never surfaces in errors -----------------------------------------

func TestTelegramEdgeErrorsNeverCarryToken(t *testing.T) {
	cases := []struct {
		name string
		h    http.HandlerFunc
		code int
	}{
		{"500 with token in body", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = io.WriteString(w, `{"ok":false,"description":"bad bot `+tgEdgeToken+`"}`)
		}, 500},
		{"401", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusUnauthorized) }, 401},
		{"403", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusForbidden) }, 403},
		{"304", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNotModified) }, 304},
		{"ok false echoes token", func(w http.ResponseWriter, r *http.Request) {
			_, _ = io.WriteString(w, `{"ok":false,"error_code":400,"description":"Bad Request: `+r.URL.Path+` `+tgEdgeToken+`"}`)
		}, 200},
		{"ok missing", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, `{"result":{"username":"`+tgEdgeToken+`"}}`)
		}, 200},
		{"non-json 200 echoing token", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, "<html>"+tgEdgeToken+"</html>")
		}, 200},
		{"empty 200", func(w http.ResponseWriter, _ *http.Request) {}, 200},
		{"result wrong type for getMe", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, `{"ok":true,"result":"`+tgEdgeToken+`"}`)
		}, 200},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := tgEdgeServe(t, tc.h)
			c := newTGClient(srv.URL, tgEdgeToken)
			_, err := c.getMe(context.Background())
			require.Error(t, err)
			tgEdgeNoToken(t, err.Error())
			assert.True(t, strings.HasPrefix(err.Error(), "telegram getMe: "), err.Error())

			code, err := c.sendMessage(context.Background(), 1, "x")
			if tc.name == "result wrong type for getMe" {
				require.NoError(t, err) // sendMessage ignores the result
				return
			}
			require.Error(t, err)
			assert.Equal(t, tc.code, code)
			tgEdgeNoToken(t, err.Error())
		})
	}
}

func TestTelegramEdgeStatusErrorFormat(t *testing.T) {
	srv := tgEdgeServe(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadGateway) })
	_, err := newTGClient(srv.URL, tgEdgeToken).sendMessage(context.Background(), 1, "x")
	require.Error(t, err)
	assert.Equal(t, "telegram sendMessage: status 502", err.Error())
}

func TestTelegramEdgeOKFalseDescriptionNotSurfaced(t *testing.T) {
	srv := tgEdgeServe(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"ok":false,"description":"leak-marker `+tgEdgeToken+`"}`)
	})
	err := newTGClient(srv.URL, tgEdgeToken).setWebhook(context.Background(), "https://x", "s")
	require.Error(t, err)
	assert.NotContains(t, err.Error(), "leak-marker")
	tgEdgeNoToken(t, err.Error())
}

func TestTelegramEdgeUnreachableBase(t *testing.T) {
	for _, base := range []string{"http://127.0.0.1:1", "http://[::1]:1", "http://nonexistent.invalid"} {
		_, err := newTGClient(base, tgEdgeToken).getMe(context.Background())
		require.Error(t, err, base)
		tgEdgeNoToken(t, err.Error())
		assert.Equal(t, "telegram getMe: request failed", err.Error())
	}
}

func TestTelegramEdgeMalformedBaseOrToken(t *testing.T) {
	// url.Parse fails on these; its *url.Error would quote the whole URL.
	for _, tc := range []struct{ base, token string }{
		{"http://127.0.0.1:1", "SEC\nRET-" + tgEdgeToken},
		{"http://127.0.0.1:1", tgEdgeToken + "\x7f"},
		{"://no-scheme", tgEdgeToken},
		{"http://bad host", tgEdgeToken},
	} {
		_, err := newTGClient(tc.base, tc.token).sendMessage(context.Background(), 1, "x")
		require.Error(t, err, "%q", tc.base)
		assert.NotContains(t, err.Error(), "SEC")
		tgEdgeNoToken(t, err.Error())
	}
}

func TestTelegramEdgeRedirectToUnreachable(t *testing.T) {
	srv := tgEdgeServe(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://127.0.0.1:1"+r.URL.Path, http.StatusTemporaryRedirect)
	})
	_, err := newTGClient(srv.URL, tgEdgeToken).getMe(context.Background())
	require.Error(t, err)
	tgEdgeNoToken(t, err.Error())
}

func TestTelegramEdgeRedirectLoop(t *testing.T) {
	srv := tgEdgeServe(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, r.URL.Path, http.StatusFound)
	})
	_, err := newTGClient(srv.URL, tgEdgeToken).getMe(context.Background())
	require.Error(t, err)
	tgEdgeNoToken(t, err.Error())
	assert.NotContains(t, err.Error(), "redirects")
}

func TestTelegramEdgeContextTimeout(t *testing.T) {
	srv := tgEdgeServe(t, func(_ http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	})
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err := newTGClient(srv.URL, tgEdgeToken).getMe(ctx)
	require.Error(t, err)
	assert.Less(t, time.Since(start), 3*time.Second)
	tgEdgeNoToken(t, err.Error())
	assert.NotContains(t, err.Error(), "deadline")
}

func TestTelegramEdgeCanceledContext(t *testing.T) {
	srv := tgEdgeServe(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"ok":true,"result":{}}`)
	})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := newTGClient(srv.URL, tgEdgeToken).sendMessage(ctx, 1, "x")
	require.Error(t, err)
	tgEdgeNoToken(t, err.Error())
}

// --- 1 MiB read cap (both sides of the limit) -------------------------------

func tgEdgeBody(total int) string {
	const pre, suf = `{"ok":true,"result":"`, `"}`
	return pre + strings.Repeat("a", total-len(pre)-len(suf)) + suf
}

func TestTelegramEdgeReadCapBoundary(t *testing.T) {
	for _, tc := range []struct {
		name  string
		size  int
		wantE bool
	}{
		{"exactly 1 MiB", 1 << 20, false},
		{"1 MiB minus 1", 1<<20 - 1, false},
		{"1 MiB plus 1", 1<<20 + 1, true},
		{"8 MiB", 8 << 20, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := tgEdgeBody(tc.size)
			require.Len(t, body, tc.size)
			srv := tgEdgeServe(t, func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, body)
			})
			code, err := newTGClient(srv.URL, tgEdgeToken).sendMessage(context.Background(), 1, "x")
			assert.Equal(t, 200, code)
			if tc.wantE {
				require.Error(t, err)
				assert.Equal(t, "telegram sendMessage: bad response", err.Error())
			} else {
				require.NoError(t, err)
			}
		})
	}
}

func TestTelegramEdgeOversizeOKFalseNotReadPastCap(t *testing.T) {
	// ok:true only appears after the 1 MiB mark; a capped reader never sees it.
	body := `{"pad":"` + strings.Repeat("b", 1<<20) + `","ok":true,"result":{"username":"late"}}`
	srv := tgEdgeServe(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, body) })
	name, err := newTGClient(srv.URL, tgEdgeToken).getMe(context.Background())
	require.Error(t, err)
	assert.Empty(t, name)
}

// --- webhook secret ---------------------------------------------------------

func TestTelegramEdgeWebhookSecretKnownVectors(t *testing.T) {
	// hex(HMAC-SHA256(key=token, msg="workbench-telegram-webhook")), computed independently.
	assert.Equal(t, "43448c591f2eadc61c26286dc75defe39c3b35436bb528fbdd613c9d8e6c13f3", webhookSecret(""))
	assert.Equal(t, "3490894d77565bf4bd728a4873499ea8bd59f7526494272a95439c3ff3c9cf7c", webhookSecret("123:ABC"))
}

func TestTelegramEdgeWebhookSecretPerToken(t *testing.T) {
	tokens := []string{"", " ", "a", "A", "123:ABC", "123:ABC ", "123:ABD", tgEdgeToken, strings.Repeat("x", 4096)}
	seen := map[string]string{}
	for _, tok := range tokens {
		s := webhookSecret(tok)
		assert.Equal(t, s, webhookSecret(tok), "deterministic for %q", tok)
		assert.Regexp(t, "^[0-9a-f]{64}$", s)
		if prev, dup := seen[s]; dup {
			t.Errorf("tokens %q and %q share a secret", prev, tok)
		}
		seen[s] = tok
	}
	// The token (non-hex characters) never appears in its secret.
	assert.NotContains(t, webhookSecret(tgEdgeToken), tgEdgeToken)
}

// --- tgChat parsing ---------------------------------------------------------

func TestTGEdgeChatParsing(t *testing.T) {
	cases := []struct {
		raw  []byte
		want int64
		ok   bool
	}{
		{[]byte("-1001234567890"), -1001234567890, true}, // supergroup id
		{[]byte("-5"), -5, true},
		{[]byte("0"), 0, true},
		{[]byte("9223372036854775807"), 9223372036854775807, true},
		{[]byte("-9223372036854775808"), -9223372036854775808, true},
		{[]byte("9223372036854775808"), 0, false},
		{[]byte("-9223372036854775809"), 0, false},
		{[]byte("99999999999999999999999"), 0, false},
		{[]byte("12.5"), 0, false},
		{[]byte("1e3"), 0, false},
		{[]byte(" 5"), 0, false},
		{[]byte("5\n"), 0, false},
		{[]byte("0x10"), 0, false},
		{[]byte("abc"), 0, false},
		{[]byte(`"5"`), 0, false},
		{[]byte{}, 0, false},
		{nil, 0, false},
	}
	for i, tc := range cases {
		p, api := apiPlugin(t)
		user := "u" + strconv.Itoa(i)
		api.On("KVGet", "tgchat_"+user).Return(tc.raw, nil)
		id, ok := p.tgChat(user)
		assert.Equal(t, tc.ok, ok, "%q", tc.raw)
		assert.Equal(t, tc.want, id, "%q", tc.raw)
	}
}

func TestTGEdgeChatKVError(t *testing.T) {
	p, api := apiPlugin(t)
	api.On("KVGet", "tgchat_U").Return([]byte("7"), model.NewAppError("KVGet", "x", nil, "", 500))
	id, ok := p.tgChat("U")
	assert.False(t, ok)
	assert.Zero(t, id)
}

func TestTGEdgeKeysNegativeDistinct(t *testing.T) {
	assert.NotEqual(t, tgUserKey(-100), tgUserKey(100))
	assert.Equal(t, "tguser_-1001234567890", tgUserKey(-1001234567890))
	assert.Equal(t, "tguser_0", tgUserKey(0))
	assert.Equal(t, "tgchat_", tgChatKey(""))
}

// --- tgLink / tgUnlink against a stateful KV ---------------------------------

type tgEdgeKV struct {
	mu   sync.Mutex
	m    map[string]string
	fail map[string]bool // "get:<key>", "set:<key>", "del:<key>"
	ops  []string
}

func (kv *tgEdgeKV) snapshot() map[string]string {
	kv.mu.Lock()
	defer kv.mu.Unlock()
	out := map[string]string{}
	for k, v := range kv.m {
		out[k] = v
	}
	return out
}

func tgEdgeKVPlugin(t *testing.T, seed map[string]string) (*Plugin, *tgEdgeKV) {
	t.Helper()
	p, api := apiPlugin(t)
	kv := &tgEdgeKV{m: map[string]string{}, fail: map[string]bool{}}
	for k, v := range seed {
		kv.m[k] = v
	}
	boom := func(op string) *model.AppError { return model.NewAppError(op, "kv.fail", nil, "", 500) }
	api.On("KVGet", mock.Anything).Return(func(k string) ([]byte, *model.AppError) {
		kv.mu.Lock()
		defer kv.mu.Unlock()
		kv.ops = append(kv.ops, "get:"+k)
		if kv.fail["get:"+k] {
			return nil, boom("KVGet")
		}
		v, ok := kv.m[k]
		if !ok {
			return nil, nil
		}
		return []byte(v), nil
	}).Maybe()
	api.On("KVSet", mock.Anything, mock.Anything).Return(func(k string, v []byte) *model.AppError {
		kv.mu.Lock()
		defer kv.mu.Unlock()
		kv.ops = append(kv.ops, "set:"+k)
		if kv.fail["set:"+k] {
			return boom("KVSet")
		}
		kv.m[k] = string(v)
		return nil
	}).Maybe()
	api.On("KVDelete", mock.Anything).Return(func(k string) *model.AppError {
		kv.mu.Lock()
		defer kv.mu.Unlock()
		kv.ops = append(kv.ops, "del:"+k)
		if kv.fail["del:"+k] {
			return boom("KVDelete")
		}
		delete(kv.m, k)
		return nil
	}).Maybe()
	return p, kv
}

// tgEdgePairProblems lists every broken chat<->user pair in a KV snapshot.
func tgEdgePairProblems(m map[string]string) []string {
	var probs []string
	byChat := map[string][]string{}
	for k, v := range m {
		switch {
		case strings.HasPrefix(k, "tgchat_"):
			u := strings.TrimPrefix(k, "tgchat_")
			byChat[v] = append(byChat[v], u)
			if m["tguser_"+v] != u {
				probs = append(probs, fmt.Sprintf("%s=%s but tguser_%s=%q", k, v, v, m["tguser_"+v]))
			}
		case strings.HasPrefix(k, "tguser_"):
			c := strings.TrimPrefix(k, "tguser_")
			if m["tgchat_"+v] != c {
				probs = append(probs, fmt.Sprintf("%s=%s but tgchat_%s=%q", k, v, v, m["tgchat_"+v]))
			}
		}
	}
	for c, us := range byChat {
		if len(us) > 1 {
			sort.Strings(us)
			probs = append(probs, fmt.Sprintf("chat %s forwarded for several users %v", c, us))
		}
	}
	sort.Strings(probs)
	return probs
}

// tgEdgeSharedChat reports chats that two forward keys point to (the
// privacy-relevant breakage: one user's snippets reaching another's chat).
func tgEdgeSharedChat(m map[string]string) []string {
	byChat := map[string]int{}
	var out []string
	for k, v := range m {
		if strings.HasPrefix(k, "tgchat_") {
			byChat[v]++
			if byChat[v] == 2 {
				out = append(out, v)
			}
		}
	}
	return out
}

func TestTGEdgeLinkFresh(t *testing.T) {
	p, kv := tgEdgeKVPlugin(t, nil)
	require.NoError(t, p.tgLink("U", 7))
	assert.Equal(t, map[string]string{"tgchat_U": "7", "tguser_7": "U"}, kv.snapshot())
}

func TestTGEdgeLinkSameChatAgain(t *testing.T) {
	seed := map[string]string{"tgchat_U": "7", "tguser_7": "U"}
	p, kv := tgEdgeKVPlugin(t, seed)
	require.NoError(t, p.tgLink("U", 7))
	assert.Equal(t, seed, kv.snapshot())
	for _, op := range kv.ops {
		assert.False(t, strings.HasPrefix(op, "del:"), "relinking the same chat must not delete: %v", kv.ops)
	}
}

func TestTGEdgeLinkUserMovesToNewChat(t *testing.T) {
	p, kv := tgEdgeKVPlugin(t, map[string]string{"tgchat_U": "1", "tguser_1": "U"})
	require.NoError(t, p.tgLink("U", 2))
	assert.Equal(t, map[string]string{"tgchat_U": "2", "tguser_2": "U"}, kv.snapshot())
}

func TestTGEdgeLinkChatMovesToOtherUser(t *testing.T) {
	p, kv := tgEdgeKVPlugin(t, map[string]string{"tgchat_A": "7", "tguser_7": "A"})
	require.NoError(t, p.tgLink("B", 7))
	assert.Equal(t, map[string]string{"tgchat_B": "7", "tguser_7": "B"}, kv.snapshot())
}

func TestTGEdgeLinkBothSidesReplaced(t *testing.T) {
	p, kv := tgEdgeKVPlugin(t, map[string]string{
		"tgchat_A": "7", "tguser_7": "A",
		"tgchat_B": "5", "tguser_5": "B",
		"tgchat_C": "9", "tguser_9": "C",
	})
	require.NoError(t, p.tgLink("B", 7))
	assert.Equal(t, map[string]string{"tgchat_B": "7", "tguser_7": "B", "tgchat_C": "9", "tguser_9": "C"}, kv.snapshot())
}

func TestTGEdgeLinkNegativeGroupIDs(t *testing.T) {
	p, kv := tgEdgeKVPlugin(t, map[string]string{"tgchat_A": "-1001234567890", "tguser_-1001234567890": "A"})
	require.NoError(t, p.tgLink("A", -42))
	assert.Equal(t, map[string]string{"tgchat_A": "-42", "tguser_-42": "A"}, kv.snapshot())
	require.NoError(t, p.tgLink("B", -42))
	assert.Equal(t, map[string]string{"tgchat_B": "-42", "tguser_-42": "B"}, kv.snapshot())
}

func TestTGEdgeLinkChurnKeepsOneToOne(t *testing.T) {
	p, kv := tgEdgeKVPlugin(t, nil)
	users := []string{"A", "B", "C"}
	chats := []int64{1, -2, 3, 1 << 40}
	for i := 0; i < 60; i++ {
		u, c := users[(i*7)%3], chats[(i*5)%4]
		if i%11 == 10 {
			require.NoError(t, p.tgUnlink(u))
		} else {
			require.NoError(t, p.tgLink(u, c))
			got, ok := p.tgChat(u)
			require.True(t, ok)
			require.Equal(t, c, got)
		}
		require.Empty(t, tgEdgePairProblems(kv.snapshot()), "step %d", i)
	}
}

func TestTGEdgeUnlinkRemovesBothKeys(t *testing.T) {
	p, kv := tgEdgeKVPlugin(t, map[string]string{"tgchat_U": "-7", "tguser_-7": "U", "tgchat_V": "8", "tguser_8": "V"})
	require.NoError(t, p.tgUnlink("U"))
	assert.Equal(t, map[string]string{"tgchat_V": "8", "tguser_8": "V"}, kv.snapshot())
	require.NoError(t, p.tgUnlink("U")) // second unlink is a no-op
	assert.Equal(t, map[string]string{"tgchat_V": "8", "tguser_8": "V"}, kv.snapshot())
}

func TestTGEdgeUnlinkCorruptChatValue(t *testing.T) {
	p, kv := tgEdgeKVPlugin(t, map[string]string{"tgchat_U": "garbage"})
	require.NoError(t, p.tgUnlink("U"))
	t.Logf("after unlink with unparsable tgchat_U: %v", kv.snapshot())
}

// Each KV write/delete failure during a two-sided replacement must surface as
// an error and must never leave two users forwarding to one chat. Pair
// consistency after the failure is logged (the AC does not require atomicity).
func TestTGEdgeLinkKVFailures(t *testing.T) {
	seed := map[string]string{"tgchat_A": "7", "tguser_7": "A", "tgchat_B": "5", "tguser_5": "B"}
	for _, f := range []string{"del:tguser_5", "get:tguser_7", "del:tgchat_A", "set:tgchat_B", "set:tguser_7"} {
		t.Run(f, func(t *testing.T) {
			p, kv := tgEdgeKVPlugin(t, seed)
			kv.fail[f] = true
			require.Error(t, p.tgLink("B", 7))
			snap := kv.snapshot()
			assert.Empty(t, tgEdgeSharedChat(snap), "%v", snap)
			t.Logf("fail %s -> state %v problems %v", f, snap, tgEdgePairProblems(snap))
		})
	}
}

func TestTGEdgeUnlinkKVFailures(t *testing.T) {
	seed := map[string]string{"tgchat_U": "9", "tguser_9": "U"}
	for _, f := range []string{"del:tguser_9", "del:tgchat_U"} {
		t.Run(f, func(t *testing.T) {
			p, kv := tgEdgeKVPlugin(t, seed)
			kv.fail[f] = true
			require.Error(t, p.tgUnlink("U"))
			t.Logf("fail %s -> state %v problems %v", f, kv.snapshot(), tgEdgePairProblems(kv.snapshot()))
		})
	}
}

// A failed read of the user's own chat key must not be taken as "not linked".
// tgUnlink returning nil here makes DELETE /telegram answer 204 while snippets
// keep flowing to the chat.
func TestTGEdgeUnlinkReadErrorNotSilent(t *testing.T) {
	p, kv := tgEdgeKVPlugin(t, map[string]string{"tgchat_U": "9", "tguser_9": "U"})
	kv.fail["get:tgchat_U"] = true
	err := p.tgUnlink("U")
	assert.Error(t, err, "tgUnlink reported success but the link is still stored: %v", kv.snapshot())
}

// Same for tgLink: treating a read error as "no old chat" leaves the old
// reverse key behind (tguser_1=U), so a later link of chat 1 by someone else
// deletes U's new forward key.
func TestTGEdgeLinkReadErrorNotSilent(t *testing.T) {
	p, kv := tgEdgeKVPlugin(t, map[string]string{"tgchat_U": "1", "tguser_1": "U"})
	kv.fail["get:tgchat_U"] = true
	err := p.tgLink("U", 2)
	snap := kv.snapshot()
	if err == nil {
		assert.Empty(t, tgEdgePairProblems(snap), "tgLink succeeded but left broken pairs")
	}
}

// Sanity: the KV fake round-trips JSON-free byte values verbatim.
func TestTGEdgeKVFakeSanity(t *testing.T) {
	p, kv := tgEdgeKVPlugin(t, nil)
	require.NoError(t, p.tgLink("u", -1))
	b, _ := json.Marshal(kv.snapshot())
	assert.JSONEq(t, `{"tgchat_u":"-1","tguser_-1":"u"}`, string(b))
}
