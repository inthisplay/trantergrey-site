import { excludeMuxDeletions, muxCatalogRevision, recordMuxDeletion } from './mux-catalog-control';
import { cleanupCatalogSnapshots } from './catalog-retention';
import { normalizeProcessing } from '../../lib/mux-upload-status';
import type { DownloadQuality } from '../../lib/watch-download';
import type { AdminEnvironment } from './admin';
import type { MuxLibraryAsset } from '../../lib/mux-shared';
export type { MuxLibraryAsset } from '../../lib/mux-shared';

// Mux webhooks and local catalog mutations explicitly invalidate this cache.
// Avoid a timer-based refresh so an idle library makes no Mux API requests.
const muxLibraryCacheLifetimeMs = Number.POSITIVE_INFINITY;
type MuxSnapshotRow = { refresh_id: string | null; refreshed_at: string | null };
type MuxSnapshotAssetRow = { value: string };

type MuxAsset = {
  id?: string;
  status?: string;
  progress?: { state?: string; progress?: number };
  duration?: number;
  created_at?: number;
  aspect_ratio?: string;
  resolution_tier?: string;
  max_stored_resolution?: string;
  max_resolution_tier?: string;
  passthrough?: string;
  playback_ids?: Array<{ id?: string; policy?: string }>;
  meta?: { title?: string; external_id?: string; creator_id?: string };
  static_renditions?: { status?: string; files?: Array<{ id?: string; name?: string; status?: string; resolution?: string; resolution_tier?: string; width?: number; height?: number }> };
};

type MuxResponse<T> = { data?: T; total_row_count?: number; next_cursor?: string; error?: { message?: string }; message?: string };

function authorization(env: AdminEnvironment) {
  const id = env.MUX_TOKEN_ID?.trim();
  const secret = env.MUX_TOKEN_SECRET?.trim();
  if (!id || !secret) throw new Error('Mux credentials are not configured.');
  return `Basic ${btoa(`${id}:${secret}`)}`;
}

function validId(value: string) {
  if (!/^[A-Za-z0-9]+$/.test(value)) throw new Error('An invalid Mux ID was provided.');
}

function vimeoId(asset: MuxAsset, title: string) {
  const externalId = asset.meta?.external_id?.trim();
  if (externalId && /^\d{5,20}$/.test(externalId)) return externalId;
  return title.match(/\[(\d{5,20})\]\s*$/)?.[1] ?? null;
}

export function muxThumbnailUrl(playbackId: string, time = 1, width = 720) {
  const safeTime = Number.isFinite(time) && time >= 0 ? time : 1;
  return `https://image.mux.com/${playbackId}/thumbnail.jpg?time=${safeTime}&width=${width}`;
}

export function muxSourceThumbnailUrl(playbackId: string, time = 1) {
  const safeTime = Number.isFinite(time) && time >= 0 ? time : 1;
  return `https://image.mux.com/${playbackId}/thumbnail.jpg?time=${safeTime}`;
}

