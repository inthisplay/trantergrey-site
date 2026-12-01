import type { AdminEnvironment } from '../../functions/_lib/admin';
import { readWebsiteMigration, websiteMigrationId, type MigrationVideo } from '../../functions/_lib/website-video-migration';

type Environment = Pick<AdminEnvironment, 'TG_DATA'> & { MUX_TOKEN_ID: string; MUX_TOKEN_SECRET: string; };
type Rendition = { status: string; resolution?: string; name?: string; width?: number; height?: number; };
type Asset = { id: string; status: string; duration: number; playback_ids?: {id: string; policy: string}[]; static_renditions?: {files?: Rendition[]}; tracks?: {type: string; max_channels?: number}[]; };

async function mux(env: Environment, path: string, body?: object) {
  const response = await fetch(`https://api.mux.com/video/v1/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Basic ${btoa(`${env.MUX_TOKEN_ID}:${env.MUX_TOKEN_SECRET}`)}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Mux request returned HTTP ${response.status}.`);
  }
  return await response.json() as {data: Asset};
}

export async function prepareVideo(env: Environment, video: MigrationVideo) {
  if (!video.assetId || video.verifiedAt || video.needsReview) return;
  const asset = (await mux(env, `assets/${video.assetId}`)).data;
  if (asset.status !== 'ready') { video.renditionStatus = asset.status; return; }
  const playback = asset.playback_ids?.find(item => item.policy === 'public');
  if (!playback) { video.error = 'The asset has no public playback ID. Review its playback policy.'; video.needsReview = true; return; }
  if (Math.abs(asset.duration - video.sourceDuration) > 3) {
    video.error = 'Mux duration differs from the recorded source by more than three seconds. Review the content.';
    video.needsReview = true;
    return;
  }
  video.playbackId = playback.id;
  const files = asset.static_renditions?.files || [];
  const fixed1080 = files.find(file => file.resolution === '1080p' || file.name === '1080p.mp4');
  const legacy = files.filter(file => file.status === 'ready' && /^(high|medium|low|capped-1080p)\.mp4$/.test(file.name || ''));
  let ready = fixed1080?.status === 'ready' ? fixed1080 : legacy.sort((a,b) => (b.height || 0) - (a.height || 0))[0];
  if (!ready && fixed1080?.status === 'skipped') {
    ready = files.filter(file => file.status === 'ready' && file.name?.endsWith('.mp4')).sort((a,b) => (b.height || 0) - (a.height || 0))[0];
    video.warning = 'Mux skipped the 1080p request. The delivered MP4 uses an available lower resolution.';
  }
  if (!ready) {
    const resolution = fixed1080?.status === 'skipped' ? '720p' : '1080p';
    const requested = files.find(file => file.resolution === resolution || file.name === `${resolution}.mp4`);
    video.renditionStatus = requested?.status || 'not requested';
    if (requested?.status === 'errored' || requested?.status === 'skipped') {
      video.error = `The ${resolution} MP4 rendition is ${requested.status}. Review the asset.`;
      video.needsReview = true;
      return;
    }
    // Persist intent before the POST. Later ticks reconcile the actual asset after a lost response.
    if (!requested && (!video.renditionRequestedAt || video.requestedResolution !== resolution)) {
      video.requestedResolution = resolution;
      video.renditionRequestedAt = new Date().toISOString();
      video.renditionStatus = 'request pending';
      return;
    }
    if (!requested && video.renditionRequestedAt && Date.now() - Date.parse(video.renditionRequestedAt) >= 60000) {
      await mux(env, `assets/${asset.id}/static-renditions`, {resolution});
      video.renditionStatus = 'preparing';
      video.renditionRequestedAt = new Date().toISOString();
    }
    return;
  }
  if (!ready.name || !/^[a-zA-Z0-9_-]+\.mp4$/.test(ready.name)) throw new Error('Mux returned an unexpected MP4 filename.');
  const mp4Url = `https://stream.mux.com/${playback.id}/${ready.name}`;
  const iframeUrl = `https://player.mux.com/${playback.id}`;
  const mp4 = await fetch(mp4Url, {headers: {Range: 'bytes=0-31'}, signal: AbortSignal.timeout(10000)});
  const mp4Valid = mp4.ok && mp4.headers.get('content-type')?.includes('video/mp4');
  const mp4Http = mp4.status;
  await mp4.body?.cancel();
  const iframe = await fetch(iframeUrl, {signal: AbortSignal.timeout(10000)});
  const iframeValid = iframe.ok && iframe.headers.get('content-type')?.includes('text/html');
  const iframeHttp = iframe.status;
  await iframe.body?.cancel();
  if (!mp4Valid || !iframeValid) throw new Error('A final playback URL did not pass its HTTP content check.');
  Object.assign(video, {
    renditionStatus: 'ready', renditionName: ready.name, actualWidth: ready.width, actualHeight: ready.height,
    mp4Url, iframeUrl, verifiedAt: new Date().toISOString(), error: undefined,
    verification: {mp4Http, iframeHttp, duration: asset.duration, audioChannels: asset.tracks?.find(track => track.type === 'audio')?.max_channels || 0},
  });
}

