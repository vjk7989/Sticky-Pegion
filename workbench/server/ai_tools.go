package main

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	aiSearchLimit     = 20
	aiDescriptionRune = 4000
)

var errAIIssueNotFound = errors.New("issue not found")

type searchIssuesIn struct {
	Query string `json:"query" jsonschema:"text to look for in issue titles and descriptions, or an issue key such as ABC-12"`
}

type aiIssue struct {
	Key      string `json:"key" jsonschema:"issue key, for example ABC-12"`
	Title    string `json:"title" jsonschema:"issue title"`
	Status   string `json:"status" jsonschema:"name of the issue's current status"`
	Project  string `json:"project" jsonschema:"name of the project the issue belongs to"`
	URL      string `json:"url" jsonschema:"link to open the issue in the workbench; empty if the site URL is not configured"`
	Assignee string `json:"assignee,omitempty" jsonschema:"username of the assignee; empty if unassigned"`
	// Description is only set by get_issue.
	Description string `json:"description,omitempty" jsonschema:"issue description, cut to 4000 characters"`
}

type searchIssuesOut struct {
	Issues []aiIssue `json:"issues" jsonschema:"matching issues, at most 20"`
}

type getIssueIn struct {
	Key string `json:"key" jsonschema:"issue key, for example ABC-12"`
}

// registerAITools adds the read-only tracker tools. They never call a store
// write method and only return data from teams the requesting user belongs to.
func (p *Plugin) registerAITools(s *agentsMCP) {
	addAgentsMCPTool(s, &mcp.Tool{
		Name:        toolSearchIssues,
		Description: "Search the tracker issues you can see by words in the title or description, or by issue key. Returns up to 20 issues.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in searchIssuesIn) (*mcp.CallToolResult, searchIssuesOut, error) {
		out, err := p.aiSearchIssues(ctx, in.Query)
		return nil, out, err
	})
	addAgentsMCPTool(s, &mcp.Tool{
		Name:        toolGetIssue,
		Description: "Get one tracker issue by its key, such as ABC-12, including its description and assignee.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in getIssueIn) (*mcp.CallToolResult, aiIssue, error) {
		out, err := p.aiGetIssue(ctx, in.Key)
		return nil, out, err
	})
}

var errAINotReady = errors.New("workbench is not ready")

// aiMemberTeams returns the caller's teams that pass the same membership check
// as the REST handlers.
func (p *Plugin) aiMemberTeams(userID string) ([]teamRef, error) {
	teams, appErr := p.API.GetTeamsForUser(userID)
	if appErr != nil {
		p.API.LogError("workbench: list teams for AI tool failed", "error", appErr.Error())
		return nil, errors.New("could not load your teams")
	}
	var out []teamRef
	for _, t := range teams {
		if t != nil && p.requireTeamMember(userID, t.Id) == nil {
			out = append(out, teamRef{id: t.Id, name: t.Name})
		}
	}
	return out, nil
}

type teamRef struct{ id, name string }

func (p *Plugin) aiSearchIssues(ctx context.Context, query string) (searchIssuesOut, error) {
	userID, err := mcpUserID(ctx)
	if err != nil {
		return searchIssuesOut{}, err
	}
	query = strings.TrimSpace(query)
	if query == "" {
		return searchIssuesOut{}, errors.New("query is required")
	}
	if p.search == nil || p.store == nil {
		return searchIssuesOut{}, errAINotReady
	}
	teams, err := p.aiMemberTeams(userID)
	if err != nil {
		return searchIssuesOut{}, err
	}
	out := searchIssuesOut{Issues: []aiIssue{}}
	r := p.newAIResolver()
	for _, t := range teams {
		if len(out.Issues) >= aiSearchLimit {
			break
		}
		found, err := p.search.SearchIssues(ctx, t.id, query, 0, aiSearchLimit-len(out.Issues))
		if err != nil {
			return searchIssuesOut{}, p.aiStoreError(err)
		}
		for _, i := range found {
			if len(out.Issues) >= aiSearchLimit {
				break
			}
			ai, err := r.issue(ctx, t, i)
			if err != nil {
				return searchIssuesOut{}, p.aiStoreError(err)
			}
			out.Issues = append(out.Issues, ai)
		}
	}
	return out, nil
}

func (p *Plugin) aiGetIssue(ctx context.Context, key string) (aiIssue, error) {
	userID, err := mcpUserID(ctx)
	if err != nil {
		return aiIssue{}, err
	}
	key = strings.TrimSpace(key)
	if key == "" {
		return aiIssue{}, errors.New("key is required")
	}
	if p.issues == nil || p.store == nil {
		return aiIssue{}, errAINotReady
	}
	teams, err := p.aiMemberTeams(userID)
	if err != nil {
		return aiIssue{}, err
	}
	r := p.newAIResolver()
	for _, t := range teams {
		i, err := p.issues.GetIssueByKey(ctx, t.id, key)
		if errors.Is(err, store.ErrNotFound) || (err == nil && i == nil) {
			continue
		}
		if err != nil {
			return aiIssue{}, p.aiStoreError(err)
		}
		ai, err := r.issue(ctx, t, i)
		if err != nil {
			return aiIssue{}, p.aiStoreError(err)
		}
		if i.AssigneeID != "" {
			if u, appErr := p.API.GetUser(i.AssigneeID); appErr == nil && u != nil {
				ai.Assignee = u.Username
			}
		}
		if d := []rune(i.Description); len(d) > aiDescriptionRune {
			ai.Description = string(d[:aiDescriptionRune])
		} else {
			ai.Description = i.Description
		}
		return ai, nil
	}
	return aiIssue{}, errAIIssueNotFound
}

// aiStoreError shows store validation text, hides anything else.
func (p *Plugin) aiStoreError(err error) error {
	if errors.Is(err, store.ErrInvalid) {
		return err
	}
	p.API.LogError("workbench: AI tool store error", "error", err.Error())
	return errors.New("internal error")
}

// aiResolver caches project and status lookups for one tool call.
type aiResolver struct {
	p        *Plugin
	siteURL  string
	projects map[string]*store.Project
	statuses map[string]map[string]string
}

func (p *Plugin) newAIResolver() *aiResolver {
	siteURL := ""
	if sc := p.API.GetConfig(); sc != nil && sc.ServiceSettings.SiteURL != nil {
		siteURL = strings.TrimRight(*sc.ServiceSettings.SiteURL, "/")
	}
	return &aiResolver{p: p, siteURL: siteURL, projects: map[string]*store.Project{}, statuses: map[string]map[string]string{}}
}

func (r *aiResolver) issue(ctx context.Context, t teamRef, i *store.Issue) (aiIssue, error) {
	proj, ok := r.projects[i.ProjectID]
	if !ok {
		var err error
		if proj, err = r.p.store.GetProject(ctx, i.ProjectID); err != nil {
			return aiIssue{}, err
		}
		r.projects[i.ProjectID] = proj
		sts, err := r.p.store.ListStatuses(ctx, i.ProjectID)
		if err != nil {
			return aiIssue{}, err
		}
		names := make(map[string]string, len(sts))
		for _, s := range sts {
			names[s.ID] = s.Name
		}
		r.statuses[i.ProjectID] = names
	}
	key := fmt.Sprintf("%s-%d", proj.Identifier, i.Number)
	out := aiIssue{Key: key, Title: i.Title, Status: r.statuses[i.ProjectID][i.StatusID], Project: proj.Name}
	if r.siteURL != "" {
		out.URL = r.siteURL + "/" + t.name + "/tracker?issue=" + key
	}
	return out, nil
}
