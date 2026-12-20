package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

const githubAPI = "https://api.github.com"

type ghClient struct {
	base, token string
	hc          *http.Client
}

func newGHClient(base, token string) *ghClient {
	if base == "" {
		base = githubAPI
	}
	return &ghClient{base: base, token: token, hc: &http.Client{Timeout: 10 * time.Second}}
}

// ghIssue is the subset of a GitHub issue the sync uses; the webhook payload
// decoder reuses it.
type ghIssue struct {
	Number      int64           `json:"number"`
	Title       string          `json:"title"`
	Body        *string         `json:"body"`
	State       string          `json:"state"`
	StateReason string          `json:"state_reason"`
	UpdatedAt   string          `json:"updated_at"`
	PullRequest json.RawMessage `json:"pull_request"`
}

// ghError carries only the operation and status, never the body, token or host.
type ghError struct {
	op          string
	status      int
	rateLimited bool
}

func (e *ghError) Error() string { return fmt.Sprintf("github %s: status %d", e.op, e.status) }

// ghStatus extracts the HTTP status and rate-limit flag from err, if it is a *ghError.
func ghStatus(err error) (status int, rateLimited bool) {
	var ge *ghError
	if errors.As(err, &ge) {
		return ge.status, ge.rateLimited
	}
	return 0, false
}

// do sends one request. Errors never include the URL, body, token or host.
func (c *ghClient) do(ctx context.Context, op, method, path string, in, out any) error {
	var rd io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return fmt.Errorf("github %s: bad request", op)
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, rd)
	if err != nil {
		return fmt.Errorf("github %s: request failed", op)
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	req.Header.Set("User-Agent", "sticky-pigeon-workbench")
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.hc.Do(req)
	if err != nil {
		return fmt.Errorf("github %s: request failed", op)
	}
	defer resp.Body.Close()
	code := resp.StatusCode
	if code < 200 || code > 299 {
		limited := code == http.StatusTooManyRequests ||
			(code == http.StatusForbidden &&
				(resp.Header.Get("X-RateLimit-Remaining") == "0" || resp.Header.Get("Retry-After") != ""))
		return &ghError{op: op, status: code, rateLimited: limited}
	}
	if out == nil {
		return nil
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(out); err != nil {
		return fmt.Errorf("github %s: bad response", op)
	}
	return nil
}

func repoPath(owner, repo string) string {
	return "/repos/" + url.PathEscape(owner) + "/" + url.PathEscape(repo)
}

func (c *ghClient) getRepo(ctx context.Context, owner, repo string) (string, error) {
	var r struct {
		FullName string `json:"full_name"`
	}
	if err := c.do(ctx, "getRepo", http.MethodGet, repoPath(owner, repo), nil, &r); err != nil {
		return "", err
	}
	return r.FullName, nil
}

func (c *ghClient) createHook(ctx context.Context, owner, repo, hookURL, secret string) (int64, error) {
	in := map[string]any{
		"name":   "web",
		"active": true,
		"events": []string{"issues"},
		"config": map[string]string{
			"url":          hookURL,
			"content_type": "json",
			"secret":       secret,
			"insecure_ssl": "0",
		},
	}
	var h struct {
		ID int64 `json:"id"`
	}
	if err := c.do(ctx, "createHook", http.MethodPost, repoPath(owner, repo)+"/hooks", in, &h); err != nil {
		return 0, err
	}
	return h.ID, nil
}

func (c *ghClient) deleteHook(ctx context.Context, owner, repo string, id int64) error {
	return c.do(ctx, "deleteHook", http.MethodDelete, repoPath(owner, repo)+"/hooks/"+strconv.FormatInt(id, 10), nil, nil)
}

func (c *ghClient) createIssue(ctx context.Context, owner, repo, title, body string) (ghIssue, error) {
	var is ghIssue
	in := map[string]string{"title": title, "body": body}
	err := c.do(ctx, "createIssue", http.MethodPost, repoPath(owner, repo)+"/issues", in, &is)
	return is, err
}

func (c *ghClient) updateIssue(ctx context.Context, owner, repo string, number int64, title, body, state, stateReason string) (ghIssue, error) {
	in := map[string]string{"title": title, "body": body, "state": state}
	if stateReason != "" {
		in["state_reason"] = stateReason
	}
	var is ghIssue
	err := c.do(ctx, "updateIssue", http.MethodPatch, repoPath(owner, repo)+"/issues/"+strconv.FormatInt(number, 10), in, &is)
	return is, err
}