function normalize(asset: MuxAsset): MuxLibraryAsset | null {
  if (!asset.id) return null;
  const sourceTitle = asset.meta?.title?.trim() || asset.passthrough?.trim() || `Mux asset ${asset.id.slice(0, 8)}`;
  const title = sourceTitle.replace(/\s*\[\d{5,20}\]\s*$/, '').trim();
  const publicPlayback = asset.playback_ids?.find((item) => item.policy === 'public');
  const playback = publicPlayback ?? asset.playback_ids?.[0];
  const publicPlaybackId = publicPlayback?.id ?? null;
  return {
    id: asset.id,
    title,
    status: asset.status || 'unknown',
    processing: normalizeProcessing(asset.progress),
    duration: Math.max(0, Math.round(asset.duration || 0)),
    createdAt: asset.created_at ? new Date(asset.created_at * 1000).toISOString() : null,
    aspectRatio: asset.aspect_ratio || null,
    resolution: asset.max_stored_resolution || asset.resolution_tier || null,
    maxResolution: asset.resolution_tier || asset.max_stored_resolution || asset.max_resolution_tier || null,
    playbackId: playback?.id || null,
    playbackPolicy: playback?.policy || null,
    thumbnailUrl: publicPlaybackId ? muxThumbnailUrl(publicPlaybackId) : null,
    playerUrl: publicPlaybackId ? `https://player.mux.com/${publicPlaybackId}` : null,
    externalId: asset.meta?.external_id?.trim() || null,
    creatorId: asset.meta?.creator_id?.trim() || null,
    vimeoId: vimeoId(asset, sourceTitle),
    historicTitle: null,
    historicCreatedAt: null,
    historicClient: null,
    historicFolderPath: null,
    staticRenditions: (asset.static_renditions?.files ?? []).map((file) => ({
      id: file.id || null,
      name: file.name || null,
      status: file.status || asset.static_renditions?.status || 'unknown',
      resolution: file.resolution || file.resolution_tier || null,
      url: publicPlaybackId && file.name ? `https://stream.mux.com/${publicPlaybackId}/${file.name}` : null,
      width: file.width,
      height: file.height,
    })),
  };
}

class MuxHttpError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function muxFetch<T>(env: AdminEnvironment, path: string, init?: RequestInit) {
  const response = await fetch(`https://api.mux.com/video/v1/${path}`, {
    ...init,
    headers: { Authorization: authorization(env), 'Content-Type': 'application/json', ...init?.headers },
  });
  const text = await response.text();
  const payload = text ? JSON.parse(text) as MuxResponse<T> : null;
  if (!response.ok && !(init?.method === 'DELETE' && response.status === 404)) {
    throw new MuxHttpError(payload?.error?.message || payload?.message || `Mux returned ${response.status}.`, response.status);
  }
  return payload?.data;
}

async function readCachedMuxLibraryAssets(env: AdminEnvironment) {
  const snapshot = await env.TG_DATA.prepare('SELECT refresh_id, refreshed_at FROM mux_library_snapshot_state WHERE id = ?').bind('library').first<MuxSnapshotRow>();
  if (!snapshot?.refresh_id || !snapshot.refreshed_at) return null;
  const refreshedAt = Date.parse(snapshot.refreshed_at);
  if (!Number.isFinite(refreshedAt)) return null;
  const rows = await env.TG_DATA.prepare('SELECT value FROM mux_library_assets WHERE refresh_id = ?').bind(snapshot.refresh_id).all<MuxSnapshotAssetRow>();
  const assets = rows.results.flatMap((row) => {
    try { const asset = JSON.parse(row.value) as MuxLibraryAsset; return asset?.id ? [asset] : []; }
    catch { return []; }
  }).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return { assets, fresh: refreshedAt > 0 && Date.now() - refreshedAt < muxLibraryCacheLifetimeMs };
}

/** Count directly on the active snapshot; preserve the previous behavior if it needs a refresh. */
export async function countMuxLibraryAssets(env: AdminEnvironment) {
  const row = await env.TG_DATA.prepare(`SELECT s.refreshed_at, (
    SELECT COUNT(*) FROM mux_library_assets a
    WHERE a.refresh_id = s.refresh_id
      AND CASE WHEN json_valid(a.value) THEN
        COALESCE(json_extract(a.value, '$.id'), '') NOT IN ('', 0)
        AND NOT EXISTS (SELECT 1 FROM mux_asset_deletions d WHERE d.asset_id = json_extract(a.value, '$.id'))
      ELSE 0 END
  ) AS count FROM mux_library_snapshot_state s WHERE s.id = 'library' AND s.refresh_id IS NOT NULL`)
    .first<{ refreshed_at: string | null; count: number }>();
  const refreshedAt = Date.parse(row?.refreshed_at ?? '');
  if (row && refreshedAt > 0 && Date.now() - refreshedAt < muxLibraryCacheLifetimeMs) return row.count;
  return (await getMuxLibraryAssets(env)).length;
}

