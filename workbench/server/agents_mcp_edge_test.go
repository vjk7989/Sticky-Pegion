package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type mcpEdgeReq struct {
	method, path, ctype, body string
	at                        time.Time
}

// mcpEdgeAgents is a scripted Agents plugin. respond gets the 1-based count of
// requests made so far to the same path; a nil respond answers 200.
type mcpEdgeAgents struct {
	mu      sync.Mutex
	reqs    []mcpEdgeReq
	respond func(n int, path string) *http.Response
}

func (f *mcpEdgeAgents) PluginHTTP(r *http.Request) *http.Response {
	b, _ := io.ReadAll(r.Body)
	f.mu.Lock()
	f.reqs = append(f.reqs, mcpEdgeReq{method: r.Method, path: r.URL.Path, ctype: r.Header.Get("Content-Type"), body: string(b), at: time.Now()})
	n := 0
	for _, q := range f.reqs {
		if q.path == r.URL.Path {
			n++
		}
	}
	respond := f.respond
	f.mu.Unlock()
	if respond == nil {
		return mcpEdgeResp(http.StatusOK)
	}
	return respond(n, r.URL.Path)
}

func (f *mcpEdgeAgents) list(path string) []mcpEdgeReq {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []mcpEdgeReq
	for _, q := range f.reqs {
		if path == "" || q.path == path {
			out = append(out, q)
		}
	}
	return out
}

func mcpEdgeResp(code int) *http.Response {
	return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader("{}"))}
}

const (
	mcpEdgeRegister   = "/mattermost-ai/bridge/v1/mcp/register"
	mcpEdgeUnregister = "/mattermost-ai/bridge/v1/mcp/unregister"
)

// mcpEdgeLog counts logError calls by message.
type mcpEdgeLog struct {
	mu   sync.Mutex
	msgs []string
}

func (l *mcpEdgeLog) log(msg string, _ ...any) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.msgs = append(l.msgs, msg)
}

func (l *mcpEdgeLog) count(sub string) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	n := 0
	for _, m := range l.msgs {
		if strings.Contains(m, sub) {
			n++
		}
	}
	return n
}

// newMCPEdge builds a server with fast backoff (via the baseDelay/maxDelay
// fields) and stops it at cleanup.
func newMCPEdge(t *testing.T, respond func(n int, path string) *http.Response) (*agentsMCP, *mcpEdgeAgents, *mcpEdgeLog) {
	f := &mcpEdgeAgents{respond: respond}
	l := &mcpEdgeLog{}
	s := newAgentsMCP(f, l.log)
	s.baseDelay, s.maxDelay = time.Millisecond, 2*time.Millisecond
	t.Cleanup(func() { _ = s.stopRegistration() })
	return s, f, l
}

func mcpEdgeWait(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(2 * time.Millisecond)
	}
}

// mcpEdgeServe sends one request to the plugin router.
func mcpEdgeServe(p *Plugin, method, path, body string, hdr http.Header) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	for k, vs := range hdr {
		req.Header[k] = vs
	}
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	return w
}

func mcpEdgeHeaders(pluginID, user string) http.Header {
	h := http.Header{}
	h.Set("Content-Type", "application/json")
	h.Set("Accept", "application/json, text/event-stream")
	if pluginID != "-" {
		h["Mattermost-Plugin-Id"] = []string{pluginID}
	}
	if user != "" {
		h.Set("X-Mattermost-UserID", user)
	}
	return h
}

func mcpEdgeCall(tool string, args any) string {
	raw, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0", "id": 7, "method": "tools/call",
		"params": map[string]any{"name": tool, "arguments": args},
	})
	return string(raw)
}

