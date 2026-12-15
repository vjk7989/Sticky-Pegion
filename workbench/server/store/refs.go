package store

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/lib/pq"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxRefKeys  = 50
	maxBacklink = 50
)

var (
	issueKeyScanRe = regexp.MustCompile(`\b([A-Z]{2,5})-([1-9][0-9]{0,17})\b`)
	inlineCodeRe   = regexp.MustCompile("`[^`\n]*`")
)

// Ref links a source (a post or an issue) to an issue it mentions.
type Ref struct {
	IssueID    string `json:"issue_id"`
	SourceKind string `json:"source_kind"`
	SourceID   string `json:"source_id"`
	TeamID     string `json:"team_id"`
	ChannelID  string `json:"channel_id"`
	CreateAt   int64  `json:"create_at"`
}

// StripCode removes fenced and inline code from a message.
func StripCode(text string) string {
	return inlineCodeRe.ReplaceAllString(stripFences(text), " ")
}

// ParseIssueKeys returns the distinct issue keys (e.g. TSK-12) in text, in
// first-seen order, ignoring fenced and inline code. At most 50 are returned.
func ParseIssueKeys(text string) []string {
	text = StripCode(text)
	var out []string
	seen := map[string]bool{}
	for _, loc := range issueKeyScanRe.FindAllStringIndex(text, -1) {
		if touchesLetterOrDigit(text, loc[0], loc[1]) {
			continue
		}
		k := text[loc[0]:loc[1]]
		if seen[k] {
			continue
		}
		seen[k] = true
		out = append(out, k)
		if len(out) == maxRefKeys {
			break
		}
	}
	return out
}

// ResolveIssueKeys maps each key that names a live issue in a live project of
// the team to that issue's id. Unknown keys are omitted.
func (s *Store) ResolveIssueKeys(ctx context.Context, teamID string, keys []string) (map[string]string, error) {
	out := map[string]string{}
	if !model.IsValidId(teamID) {
		return nil, invalid("team_id", "must be a valid id")
	}
	var idents []string
	var nums []int64
	for _, k := range keys {
		m := issueKeyRe.FindStringSubmatch(k)
		if m == nil {
			continue
		}
		n, err := strconv.ParseInt(m[2], 10, 64)
		if err != nil {
			continue
		}
		idents = append(idents, m[1])
		nums = append(nums, n)
	}
	if len(idents) == 0 {
		return out, nil
	}
	rows, err := s.db.QueryContext(ctx, `SELECT p.identifier, i.number, i.id
		FROM wb_projects p JOIN wb_issues i ON i.project_id = p.id
		JOIN unnest($2::text[], $3::bigint[]) AS k(ident, num) ON k.ident = p.identifier AND k.num = i.number
		WHERE p.team_id = $1 AND p.delete_at = 0 AND i.delete_at = 0`, teamID, pq.Array(idents), pq.Array(nums))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var ident, id string
		var num int64
		if err := rows.Scan(&ident, &num, &id); err != nil {
			return nil, err
		}
		out[ident+"-"+strconv.FormatInt(num, 10)] = id
	}
	return out, rows.Err()
}

func validRefSource(kind, id string) error {
	if kind != "post" && kind != "issue" && kind != "doc" {
		return invalid("source_kind", "must be post, issue or doc")
	}
	if !model.IsValidId(id) {
		return invalid("source_id", "must be a valid id")
	}
	return nil
}

