import type { MuxLibraryAsset } from './mux-shared';

const explicitQualities = ['2160p', '1440p', '1080p', '720p', '540p'] as const;
export type DownloadQuality = 'highest' | typeof explicitQualities[number];
export const downloadQualities: DownloadQuality[] = ['highest', ...explicitQualities];

export function maxResolutionRank(value: string | null) {
  const normalized = value?.toLowerCase() || '';
  const explicit = normalized.match(/(2160|1440|1080|720|540|480|360|270)p?/);
  if (explicit) return Number(explicit[1]);
  if (normalized.includes('uhd') || normalized.includes('4k')) return 2160;
  if (normalized === 'fhd') return 1080;
  if (normalized === 'hd') return 720;
  if (normalized.includes('sd')) return 480;
  return null;
}

export function availableDownloadQualities(maxResolution: string | null) {
  const max = maxResolutionRank(maxResolution);
  return ['highest', ...explicitQualities.filter((quality) => max !== null && Number.parseInt(quality, 10) <= max)] as DownloadQuality[];
}

export function selectDownloadRendition(asset: Pick<MuxLibraryAsset, 'maxResolution' | 'staticRenditions'>, requested: DownloadQuality) {
  const standard = asset.staticRenditions.find((item) => item.resolution === 'highest' || item.name === 'highest.mp4');
  const legacy = ['high.mp4', 'capped-1080p.mp4', 'medium.mp4', 'low.mp4']
    .flatMap((name) => asset.staticRenditions.filter((item) => item.name === name));
  const highest = standard ?? legacy.find((item) => item.status === 'ready' && item.url) ?? legacy[0];

  if (requested === 'highest' && highest) {
    return { target: 'highest' as const, rendition: highest, highestOnly: true, legacy: !standard };
  }

  // Reuse an existing maximum-resolution advanced MP4, but create new highest
  // downloads with the standard option (free preparation).
  const maximum = availableDownloadQualities(asset.maxResolution)[1];
  const reusable = requested === 'highest' && maximum ? asset.staticRenditions.find(item => (item.resolution === maximum || item.name === `${maximum}.mp4`) && ['ready','preparing','processing'].includes(item.status)) : undefined;
  if (reusable) return { target: maximum!, rendition: reusable, highestOnly: false, legacy: false };
  const target = requested;
  const rendition = asset.staticRenditions.find((item) => !legacy.includes(item) && (item.resolution === target || item.name === `${target}.mp4`));
  return { target, rendition, highestOnly: Boolean(highest), legacy: false };
}

export function qualityLabel(quality: DownloadQuality) {
  return quality === 'highest' ? 'highest available' : quality;
}

export async function prepareDownload(variant: { assetId: string }, quality: DownloadQuality, signal?: AbortSignal) {
  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(150000)]) : AbortSignal.timeout(150000);
  const response = await fetch('/api/watch/download', { signal: requestSignal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ assetId: variant.assetId, quality }) });
  const payload = await response.json() as { error?: string };
  if (!response.ok) {
    throw new Error(payload.error || 'Could not prepare the download.');
  }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const check = await fetch(`/api/watch/download?assetId=${encodeURIComponent(variant.assetId)}&quality=${quality}`, { cache: 'no-store', signal: requestSignal });
    const next = await check.json() as { status?: string; downloadUrl?: string; error?: string; nextAvailableQuality?: DownloadQuality };
    if (!check.ok) throw new Error(next.error || 'Could not check the download.');
    if (next.status === 'ready' && next.downloadUrl) {
      return next.downloadUrl;
    }
    if (next.status === 'errored' || next.status === 'skipped') {
      throw new Error(`${qualityLabel(quality)} is unavailable for this video.${next.nextAvailableQuality ? ` Choose ${next.nextAvailableQuality} instead.` : ''}`);
    }
    await new Promise<void>((resolve, reject) => {
      requestSignal.throwIfAborted();
      const abort = () => { clearTimeout(timer); reject(requestSignal.reason); };
      const timer = setTimeout(() => { requestSignal.removeEventListener('abort', abort); resolve(); }, 3000);
      requestSignal.addEventListener('abort', abort, { once: true });
    });
  }
  throw new Error('The download is taking longer than expected. Please try again shortly.');
}

export function startDownload(url: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = '';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
}