type mcpEdgeResult struct {
	Result struct {
		IsError bool `json:"isError"`
		Content []struct {
			Text string `json:"text"`
		} `json:"content"`
		Structured json.RawMessage `json:"structuredContent"`
		Tools      []struct {
			Name string `json:"name"`
		} `json:"tools"`
	} `json:"result"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

func mcpEdgeDecode(t *testing.T, w *httptest.ResponseRecorder) mcpEdgeResult {
	t.Helper()
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	var r mcpEdgeResult
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &r), w.Body.String())
	return r
}

var mcpEdgeMethods = []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete, http.MethodHead, http.MethodOptions}

func TestAgentsMCPPluginIDMustMatchExactly(t *testing.T) {
	s, f, _ := newMCPEdge(t, nil)
	p := &Plugin{agentsMCP: s}
	ids := []string{
		"-", // header absent
		"",
		"Mattermost-AI",
		"MATTERMOST-AI",
		"mattermost-AI",
		"com.example",
		model.CoreServerPluginID,
		" mattermost-ai",
		"mattermost-ai ",
		"mattermost-ai\t",
		"mattermost-ai\n",
		"mattermost-ai,mattermost-ai",
		"mattermost-ai.evil",
		"mattermost",
		"sticky-pigeon-workbench",
	}
	for _, id := range ids {
		for _, m := range mcpEdgeMethods {
			hdr := mcpEdgeHeaders(id, "u1")
			assert.Equal(t, http.StatusForbidden, mcpEdgeServe(p, m, "/mcp", mcpInitBody, hdr).Code, "id %q %s", id, m)
			hdr.Set(agentsReregisterHeader, "1")
			w := mcpEdgeServe(p, m, "/mcp", "", hdr)
			assert.Equal(t, http.StatusForbidden, w.Code, "reregister id %q %s", id, m)
			assert.Empty(t, w.Header().Get(agentsReregisterHeader))
		}
	}
	// A normal client header does not stand in for the plugin header.
	hdr := mcpEdgeHeaders("-", "")
	hdr.Set("Mattermost-User-ID", "u1")
	assert.Equal(t, http.StatusForbidden, mcpEdgeServe(p, http.MethodPost, "/mcp", mcpInitBody, hdr).Code)
	time.Sleep(20 * time.Millisecond)
	assert.Empty(t, f.list(""), "a rejected reregister must not start registration")

	// The exact value is accepted.
	assert.Equal(t, http.StatusOK, mcpEdgeServe(p, http.MethodPost, "/mcp", mcpInitBody, mcpEdgeHeaders(agentsPluginID, "u1")).Code)
}

func TestAgentsMCPNotReadyAnyMethod(t *testing.T) {
	p := &Plugin{}
	for _, m := range mcpEdgeMethods {
		for _, id := range []string{"-", agentsPluginID} {
			assert.Equal(t, http.StatusServiceUnavailable, mcpEdgeServe(p, m, "/mcp", mcpInitBody, mcpEdgeHeaders(id, "u1")).Code, "%s %q", m, id)
		}
	}
}

func TestAgentsMCPRouteOnlyAtRoot(t *testing.T) {
	s, _, _ := newMCPEdge(t, nil)
	p, _ := apiPlugin(t)
	p.agentsMCP = s
	for _, path := range []string{"/api/v1/mcp", "/mcp/x", "/MCP"} {
		w := mcpEdgeServe(p, http.MethodPost, path, mcpInitBody, mcpEdgeHeaders(agentsPluginID, "u1"))
		assert.NotEqual(t, http.StatusOK, w.Code, path)
		assert.NotContains(t, w.Body.String(), "protocolVersion", path)
	}
}

// mcpEdgeToolPlugin wires the real tools onto a plugin with fake stores.
func mcpEdgeToolPlugin(t *testing.T) (*Plugin, *plugintest.API, *aiEdgeStore) {
	p, api, st := aiEdgePlugin(t)
	s, _, _ := newMCPEdge(t, nil)
	p.agentsMCP = s
	p.registerAITools(s)
	return p, api, st
}

func TestAgentsMCPUserFromHeaderOnly(t *testing.T) {
	p, api, st := mcpEdgeToolPlugin(t)
	aiEdgeSiteURL(api, nil)
	aiEdgeTeams(api, []*model.Team{{Id: teamID, Name: "alpha"}}, teamID)
	st.search[teamID] = aiEdgeIssues(1, "p1", 4)

	r := mcpEdgeDecode(t, mcpEdgeServe(p, http.MethodPost, "/mcp", mcpEdgeCall(toolSearchIssues, map[string]any{"query": "x"}), mcpEdgeHeaders(agentsPluginID, "u1")))
	require.Nil(t, r.Error)
	require.False(t, r.Result.IsError, "%+v", r.Result.Content)
	assert.JSONEq(t, `{"issues":[{"key":"ABC-4","title":"t4","status":"Todo","project":"Alpha","url":""}]}`, string(r.Result.Structured))
	api.AssertCalled(t, "GetTeamsForUser", "u1")

	// No X-Mattermost-UserID: tool error, no store or API call. The client
	// header Mattermost-User-ID and a user in the JSON body are ignored.
	before := len(st.callList())
	for _, hdr := range []http.Header{
		mcpEdgeHeaders(agentsPluginID, ""),
		mcpEdgeHeaders(agentsPluginID, "   "),
		func() http.Header {
			h := mcpEdgeHeaders(agentsPluginID, "")
			h.Set("Mattermost-User-ID", "u1")
			return h
		}(),
	} {
		for _, tool := range []string{toolSearchIssues, toolGetIssue} {
			r := mcpEdgeDecode(t, mcpEdgeServe(p, http.MethodPost, "/mcp", mcpEdgeCall(tool, map[string]any{"query": "x", "key": "ABC-4", "user_id": "u1"}), hdr))
			assert.True(t, r.Result.IsError || r.Error != nil, tool)
		}
	}
	assert.Len(t, st.callList(), before)
	api.AssertNumberOfCalls(t, "GetTeamsForUser", 1)
}

func TestAgentsMCPGetIssueForeignTeamOverWire(t *testing.T) {
	p, api, st := mcpEdgeToolPlugin(t)
	aiEdgeSiteURL(api, nil)
	aiEdgeTeams(api, []*model.Team{{Id: teamID, Name: "alpha"}, {Id: aiEdgeTeamB, Name: "beta"}}, teamID)
	st.byKey[aiEdgeTeamB+"/XYZ-1"] = &store.Issue{ID: "x1", ProjectID: "p2", Number: 1, Title: "secret"}
	text := func(key string) string {
		r := mcpEdgeDecode(t, mcpEdgeServe(p, http.MethodPost, "/mcp", mcpEdgeCall(toolGetIssue, map[string]any{"key": key}), mcpEdgeHeaders(agentsPluginID, "u1")))
		require.True(t, r.Result.IsError, key)
		require.NotEmpty(t, r.Result.Content)
		return r.Result.Content[0].Text
	}
	foreign, missing := text("XYZ-1"), text("NOPE-9")
	assert.Equal(t, missing, foreign)
	assert.NotContains(t, foreign, "secret")
}

func TestAgentsMCPToolsList(t *testing.T) {
	p, _, _ := mcpEdgeToolPlugin(t)
	r := mcpEdgeDecode(t, mcpEdgeServe(p, http.MethodPost, "/mcp", `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`, mcpEdgeHeaders(agentsPluginID, "u1")))
	var names []string
	for _, tl := range r.Result.Tools {
		names = append(names, tl.Name)
	}
	assert.ElementsMatch(t, []string{"search_issues", "get_issue"}, names)
}

func TestAgentsMCPRegistrationRequestExact(t *testing.T) {
	s, f, l := newMCPEdge(t, nil)
	s.startRegistrationAsync()
	mcpEdgeWait(t, "register", func() bool { return len(f.list(mcpEdgeRegister)) == 1 })
	q := f.list("")[0]
	assert.Equal(t, http.MethodPost, q.method)
	assert.Equal(t, mcpEdgeRegister, q.path)
	assert.Equal(t, "application/json", q.ctype)
	assert.JSONEq(t, `{"name":"Sticky Pigeon Workbench","path":"/mcp","enabled":false,"default_tool_policies":{"search_issues":"auto_run_in_dm","get_issue":"auto_run_in_dm"}}`, q.body)
	assert.Contains(t, q.body, `"enabled":false`)
	time.Sleep(20 * time.Millisecond)
	assert.Len(t, f.list(""), 1, "a 200 must end registration")
	assert.Zero(t, l.count(""))
}

func TestAgentsMCPRegisterRetriesThenSucceeds(t *testing.T) {
	for _, seq := range [][]int{
		{0}, // nil response
		{404},
		{429},
		{500},
		{502, 503, 504},
		{599},
		{0, 404, 429, 500, 503},
	} {
		t.Run(fmt.Sprint(seq), func(t *testing.T) {
			s, f, l := newMCPEdge(t, func(n int, path string) *http.Response {
				if path == mcpEdgeRegister && n <= len(seq) {
					if seq[n-1] == 0 {
						return nil
					}
					return mcpEdgeResp(seq[n-1])
				}
				return mcpEdgeResp(http.StatusOK)
			})
			s.startRegistrationAsync()
			mcpEdgeWait(t, "retries", func() bool { return len(f.list(mcpEdgeRegister)) == len(seq)+1 })
			time.Sleep(20 * time.Millisecond)
			assert.Len(t, f.list(mcpEdgeRegister), len(seq)+1)
			assert.Zero(t, l.count("permanently"))
		})
	}
}

func TestAgentsMCPRegisterPermanentFailureLoggedOnce(t *testing.T) {
	for _, code := range []int{300, 302, 400, 401, 403, 405, 409, 410, 413, 418, 428, 430, 499} {
		t.Run(fmt.Sprint(code), func(t *testing.T) {
			s, f, l := newMCPEdge(t, func(int, string) *http.Response { return mcpEdgeResp(code) })
			s.startRegistrationAsync()
			mcpEdgeWait(t, "permanent log", func() bool { return l.count("permanently") == 1 })
			time.Sleep(20 * time.Millisecond)
			assert.Len(t, f.list(mcpEdgeRegister), 1)
			assert.Equal(t, 1, l.count("permanently"))
			assert.Equal(t, 1, l.count(""))
		})
	}
}

func TestAgentsMCPRegisterBackoffGrows(t *testing.T) {
	const base = 15 * time.Millisecond
	s, f, _ := newMCPEdge(t, func(n int, path string) *http.Response {
		if path == mcpEdgeRegister && n <= 4 {
			return mcpEdgeResp(http.StatusServiceUnavailable)
		}
		return mcpEdgeResp(http.StatusOK)
	})
	s.baseDelay, s.maxDelay = base, time.Hour
	s.startRegistrationAsync()
	mcpEdgeWait(t, "5 attempts", func() bool { return len(f.list(mcpEdgeRegister)) == 5 })
	q := f.list(mcpEdgeRegister)
	for k := 1; k < len(q); k++ {
		want := base << (k - 1)
		assert.GreaterOrEqual(t, q[k].at.Sub(q[k-1].at), want, "gap %d", k)
	}
}

func TestAgentsMCPRegisterBackoffCapped(t *testing.T) {
	// Uncapped, ten failures from 4ms would wait about 4s; capped at 4ms, ~40ms.
	s, f, _ := newMCPEdge(t, func(n int, path string) *http.Response {
		if path == mcpEdgeRegister && n <= 10 {
			return mcpEdgeResp(http.StatusInternalServerError)
		}
		return mcpEdgeResp(http.StatusOK)
	})
	s.baseDelay, s.maxDelay = 4*time.Millisecond, 4*time.Millisecond
	start := time.Now()
	s.startRegistrationAsync()
	mcpEdgeWait(t, "11 attempts", func() bool { return len(f.list(mcpEdgeRegister)) == 11 })
	assert.Less(t, time.Since(start), 2*time.Second)
}

func TestAgentsMCPRegisterLongRetryLoggedOnce(t *testing.T) {
	s, f, l := newMCPEdge(t, func(n int, path string) *http.Response {
		if path == mcpEdgeRegister && n <= 20 {
			return nil
		}
		return mcpEdgeResp(http.StatusOK)
	})
	s.baseDelay, s.maxDelay = time.Millisecond, time.Millisecond
	s.startRegistrationAsync()
	mcpEdgeWait(t, "21 attempts", func() bool { return len(f.list(mcpEdgeRegister)) == 21 })
	assert.Equal(t, 1, l.count("keep retrying"))
	assert.Zero(t, l.count("permanently"))
}

func TestAgentsMCPReregisterMethodsAndStop(t *testing.T) {
	s, f, _ := newMCPEdge(t, nil)
	p := &Plugin{agentsMCP: s}
	hdr := mcpEdgeHeaders(agentsPluginID, "")
	hdr.Set(agentsReregisterHeader, "1")
	for _, m := range []string{http.MethodGet, http.MethodPut, http.MethodPatch, http.MethodDelete, http.MethodHead} {
		assert.Equal(t, http.StatusMethodNotAllowed, mcpEdgeServe(p, m, "/mcp", "", hdr).Code, m)
	}
	time.Sleep(20 * time.Millisecond)
	assert.Empty(t, f.list(""), "405 must not register")

	w := mcpEdgeServe(p, http.MethodPost, "/mcp", "", hdr)
	assert.Equal(t, http.StatusAccepted, w.Code)
	assert.Equal(t, "accepted", w.Header().Get(agentsReregisterHeader))
	mcpEdgeWait(t, "register", func() bool { return len(f.list(mcpEdgeRegister)) == 1 })

	require.NoError(t, s.stopRegistration())
	n := len(f.list(""))
	for range 3 {
		w = mcpEdgeServe(p, http.MethodPost, "/mcp", "", hdr)
		assert.Equal(t, http.StatusGone, w.Code)
		assert.Equal(t, "stopped", w.Header().Get(agentsReregisterHeader))
	}
	assert.Equal(t, http.StatusMethodNotAllowed, mcpEdgeServe(p, http.MethodGet, "/mcp", "", hdr).Code)
	time.Sleep(20 * time.Millisecond)
	assert.Len(t, f.list(""), n, "no request after stop")
	assert.Len(t, f.list(mcpEdgeRegister), 1)
}

func TestAgentsMCPReregisterWhileRegistering(t *testing.T) {
	release := make(chan struct{})
	s, f, _ := newMCPEdge(t, func(n int, path string) *http.Response {
		if path == mcpEdgeRegister && n == 1 {
			<-release
		}
		return mcpEdgeResp(http.StatusOK)
	})
	p := &Plugin{agentsMCP: s}
	hdr := mcpEdgeHeaders(agentsPluginID, "")
	hdr.Set(agentsReregisterHeader, "1")
	s.startRegistrationAsync()
	mcpEdgeWait(t, "first register in flight", func() bool { return len(f.list(mcpEdgeRegister)) == 1 })
	// Several asks while one is in flight collapse into one more attempt.
	for range 3 {
		assert.Equal(t, http.StatusAccepted, mcpEdgeServe(p, http.MethodPost, "/mcp", "", hdr).Code)
	}
	close(release)
	mcpEdgeWait(t, "second register", func() bool { return len(f.list(mcpEdgeRegister)) == 2 })
	time.Sleep(30 * time.Millisecond)
	assert.Len(t, f.list(mcpEdgeRegister), 2)

	// Once idle, a new ask starts a fresh run.
	assert.Equal(t, http.StatusAccepted, mcpEdgeServe(p, http.MethodPost, "/mcp", "", hdr).Code)
	mcpEdgeWait(t, "third register", func() bool { return len(f.list(mcpEdgeRegister)) == 3 })
}

func TestAgentsMCPStopSendsOneUnregister(t *testing.T) {
	s, f, _ := newMCPEdge(t, nil)
	s.startRegistrationAsync()
	mcpEdgeWait(t, "register", func() bool { return len(f.list(mcpEdgeRegister)) == 1 })
	require.NoError(t, s.stopRegistration())
	u := f.list(mcpEdgeUnregister)
	require.Len(t, u, 1)
	assert.Equal(t, http.MethodPost, u[0].method)
	assert.Equal(t, "application/json", u[0].ctype)
	assert.Contains(t, u[0].body, `"path":"/mcp"`)
	all := f.list("")
	assert.Equal(t, mcpEdgeUnregister, all[len(all)-1].path, "unregister is the last request")
}

func TestAgentsMCPStopDuringEndlessRetry(t *testing.T) {
	s, f, _ := newMCPEdge(t, func(_ int, path string) *http.Response {
		if path == mcpEdgeRegister {
			return mcpEdgeResp(http.StatusServiceUnavailable)
		}
		return mcpEdgeResp(http.StatusOK)
	})
	s.startRegistrationAsync()
	mcpEdgeWait(t, "retrying", func() bool { return len(f.list(mcpEdgeRegister)) >= 3 })
	start := time.Now()
	require.NoError(t, s.stopRegistration())
	assert.Less(t, time.Since(start), agentsUnregisterTimeout, "stop must not wait for the retry loop")
	n := len(f.list(mcpEdgeRegister))
	time.Sleep(30 * time.Millisecond)
	assert.Len(t, f.list(mcpEdgeRegister), n, "retries continue after stop")
	assert.Len(t, f.list(mcpEdgeUnregister), 1)
}

func TestAgentsMCPStopEdges(t *testing.T) {
	// Never started: still one unregister.
	s, f, _ := newMCPEdge(t, nil)
	require.NoError(t, s.stopRegistration())
	assert.Len(t, f.list(mcpEdgeUnregister), 1)
	assert.Empty(t, f.list(mcpEdgeRegister))
	assert.False(t, s.startRegistration(), "start after stop")
	time.Sleep(10 * time.Millisecond)
	assert.Empty(t, f.list(mcpEdgeRegister))

	// Unregister failures are returned, not swallowed.
	s, _, _ = newMCPEdge(t, func(int, string) *http.Response { return nil })
	require.Error(t, s.stopRegistration())
	s, _, _ = newMCPEdge(t, func(int, string) *http.Response { return mcpEdgeResp(http.StatusBadRequest) })
	require.Error(t, s.stopRegistration())

	// No plugin API: an error, not a panic.
	s = newAgentsMCP(nil, nil)
	require.Error(t, s.stopRegistration())
}

func TestOnActivateMigrateErrorNoMCP(t *testing.T) {
	boom := errors.New("migrate boom")
	p, api := apiPlugin(t) // strict: any API call (PluginHTTP, LogError) fails
	p.migrate = func() error { return boom }
	require.ErrorIs(t, p.OnActivate(), boom)
	assert.Nil(t, p.agentsMCP)
	time.Sleep(20 * time.Millisecond)
	api.AssertNotCalled(t, "PluginHTTP", mock.Anything)
	assert.Equal(t, http.StatusServiceUnavailable, mcpEdgeServe(p, http.MethodPost, "/mcp", mcpInitBody, mcpEdgeHeaders(agentsPluginID, "u1")).Code)
	require.NoError(t, p.OnDeactivate())
}

func TestOnActivateStartsMCPAndOnDeactivateUnregisters(t *testing.T) {
	p, api := apiPlugin(t)
	p.migrate = func() error { return nil }
	paths := make(chan string, 16)
	api.On("PluginHTTP", mock.Anything).Run(func(args mock.Arguments) {
		paths <- args.Get(0).(*http.Request).URL.Path
	}).Return(func(*http.Request) *http.Response { return mcpEdgeResp(http.StatusOK) })
	require.NoError(t, p.OnActivate())
	require.NotNil(t, p.agentsMCP)
	select {
	case got := <-paths:
		assert.Equal(t, mcpEdgeRegister, got)
	case <-time.After(5 * time.Second):
		t.Fatal("OnActivate did not register")
	}
	r := mcpEdgeDecode(t, mcpEdgeServe(p, http.MethodPost, "/mcp", `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`, mcpEdgeHeaders(agentsPluginID, "u1")))
	assert.Len(t, r.Result.Tools, 2)

	require.NoError(t, p.OnDeactivate())
	select {
	case got := <-paths:
		assert.Equal(t, mcpEdgeUnregister, got)
	case <-time.After(time.Second):
		t.Fatal("OnDeactivate did not unregister")
	}
	assert.Empty(t, paths)
}

func TestOnDeactivateNilSafe(t *testing.T) {
	require.NoError(t, (&Plugin{}).OnDeactivate())

	p, api := apiPlugin(t)
	require.NoError(t, p.OnDeactivate())
	api.AssertNotCalled(t, "PluginHTTP", mock.Anything)

	// A failed unregister is logged once and not returned.
	p, api = apiPlugin(t)
	p.agentsMCP = newAgentsMCP(&mcpEdgeAgents{respond: func(int, string) *http.Response { return nil }}, nil)
	api.On("LogError", "workbench MCP unregister from Agents failed", "error", mock.Anything).Return().Once()
	require.NoError(t, p.OnDeactivate())
}
