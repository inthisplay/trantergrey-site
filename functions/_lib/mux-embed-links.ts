import { pinMuxDownloadForEmbed } from './mux-download-retention';
import type { AdminEnvironment } from './admin';
import { createMuxStaticRendition, getMuxLibraryAsset } from './mux';
import { getMuxEmbedLinks, selectEmbedRendition, type MuxEmbedLinks } from '../../lib/mux-embed-links';
import { enforceRateLimit } from './integration-health';

export async function readMuxEmbedLinks(env: AdminEnvironment, assetId: string): Promise<MuxEmbedLinks> {
  const asset = await getMuxLibraryAsset(env, assetId);
  const links = getMuxEmbedLinks(asset);
  if (links.mp4Status !== 'missing' || !links.iframeUrl) return links;
  const {target} = selectEmbedRendition(asset);
  const request = await env.TG_DATA.prepare('SELECT requested_at,status FROM mux_embed_rendition_requests WHERE asset_id=? AND resolution=?')
    .bind(assetId,target).first<{requested_at: string; status: string}>();
  if (!request) return links;
  const needsReview = request.status === 'failed' || Date.now() - Date.parse(request.requested_at) > 15 * 60 * 1000;
  return { ...links, mp4Status: needsReview ? 'errored' : 'preparing', notice: needsReview ? 'The MP4 request needs review in Mux. Check the asset before requesting another rendition.' : links.notice };
}

export async function prepareMuxEmbedLinks(env: AdminEnvironment, assetId: string, actor: string): Promise<MuxEmbedLinks> {
  const asset = await getMuxLibraryAsset(env, assetId);
  const links = getMuxEmbedLinks(asset);
  if (!links.iframeUrl) return links;
  const {target} = selectEmbedRendition(asset);
  await pinMuxDownloadForEmbed(env,assetId,target);
  if (links.mp4Status !== 'missing') return links;
  const inserted = await env.TG_DATA.prepare(`INSERT INTO mux_embed_rendition_requests(asset_id,resolution,request_id,requested_by,requested_at)
    VALUES(?,?,?,?,?) ON CONFLICT(asset_id,resolution) DO NOTHING RETURNING request_id`)
    .bind(assetId,target,crypto.randomUUID(),actor,new Date().toISOString()).first<{request_id: string}>();
  if (!inserted) return readMuxEmbedLinks(env,assetId);
  const limited = await enforceRateLimit(env,'api','rendition_create',`${assetId}:${target}`,1,false);
  if (limited) {
    // Another existing download caller may already be creating this resolution.
    return { ...links, mp4Status: 'preparing' };
  }
  try {
    await createMuxStaticRendition(env,assetId,target,inserted.request_id);
    await env.TG_DATA.prepare("UPDATE mux_embed_rendition_requests SET status='prepared' WHERE request_id=?").bind(inserted.request_id).run();
  } catch {
    // A lost acknowledgement keeps the durable intent. Reads reconcile against Mux.
    await env.TG_DATA.prepare("UPDATE mux_embed_rendition_requests SET status='uncertain' WHERE request_id=?").bind(inserted.request_id).run();
    throw new Error('The MP4 preparation request could not be confirmed. Check its status before retrying.');
  }
  return { ...links, mp4Status: 'preparing' };
}
