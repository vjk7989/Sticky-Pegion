package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

// Issue is a tracker issue. Number is unique per project and gap-free.
type Issue struct {
	ID          string   `json:"id"`
	ProjectID   string   `json:"project_id"`
	Number      int64    `json:"number"`
	Title       string   `json:"title"`
	Description string   `json:"description"`
	StatusID    string   `json:"status_id"`
	Priority    int      `json:"priority"`
	AssigneeID  string   `json:"assignee_id"`
	ParentID    string   `json:"parent_id"`
	MilestoneID string   `json:"milestone_id"`
	ComponentID string   `json:"component_id"`
	DueDate     string   `json:"due_date"` // "YYYY-MM-DD", or empty
	SprintID    string   `json:"sprint_id"`
	LabelIDs    []string `json:"label_ids"`
	SortOrder   float64  `json:"sort_order"`
	CreatedBy   string   `json:"created_by"`
	CreateAt    int64    `json:"create_at"`
	UpdateAt    int64    `json:"update_at"`
	DeleteAt    int64    `json:"delete_at"`
}

// IssueFilter narrows ListIssues. Nil fields do not filter; an empty ParentID
// pointer selects top-level issues.
type IssueFilter struct {
	StatusID   *string
	AssigneeID *string
	ParentID   *string
	Page       int
	PerPage    int
}

// IssuePatch holds the fields PatchIssue changes; nil fields are untouched.
// An empty AssigneeID or ParentID clears it.
type IssuePatch struct {
	Title       *string
	Description *string
	StatusID    *string
	AssigneeID  *string
	ParentID    *string
	Priority    *int
	SortOrder   *float64
	MilestoneID *string
	ComponentID *string
	DueDate     *string
	SprintID    *string
	LabelIDs    *[]string
}

const (
	defaultPerPage = 60
	maxPerPage     = 200
	issueCols      = `i.id, i.project_id, i.number, i.title, i.description, i.status_id, i.priority, i.assignee_id, i.parent_id, i.sort_order, i.created_by, i.create_at, i.update_at, i.delete_at, i.milestone_id, i.component_id, i.sprint_id, COALESCE(to_char(i.due_date, 'YYYY-MM-DD'), ''), COALESCE((SELECT array_agg(label_id ORDER BY label_id) FROM wb_issue_labels WHERE issue_id = i.id), '{}')`
	issueInsCols   = `id, project_id, number, title, description, status_id, priority, assignee_id, parent_id, sort_order, created_by, create_at, update_at, delete_at, milestone_id, component_id`
	maxIssueLabels = 20
)

var issueKeyRe = regexp.MustCompile(`^([A-Z]{2,5})-([1-9][0-9]{0,17})$`)

type querier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func scanIssue(sc interface{ Scan(...any) error }) (*Issue, error) {
	var i Issue
	err := sc.Scan(&i.ID, &i.ProjectID, &i.Number, &i.Title, &i.Description, &i.StatusID, &i.Priority, &i.AssigneeID, &i.ParentID, &i.SortOrder, &i.CreatedBy, &i.CreateAt, &i.UpdateAt, &i.DeleteAt, &i.MilestoneID, &i.ComponentID, &i.SprintID, &i.DueDate, pq.Array(&i.LabelIDs))
	if i.LabelIDs == nil {
		i.LabelIDs = []string{}
	}
	return &i, err
}

func validTitle(t string) (string, error) {
	t = strings.TrimSpace(t)
	if t == "" || len([]rune(t)) > 256 {
		return "", invalid("title", "must be 1-256 characters")
	}
	if err := validText("title", t); err != nil {
		return "", err
	}
	return t, nil
}

// validDueDate accepts "" (no date) or a day in the years 2000-2099.
func validDueDate(v string) error {
	if v == "" {
		return nil
	}
	d, err := parseISODate("due_date", v)
	if err != nil {
		return err
	}
	if d.Year() < 2000 || d.Year() > 2099 {
		return invalid("due_date", "must be in the years 2000-2099")
	}
	return nil
}

func validPriority(p int) error {
	if p < 0 || p > 4 {
		return invalid("priority", "must be 0-4")
	}
	return nil
}

func validAssignee(a string) error {
	if a != "" && !model.IsValidId(a) {
		return invalid("assignee_id", "must be empty or a valid id")
	}
	return nil
}

