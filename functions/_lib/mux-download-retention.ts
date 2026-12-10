import type { AdminEnvironment } from './admin';
import { muxFetch, invalidateMuxLibraryCache } from './mux';
import { invalidateMuxBrowseIndex } from './mux-library';
import { enforceRateLimit, recordIntegrationEvent } from './integration-health';

export const downloadRetentionDays = 180;
export const automaticDownloadMarker = 'tg-download-180d-v1';
const day = 86400000;
type File = { id?: string; resolution?: string; status?: string; passthrough?: string };
type Asset = { id?: string; created_at?: number; status?: string; mp4_support?: string; static_renditions?: {files?: File[]} };
type RecordRow = {asset_id: string; resolution: string; request_id: string; rendition_id: string | null; requested_at: string; expires_at: string; status: string; lease_until: string | null};
function validId(id: string) { if (!/^[A-Za-z0-9]+$/.test(id)) throw new Error('Invalid Mux ID.'); }
async function audit(env: AdminEnvironment, requestId: string, action: string, actor: string, now: string) {
  await env.TG_DATA.prepare('INSERT OR IGNORE INTO mux_download_audit(request_id,action,actor,recorded_at) VALUES(?,?,?,?)').bind(requestId,action,actor,now).run();
}
async function invalidate(env: AdminEnvironment) {
  await Promise.all([invalidateMuxLibraryCache(env),invalidateMuxBrowseIndex(env)]);
}

/** Explicit embed preparation pins even an already-ready automatic MP4. */
export async function pinMuxDownloadForEmbed(env: AdminEnvironment, assetId: string, resolution: string) {
  const inserted = await env.TG_DATA.prepare(`INSERT INTO mux_download_embed_pins(asset_id,resolution,pinned_at)
    SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM mux_download_renditions WHERE asset_id=? AND resolution=? AND status='deleting')
    ON CONFLICT(asset_id,resolution) DO UPDATE SET pinned_at=mux_download_embed_pins.pinned_at RETURNING asset_id`)
    .bind(assetId,resolution,new Date().toISOString(),assetId,resolution).first();
  if (!inserted) throw new Error('This MP4 is being expired. Retry embed preparation shortly.');
}

/** A durable request and lease serialize viewers, webhook retries and the daily job. */
export async function prepareRetainedMuxDownload(env: AdminEnvironment, assetId: string, resolution = 'highest', actor = 'download', nowMs = Date.now(), automatic = false, suppliedAsset?: Asset) {
  validId(assetId);
  if (await env.TG_DATA.prepare('SELECT asset_id FROM mux_asset_deletions WHERE asset_id=?').bind(assetId).first()) return;
  if (!/^(highest|2160p|1440p|1080p|720p|540p)$/.test(resolution)) throw new Error('Invalid download resolution.');
  const asset = suppliedAsset ?? await muxFetch<Asset>(env,`assets/${assetId}`);
  if (!asset || asset.status !== 'ready') return;
  if (asset.mp4_support && asset.mp4_support !== 'none') return;
  const now = new Date(nowMs).toISOString();
  const files = asset.static_renditions?.files ?? [];
  const existing = files.find(file => file.resolution === resolution && ['ready','preparing','processing'].includes(file.status || ''));
  let row = await env.TG_DATA.prepare('SELECT * FROM mux_download_renditions WHERE asset_id=? AND resolution=?').bind(assetId,resolution).first<RecordRow>();
  // Existing, unowned files (including manually prepared embeds) are never adopted.
  if (existing && (!row || row.status === 'deleted') && existing.passthrough !== automaticDownloadMarker) return;
  if (automatic && row && row.status !== 'pending') return;
  if (row?.status === 'deleting') throw new Error('The download is expiring. Please retry shortly.');
  if (row?.status === 'active') return;
  const requestId = crypto.randomUUID();
  const expires = new Date(nowMs + downloadRetentionDays * day).toISOString();
  await env.TG_DATA.prepare(`INSERT INTO mux_download_renditions(asset_id,resolution,request_id,requested_at,expires_at,status)
    VALUES(?,?,?,?,?,'pending') ON CONFLICT(asset_id,resolution) DO UPDATE SET
    request_id=excluded.request_id,rendition_id=NULL,requested_at=excluded.requested_at,expires_at=excluded.expires_at,status='pending',lease_until=NULL
    WHERE mux_download_renditions.status='deleted'`)
    .bind(assetId,resolution,requestId,now,expires).run();
  row = await env.TG_DATA.prepare(`UPDATE mux_download_renditions SET lease_until=? WHERE asset_id=? AND resolution=? AND status='pending'
    AND (lease_until IS NULL OR lease_until<=?) RETURNING *`)
    .bind(new Date(nowMs+5*60000).toISOString(),assetId,resolution,now).first<RecordRow>();
  if (!row) return;
  await audit(env,row.request_id,'requested',actor,row.requested_at);
  try {
    // Re-read under the lease: another caller may have completed while we waited.
    const live = await muxFetch<Asset>(env,`assets/${assetId}`);
    const matching = live?.static_renditions?.files?.find(file => file.resolution === resolution && ['ready','preparing','processing'].includes(file.status || ''));
    let file: File | undefined = matching;
    if (matching && matching.passthrough !== row.request_id && matching.passthrough !== automaticDownloadMarker) {
      // An external writer won the race. Do not take ownership of its file.
      await env.TG_DATA.prepare("UPDATE mux_download_renditions SET status='deleted',lease_until=NULL WHERE request_id=?").bind(row.request_id).run();
      return;
    }
    if (!file && await enforceRateLimit(env,'api','rendition_create',`${assetId}:${resolution}`,1,false)) return;
    if (!file) file = await muxFetch<File>(env,`assets/${assetId}/static-renditions`,{method:'POST',body:JSON.stringify({resolution,passthrough:row.request_id})});
    if (!file?.id || !/^[A-Za-z0-9]+$/.test(file.id)) throw new Error('Missing rendition confirmation.');
    const preparedExpiration = matching ? row.expires_at : new Date(nowMs + downloadRetentionDays * day).toISOString();
    await env.TG_DATA.batch([
      env.TG_DATA.prepare("UPDATE mux_download_renditions SET rendition_id=?,expires_at=?,status='active',lease_until=NULL WHERE request_id=? AND status='pending'").bind(file.id,preparedExpiration,row.request_id),
      env.TG_DATA.prepare('INSERT OR IGNORE INTO mux_download_audit(request_id,action,actor,recorded_at) VALUES(?,?,?,?)').bind(row.request_id,'prepared',actor,now),
    ]);
    await invalidate(env);
  } catch {
    await recordIntegrationEvent(env,'api','mux_download_prepare','server_error',503);
    // Keep the same request ID and lease. Next retry reconciles Mux before POST.
    throw new Error('Download preparation could not be confirmed. Please retry shortly.');
  }
}

