import assert from 'node:assert/strict';

// Search is cached metadata. Only load_video_preview establishes live readiness.
// Prefer established assets so an upload in progress cannot break the smoke test.
export async function readyPublicPreview(videos, load, report = () => {}) {
  const candidates = videos.filter(v => v.playbackPolicy === 'public' && v.playbackId)
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  for (const video of candidates) {
    const result = await load(video.id);
    if (!result.isError) return { video, result };
    const code = result._meta?.previewError?.code;
    if (['asset_processing', 'asset_unavailable', 'playback_unavailable'].includes(code)) {
      report(`Preview candidate skipped: ${code}`);
      continue;
    }
    assert.fail(`Public video preview failed: ${result.content?.find(c => c.type === 'text')?.text || 'Unspecified tool error'}`);
  }
  assert.fail('No live-ready public video was available; playback was not verified.');
}