func checkStatus(ctx context.Context, q querier, projectID, statusID string) error {
	var one int
	err := q.QueryRowContext(ctx, `SELECT 1 FROM wb_statuses WHERE id = $1 AND project_id = $2`, statusID, projectID).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return invalid("status", "does not belong to the project")
	}
	return err
}

// checkParent verifies parentID is a non-deleted issue of projectID. When
// issueID is set it also rejects self-parenting and cycles by walking up the
// parent chain from parentID.
func checkParent(ctx context.Context, q querier, projectID, issueID, parentID string) error {
	if parentID == "" {
		return nil
	}
	if parentID == issueID {
		return invalid("parent", "cannot be the issue itself")
	}
	cur := parentID
	for depth := 0; cur != ""; depth++ {
		if depth > 1000 {
			return invalid("parent", "chain too deep")
		}
		var proj, next string
		err := q.QueryRowContext(ctx, `SELECT project_id, parent_id FROM wb_issues WHERE id = $1 AND delete_at = 0`, cur).Scan(&proj, &next)
		if errors.Is(err, sql.ErrNoRows) {
			if depth == 0 {
				return invalid("parent", "does not exist")
			}
			return nil
		}
		if err != nil {
			return err
		}
		if depth == 0 && proj != projectID {
			return invalid("parent", "belongs to another project")
		}
		if issueID != "" && next == issueID {
			return invalid("parent", "would create a cycle")
		}
		cur = next
	}
	return nil
}