export class MuxCatalogChanged extends Error {}

async function writeMuxLibrarySnapshot(env: AdminEnvironment, assets: MuxLibraryAsset[], revision: number) {
  const refreshId = crypto.randomUUID();
  const refreshedAt = new Date().toISOString();
  await env.TG_DATA.prepare('INSERT INTO mux_catalog_generations(kind,refresh_id,created_at) VALUES(?,?,?)').bind('snapshot', refreshId, refreshedAt).run();
  // Keep batches well under D1's statement limit. The old snapshot remains
  // active until the state row is switched below.
  for (let start = 0; start < assets.length; start += 100) {
    await env.TG_DATA.batch(assets.slice(start, start + 100).map((asset) => env.TG_DATA.prepare(
      'INSERT INTO mux_library_assets (asset_id, refresh_id, value, refreshed_at) VALUES (?, ?, ?, ?)'
    ).bind(asset.id, refreshId, JSON.stringify(asset), refreshedAt)));
  }
  await env.TG_DATA.prepare(`INSERT INTO mux_library_snapshot_state (id, refresh_id, refreshed_at) SELECT ?, ?, ? WHERE (SELECT revision FROM mux_catalog_control WHERE id='library') = ?
    ON CONFLICT(id) DO UPDATE SET refresh_id=excluded.refresh_id, refreshed_at=excluded.refreshed_at`)
    .bind('library', refreshId, refreshedAt, revision).run();
  await cleanupCatalogSnapshots(env, Math.max(2000, assets.length));
  const current = await env.TG_DATA.prepare("SELECT refresh_id FROM mux_library_snapshot_state WHERE id='library'").first<MuxSnapshotRow>();
  return current?.refresh_id === refreshId;
}

/** Marks the local catalog stale without throwing away the last good snapshot. */
export async function invalidateMuxLibraryCache(env: AdminEnvironment) {
  await env.TG_DATA.prepare("UPDATE mux_library_snapshot_state SET refreshed_at = ? WHERE id = ?")
    .bind('1970-01-01T00:00:00.000Z', 'library').run();
}

export async function getMuxLibraryAssets(env: AdminEnvironment, options: { forceRefresh?: boolean; allowStale?: boolean; requirePublication?: boolean } = {}) {
  const cached = options.forceRefresh ? null : await readCachedMuxLibraryAssets(env);
  if (cached && (cached.fresh || options.allowStale)) return excludeMuxDeletions(env, cached.assets);
  const revision = await muxCatalogRevision(env);
  const assets: MuxLibraryAsset[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 100; page += 1) {
    const query = cursor ? `?limit=100&cursor=${encodeURIComponent(cursor)}` : '?limit=100';
    const payload = await readMuxLibraryPage(env, query);
    const normalized = (payload.data ?? []).map(normalize).filter((asset): asset is MuxLibraryAsset => Boolean(asset));
    const pageAssets = normalized.filter((asset) => !seen.has(asset.id));
    pageAssets.forEach((asset) => seen.add(asset.id));
    assets.push(...pageAssets);
    cursor = payload.next_cursor || null;
    if (!cursor || pageAssets.length === 0) break;
  }
  const observations = await env.TG_DATA.prepare('SELECT asset_id,value FROM mux_asset_observations').all<{ asset_id: string; value: string }>();
  const listed = new Map(assets.map(asset => [asset.id, asset]));
  const acknowledged: Array<{ asset_id: string; value: string }> = [];
  for (const row of observations.results) {
    const observed = JSON.parse(row.value) as MuxLibraryAsset;
    let remote = listed.get(row.asset_id);
    if (!remote) {
      // A single-asset read distinguishes list propagation lag from a missed
      // deletion webhook, without scanning the catalog again.
      try {
        const raw = await muxFetch<MuxAsset>(env, `assets/${row.asset_id}`);
        remote = raw ? normalize(raw) ?? undefined : undefined;
      } catch (error) {
        if (!(error instanceof MuxHttpError) || error.status !== 404) throw error;
        await recordMuxDeletion(env, row.asset_id);
        continue;
      }
      listed.set(row.asset_id, remote ?? observed);
      continue;
    }
    if (observed.status === 'ready' && remote.status !== 'ready') listed.set(row.asset_id, observed);
    else acknowledged.push(row);
  }
  const sorted = [...listed.values()].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const published = await writeMuxLibrarySnapshot(env, sorted, revision);
  if (published) {
    for (const row of acknowledged) await env.TG_DATA.prepare('DELETE FROM mux_asset_observations WHERE asset_id=? AND value=?').bind(row.asset_id, row.value).run();
  }
  if (!published && options.requirePublication) throw new MuxCatalogChanged('The catalog changed during refresh.');
  return excludeMuxDeletions(env, sorted);
}

