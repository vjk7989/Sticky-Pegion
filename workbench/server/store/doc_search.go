package store

import (
	"context"
	"math"
	"strings"

	"github.com/mattermost/mattermost/server/public/model"
)

// SearchDocs finds live docs in live teamspaces of a team whose title or text
// contains q (case-insensitive, literal). Title matches sort first, then
// newest update_at, then id. Paging follows SearchIssues. Content is not returned.
func (s *Store) SearchDocs(ctx context.Context, teamID, q string, page, perPage int) ([]*DocMeta, error) {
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
		return []*DocMeta{}, nil
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+docMetaCols("d")+` FROM wb_docs d JOIN wb_teamspaces t ON t.id = d.teamspace_id
		WHERE d.team_id = $1 AND `+docLiveSQL+` AND (d.title ILIKE $2 ESCAPE '\' OR d.text ILIKE $2 ESCAPE '\')
		ORDER BY (d.title ILIKE $2 ESCAPE '\') DESC, d.update_at DESC, d.id LIMIT $3 OFFSET $4`,
		teamID, "%"+likeEscaper.Replace(q)+"%", perPage, page*perPage)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*DocMeta{}
	for rows.Next() {
		m, err := scanDocMeta(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
