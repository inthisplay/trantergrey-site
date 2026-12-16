/** Repair a missing page before sharing, without falling back to a long asset ID. */
export async function muxShareUrl(assetId: string, projectSlug: string | null | undefined, unbranded = false) {
  let slug = projectSlug;
  if (!slug || !/^[A-Za-z0-9]{4}$/.test(slug)) {
    const response = await fetch('/api/admin/video-projects/short-urls', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assetId }), cache: 'no-store',
      signal: AbortSignal.timeout(30000),
    });
    const payload = await response.json() as { slug?: string; error?: string };
    if (!response.ok || !payload.slug) throw new Error(payload.error || 'Could not prepare a short video link. Please retry.');
    slug = payload.slug;
  }
  return new URL(`/watch/${unbranded ? 'u/' : ''}${encodeURIComponent(slug)}`, window.location.origin).toString();
}

export async function copyMuxShareUrl(assetId: string, projectSlug: string | null | undefined, unbranded = false) {
  const url = muxShareUrl(assetId, projectSlug, unbranded);
  // Safari requires starting the clipboard write within the original tap,
  // even when preparing the missing URL requires a network request.
  if ((!projectSlug || !/^[A-Za-z0-9]{4}$/.test(projectSlug)) && typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': url.then(value => new Blob([value], { type: 'text/plain' })) })]);
  } else {
    await navigator.clipboard.writeText(await url);
  }
  return url;
}
