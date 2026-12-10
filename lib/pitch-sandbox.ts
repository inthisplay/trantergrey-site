// Generated HTML must keep its real content origin for Safari nested video playback.
// This is safe only on the dedicated, uncredentialed content origin, never the website.
export const PITCH_CONTENT_SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';
export const PITCH_MEDIA_ALLOW = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
export function isolatedPitchOrigin(website: string, content: string): boolean {
  try {
    const site = new URL(website), frame = new URL(content);
    return ['http:', 'https:'].includes(frame.protocol) && !frame.username && !frame.password &&
      frame.origin !== site.origin && frame.hostname !== site.hostname &&
      !['trantergrey.com', 'www.trantergrey.com'].includes(frame.hostname);
  } catch { return false; }
}
