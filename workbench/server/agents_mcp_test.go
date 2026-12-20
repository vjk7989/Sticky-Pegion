package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

type fakeAgentsHTTP struct {
	reqs chan string
}

func (f *fakeAgentsHTTP) PluginHTTP(r *http.Request) *http.Response {
	b, _ := io.ReadAll(r.Body)
	select {
	case f.reqs <- r.URL.Path + " " + string(b):
	default:
	}
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader("{}"))}
}

func mcpRequest(p *Plugin, method, body string, hdr map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "/mcp", strings.NewReader(body))
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	return w
}

const mcpInitBody = `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}`

func newMCPPlugin(t *testing.T) (*Plugin, *fakeAgentsHTTP) {
	f := &fakeAgentsHTTP{reqs: make(chan string, 8)}
	p := &Plugin{agentsMCP: newAgentsMCP(f, nil)}
	t.Cleanup(func() { _ = p.agentsMCP.stopRegistration() })
	return p, f
}

func TestAgentsMCPRejectsWrongPluginID(t *testing.T) {
	p, _ := newMCPPlugin(t)
	for _, id := range []string{"", "com.example", "Mattermost-AI"} {
		hdr := map[string]string{}
		if id != "" {
			hdr["Mattermost-Plugin-ID"] = id
		}
		w := mcpRequest(p, http.MethodPost, mcpInitBody, hdr)
		require.Equal(t, http.StatusForbidden, w.Code, "id %q", id)
	}
}

func TestAgentsMCPInitialize(t *testing.T) {
	p, _ := newMCPPlugin(t)
	w := mcpRequest(p, http.MethodPost, mcpInitBody, map[string]string{
		"Mattermost-Plugin-ID": "mattermost-ai",
		"Content-Type":         "application/json",
		"Accept":               "application/json, text/event-stream",
	})
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	require.Contains(t, w.Header().Get("Content-Type"), "application/json")
	require.Contains(t, w.Body.String(), `"protocolVersion"`)
}

func TestAgentsMCPReregister(t *testing.T) {
	p, f := newMCPPlugin(t)
	hdr := map[string]string{"Mattermost-Plugin-ID": "mattermost-ai", "X-Mattermost-Mcp-Reregister": "1"}
	require.Equal(t, http.StatusAccepted, mcpRequest(p, http.MethodPost, "", hdr).Code)
	require.Equal(t, http.StatusMethodNotAllowed, mcpRequest(p, http.MethodGet, "", hdr).Code)
	select {
	case <-f.reqs:
	case <-time.After(5 * time.Second):
		t.Fatal("no registration sent")
	}
}

func TestAgentsMCPNilServer(t *testing.T) {
	w := mcpRequest(&Plugin{}, http.MethodPost, mcpInitBody, map[string]string{"Mattermost-Plugin-ID": "mattermost-ai"})
	require.Equal(t, http.StatusServiceUnavailable, w.Code)
}

func TestAgentsMCPRegistrationPayload(t *testing.T) {
	p, f := newMCPPlugin(t)
	p.agentsMCP.startRegistrationAsync()
	var got string
	select {
	case got = <-f.reqs:
	case <-time.After(5 * time.Second):
		t.Fatal("no registration sent")
	}
	path, body, _ := strings.Cut(got, " ")
	require.True(t, strings.HasPrefix(path, "/mattermost-ai/"), path)
	var reg struct {
		Name     string            `json:"name"`
		Path     string            `json:"path"`
		Enabled  *bool             `json:"enabled"`
		Policies map[string]string `json:"default_tool_policies"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &reg))
	require.Contains(t, body, `"enabled":false`)
	require.Equal(t, "Sticky Pigeon Workbench", reg.Name)
	require.Equal(t, "/mcp", reg.Path)
	require.Equal(t, map[string]string{"search_issues": "auto_run_in_dm", "get_issue": "auto_run_in_dm"}, reg.Policies)
}
