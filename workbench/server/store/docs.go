package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxDocTreeDepth   = 10
	maxNavDocs        = 5000
	maxDocVersions    = 50
	snapshotWindowMs  = 10 * 60 * 1000
	maxTeamspaceName  = 128
	maxTeamspaceDesc  = 1024
	maxDocTitleRunes  = 256
	emptyDocContent   = `{"type":"doc","content":[]}`
	teamspaceColsList = `id, team_id, name, description, created_by, create_at, update_at, delete_at`
	docMetaColsList   = `id, teamspace_id, team_id, parent_id, title, is_template, sort_order, version, created_by, updated_by, create_at, update_at, delete_at`
)

// Teamspace groups the docs of a team. All teamspaces are public in the team.
type Teamspace struct {
	ID          string `json:"id"`
	TeamID      string `json:"team_id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	CreatedBy   string `json:"created_by"`
	CreateAt    int64  `json:"create_at"`
	UpdateAt    int64  `json:"update_at"`
	DeleteAt    int64  `json:"delete_at"`
}

// TeamspacePatch updates only the non-nil fields.
type TeamspacePatch struct {
	Name        *string
	Description *string
}

// DocMeta is a document without its body, as listed in the navigator.
type DocMeta struct {
	ID          string  `json:"id"`
	TeamspaceID string  `json:"teamspace_id"`
	TeamID      string  `json:"team_id"`
	ParentID    string  `json:"parent_id"`
	Title       string  `json:"title"`
	IsTemplate  bool    `json:"is_template"`
	SortOrder   float64 `json:"sort_order"`
	Version     int64   `json:"version"`
	CreatedBy   string  `json:"created_by"`
	UpdatedBy   string  `json:"updated_by"`
	CreateAt    int64   `json:"create_at"`
	UpdateAt    int64   `json:"update_at"`
	DeleteAt    int64   `json:"delete_at"`
}

// Doc is a document with its ProseMirror JSON body.
type Doc struct {
	DocMeta
	Content json.RawMessage `json:"content"`
}

// DocPatch updates only the non-nil fields. Title or Content require
// BaseVersion. An empty ParentID moves the doc to the teamspace root.
type DocPatch struct {
	Title       *string
	Content     *json.RawMessage
	IsTemplate  *bool
	ParentID    *string
	SortOrder   *float64
	BaseVersion *int64
}

// DocVersion is a snapshot of a doc's title and content.
type DocVersion struct {
	ID        string          `json:"id"`
	DocID     string          `json:"doc_id"`
	Version   int64           `json:"version"`
	Title     string          `json:"title"`
	Content   json.RawMessage `json:"content,omitempty"`
	CreatedBy string          `json:"created_by"`
	CreateAt  int64           `json:"create_at"`
	UpdateAt  int64           `json:"update_at"`
}

// DocNav is what the navigator needs: live teamspaces, doc metas and the
// user's starred doc ids.
type DocNav struct {
	Teamspaces []*Teamspace `json:"teamspaces"`
	Docs       []*DocMeta   `json:"docs"`
	Starred    []string     `json:"starred"`
}

type dbq interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// ---- teamspaces ----

func scanTeamspace(sc interface{ Scan(...any) error }) (*Teamspace, error) {
	var t Teamspace
	err := sc.Scan(&t.ID, &t.TeamID, &t.Name, &t.Description, &t.CreatedBy, &t.CreateAt, &t.UpdateAt, &t.DeleteAt)
	return &t, err
}

func teamspaceName(v string) (string, error) {
	n := strings.TrimSpace(v)
	if n == "" || len([]rune(n)) > maxTeamspaceName {
		return "", invalid("name", fmt.Sprintf("must be 1-%d characters", maxTeamspaceName))
	}
	return n, validText("name", n)
}

func teamspaceDesc(v string) error {
	if len([]rune(v)) > maxTeamspaceDesc {
		return invalid("description", fmt.Sprintf("must be at most %d characters", maxTeamspaceDesc))
	}
	return validText("description", v)
}

// CreateTeamspace validates t and inserts it. Names are unique per team among
// live teamspaces, case-insensitively.
func (s *Store) CreateTeamspace(ctx context.Context, t *Teamspace) error {
	if !model.IsValidId(t.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(t.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	name, err := teamspaceName(t.Name)
	if err != nil {
		return err
	}
	if err = teamspaceDesc(t.Description); err != nil {
		return err
	}
	t.Name, t.ID = name, model.NewId()
	t.CreateAt = model.GetMillis()
	t.UpdateAt, t.DeleteAt = t.CreateAt, 0
	_, err = s.db.ExecContext(ctx, `INSERT INTO wb_teamspaces (`+teamspaceColsList+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
		t.ID, t.TeamID, t.Name, t.Description, t.CreatedBy, t.CreateAt, t.UpdateAt, t.DeleteAt)
	return metaErr(err, "teamspace")
}

// GetTeamspace returns a live teamspace.
func (s *Store) GetTeamspace(ctx context.Context, id string) (*Teamspace, error) {
	t, err := scanTeamspace(s.db.QueryRowContext(ctx, `SELECT `+teamspaceColsList+` FROM wb_teamspaces WHERE id = $1 AND delete_at = 0`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return t, nil
}

// PatchTeamspace updates name and/or description; a change-free patch writes
// nothing and leaves update_at alone.
func (s *Store) PatchTeamspace(ctx context.Context, id string, p TeamspacePatch) (*Teamspace, bool, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, false, err
	}
	defer func() { _ = tx.Rollback() }()
	t, err := scanTeamspace(tx.QueryRowContext(ctx, `SELECT `+teamspaceColsList+` FROM wb_teamspaces WHERE id = $1 AND delete_at = 0 FOR UPDATE`, id))
	if err != nil {
		return nil, false, notFoundIf(err)
	}
	orig := *t
	if p.Name != nil {
		if t.Name, err = teamspaceName(*p.Name); err != nil {
			return nil, false, err
		}
	}
	if p.Description != nil {
		if err = teamspaceDesc(*p.Description); err != nil {
			return nil, false, err
		}
		t.Description = *p.Description
	}
	if *t == orig {
		return t, false, nil
	}
	t.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_teamspaces SET name=$2, description=$3, update_at=$4 WHERE id=$1`, t.ID, t.Name, t.Description, t.UpdateAt); err != nil {
		return nil, false, metaErr(err, "teamspace")
	}
	if err = tx.Commit(); err != nil {
		return nil, false, err
	}
	return t, true, nil
}

