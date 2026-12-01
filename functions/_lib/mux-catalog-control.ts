import type { AdminEnvironment } from './admin';

export async function muxCatalogRevision(env: AdminEnvironment) {
  const row = await env.TG_DATA.prepare("SELECT revision FROM mux_catalog_control WHERE id='library'").first<{ revision: number }>();
  if (!row) throw new Error('Mux catalog control is unavailable.');
  return row.revision;
}

/** Mux may briefly list an asset after accepting DELETE. Never restore it locally. */
export async function recordMuxDeletion(env: AdminEnvironment, assetId: string) {
  await env.TG_DATA.batch([
    env.TG_DATA.prepare('INSERT OR IGNORE INTO mux_asset_deletions(asset_id,deleted_at) VALUES(?,?)').bind(assetId, new Date().toISOString()),
    env.TG_DATA.prepare('DELETE FROM mux_asset_observations WHERE asset_id=?').bind(assetId),
  ]);
}

export async function excludeMuxDeletions<T extends { id: string }>(env: AdminEnvironment, assets: T[]) {
  const deleted = await env.TG_DATA.prepare('SELECT asset_id FROM mux_asset_deletions').all<{ asset_id: string }>();
  const ids = new Set(deleted.results.map(row => row.asset_id));
  return assets.filter(asset => !ids.has(asset.id));
}
