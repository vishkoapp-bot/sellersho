package repository

import (
	"context"
	"strings"

	"github.com/lib/pq"
)

// A category is an account preference, never a pricing or campaign niche.
// Use its immutable ID so edits to a title or a slug cannot lose a selection.
const categoryTopicPrefix = "category:"

// Account topic coverage uses the verified branches of a curated niche. The
// niche's catalogue category (digital for wearables) can be much broader.
const nicheTopicRoots = `niche_category_roots`

// Start at active roots only. A hidden parent hides the whole branch. A node
// has just one parent, so disconnected cycles cannot be reached from a root.
// Both the picker and the transaction that accepts its IDs use the same rule.
const activeTopicTree = `WITH RECURSIVE topic_tree AS (
 SELECT id, parent_id FROM categories c WHERE is_active AND parent_id IS NULL AND COALESCE(to_jsonb(c)->>'title','') NOT LIKE '%اقساط%'
 UNION ALL
 SELECT c.id, c.parent_id FROM categories c JOIN topic_tree t ON c.parent_id=t.id WHERE c.is_active AND COALESCE(to_jsonb(c)->>'title','') NOT LIKE '%اقساط%'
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

func resolveProfileTopics(ctx context.Context, db profileQuerier, ids []string) ([]string, int, error) {
	var nicheIDs, categoryIDs []string
	for _, id := range ids {
		if categoryID, ok := strings.CutPrefix(id, categoryTopicPrefix); ok {
			if categoryID == "" {
				return ids, 0, nil
			}
			categoryIDs = append(categoryIDs, categoryID)
		} else {
			nicheIDs = append(nicheIDs, id)
		}
	}
	const validNiches = `SELECT count(*) FROM niches WHERE id=ANY($1::varchar[])`
	var valid int
	if len(categoryIDs) == 0 {
		err := db.QueryRowContext(ctx, validNiches, pq.Array(nicheIDs)).Scan(&valid)
		return ids, valid, err
	}
	var resolved []string
	err := db.QueryRowContext(ctx, activeTopicTree+`, picked AS (
	    SELECT id, parent_id FROM topic_tree WHERE id=ANY($2::varchar[])
	), ancestors AS (
	    SELECT id AS choice_id, id, parent_id FROM picked
	    UNION ALL
	    SELECT a.choice_id, t.id, t.parent_id FROM ancestors a JOIN topic_tree t ON t.id=a.parent_id
	), covered_roots AS (
	    SELECT roots.category_id FROM `+nicheTopicRoots+` roots(niche_id, category_id)
	    JOIN niches n ON n.id=roots.niche_id WHERE n.id=ANY($1::varchar[])
	), redundant AS (
	    SELECT choice_id FROM ancestors a
	    WHERE (a.id<>a.choice_id AND a.id=ANY($2::varchar[]))
	       OR a.id IN (SELECT category_id FROM covered_roots)
	)
	SELECT (`+validNiches+`) + (SELECT count(*) FROM picked),
	       ARRAY(SELECT s.id FROM unnest($3::text[]) WITH ORDINALITY AS s(id, position)
	             WHERE NOT EXISTS (SELECT 1 FROM redundant r WHERE s.id='category:' || r.choice_id)
	             ORDER BY s.position)
	`, pq.Array(nicheIDs), pq.Array(categoryIDs), pq.Array(ids)).Scan(&valid, pq.Array(&resolved))
	return resolved, valid, err
}