export async function migrationStep(env: Environment) {
  const owner = crypto.randomUUID();
  const lease = await env.TG_DATA.prepare('UPDATE website_video_migrations SET lease_owner=?,lease_until=? WHERE id=? AND (lease_until IS NULL OR lease_until<?) RETURNING id')
    .bind(owner, new Date(Date.now()+120000).toISOString(), websiteMigrationId, new Date().toISOString()).first();
  if (!lease) return;
  try {
    const manifest = await readWebsiteMigration(env);
    if (!manifest || manifest.videos.every(video => video.verifiedAt || video.needsReview)) return;
    const jobs = await env.TG_DATA.prepare('SELECT vimeo_id,asset_id,upload_id,state,bytes_done,error FROM archive_imports WHERE vimeo_id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(manifest.videos.map(video => video.vimeoId))).all<{vimeo_id:string;asset_id:string|null;upload_id:string|null;state:string;bytes_done:number;error:string|null}>();
    for (const video of manifest.videos) {
      const job = jobs.results.find(job => job.vimeo_id === video.vimeoId);
      if (job) Object.assign(video, {assetId: job.asset_id || undefined, ingestStatus: job.state, bytesDone: job.bytes_done, result: job.asset_id ? job.upload_id ? 'uploaded' : 'reused' : undefined});
      if (job?.error) video.error = job.error;
    }
    const deadline = Date.now()+30000;
    for (let checked=0; checked<5 && Date.now()<deadline; checked++) {
      const video = manifest.videos[manifest.cursor % manifest.videos.length];
      manifest.cursor = (manifest.cursor+1) % manifest.videos.length;
      try {
        await prepareVideo(env, video);
        if (!video.needsReview) video.consecutiveFailures = 0;
      } catch {
        video.consecutiveFailures = (video.consecutiveFailures || 0) + 1;
        video.needsReview = video.consecutiveFailures >= 5;
        video.error = video.needsReview
          ? 'Rendition preparation or playback verification failed five consecutive times. Automatic attempts are paused for review.'
          : 'Rendition preparation or playback verification failed temporarily. The cloud job will retry.';
      }
    }
    manifest.updatedAt = new Date().toISOString();
    await env.TG_DATA.prepare('UPDATE website_video_migrations SET manifest=?,updated_at=? WHERE id=? AND lease_owner=?')
      .bind(JSON.stringify(manifest),manifest.updatedAt,websiteMigrationId,owner).run();
  } finally {
    await env.TG_DATA.prepare('UPDATE website_video_migrations SET lease_owner=NULL,lease_until=NULL WHERE id=? AND lease_owner=?').bind(websiteMigrationId,owner).run();
  }
}

export default {
  async scheduled(_controller: unknown, env: Environment) {
    try { await migrationStep(env); }
    catch { console.error(JSON.stringify({operation:'website_video_migration',status:'failed'})); }
  },
};