async function readMuxLibraryPage(env: AdminEnvironment, query: string): Promise<MuxResponse<MuxAsset[]>> {
  const headers = { Authorization: authorization(env) };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(`https://api.mux.com/video/v1/assets${query}`, { headers, signal: AbortSignal.timeout(10000) });
      if (!response.ok) {
        await response.body?.cancel();
        if (attempt === 0 && [429, 502, 503, 504].includes(response.status)) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          continue;
        }
        throw new Error(`Mux returned ${response.status} while reading the library.`);
      }
      const payload = await response.json() as MuxResponse<MuxAsset[]>;
      if (!payload || !Array.isArray(payload.data)) throw new Error('Mux returned an invalid library response.');
      return payload;
    } catch (error) {
      // Only retry transport failures here; HTTP retries are handled above.
      if (attempt === 0 && error instanceof Error && ['TypeError', 'TimeoutError', 'AbortError'].includes(error.name)) continue;
      throw error;
    }
  }
  throw new Error('Mux is temporarily unavailable.');
}

export async function getMuxLibraryAsset(env: AdminEnvironment, assetId: string) {
  validId(assetId);
  if (!(await excludeMuxDeletions(env, [{ id: assetId }])).length) throw new Error('Video not found.');
  const raw = await muxFetch<MuxAsset>(env, `assets/${assetId}`);
  const asset = raw ? normalize(raw) : null;
  if (!asset) throw new Error('Mux did not return the requested asset.');
  return asset;
}

/** Watch pages reuse the synchronized catalog, including on a visitor's first load.
 * Never use an invalidated snapshot, deleted asset, or processing observation.
 * Admin/live status reads continue to use getMuxLibraryAsset directly. */
export async function getMuxWatchAsset(env: AdminEnvironment, assetId: string) {
  validId(assetId);
  const row = await env.TG_DATA.prepare(`SELECT a.value FROM mux_library_assets a
    JOIN mux_library_snapshot_state s ON s.id='library' AND a.refresh_id=s.refresh_id
    WHERE a.asset_id=? AND s.refreshed_at IS NOT NULL AND s.refreshed_at>'1970-01-01T00:00:00.000Z'
    AND NOT EXISTS (SELECT 1 FROM mux_asset_deletions d WHERE d.asset_id=a.asset_id)`)
    .bind(assetId).first<MuxSnapshotAssetRow>().catch(() => null);
  if (row) {
    try {
      const asset = JSON.parse(row.value) as MuxLibraryAsset;
      if (asset.id === assetId && asset.status === 'ready') return asset;
    } catch { /* A malformed snapshot must fall back to a live, authorized read. */ }
  }
  return getMuxLibraryAsset(env, assetId);
}