// CreateIssue validates i and inserts it with the next project number in one
// transaction. It fills ID, Number and the timestamps.
func (s *Store) CreateIssue(ctx context.Context, i *Issue) (err error) {
	defer func() { err = retryable(err) }()
	title, err := validTitle(i.Title)
	if err != nil {
		return err
	}
	switch {
	case !model.IsValidId(i.ProjectID):
		return ErrNotFound
	case !model.IsValidId(i.CreatedBy):
		return invalid("created_by", "must be a valid id")
	case !model.IsValidId(i.StatusID):
		return invalid("status", "must be a valid id")
	}
	if err = validText("description", i.Description); err != nil {
		return err
	}
	if err = validPriority(i.Priority); err != nil {
		return err
	}
	if err = validAssignee(i.AssigneeID); err != nil {
		return err
	}
	if i.ParentID != "" && !model.IsValidId(i.ParentID) {
		return invalid("parent", "must be empty or a valid id")
	}
	i.Title = title
	i.ID = model.NewId()
	i.CreateAt = model.GetMillis()
	i.UpdateAt = i.CreateAt
	i.DeleteAt = 0
	i.SprintID = "" // only a patch puts an issue in a sprint

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// The UPDATE row-locks the project, serializing concurrent creates.
	err = tx.QueryRowContext(ctx, `UPDATE wb_projects SET seq = seq + 1, update_at = $2 WHERE id = $1 AND delete_at = 0 RETURNING seq`,
		i.ProjectID, i.CreateAt).Scan(&i.Number)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if err = checkStatus(ctx, tx, i.ProjectID, i.StatusID); err != nil {
		return err
	}
	if err = checkParent(ctx, tx, i.ProjectID, "", i.ParentID); err != nil {
		return err
	}
	labels, err := normLabelIDs(i.LabelIDs)
	if err != nil {
		return err
	}
	if err = checkMeta(ctx, tx, i.ProjectID, i.MilestoneID, i.ComponentID, labels); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO wb_issues (`+issueInsCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
		i.ID, i.ProjectID, i.Number, i.Title, i.Description, i.StatusID, i.Priority, i.AssigneeID, i.ParentID, i.SortOrder, i.CreatedBy, i.CreateAt, i.UpdateAt, i.DeleteAt, i.MilestoneID, i.ComponentID)
	if err != nil {
		return err
	}
	if len(labels) > 0 {
		if _, err = tx.ExecContext(ctx, `INSERT INTO wb_issue_labels (issue_id, label_id) SELECT $1, unnest($2::varchar[])`, i.ID, pq.Array(labels)); err != nil {
			return metaFK(err)
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	i.LabelIDs = labels
	return nil
}

// GetIssuereturns a non-deleted issue.
func (s *Store) GetIssue(ctx context.Context, id string) (*Issue, error) {
	i, err := scanIssue(s.db.QueryRowContext(ctx, `SELECT `+issueCols+` FROM wb_issues i WHERE i.id = $1 AND i.delete_at = 0`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return i, nil
}

// GetIssueByKey resolves a key such as "ABC-12" within a team.
func (s *Store) GetIssueByKey(ctx context.Context, teamID, key string) (*Issue, error) {
	m := issueKeyRe.FindStringSubmatch(key)
	if m == nil {
		return nil, invalid("key", "must look like ABC-12")
	}
	number, err := strconv.ParseInt(m[2], 10, 64)
	if err != nil {
		return nil, invalid("key", "number out of range")
	}
	i, err := scanIssue(s.db.QueryRowContext(ctx, `SELECT `+issueCols+` FROM wb_issues i JOIN wb_projects p ON p.id = i.project_id
		WHERE p.team_id = $1 AND p.identifier = $2 AND p.delete_at = 0 AND i.number = $3 AND i.delete_at = 0`, teamID, m[1], number))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return i, nil
}

// ListIssues returns a project's non-deleted issues ordered by sort_order then
// number. PerPage defaults to 60 and is capped at 200.
func (s *Store) ListIssues(ctx context.Context, projectID string, f IssueFilter) ([]*Issue, error) {
	q := `SELECT ` + issueCols + ` FROM wb_issues i WHERE i.project_id = $1 AND i.delete_at = 0`
	args := []any{projectID}
	add := func(col string, v *string) {
		if v != nil {
			args = append(args, *v)
			q += fmt.Sprintf(" AND %s = $%d", col, len(args))
		}
	}
	add("i.status_id", f.StatusID)
	add("i.assignee_id", f.AssigneeID)
	add("i.parent_id", f.ParentID)
	perPage := f.PerPage
	if perPage <= 0 {
		perPage = defaultPerPage
	}
	if perPage > maxPerPage {
		perPage = maxPerPage
	}
	page := f.Page
	if page < 0 {
		page = 0
	}
	if page > math.MaxInt/perPage {
		return []*Issue{}, nil // the offset would overflow: nothing lives there
	}
	args = append(args, perPage, page*perPage)
	q += fmt.Sprintf(" ORDER BY i.sort_order, i.number LIMIT $%d OFFSET $%d", len(args)-1, len(args))

	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Issue{}
	for rows.Next() {
		i, err := scanIssue(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, i)
	}
	return out, rows.Err()
}

// PatchIssue applies p with the same validation as CreateIssue, rejects parent
// cycles, bumps update_at and returns the updated issue. An empty patch writes
// nothing and returns the issue with its update_at unchanged.
func (s *Store) PatchIssue(ctx context.Context, id string, p IssuePatch) (_ *Issue, err error) {
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	i, err := patchIssueTx(ctx, tx, id, p)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return i, nil
}

// patchIssueTx locks the live issue id and applies p in tx without committing.
func patchIssueTx(ctx context.Context, tx *sql.Tx, id string, p IssuePatch) (*Issue, error) {
	i, err := scanIssue(tx.QueryRowContext(ctx, `SELECT `+issueCols+` FROM wb_issues i WHERE i.id = $1 AND i.delete_at = 0 FOR UPDATE OF i`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	// The label subquery in the locked SELECT kept the statement snapshot, so
	// after waiting on another writer it can be stale: re-read under the lock.
	lrows, err := tx.QueryContext(ctx, `SELECT label_id FROM wb_issue_labels WHERE issue_id = $1 ORDER BY label_id`, i.ID)
	if err != nil {
		return nil, err
	}
	i.LabelIDs = []string{}
	for lrows.Next() {
		var l string
		if err = lrows.Scan(&l); err != nil {
			_ = lrows.Close()
			return nil, err
		}
		i.LabelIDs = append(i.LabelIDs, l)
	}
	err = lrows.Err()
	_ = lrows.Close()
	if err != nil {
		return nil, err
	}
	if p == (IssuePatch{}) {
		return i, nil // empty patch: nothing written, update_at unchanged
	}
	if p.Title != nil {
		if i.Title, err = validTitle(*p.Title); err != nil {
			return nil, err
		}
	}
	if p.Description != nil {
		if err = validText("description", *p.Description); err != nil {
			return nil, err
		}
		i.Description = *p.Description
	}
	if p.Priority != nil {
		if err = validPriority(*p.Priority); err != nil {
			return nil, err
		}
		i.Priority = *p.Priority
	}
	if p.AssigneeID != nil {
		if err = validAssignee(*p.AssigneeID); err != nil {
			return nil, err
		}
		i.AssigneeID = *p.AssigneeID
	}
	if p.SortOrder != nil {
		i.SortOrder = *p.SortOrder
	}
	if p.StatusID != nil {
		if err = checkStatus(ctx, tx, i.ProjectID, *p.StatusID); err != nil {
			return nil, err
		}
		i.StatusID = *p.StatusID
	}
	if p.ParentID != nil {
		if *p.ParentID != "" && !model.IsValidId(*p.ParentID) {
			return nil, invalid("parent", "must be empty or a valid id")
		}
		if err = checkParent(ctx, tx, i.ProjectID, i.ID, *p.ParentID); err != nil {
			return nil, err
		}
		i.ParentID = *p.ParentID
	}
	metaChanged := false
	if p.MilestoneID != nil && *p.MilestoneID != i.MilestoneID {
		i.MilestoneID, metaChanged = *p.MilestoneID, true
	}
	if p.ComponentID != nil && *p.ComponentID != i.ComponentID {
		i.ComponentID, metaChanged = *p.ComponentID, true
	}
	dueChanged := false
	if p.DueDate != nil && *p.DueDate != i.DueDate {
		if err = validDueDate(*p.DueDate); err != nil {
			return nil, err
		}
		i.DueDate, dueChanged = *p.DueDate, true
	}
	sprintChanged := false
	if p.SprintID != nil && *p.SprintID != i.SprintID {
		// Before the meta rows. FOR SHARE keeps the sprint open until commit.
		if err = checkSprint(ctx, tx, i.ProjectID, *p.SprintID); err != nil {
			return nil, err
		}
		i.SprintID, sprintChanged = *p.SprintID, true
	}
	labels := i.LabelIDs
	labelsChanged := false
	if p.LabelIDs != nil {
		if labels, err = normLabelIDs(*p.LabelIDs); err != nil {
			return nil, err
		}
		labelsChanged = !slices.Equal(labels, i.LabelIDs)
	}
	if p.MilestoneID != nil || p.ComponentID != nil || p.LabelIDs != nil {
		if err = checkMeta(ctx, tx, i.ProjectID, i.MilestoneID, i.ComponentID, labels); err != nil {
			return nil, err
		}
	}
	core := p
	core.MilestoneID, core.ComponentID, core.DueDate, core.SprintID, core.LabelIDs = nil, nil, nil, nil, nil
	if core == (IssuePatch{}) && !metaChanged && !dueChanged && !sprintChanged && !labelsChanged {
		return i, nil // only meta fields, all unchanged: nothing written
	}
	i.UpdateAt = model.GetMillis()
	_, err = tx.ExecContext(ctx, `UPDATE wb_issues SET title=$2, description=$3, status_id=$4, priority=$5, assignee_id=$6, parent_id=$7, sort_order=$8, update_at=$9, milestone_id=$10, component_id=$11, due_date=NULLIF($12, '')::date, sprint_id=$13 WHERE id=$1`,
		i.ID, i.Title, i.Description, i.StatusID, i.Priority, i.AssigneeID, i.ParentID, i.SortOrder, i.UpdateAt, i.MilestoneID, i.ComponentID, i.DueDate, i.SprintID)
	if err != nil {
		return nil, err
	}
	if labelsChanged {
		if _, err = tx.ExecContext(ctx, `DELETE FROM wb_issue_labels WHERE issue_id = $1 AND label_id <> ALL($2::varchar[])`, i.ID, pq.Array(labels)); err != nil {
			return nil, err
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO wb_issue_labels (issue_id, label_id) SELECT $1, unnest($2::varchar[]) ON CONFLICT DO NOTHING`, i.ID, pq.Array(labels)); err != nil {
			return nil, metaFK(err)
		}
		i.LabelIDs = labels
	}
	return i, nil
}

