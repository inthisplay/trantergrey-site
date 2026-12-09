import { createPrivateKey, sign } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { excludeMuxDeletions } from '../../functions/_lib/mux-catalog-control';
import { muxFetch } from '../../functions/_lib/mux';
import type { ApiActor } from '../../functions/_lib/internal-api';
import { ToolError } from '../../functions/_lib/client-items';
import type { TrialEnvironment } from './auth';

type PlaybackAsset = {
  id?: string;
  status?: string;
  duration?: number;
  playback_ids?: { id?: string; policy?: string }[];
};

export class PreviewUnavailable extends ToolError {
  constructor(public readonly code: 'asset_processing' | 'asset_unavailable' | 'playback_unavailable', message: string) {
    super(message);
  }
}

export async function videoPreview(env: TrialEnvironment, actor: ApiActor, assetId: string) {
  if (!actor.scopes.has('videos:read')) throw new ToolError('Video access is required.');
  if (!(await excludeMuxDeletions(env, [{ id: assetId }])).length) throw new ToolError('Video not found or deleted.');
  const asset = await muxFetch<PlaybackAsset>(env, 'assets/' + assetId);
  if (asset?.id !== assetId) throw new PreviewUnavailable('asset_unavailable', 'This video is unavailable.');
  if (asset.status === 'preparing') throw new PreviewUnavailable('asset_processing', 'This video is still processing. Try the preview again once processing finishes.');
  if (asset.status !== 'ready') throw new PreviewUnavailable('asset_unavailable', 'This video is unavailable.');
  const valid = asset.playback_ids?.filter(item => /^[A-Za-z0-9]+$/.test(item.id ?? '')) ?? [];
  const playback = valid.find(item => item.policy === 'public') ?? valid.find(item => item.policy === 'signed');
  if (!playback?.id) throw new PreviewUnavailable('playback_unavailable', 'This video has no supported preview.');
  const url = new URL('https://player.mux.com/' + playback.id);
  if (playback.policy === 'public') return { url: url.href };
  if (actor.id !== 'chatgpt-personal-mcp') throw new ToolError('Private previews require the owner’s Deck connection.');
  if (!env.MUX_PREVIEW_SIGNING_KEY) throw new ToolError('Private previews are unavailable until the Mux signing key is configured.');

  const { id, privateKey } = JSON.parse(env.MUX_PREVIEW_SIGNING_KEY) as { id: string; privateKey: string };
  const key = createPrivateKey(Buffer.from(privateKey, 'base64'));
  // Allow a short startup window plus the video's running time.
  const expiresAt = Math.floor(Date.now() / 1000) + 300 + Math.ceil(asset.duration ?? 0);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', typ: 'JWT', kid: id });
  for (const [parameter, aud] of [['playback-token', 'v'], ['thumbnail-token', 't'], ['storyboard-token', 's']]) {
    const payload = encode({ sub: playback.id, aud, exp: expiresAt });
    const message = header + '.' + payload;
    url.searchParams.set(parameter, message + '.' + sign('RSA-SHA256', Buffer.from(message), key).toString('base64url'));
  }
  return { url: url.href };
}