// DeleteTeamspace soft-deletes a teamspace; it is ErrConflict while live docs remain.
func (s *Store) DeleteTeamspace(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var one string
	if err = tx.QueryRowContext(ctx, `SELECT id FROM wb_teamspaces WHERE id = $1 AND delete_at = 0 FOR UPDATE`, id).Scan(&one); err != nil {
		return notFoundIf(err)
	}
	var n int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM wb_docs WHERE teamspace_id = $1 AND delete_at = 0`, id).Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return fmt.Errorf("%w: teamspace still has documents", ErrConflict)
	}
	now := model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_teamspaces SET delete_at = $2, update_at = $2 WHERE id = $1`, id, now); err != nil {
		return err
	}
	return tx.Commit()
}

// ListTeamDocs returns the navigator data of a team for a user: live
// teamspaces, up to 5000 live doc metas (ordered by teamspace, parent, sort
// order) and the user's starred live doc ids.
func (s *Store) ListTeamDocs(ctx context.Context, teamID, userID string) (*DocNav, error) {
	nav := &DocNav{Teamspaces: []*Teamspace{}, Docs: []*DocMeta{}, Starred: []string{}}
	rows, err := s.db.QueryContext(ctx, `SELECT `+teamspaceColsList+` FROM wb_teamspaces WHERE team_id = $1 AND delete_at = 0 ORDER BY lower(name), id`, teamID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		t, err := scanTeamspace(rows)
		if err != nil {
			_ = rows.Close()
			return nil, err
		}
		nav.Teamspaces = append(nav.Teamspaces, t)
	}
	err = rows.Err()
	_ = rows.Close()
	if err != nil {
		return nil, err
	}
	rows, err = s.db.QueryContext(ctx, `SELECT `+docMetaCols("d")+` FROM wb_docs d JOIN wb_teamspaces t ON t.id = d.teamspace_id
		WHERE d.team_id = $1 AND d.delete_at = 0 AND t.delete_at = 0
		ORDER BY d.teamspace_id, d.parent_id, d.sort_order, d.id LIMIT $2`, teamID, maxNavDocs)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		m, err := scanDocMeta(rows)
		if err != nil {
			_ = rows.Close()
			return nil, err
		}
		nav.Docs = append(nav.Docs, m)
	}
	err = rows.Err()
	_ = rows.Close()
	if err != nil {
		return nil, err
	}
	rows, err = s.db.QueryContext(ctx, `SELECT s.doc_id FROM wb_doc_stars s JOIN wb_docs d ON d.id = s.doc_id
		WHERE s.user_id = $1 AND d.team_id = $2 AND d.delete_at = 0 ORDER BY s.create_at, s.doc_id`, userID, teamID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		nav.Starred = append(nav.Starred, id)
	}
	return nav, rows.Err()
}

