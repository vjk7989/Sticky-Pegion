// Adapted from the Apache-2.0 licensed pluginmcp helper of the Mattermost
// Agents plugin (github.com/mattermost/mattermost-plugin-agents,
// external/pluginmcp: server.go, registration.go, context.go, tools.go,
// pluginmcp.go). Reduced to one file for the Sticky Pigeon workbench.

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	agentsPluginID = "mattermost-ai"

	agentsRegisterPath   = "/bridge/v1/mcp/register"
	agentsUnregisterPath = "/bridge/v1/mcp/unregister"

	// agentsReregisterHeader marks a POST from Agents asking us to register again.
	agentsReregisterHeader   = "X-Mattermost-Mcp-Reregister"
	agentsReregisterAccepted = "accepted"
	agentsReregisterStopped  = "stopped"

	agentsToolPolicyAutoRunInDM = "auto_run_in_dm"

	toolSearchIssues = "search_issues"
	toolGetIssue     = "get_issue"
)

// agentsUnregisterTimeout bounds the blocking unregister POST on deactivate.
const agentsUnregisterTimeout = 5 * time.Second

type agentsMCPUserKey struct{}

// mcpUserID returns the requesting user's ID set by the HTTP handler. Tools
// must call it first and return its error without touching any data.
func mcpUserID(ctx context.Context) (string, error) {
	id, _ := ctx.Value(agentsMCPUserKey{}).(string)
	id = strings.TrimSpace(id)
	if id == "" {
		return "", errors.New("no requesting user on this MCP call")
	}
	return id, nil
}

// agentsPluginHTTP is the plugin API subset needed for registration.
type agentsPluginHTTP interface {
	PluginHTTP(*http.Request) *http.Response
}

// agentsRegistration is the payload POSTed to the Agents register endpoint.
// Enabled is a plain bool so false is always sent (omitting it means enabled).
type agentsRegistration struct {
	Name                string            `json:"name"`
	Path                string            `json:"path"`
	Enabled             bool              `json:"enabled"`
	DefaultToolPolicies map[string]string `json:"default_tool_policies,omitempty"`
}

// agentsMCP is the workbench's MCP server for the Agents plugin.
type agentsMCP struct {
	server  *mcp.Server
	api     agentsPluginHTTP
	handler http.Handler

	baseDelay time.Duration
	maxDelay  time.Duration
	logError  func(msg string, kv ...any)

	regCtx    context.Context
	regCancel context.CancelFunc
	regWG     sync.WaitGroup

	regMu         sync.Mutex
	registering   bool
	registerAgain bool
}

// newAgentsMCP builds the server. logError may be nil.
func newAgentsMCP(api agentsPluginHTTP, logError func(msg string, kv ...any)) *agentsMCP {
	ctx, cancel := context.WithCancel(context.Background())
	if logError == nil {
		logError = func(string, ...any) {}
	}
	s := &agentsMCP{
		server:    mcp.NewServer(&mcp.Implementation{Name: manifestPluginIDForMCP, Version: "0.0.1"}, nil),
		api:       api,
		baseDelay: time.Second,
		maxDelay:  30 * time.Second,
		logError:  logError,
		regCtx:    ctx,
		regCancel: cancel,
	}
	s.handler = mcp.NewStreamableHTTPHandler(
		func(*http.Request) *mcp.Server { return s.server },
		// JSON responses: PluginHTTP buffers the whole response.
		&mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true, MaxRequestBodyBytes: mcp.DefaultMaxRequestBodyBytes},
	)
	return s
}

// manifestPluginIDForMCP is the MCP implementation name; informational only.
const manifestPluginIDForMCP = "sticky-pigeon-workbench"

// addAgentsMCPTool registers a typed tool on the server.
func addAgentsMCPTool[In, Out any](s *agentsMCP, tool *mcp.Tool, handler mcp.ToolHandlerFor[In, Out]) {
	mcp.AddTool(s.server, tool, handler)
}

// ServeHTTP serves the /mcp route. Only the Agents plugin may call it; the
// core sets Mattermost-Plugin-ID on inter-plugin requests and strips any
// client-sent value, so X-Mattermost-UserID is trusted only after that check.
func (s *agentsMCP) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Mattermost-Plugin-ID") != agentsPluginID {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	if r.Header.Get(agentsReregisterHeader) != "" {
		s.serveReregister(w, r)
		return
	}
	ctx := context.WithValue(r.Context(), agentsMCPUserKey{}, r.Header.Get("X-Mattermost-UserID"))
	s.handler.ServeHTTP(w, r.WithContext(ctx))
}