// ReplaceRefs makes issueIDs the complete set of issues the source refers to.
// An empty set removes all of the source's refs.
func (s *Store) ReplaceRefs(ctx context.Context, sourceKind, sourceID, teamID, channelID string, issueIDs []string) error {
	if err := validRefSource(sourceKind, sourceID); err != nil {
		return err
	}
	if !model.IsValidId(teamID) {
		return invalid("team_id", "must be a valid id")
	}
	if channelID != "" && !model.IsValidId(channelID) {
		return invalid("channel_id", "must be empty or a valid id")
	}
	for _, id := range issueIDs {
		if !model.IsValidId(id) {
			return invalid("issue_id", "must be a valid id")
		}
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := lockSource(ctx, tx, sourceKind, sourceID); err != nil {
		return err
	}
	if sourceKind == "doc" {
		// Refs of a missing or deleted doc are meaningless (and would race with
		// DeleteDoc, which clears them under the same lock): write nothing.
		var live int
		err := tx.QueryRowContext(ctx, `SELECT 1 FROM wb_docs d JOIN wb_teamspaces t ON t.id = d.teamspace_id WHERE d.id = $1 AND d.delete_at = 0 AND t.delete_at = 0`, sourceID).Scan(&live)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM wb_refs WHERE source_kind = $1 AND source_id = $2`, sourceKind, sourceID); err != nil {
		return err
	}
	// Only issues of the given team are linked; other ids are dropped.
	if len(issueIDs) > 0 {
		if _, err := tx.ExecContext(ctx, `INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, channel_id, create_at)
			SELECT i.id, $1::text, $2::text, $3::text, $4::text, $5::bigint FROM wb_issues i JOIN wb_projects p ON p.id = i.project_id
			WHERE p.team_id = $3 AND i.id = ANY($6) ON CONFLICT DO NOTHING`,
			sourceKind, sourceID, teamID, channelID, model.GetMillis(), pq.Array(issueIDs)); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// DeleteRefsBySource removes every ref made by the source.
func (s *Store) DeleteRefsBySource(ctx context.Context, sourceKind, sourceID string) error {
	if err := validRefSource(sourceKind, sourceID); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := lockSource(ctx, tx, sourceKind, sourceID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM wb_refs WHERE source_kind = $1 AND source_id = $2`, sourceKind, sourceID); err != nil {
		return err
	}
	return tx.Commit()
}

// ListBacklinks returns up to 50 refs to the issue, newest first, leaving out
// refs made by deleted issues.
func (s *Store) ListBacklinks(ctx context.Context, issueID string) ([]Ref, error) {
	if !model.IsValidId(issueID) {
		return nil, invalid("issue_id", "must be a valid id")
	}
	rows, err := s.db.QueryContext(ctx, `SELECT r.issue_id, r.source_kind, r.source_id, r.team_id, r.channel_id, r.create_at
		FROM wb_refs r LEFT JOIN wb_issues si ON r.source_kind = 'issue' AND si.id = r.source_id
		LEFT JOIN wb_docs sd ON r.source_kind = 'doc' AND sd.id = r.source_id
		LEFT JOIN wb_teamspaces st ON st.id = sd.teamspace_id
		WHERE r.issue_id = $1 AND (r.source_kind <> 'issue' OR si.delete_at = 0)
			AND (r.source_kind <> 'doc' OR (sd.delete_at = 0 AND st.delete_at = 0))
		ORDER BY r.create_at DESC, r.source_id DESC LIMIT $2`, issueID, maxBacklink)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Ref{}
	for rows.Next() {
		var r Ref
		if err := rows.Scan(&r.IssueID, &r.SourceKind, &r.SourceID, &r.TeamID, &r.ChannelID, &r.CreateAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// touchesLetterOrDigit reports whether the match text[start:end] is glued to a
// Unicode letter or digit (\b only knows ASCII word characters).
func touchesLetterOrDigit(text string, start, end int) bool {
	glued := func(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }
	if r, _ := utf8.DecodeLastRuneInString(text[:start]); r != utf8.RuneError && glued(r) {
		return true
	}
	r, _ := utf8.DecodeRuneInString(text[end:])
	return r != utf8.RuneError && glued(r)
}

// fenceMarker returns "```" or "~~~" when the line opens or closes a fence
// (marker after at most 3 spaces), else "".
func fenceMarker(line string) string {
	trimmed := strings.TrimLeft(line, " ")
	if len(line)-len(trimmed) > 3 {
		return ""
	}
	for _, m := range []string{"```", "~~~"} {
		if strings.HasPrefix(trimmed, m) {
			return m
		}
	}
	return ""
}

// stripFences drops fenced code blocks: a fence opens at a line starting with
// ``` or ~~~ and closes at a line starting with the same marker, or at the end.
func stripFences(text string) string {
	var b strings.Builder
	open := ""
	for _, line := range strings.SplitAfter(text, "\n") {
		m := fenceMarker(line)
		switch {
		case open == "" && m != "":
			open = m
		case open != "" && m == open:
			open = ""
		case open == "":
			b.WriteString(line)
			continue
		}
		b.WriteString("\n")
	}
	return b.String()
}

// lockSource serializes writers of one source's refs until the tx ends.
func lockSource(ctx context.Context, tx *sql.Tx, kind, id string) error {
	_, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtext($1::text || ':' || $2::text))`, kind, id)
	return err
}