// ---- docs ----

func docMetaCols(alias string) string {
	cols := strings.Split(docMetaColsList, ", ")
	for i := range cols {
		cols[i] = alias + "." + cols[i]
	}
	return strings.Join(cols, ", ")
}

func scanDocMeta(sc interface{ Scan(...any) error }) (*DocMeta, error) {
	var m DocMeta
	err := sc.Scan(&m.ID, &m.TeamspaceID, &m.TeamID, &m.ParentID, &m.Title, &m.IsTemplate, &m.SortOrder, &m.Version, &m.CreatedBy, &m.UpdatedBy, &m.CreateAt, &m.UpdateAt, &m.DeleteAt)
	return &m, err
}

func docTitle(v string) (string, error) {
	t := strings.TrimSpace(v)
	if len([]rune(t)) > maxDocTitleRunes {
		return "", invalid("title", fmt.Sprintf("must be at most %d characters", maxDocTitleRunes))
	}
	return t, validText("title", t)
}

// docDepth returns the teamspace and tree depth (root = 1) of a live doc.
func docDepth(ctx context.Context, q dbq, id string) (teamspace string, depth int, err error) {
	err = q.QueryRowContext(ctx, `WITH RECURSIVE up AS (
			SELECT id, parent_id, teamspace_id, 1 AS d FROM wb_docs WHERE id = $1 AND delete_at = 0
			UNION ALL
			SELECT p.id, p.parent_id, p.teamspace_id, up.d + 1 FROM wb_docs p JOIN up ON p.id = up.parent_id WHERE p.delete_at = 0 AND up.d < 100)
		SELECT (SELECT teamspace_id FROM up WHERE d = 1), max(d) FROM up HAVING count(*) > 0`, id).Scan(&teamspace, &depth)
	return teamspace, depth, notFoundIf(err)
}

// docSubtree returns the ids of a live doc and its live descendants, and the
// height of the subtree (a leaf is 1).
func docSubtree(ctx context.Context, q dbq, id string) ([]string, int, error) {
	rows, err := q.QueryContext(ctx, `WITH RECURSIVE sub AS (
			SELECT id, 1 AS d FROM wb_docs WHERE id = $1 AND delete_at = 0
			UNION ALL
			SELECT c.id, sub.d + 1 FROM wb_docs c JOIN sub ON c.parent_id = sub.id WHERE c.delete_at = 0 AND sub.d < 100)
		SELECT id, d FROM sub`, id)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	var ids []string
	height := 0
	for rows.Next() {
		var i string
		var d int
		if err := rows.Scan(&i, &d); err != nil {
			return nil, 0, err
		}
		ids = append(ids, i)
		height = max(height, d)
	}
	return ids, height, rows.Err()
}