func (s *agentsMCP) serveReregister(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !s.startRegistration() {
		w.Header().Set(agentsReregisterHeader, agentsReregisterStopped)
		w.WriteHeader(http.StatusGone)
		return
	}
	w.Header().Set(agentsReregisterHeader, agentsReregisterAccepted)
	w.WriteHeader(http.StatusAccepted)
}

// startRegistrationAsync begins registering with Agents in the background,
// retrying with backoff until accepted, rejected permanently, or stopped.
func (s *agentsMCP) startRegistrationAsync() { s.startRegistration() }

// startRegistration starts the register goroutine or asks the running one to
// register once more. It reports false after stopRegistration.
func (s *agentsMCP) startRegistration() bool {
	s.regMu.Lock()
	defer s.regMu.Unlock()
	if s.regCtx.Err() != nil {
		return false
	}
	if s.registering {
		s.registerAgain = true
		return true
	}
	s.registering = true
	s.regWG.Add(1)
	go func() {
		defer s.regWG.Done()
		for {
			s.registerWithBackoff(s.regCtx)
			s.regMu.Lock()
			if !s.registerAgain || s.regCtx.Err() != nil {
				s.registering = false
				s.registerAgain = false
				s.regMu.Unlock()
				return
			}
			s.registerAgain = false
			s.regMu.Unlock()
		}
	}()
	return true
}

func (s *agentsMCP) payload() agentsRegistration {
	return agentsRegistration{
		Name:    "Sticky Pigeon Workbench",
		Path:    "/mcp",
		Enabled: false,
		DefaultToolPolicies: map[string]string{
			toolSearchIssues: agentsToolPolicyAutoRunInDM,
			toolGetIssue:     agentsToolPolicyAutoRunInDM,
		},
	}
}

func (s *agentsMCP) registerWithBackoff(ctx context.Context) {
	delay := s.baseDelay
	for attempt := 1; ; attempt++ {
		retriable, err := s.post(ctx, agentsRegisterPath, s.payload())
		if err == nil {
			return
		}
		if !retriable {
			s.logError("workbench MCP registration with Agents failed permanently", "error", err.Error())
			return
		}
		if attempt == 15 {
			s.logError("workbench MCP still unable to register with Agents, will keep retrying", "error", err.Error())
		}
		select {
		case <-time.After(delay):
		case <-ctx.Done():
			return
		}
		delay = min(delay*2, s.maxDelay)
	}
}

// post makes one attempt. 404/429/5xx and a nil response (Agents not
// installed or active) are retriable; other failures are permanent.
func (s *agentsMCP) post(ctx context.Context, path string, body any) (bool, error) {
	if s.api == nil {
		return false, errors.New("plugin API is required for registration")
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return false, fmt.Errorf("marshal payload: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "/"+agentsPluginID+path, bytes.NewReader(raw))
	if err != nil {
		return false, fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp := s.api.PluginHTTP(req)
	if resp == nil {
		return true, errors.New("PluginHTTP returned nil response (Agents plugin likely not loaded)")
	}
	defer resp.Body.Close()
	msg, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	switch {
	case resp.StatusCode == http.StatusOK:
		return false, nil
	case resp.StatusCode == http.StatusNotFound, resp.StatusCode == http.StatusTooManyRequests, resp.StatusCode >= 500:
		return true, fmt.Errorf("status %d: %s", resp.StatusCode, msg)
	default:
		return false, fmt.Errorf("status %d: %s", resp.StatusCode, msg)
	}
}

// stopRegistration cancels pending retries, waits (bounded) for an in-flight
// attempt, then posts one unregister. Call it from OnDeactivate.
func (s *agentsMCP) stopRegistration() error {
	s.regMu.Lock()
	s.regCancel()
	s.regMu.Unlock()

	done := make(chan struct{})
	go func() { s.regWG.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(agentsUnregisterTimeout):
	}

	ctx, cancel := context.WithTimeout(context.Background(), agentsUnregisterTimeout)
	defer cancel()
	_, err := s.post(ctx, agentsUnregisterPath, s.payload())
	return err
}