/** Ignore pre-policy assets, including delayed or replayed ready webhooks. */
export async function prepareAutomaticMuxDownload(env: AdminEnvironment, assetId: string, nowMs = Date.now(), suppliedAsset?: Asset) {
  validId(assetId);
  const policy = await env.TG_DATA.prepare("SELECT enabled_at FROM mux_download_policy WHERE id='downloads'").first<{enabled_at: string}>();
  if (!policy) return;
  const asset = suppliedAsset ?? await muxFetch<Asset>(env,`assets/${assetId}`);
  if (!asset?.created_at || asset.created_at * 1000 < Date.parse(policy.enabled_at)) return;
  await prepareRetainedMuxDownload(env,assetId,'highest','automatic-upload',nowMs,true,asset);
}

/** Bounded daily recovery and expiration; never deletes the parent asset. */
export async function cleanupMuxDownloads(env: AdminEnvironment, nowMs = Date.now()) {
  const now = new Date(nowMs).toISOString();
  let failures = 0, removed = 0;
  const pending = await env.TG_DATA.prepare("SELECT * FROM mux_download_renditions WHERE status='pending' AND (lease_until IS NULL OR lease_until<=?) ORDER BY requested_at LIMIT 100").bind(now).all<RecordRow>();
  for (const row of pending.results) {
    try { await prepareRetainedMuxDownload(env,row.asset_id,row.resolution,'daily-recovery',nowMs); } catch { failures++; }
  }
  const expired = await env.TG_DATA.prepare(`SELECT * FROM mux_download_renditions r WHERE expires_at<=? AND status IN ('active','deleting')
    AND (lease_until IS NULL OR lease_until<=?) AND NOT EXISTS(SELECT 1 FROM mux_download_embed_pins p WHERE p.asset_id=r.asset_id AND p.resolution=r.resolution)
    ORDER BY expires_at LIMIT 100`).bind(now,now).all<RecordRow>();
  for (const row of expired.results) {
    try {
      const claimed = await env.TG_DATA.prepare(`UPDATE mux_download_renditions SET status='deleting',lease_until=? WHERE request_id=?
        AND status IN ('active','deleting') AND expires_at<=? AND (lease_until IS NULL OR lease_until<=?)
        AND NOT EXISTS(SELECT 1 FROM mux_download_embed_pins p WHERE p.asset_id=mux_download_renditions.asset_id AND p.resolution=mux_download_renditions.resolution) RETURNING request_id`)
        .bind(new Date(nowMs+5*60000).toISOString(),row.request_id,now,now).first();
      if (!claimed) continue;
      validId(row.asset_id); validId(row.rendition_id || '');
      await invalidate(env);
      // Exact rendition ID only. Replacements and other MP4s remain untouched.
      await muxFetch(env,`assets/${row.asset_id}/static-renditions/${row.rendition_id}`,{method:'DELETE'});
      await env.TG_DATA.batch([
        env.TG_DATA.prepare("UPDATE mux_download_renditions SET status='deleted',lease_until=NULL WHERE request_id=? AND status='deleting'").bind(row.request_id),
        env.TG_DATA.prepare('INSERT OR IGNORE INTO mux_download_audit(request_id,action,actor,recorded_at) VALUES(?,?,?,?)').bind(row.request_id,'deleted','daily-expiration',now),
      ]);
      removed++;
    } catch { failures++; }
  }
  // Recover missed webhooks using a paginated, newest-first live inventory.
  const policy = await env.TG_DATA.prepare("SELECT enabled_at FROM mux_download_policy WHERE id='downloads'").first<{enabled_at: string}>();
  if (policy) {
    const cutoff = Date.parse(policy.enabled_at);
    for (let page=1;page<=100;page++) {
      const assets = await muxFetch<Asset[]>(env,`assets?limit=100&page=${page}`) ?? [];
      for (const asset of assets) {
        if (asset.id && asset.created_at && asset.created_at*1000>=cutoff) {
          try { await prepareAutomaticMuxDownload(env,asset.id,nowMs,asset); } catch { failures++; }
        }
      }
      if (assets.length<100 || assets.some(asset => asset.created_at && asset.created_at*1000<cutoff)) break;
      if (page===100) failures++;
    }
  }
  if (removed) await invalidate(env);
  if (failures) {
    await recordIntegrationEvent(env,'api','mux_download_cleanup','server_error',503);
    throw new Error('Download maintenance needs retry.');
  }
  return {removed};
}
