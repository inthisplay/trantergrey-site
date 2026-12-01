import type { AdminEnvironment } from './admin';

export type DeckCardByline = { author: string | null; kind: 'created' | 'content' };

/** Display attribution uses recorded content authors, never assignees or movers. */
export async function readDeckCardBylines(env: AdminEnvironment) {
  const rows = await env.TG_DATA.prepare(`WITH comments AS (
    SELECT card_source_id AS card,created_at AS at,source_id AS tie,
      CASE WHEN json_valid(author_json) THEN json_extract(author_json,'$.name') END AS author FROM production_comments
    UNION ALL SELECT card_source_id,created_at,id,author_name FROM production_local_comments WHERE deleted_at IS NULL
  ), contributions AS (
    SELECT source_id AS card, 'created' AS kind, created_at AS at, source_id AS tie,
      CASE WHEN json_valid(source_json) THEN COALESCE(json_extract(source_json,'$.createdBy'),json_extract(source_json,'$.creator.name')) END AS author
      FROM production_cards
    UNION ALL SELECT card,'content',at,tie,author FROM comments
    UNION ALL SELECT card_source_id,'content',created_at,id,uploaded_by FROM production_gallery WHERE deleted_at IS NULL
    UNION ALL SELECT card_source_id,'content',changed_at,id,actor FROM production_card_edit_log
      WHERE json_valid(before_json) AND json_valid(after_json)
      AND json_type(after_json,'$.notes')='text'
      AND trim(json_extract(after_json,'$.notes'))<>''
      AND json_extract(before_json,'$.notes') IS NOT json_extract(after_json,'$.notes')
    UNION ALL SELECT card_source_id,'content',json_extract(source_json,'$.uploadedAt'),source_id,json_extract(source_json,'$.uploadedBy')
      FROM production_attachments WHERE status='stored' AND source_id LIKE 'local-attachment-%' AND json_valid(source_json)
  ), ranked AS (
    SELECT card,kind,CASE WHEN typeof(author)='text' AND lower(trim(author)) NOT IN ('','unknown author','admin') THEN trim(author) ELSE NULL END AS author,ROW_NUMBER() OVER (
      PARTITION BY card ORDER BY julianday(at) DESC,kind='content' DESC,tie DESC
    ) AS rank FROM contributions
  ) SELECT card,kind,author FROM ranked WHERE rank=1`).all<{ card: string; author: string | null; kind: DeckCardByline['kind'] }>();
  return new Map(rows.results.map(({ card, author, kind }) => [card, { author, kind }]));
}
