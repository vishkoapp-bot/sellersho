package repository

import (
	"context"
	"database/sql"
	"strings"

	"github.com/lib/pq"
)

// A category is an account preference, never a pricing or campaign niche.
// Use its immutable ID so edits to a title or a slug cannot lose a selection.
const categoryTopicPrefix = "category:"

// Start at active roots only. A hidden parent hides the whole branch. A node
// has just one parent, so disconnected cycles cannot be reached from a root.
// Both the picker and the transaction that accepts its IDs use the same rule.
const activeTopicTree = `WITH RECURSIVE topic_tree AS (
 SELECT id, parent_id FROM categories WHERE is_active AND parent_id IS NULL
 UNION ALL
 SELECT c.id, c.parent_id FROM categories c JOIN topic_tree t ON c.parent_id=t.id WHERE c.is_active
) `

type TopicCategory struct {
	ID       string  `json:"id"`
	Title    string  `json:"title"`
	Slug     string  `json:"slug"`
	ParentID *string `json:"parentId"`
}

func (r *CatalogRepository) TopicCategories(ctx context.Context) ([]TopicCategory, error) {
	rows, err := r.db.QueryContext(ctx, activeTopicTree+`
 SELECT c.id,c.title,c.slug,c.parent_id FROM topic_tree t JOIN categories c ON c.id=t.id ORDER BY c.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	topics := make([]TopicCategory, 0)
	for rows.Next() {
		var c TopicCategory
		if err := rows.Scan(&c.ID, &c.Title, &c.Slug, &c.ParentID); err != nil {
			return nil, err
		}
		topics = append(topics, c)
	}
	return topics, rows.Err()
}

func validateProfileTopics(ctx context.Context, tx *sql.Tx, ids []string) error {
	var nicheIDs, categoryIDs []string
	for _, id := range ids {
		if categoryID, ok := strings.CutPrefix(id, categoryTopicPrefix); ok {
			if categoryID == "" {
				return ErrStoreInput
			}
			categoryIDs = append(categoryIDs, categoryID)
		} else {
			nicheIDs = append(nicheIDs, id)
		}
	}
	// Keep the original cheap path when the account only uses curated topics.
	query := "SELECT (SELECT COUNT(*) FROM niches WHERE id=ANY($1::varchar[]))"
	args := []any{pq.Array(nicheIDs)}
	if len(categoryIDs) > 0 {
		query = activeTopicTree + query + " + (SELECT COUNT(*) FROM topic_tree WHERE id=ANY($2::varchar[]))"
		args = append(args, pq.Array(categoryIDs))
	}
	var valid int
	if err := tx.QueryRowContext(ctx, query, args...).Scan(&valid); err != nil {
		return err
	}
	if valid != len(ids) {
		return ErrStoreInput
	}
	return nil
}
