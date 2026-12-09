export type UploadDeckVideo = { id: string; title: string; client: string; href?: string; thumbnailUrl?: string | null; playerUrl?: string | null; duration?: number | null };
export type MuxDeckGroup = { id: string; title: string; kind: 'collection' | 'ratio-group'; href: string };

export function muxDeckComment(videos: UploadDeckVideo[], group?: MuxDeckGroup) {
  const unique = [...new Map(videos.map(video => [video.id, video])).values()];
  const media = (video: UploadDeckVideo) => ({ id: video.id, title: video.title, client: video.client, thumbnailUrl: video.thumbnailUrl, playerUrl: video.playerUrl });
  if (group) {
    const clients = [...new Set(unique.map(video => video.client.trim()).filter(Boolean))];
    return [{ type: 'mux-asset', assetId: group.id, itemKind: group.kind, title: group.title,
      client: clients.length === 1 ? clients[0] : '', href: group.href,
      videoCount: unique.length, ratioCount: unique.length, media: unique.map(media), children: [{ text: '' }] }];
  }
  return unique.map(video => ({ type: 'mux-asset', assetId: video.id, itemKind: 'video', title: video.title,
    client: video.client, thumbnailUrl: video.thumbnailUrl, duration: video.duration,
    href: video.href || `/watch/${encodeURIComponent(video.id)}`, media: [media(video)], children: [{ text: '' }] }));
}
