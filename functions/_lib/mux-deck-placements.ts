import type { AdminEnvironment } from './admin';
import { readCommentReferences } from './card-comments';
import type { MuxLibraryAsset } from '../../lib/mux-shared';
import type { MuxDeckPlacement } from '../../lib/mux-matching';

// Read current comments, not the association ledger: removing a comment must
// remove the badge even when a historical association still exists.
export async function readMuxDeckPlacements(env: AdminEnvironment, assets: Pick<MuxLibraryAsset, 'id' | 'playbackId'>[]) {
  const placements = new Map<string, MuxDeckPlacement[]>(assets.map(asset => [asset.id, []]));
  if (!assets.length) return placements;
  const tokens = [...new Set(assets.flatMap(asset => [asset.id, ...(asset.playbackId ? [asset.playbackId] : [])]))];
  const rows = await env.TG_DATA.prepare(`WITH comments AS (
    SELECT card_source_id, body_html, body_json FROM production_local_comments WHERE deleted_at IS NULL
    UNION ALL SELECT card_source_id, body_html, NULL FROM production_comments
  ) SELECT p.id AS cardId, COALESCE(o.title,p.title) AS title, c.body_html AS bodyHtml, c.body_json AS bodyJson
  FROM comments c JOIN production_cards p ON p.source_id=c.card_source_id
  LEFT JOIN production_card_overrides o ON o.card_source_id=p.source_id
  WHERE o.deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM json_each(?) t WHERE instr(COALESCE(c.body_json,''),t.value)>0 OR instr(COALESCE(c.body_html,''),t.value)>0
  ) ORDER BY title COLLATE NOCASE,p.id`).bind(JSON.stringify(tokens)).all<{ cardId: string; title: string; bodyHtml: string | null; bodyJson: string | null }>();
  for (const row of rows.results) {
    const refs = readCommentReferences(row);
    for (const asset of assets) {
      if (!refs.assetIds.includes(asset.id) && !(asset.playbackId && refs.playbackIds.includes(asset.playbackId))
        && !refs.watchLinks.some(link => new URL(link).pathname === `/watch/${asset.id}` || new URL(link).pathname === `/watch/u/${asset.id}`)) continue;
      const cards = placements.get(asset.id)!;
      if (!cards.some(card => card.cardId === row.cardId)) cards.push({ cardId: row.cardId, title: row.title });
    }
  }
  return placements;
}