// checkDocParent verifies parentID is a live doc of the teamspace and that a
// subtree of the given height placed under it stays within the depth limit.
func checkDocParent(ctx context.Context, q dbq, teamspaceID, parentID string, height int) error {
	if parentID == "" {
		if height > maxDocTreeDepth {
			return invalid("parent", "tree is too deep")
		}
		return nil
	}
	if !model.IsValidId(parentID) {
		return invalid("parent_id", "must be empty or a valid id")
	}
	ts, depth, err := docDepth(ctx, q, parentID)
	if errors.Is(err, ErrNotFound) {
		return invalid("parent", "does not exist")
	}
	if err != nil {
		return err
	}
	if ts != teamspaceID {
		return invalid("parent", "belongs to another teamspace")
	}
	if depth+height > maxDocTreeDepth {
		return invalid("parent", fmt.Sprintf("tree would be deeper than %d levels", maxDocTreeDepth))
	}
	return nil
}

// replaceDocLinks sets the outgoing links of a doc to the live docs of its
// team among ids, never the doc itself.
func replaceDocLinks(ctx context.Context, tx dbq, docID, teamID string, ids []string, now int64) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM wb_doc_links WHERE source_doc_id = $1`, docID); err != nil {
		return err
	}
	if len(ids) == 0 {
		return nil
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO wb_doc_links (target_doc_id, source_doc_id, create_at)
		SELECT id, $1::varchar, $2::bigint FROM wb_docs WHERE id = ANY($3) AND team_id = $4 AND delete_at = 0 AND id <> $1::varchar`, docID, now, pq.Array(ids), teamID)
	return err
}

func nextSortOrder(ctx context.Context, q dbq, teamspaceID, parentID string) (float64, error) {
	var m float64
	err := q.QueryRowContext(ctx, `SELECT COALESCE(MAX(sort_order), 0) + 1 FROM wb_docs WHERE teamspace_id = $1 AND parent_id = $2 AND delete_at = 0`, teamspaceID, parentID).Scan(&m)
	return m, err
}