// DeleteIssue soft deletes an issue. Children keep their parent_id and are
// still listed; that is acceptable for the MVP.
func (s *Store) DeleteIssue(ctx context.Context, id string) error {
	now := model.GetMillis()
	res, err := s.db.ExecContext(ctx, `UPDATE wb_issues SET delete_at = $1, update_at = $1 WHERE id = $2 AND delete_at = 0`, now, id)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrNotFound
	}
	return nil
}

// checkSprint verifies, taking a FOR SHARE lock, that an issue may move into a
// sprint: it belongs to the project and is open. An empty id leaves sprints.
func checkSprint(ctx context.Context, tx *sql.Tx, projectID, sprintID string) error {
	if sprintID == "" {
		return nil
	}
	if !model.IsValidId(sprintID) {
		return invalid("sprint", "must be empty or a valid id")
	}
	var one int
	err := tx.QueryRowContext(ctx, `SELECT 1 FROM wb_sprints WHERE id = $1 AND project_id = $2 AND closed_at = 0 FOR SHARE`, sprintID, projectID).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return invalid("sprint", "not an open sprint of this project")
	}
	return err
}

// normLabelIDs validates ids and returns them deduped and sorted.
func normLabelIDs(ids []string) ([]string, error) {
	seen := map[string]bool{}
	out := []string{}
	for _, id := range ids {
		if !model.IsValidId(id) {
			return nil, invalid("label_ids", "must be valid ids")
		}
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	if len(out) > maxIssueLabels {
		return nil, invalid("label_ids", fmt.Sprintf("at most %d labels", maxIssueLabels))
	}
	sort.Strings(out)
	return out, nil
}

// checkMeta verifies, taking FOR SHARE locks on the referenced rows (milestone,
// component, then labels by id; callers hold the issue or project row lock
// first, so every path locks issue rows before meta rows), that the
// milestone and component belong to the project and the labels to its team.
// Empty milestone/component ids are allowed.
func checkMeta(ctx context.Context, tx *sql.Tx, projectID, milestoneID, componentID string, labels []string) error {
	for _, c := range []struct{ field, table, id string }{
		{"milestone", "wb_milestones", milestoneID},
		{"component", "wb_components", componentID},
	} {
		if c.id == "" {
			continue
		}
		if !model.IsValidId(c.id) {
			return invalid(c.field, "must be empty or a valid id")
		}
		var one int
		err := tx.QueryRowContext(ctx, `SELECT 1 FROM `+c.table+` WHERE id = $1 AND project_id = $2 FOR SHARE`, c.id, projectID).Scan(&one)
		if errors.Is(err, sql.ErrNoRows) {
			return invalid(c.field, "not found in this project")
		}
		if err != nil {
			return err
		}
	}
	if len(labels) == 0 {
		return nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT l.id FROM wb_labels l JOIN wb_projects p ON p.team_id = l.team_id WHERE p.id = $1 AND l.id = ANY($2) ORDER BY l.id FOR SHARE OF l`,
		projectID, pq.Array(labels))
	if err != nil {
		return err
	}
	n := 0
	for rows.Next() {
		n++
	}
	err = rows.Err()
	_ = rows.Close()
	if err != nil {
		return err
	}
	if n != len(labels) {
		return invalid("label_ids", "not found in this team")
	}
	return nil
}

// metaFK maps a foreign-key violation (a label deleted mid-request) to ErrInvalid.
func metaFK(err error) error {
	var pqErr *pq.Error
	if errors.As(err, &pqErr) && pqErr.Code == "23503" {
		return invalid("label_ids", "label no longer exists")
	}
	return err
}

// AssignedIssue is an issue with its display key (project identifier and number).
type AssignedIssue struct {
	Issue
	Key string `json:"key"`
}

const maxAssignedIssues = 200

// ListAssignedIssues returns the user's live issues in the team's live
// projects whose status category is neither completed nor canceled: by
// priority (urgent first, "no priority" last), then newest update_at, then id.
// At most 200; never nil.
func (s *Store) ListAssignedIssues(ctx context.Context, teamID, userID string) ([]*AssignedIssue, error) {
	if !model.IsValidId(teamID) {
		return nil, invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(userID) {
		return nil, invalid("user_id", "must be a valid id")
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+issueCols+`, p.identifier || '-' || i.number::text
		FROM wb_issues i
		JOIN wb_projects p ON p.id = i.project_id
		JOIN wb_statuses st ON st.id = i.status_id
		WHERE p.team_id = $1 AND p.delete_at = 0 AND i.delete_at = 0 AND i.assignee_id = $2
		AND st.category NOT IN ('completed', 'canceled')
		ORDER BY (CASE WHEN i.priority = 0 THEN 5 ELSE i.priority END), i.update_at DESC, i.id
		LIMIT $3`, teamID, userID, maxAssignedIssues)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*AssignedIssue{}
	for rows.Next() {
		var key string
		i, err := scanIssue(withExtra{rows, []any{&key}})
		if err != nil {
			return nil, err
		}
		out = append(out, &AssignedIssue{Issue: *i, Key: key})
	}
	return out, rows.Err()
}

// withExtra lets scanIssue read the columns after the issue columns too.
type withExtra struct {
	rows  *sql.Rows
	extra []any
}

func (w withExtra) Scan(dest ...any) error { return w.rows.Scan(append(dest, w.extra...)...) }
