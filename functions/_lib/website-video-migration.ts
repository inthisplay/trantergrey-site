import type { AdminEnvironment } from './admin';

export const websiteMigrationId = 'website-2026-11-30';
export type MigrationVideo = {
  vimeoId: string;
  client: string;
  title: string;
  driveId: string;
  sourceBytes: number;
  sourceDuration: number;
  sourceWidth: number;
  sourceHeight: number;
  originalUploadDate: string;
  sourceEvidence: string;
  clientIssue?: string;
  assetId?: string;
  playbackId?: string;
  result?: 'reused' | 'uploaded';
  ingestStatus?: string;
  bytesDone?: number;
  renditionStatus?: string;
  renditionRequestedAt?: string;
  requestedResolution?: string;
  renditionName?: string;
  actualWidth?: number;
  actualHeight?: number;
  mp4Url?: string;
  iframeUrl?: string;
  verifiedAt?: string;
  verification?: { mp4Http: number; iframeHttp: number; duration: number; audioChannels: number; };
  error?: string;
  warning?: string;
  consecutiveFailures?: number;
  needsReview?: boolean;
};
export type WebsiteMigration = {
  id: string;
  authorizedAt: string;
  updatedAt: string;
  cursor: number;
  videos: MigrationVideo[];
  placements: { client: string; webpage: string; og_vimeo_link: string; vimeoId: string; }[];
};
export async function readWebsiteMigration(env: Pick<AdminEnvironment, 'TG_DATA'>) {
  const row = await env.TG_DATA.prepare('SELECT manifest FROM website_video_migrations WHERE id=?').bind(websiteMigrationId).first<{manifest: string}>();
  return row ? JSON.parse(row.manifest) as WebsiteMigration : null;
}
export function migrationCsv(manifest: WebsiteMigration) {
  const videos = new Map(manifest.videos.map(video => [video.vimeoId, video]));
  const rows = [['webpage', 'og_vimeo_link', 'new_mux_mp4_link', 'new_mux_iframe_link'], ...manifest.placements.map(placement => {
    const video = videos.get(placement.vimeoId);
    return [placement.webpage, placement.og_vimeo_link, video?.verifiedAt ? video.mp4Url || '' : '', video?.verifiedAt ? video.iframeUrl || '' : ''];
  })];
  return rows.map(row => row.map(value => /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value).join(',')).join('\r\n') + '\r\n';
}