// CreateDoc validates d and inserts it with version row 1 and its doc links.
// It needs TeamspaceID and CreatedBy and fills the rest (TeamID comes from the
// teamspace). Empty Content becomes an empty doc.
func (s *Store) CreateDoc(ctx context.Context, d *Doc) (err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(d.TeamspaceID) {
		return invalid("teamspace_id", "must be a valid id")
	}
	if !model.IsValidId(d.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	title, err := docTitle(d.Title)
	if err != nil {
		return err
	}
	content := d.Content
	if len(content) == 0 {
		content = json.RawMessage(emptyDocContent)
	}
	dt, err := ExtractDoc(content)
	if err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var teamID string
	if err = tx.QueryRowContext(ctx, `SELECT team_id FROM wb_teamspaces WHERE id = $1 AND delete_at = 0 FOR SHARE`, d.TeamspaceID).Scan(&teamID); err != nil {
		return notFoundIf(err)
	}
	if err = checkDocParent(ctx, tx, d.TeamspaceID, d.ParentID, 1); err != nil {
		return err
	}
	sortOrder, err := nextSortOrder(ctx, tx, d.TeamspaceID, d.ParentID)
	if err != nil {
		return err
	}
	now := model.GetMillis()
	d.ID, d.TeamID, d.Title, d.Content = model.NewId(), teamID, title, content
	d.SortOrder, d.Version = sortOrder, 1
	d.UpdatedBy = d.CreatedBy
	d.CreateAt, d.UpdateAt, d.DeleteAt = now, now, 0
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_docs (`+docMetaColsList+`, content, text, ref_text) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
		d.ID, d.TeamspaceID, d.TeamID, d.ParentID, d.Title, d.IsTemplate, d.SortOrder, d.Version, d.CreatedBy, d.UpdatedBy, d.CreateAt, d.UpdateAt, d.DeleteAt,
		[]byte(content), dt.Text, dt.RefText); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_doc_versions (id, doc_id, version, title, content, created_by, create_at, update_at) VALUES ($1,$2,1,$3,$4,$5,$6,$6)`,
		model.NewId(), d.ID, d.Title, []byte(content), d.CreatedBy, now); err != nil {
		return err
	}
	if err = replaceDocLinks(ctx, tx, d.ID, teamID, dt.LinkedDocIDs, now); err != nil {
		return err
	}
	return tx.Commit()
}

// GetDoc returns a live doc whose teamspace is live too.
func (s *Store) GetDoc(ctx context.Context, id string) (*Doc, error) {
	return getDoc(ctx, s.db, id, false)
}

func getDoc(ctx context.Context, q dbq, id string, lock bool) (*Doc, error) {
	suffix := ""
	if lock {
		suffix = " FOR UPDATE OF d"
	}
	var d Doc
	var content []byte
	err := q.QueryRowContext(ctx, `SELECT `+docMetaCols("d")+`, d.content FROM wb_docs d JOIN wb_teamspaces t ON t.id = d.teamspace_id
		WHERE d.id = $1 AND d.delete_at = 0 AND t.delete_at = 0`+suffix, id).Scan(
		&d.ID, &d.TeamspaceID, &d.TeamID, &d.ParentID, &d.Title, &d.IsTemplate, &d.SortOrder, &d.Version, &d.CreatedBy, &d.UpdatedBy, &d.CreateAt, &d.UpdateAt, &d.DeleteAt, &content)
	if err != nil {
		return nil, notFoundIf(err)
	}
	d.Content = content
	return &d, nil
}

// PatchDoc applies p as actorID. Title or Content need BaseVersion, and a
// mismatch is ErrConflict. The version rises only when title or content
// change; moves and the template flag only bump update_at. It returns the
// updated doc and the ref_text the doc had before the patch.
func (s *Store) PatchDoc(ctx context.Context, id, actorID string, p DocPatch) (doc *Doc, oldRefText string, changed bool, err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(actorID) {
		return nil, "", false, invalid("actor", "must be a valid id")
	}
	if p.SortOrder != nil && (math.IsNaN(*p.SortOrder) || math.IsInf(*p.SortOrder, 0)) {
		return nil, "", false, invalid("sort_order", "must be a finite number")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, "", false, err
	}
	defer func() { _ = tx.Rollback() }()

	// A move locks the teamspace first (as deletes do) so moves cannot race
	// into a cycle or into a subtree being deleted.
	if p.ParentID != nil {
		var ts string
		if err = tx.QueryRowContext(ctx, `SELECT teamspace_id FROM wb_docs WHERE id = $1 AND delete_at = 0`, id).Scan(&ts); err != nil {
			return nil, "", false, notFoundIf(err)
		}
		if _, err = tx.ExecContext(ctx, `SELECT 1 FROM wb_teamspaces WHERE id = $1 FOR UPDATE`, ts); err != nil {
			return nil, "", false, err
		}
	}
	d, err := getDoc(ctx, tx, id, true)
	if err != nil {
		return nil, "", false, err
	}
	if err = tx.QueryRowContext(ctx, `SELECT ref_text FROM wb_docs WHERE id = $1`, id).Scan(&oldRefText); err != nil {
		return nil, "", false, err
	}
	contentOrTitle := p.Title != nil || p.Content != nil
	if contentOrTitle {
		if p.BaseVersion == nil {
			return nil, "", false, invalid("base_version", "is required when changing title or content")
		}
		if *p.BaseVersion != d.Version {
			return nil, "", false, fmt.Errorf("%w: doc changed", ErrConflict)
		}
	}
	orig := d.DocMeta
	var dt DocText
	changedBody := false
	if p.Title != nil {
		t, err := docTitle(*p.Title)
		if err != nil {
			return nil, "", false, err
		}
		if t != d.Title {
			d.Title, changedBody = t, true
		}
	}
	if p.Content != nil {
		if dt, err = ExtractDoc(*p.Content); err != nil {
			return nil, "", false, err
		}
		var same bool
		if err = tx.QueryRowContext(ctx, `SELECT content = $2::jsonb FROM wb_docs WHERE id = $1`, id, []byte(*p.Content)).Scan(&same); err != nil {
			return nil, "", false, err
		}
		if !same {
			d.Content, changedBody = *p.Content, true
		}
	}
	if p.IsTemplate != nil {
		d.IsTemplate = *p.IsTemplate
	}
	if p.ParentID != nil && *p.ParentID != d.ParentID {
		if *p.ParentID == id {
			return nil, "", false, invalid("parent", "cannot be the doc itself")
		}
		ids, height, err := docSubtree(ctx, tx, id)
		if err != nil {
			return nil, "", false, err
		}
		for _, sub := range ids {
			if sub == *p.ParentID {
				return nil, "", false, invalid("parent", "would create a cycle")
			}
		}
		if err = checkDocParent(ctx, tx, d.TeamspaceID, *p.ParentID, height); err != nil {
			return nil, "", false, err
		}
		d.ParentID = *p.ParentID
		if p.SortOrder == nil {
			if d.SortOrder, err = nextSortOrder(ctx, tx, d.TeamspaceID, d.ParentID); err != nil {
				return nil, "", false, err
			}
		}
	}
	if p.SortOrder != nil {
		d.SortOrder = *p.SortOrder
	}
	if d.DocMeta == orig && !changedBody {
		return d, oldRefText, false, nil // nothing changed: nothing written
	}
	now := model.GetMillis()
	d.UpdateAt, d.UpdatedBy = now, actorID
	if changedBody {
		d.Version++
	}
	if _, err = tx.ExecContext(ctx, `UPDATE wb_docs SET title=$2, is_template=$3, parent_id=$4, sort_order=$5, version=$6, updated_by=$7, update_at=$8 WHERE id=$1`,
		id, d.Title, d.IsTemplate, d.ParentID, d.SortOrder, d.Version, d.UpdatedBy, d.UpdateAt); err != nil {
		return nil, "", false, err
	}
	if p.Content != nil && changedBody {
		if _, err = tx.ExecContext(ctx, `UPDATE wb_docs SET content=$2, text=$3, ref_text=$4 WHERE id=$1`, id, []byte(*p.Content), dt.Text, dt.RefText); err != nil {
			return nil, "", false, err
		}
	}
	if changedBody {
		if err = snapshotDoc(ctx, tx, d, actorID, now); err != nil {
			return nil, "", false, err
		}
		if p.Content != nil {
			if err = replaceDocLinks(ctx, tx, id, d.TeamID, dt.LinkedDocIDs, now); err != nil {
				return nil, "", false, err
			}
		}
	}
	if err = tx.Commit(); err != nil {
		return nil, "", false, err
	}
	return d, oldRefText, true, nil
}

// snapshotDoc records the doc's current title and content as a version: a new
// row when the latest row is 10 minutes old or by another author, else the
// latest row is overwritten. At most 50 rows are kept.
func snapshotDoc(ctx context.Context, tx dbq, d *Doc, actorID string, now int64) error {
	var latestID, latestBy string
	var latestAt int64
	err := tx.QueryRowContext(ctx, `SELECT id, created_by, create_at FROM wb_doc_versions WHERE doc_id = $1 ORDER BY create_at DESC, version DESC LIMIT 1`, d.ID).Scan(&latestID, &latestBy, &latestAt)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if errors.Is(err, sql.ErrNoRows) || latestBy != actorID || now-latestAt >= snapshotWindowMs {
		if _, err = tx.ExecContext(ctx, `INSERT INTO wb_doc_versions (id, doc_id, version, title, content, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$7)`,
			model.NewId(), d.ID, d.Version, d.Title, []byte(d.Content), actorID, now); err != nil {
			return err
		}
	} else if _, err = tx.ExecContext(ctx, `UPDATE wb_doc_versions SET version=$2, title=$3, content=$4, update_at=$5 WHERE id=$1`,
		latestID, d.Version, d.Title, []byte(d.Content), now); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `DELETE FROM wb_doc_versions WHERE doc_id = $1 AND id NOT IN
		(SELECT id FROM wb_doc_versions WHERE doc_id = $1 ORDER BY create_at DESC, version DESC LIMIT $2)`, d.ID, maxDocVersions)
	return err
}

// DeleteDoc soft-deletes a doc and its live subtree, and removes their refs,
// outgoing links and inbox rows. It returns the deleted ids.
func (s *Store) DeleteDoc(ctx context.Context, id string) (ids []string, err error) {
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	var ts string
	if err = tx.QueryRowContext(ctx, `SELECT d.teamspace_id FROM wb_docs d JOIN wb_teamspaces t ON t.id = d.teamspace_id WHERE d.id = $1 AND d.delete_at = 0 AND t.delete_at = 0`, id).Scan(&ts); err != nil {
		return nil, notFoundIf(err)
	}
	if _, err = tx.ExecContext(ctx, `SELECT 1 FROM wb_teamspaces WHERE id = $1 FOR UPDATE`, ts); err != nil {
		return nil, err
	}
	if ids, _, err = docSubtree(ctx, tx, id); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return nil, ErrNotFound // deleted while we waited for the lock
	}
	// Lock every doc as a ref source (sorted, so concurrent deletes cannot
	// deadlock) before clearing refs: a ReplaceRefs racing with this delete either
	// finishes first and is cleaned up here, or sees the doc as deleted.
	sorted := append([]string(nil), ids...)
	sort.Strings(sorted)
	for _, sid := range sorted {
		if err = lockSource(ctx, tx, "doc", sid); err != nil {
			return nil, err
		}
	}
	now := model.GetMillis()
	arr := pq.Array(ids)
	if _, err = tx.ExecContext(ctx, `UPDATE wb_docs SET delete_at = $2, update_at = $2 WHERE id = ANY($1)`, arr, now); err != nil {
		return nil, err
	}
	// Checked after the UPDATE: it waits for a submit holding a doc row lock, so
	// that release is visible here.
	var controlled bool
	if err = tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM wb_doc_releases WHERE doc_id = ANY($1) AND status IN ('review','effective'))`, arr).Scan(&controlled); err != nil {
		return nil, err
	}
	if controlled {
		return nil, fmt.Errorf("%w: withdraw or retire the controlled document first", ErrConflict)
	}
	for _, q := range []string{
		`DELETE FROM wb_refs WHERE source_kind = 'doc' AND source_id = ANY($1)`,
		`DELETE FROM wb_doc_links WHERE source_doc_id = ANY($1)`,
		`DELETE FROM wb_inbox WHERE doc_id = ANY($1)`,
	} {
		if _, err = tx.ExecContext(ctx, q, arr); err != nil {
			return nil, err
		}
	}
	return ids, tx.Commit()
}