/** Persist a live upload observation so the grid need not wait for a full scan. */
export async function rememberMuxLibraryAsset(env: AdminEnvironment, asset: MuxLibraryAsset) {
  await env.TG_DATA.batch([
    env.TG_DATA.prepare('INSERT INTO mux_asset_observations(asset_id,value) VALUES(?,?) ON CONFLICT(asset_id) DO UPDATE SET value=excluded.value').bind(asset.id, JSON.stringify(asset)),
    env.TG_DATA.prepare(`INSERT INTO mux_library_assets(asset_id,refresh_id,value,refreshed_at)
    SELECT ?,refresh_id,?,? FROM mux_library_snapshot_state WHERE id='library' AND refresh_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM mux_asset_deletions WHERE asset_id=?)
    ON CONFLICT(asset_id,refresh_id) DO UPDATE SET value=excluded.value,refreshed_at=excluded.refreshed_at
    WHERE mux_library_assets.value<>excluded.value`)
    .bind(asset.id, JSON.stringify(asset), new Date().toISOString(), asset.id),
  ]);
}

export async function deleteMuxAssets(env: AdminEnvironment, ids: string[]) {
  for (const id of ids) {
    validId(id);
    if (!(await excludeMuxDeletions(env, [{ id }])).length) continue;
    await muxFetch(env, `assets/${id}`, { method: 'DELETE' });
    await recordMuxDeletion(env, id);
  }
}

export async function createMuxPublicPlaybackId(env: AdminEnvironment, assetId: string) {
  validId(assetId);
  // The snapshot-state trigger also fences in-flight catalog publications.
  await invalidateMuxLibraryCache(env);
  try { return await muxFetch(env, `assets/${assetId}/playback-ids`, { method: 'POST', body: JSON.stringify({ policy: 'public' }) }); }
  finally { await invalidateMuxLibraryCache(env); }
}

export async function deleteMuxPlaybackId(env: AdminEnvironment, assetId: string, playbackId: string) {
  validId(assetId); validId(playbackId);
  // The snapshot-state trigger also fences in-flight catalog publications.
  await invalidateMuxLibraryCache(env);
  try { return await muxFetch(env, `assets/${assetId}/playback-ids/${playbackId}`, { method: 'DELETE' }); }
  finally { await invalidateMuxLibraryCache(env); }
}

export async function createMuxStaticRendition(env: AdminEnvironment, assetId: string, resolution: DownloadQuality | '480p' | '360p' | '270p' = 'highest', requestId?: string) {
  validId(assetId);
  const asset = await getMuxLibraryAsset(env, assetId);
  const hasLegacyMp4Support = asset.staticRenditions.some((rendition) => !rendition.id && /^(?:high|medium|low|capped-1080p)\.mp4$/i.test(rendition.name || ''));
  if (hasLegacyMp4Support) throw new Error('This older Mux asset uses legacy MP4 downloads. Its existing MP4s remain available, but Mux cannot generate a new rendition for this asset.');
  return muxFetch(env, `assets/${assetId}/static-renditions`, { method: 'POST', body: JSON.stringify({ resolution, ...(requestId ? { passthrough: requestId } : {}) }) });
}

export async function createMuxDirectUpload(env: AdminEnvironment, title: string, corsOrigin: string) {
  const safeTitle = title.trim().slice(0, 255);
  if (!safeTitle) throw new Error('A video title is required.');
  const upload = await muxFetch<{ id?: string; url?: string }>(env, 'uploads', {
    method: 'POST',
    body: JSON.stringify({ cors_origin: corsOrigin, new_asset_settings: { playback_policies: ['public'], video_quality: 'plus', max_resolution_tier: '2160p', static_renditions: [{ resolution: 'highest', passthrough: 'tg-download-180d-v1' }], meta: { title: safeTitle } } }),
  });
  if (!upload?.id || !upload.url) throw new Error('Mux did not return an upload URL.');
  return { id: upload.id, url: upload.url };
}

export async function getMuxDirectUploadStatus(env: AdminEnvironment, uploadId: string) {
  validId(uploadId);
  const upload = await muxFetch<{ asset_id?: string; status?: string }>(env, `uploads/${uploadId}`);
  return { assetId: upload?.asset_id || null, status: upload?.status || 'waiting' };
}

export async function getMuxDirectUploadAssetId(env: AdminEnvironment, uploadId: string) {
  return (await getMuxDirectUploadStatus(env, uploadId)).assetId;
}
