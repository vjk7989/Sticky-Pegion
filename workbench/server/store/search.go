package store

import (
	"context"
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/mattermost/mattermost/server/public/model"
)

const maxSearchRunes = 256

var searchKeyRe = regexp.MustCompile(`^([A-Za-z]{2,5})-([1-9][0-9]{0,17})$`)

var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// SearchIssues finds live issues in a team's live projects whose title or
// description contains q (case-insensitive, literal), or whose key equals q.
// An exact key match sorts first, then newest update_at, then id. Paging
// follows ListIssues.
func (s *Store) SearchIssues(ctx context.Context, teamID, q string, page, perPage int) ([]*Issue, error) {
	if !model.IsValidId(teamID) {
		return nil, invalid("team_id", "must be a valid id")
	}
	q = strings.TrimSpace(q)
	if q == "" || len([]rune(q)) > maxSearchRunes {
		return nil, invalid("q", "must be 1-256 characters")
	}
	if err := validText("q", q); err != nil {
		return nil, err
	}
	prefix, number := "", int64(0)
	if m := searchKeyRe.FindStringSubmatch(q); m != nil {
		n, err := strconv.ParseInt(m[2], 10, 64)
		if err == nil {
			prefix, number = strings.ToUpper(m[1]), n
		}
	}
	if perPage <= 0 {
		perPage = defaultPerPage
	}
	if perPage > maxPerPage {
		perPage = maxPerPage
	}
	if page < 0 {
		page = 0
	}
	if page > math.MaxInt/perPage {
		return []*Issue{}, nil
	}
	const keyMatch = `(p.identifier = $3 AND i.number = $4)`
	rows, err := s.db.QueryContext(ctx, `SELECT `+issueCols+` FROM wb_issues i JOIN wb_projects p ON p.id = i.project_id
		WHERE p.team_id = $1 AND p.delete_at = 0 AND i.delete_at = 0
		AND (i.title ILIKE $2 ESCAPE '\' OR i.description ILIKE $2 ESCAPE '\' OR `+keyMatch+`)
		ORDER BY `+keyMatch+` DESC, i.update_at DESC, i.id LIMIT $5 OFFSET $6`,
		teamID, "%"+likeEscaper.Replace(q)+"%", prefix, number, perPage, page*perPage)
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
