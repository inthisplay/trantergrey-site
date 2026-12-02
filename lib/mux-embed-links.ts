import type { MuxLibraryAsset } from './mux-shared';
import { maxResolutionRank } from './watch-download';

const resolutions = ['1080p', '720p', '540p', '480p', '360p', '270p'] as const;
export type EmbedResolution = typeof resolutions[number] | 'highest';
export type MuxEmbedLinks = {
  iframeUrl: string | null;
  mp4Url: string | null;
  mp4Status: string;
  resolution: string | null;
  width?: number;
  height?: number;
  notice: string | null;
};

type EmbedAsset = Pick<MuxLibraryAsset, 'status' | 'playbackId' | 'playbackPolicy' | 'maxResolution' | 'staticRenditions'>;
export function selectEmbedRendition(asset: EmbedAsset) {
  const files = asset.staticRenditions.filter(file => file.name?.endsWith('.mp4'));
  const hd = files.find(file => file.resolution === '1080p' || file.name === '1080p.mp4');
  const family = files.find(file => file.name === 'highest.mp4' || file.resolution === 'highest')
    ?? ['capped-1080p.mp4', 'high.mp4', 'medium.mp4', 'low.mp4'].flatMap(name => files.filter(file => file.name === name))[0];
  if (hd && ['ready', 'preparing', 'processing'].includes(hd.status)) return { target: '1080p' as EmbedResolution, rendition: hd };
  // Standard and legacy MP4 assets retain their existing rendition family.
  if (family) return { target: 'highest' as EmbedResolution, rendition: family };
  const max = maxResolutionRank(asset.maxResolution);
  for (const target of resolutions) {
    if (max !== null && Number.parseInt(target, 10) > max) continue;
    const rendition = files.find(file => file.resolution === target || file.name === `${target}.mp4`);
    if (rendition?.status === 'skipped') continue;
    return { target: target as EmbedResolution, rendition };
  }
  return { target: 'highest' as EmbedResolution, rendition: undefined };
}

export function getMuxEmbedLinks(asset: EmbedAsset): MuxEmbedLinks {
  const empty = { iframeUrl: null, mp4Url: null, resolution: null, notice: null };
  if (asset.playbackPolicy !== 'public' || !asset.playbackId) {
    return { ...empty, mp4Status: 'unavailable', notice: 'Enable public playback in the video settings to use persistent WordPress embed links.' };
  }
  if (asset.status !== 'ready') {
    return { ...empty, mp4Status: asset.status === 'errored' ? 'errored' : 'processing', notice: asset.status === 'errored' ? 'Mux could not process this video.' : 'Mux is still processing this video.' };
  }
  const {target, rendition} = selectEmbedRendition(asset);
  const filename = rendition?.name;
  const ready = rendition?.status === 'ready' && filename && /^[a-zA-Z0-9_-]+\.mp4$/.test(filename);
  return {
    iframeUrl: `https://player.mux.com/${asset.playbackId}`,
    mp4Url: ready ? `https://stream.mux.com/${asset.playbackId}/${filename}` : null,
    mp4Status: rendition?.status === 'skipped' ? 'errored' : rendition?.status || 'missing',
    resolution: rendition?.resolution || target,
    width: rendition?.width,
    height: rendition?.height,
    notice: rendition && ['errored','skipped'].includes(rendition.status) ? 'Mux could not prepare this MP4. Review the asset in Mux.' : target !== 'highest' && target !== '1080p' ? `This video uses an available ${target} MP4.` : target === 'highest' ? 'This video uses its existing MP4 rendition family.' : null,
  };
}