// ---- versions ----

// ListVersions returns up to 50 versions of a live doc, newest first, without
// their content.
func (s *Store) ListVersions(ctx context.Context, docID string) ([]*DocVersion, error) {
	if _, err := getDoc(ctx, s.db, docID, false); err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id, doc_id, version, title, created_by, create_at, update_at FROM wb_doc_versions
		WHERE doc_id = $1 ORDER BY create_at DESC, version DESC LIMIT $2`, docID, maxDocVersions)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*DocVersion{}
	for rows.Next() {
		var v DocVersion
		if err := rows.Scan(&v.ID, &v.DocID, &v.Version, &v.Title, &v.CreatedBy, &v.CreateAt, &v.UpdateAt); err != nil {
			return nil, err
		}
		out = append(out, &v)
	}
	return out, rows.Err()
}

// GetVersion returns one version with content; it is ErrNotFound when the
// version belongs to another doc or the doc is not live.
func (s *Store) GetVersion(ctx context.Context, docID, versionID string) (*DocVersion, error) {
	if _, err := getDoc(ctx, s.db, docID, false); err != nil {
		return nil, err
	}
	var v DocVersion
	var content []byte
	err := s.db.QueryRowContext(ctx, `SELECT id, doc_id, version, title, content, created_by, create_at, update_at FROM wb_doc_versions WHERE id = $1 AND doc_id = $2`, versionID, docID).
		Scan(&v.ID, &v.DocID, &v.Version, &v.Title, &content, &v.CreatedBy, &v.CreateAt, &v.UpdateAt)
	if err != nil {
		return nil, notFoundIf(err)
	}
	v.Content = content
	return &v, nil
}
