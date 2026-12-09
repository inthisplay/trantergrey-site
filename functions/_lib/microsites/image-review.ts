import { pitchImageGuidance } from '../../../lib/pitch-image-guidance';
import { z } from 'zod';
import { parseDocument, DomUtils } from 'htmlparser2';
import type { DraftFile } from './drafts';

export const imageManifestPath = 'pitch-images.json';
const publicUrl = z.string().url().max(2000).refine(value => {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
}, 'Use a permanent HTTPS URL without credentials, query or fragment.');
const entrySchema = z.object({
  path: z.string().min(1).max(160),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  origin: z.enum(['web', 'supplied', 'generated']),
  originalUrl: publicUrl.optional(), sourcePageUrl: publicUrl.optional(),
  credit: z.string().trim().min(1).max(500),
  usage: z.enum(['pending', 'approved']),
  usageNote: z.string().trim().min(1).max(1000),
  displayWidth: z.number().int().min(1).max(10000),
  displayHeight: z.number().int().min(1).max(10000),
}).strict().refine(value => value.origin !== 'web' || Boolean(value.originalUrl && value.sourcePageUrl), 'Web images require an original URL and source page.');
export const imageManifestSchema = z.object({ version: z.literal(1), images: z.array(entrySchema).max(64) }).strict();
export type ImageProvenance = z.infer<typeof entrySchema>;
export type ReviewedImage = { path: string; width: number | null; height: number | null; bytes: number; sha256: string; provenance?: ImageProvenance; warnings: string[]; blockers: string[] };
export type ImageReview = { reviewId: string; images: ReviewedImage[]; warnings: string[]; blockers: string[]; requiresReview: boolean; guidance: string; notice: string };

const bytesFor = (file: DraftFile) => file.encoding === 'base64' ? Uint8Array.from(atob(file.content), c => c.charCodeAt(0)) : new TextEncoder().encode(file.content);
const sha256 = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)), b => b.toString(16).padStart(2, '0')).join('');
// Read dimensions from file signatures, never names or caller-supplied dimensions.
// This is a bounded header reader, not an image decoder; the private browser check
// also detects decoding failures and measures the actual crop after layout.
export function imageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  let width = 0, height = 0;
  if (bytes.length >= 24 && ascii(1, 4) === 'PNG' && bytes[0] === 137 && ascii(12, 16) === 'IHDR') {
    width = v.getUint32(16); height = v.getUint32(20);
  } else if (bytes.length >= 12 && bytes[0] === 255 && bytes[1] === 216) {
    for (let p = 2; p + 4 <= bytes.length;) {
      if (bytes[p++] !== 255) break;
      while (bytes[p] === 255) p++;
      const marker = bytes[p++];
      if (marker === 217 || marker === 218) break;
      if (marker === 1 || marker >= 208 && marker <= 215) continue;
      if (p + 2 > bytes.length) break;
      const length = v.getUint16(p);
      if (length < 2 || p + length > bytes.length) break;
      if ([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker) && length >= 8) {
        height = v.getUint16(p + 3); width = v.getUint16(p + 5); break;
      }
      p += length;
    }
  } else if (bytes.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    const kind = ascii(12, 16);
    if (kind === 'VP8X') {
      width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
      height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
    } else if (kind === 'VP8 ' && bytes[23] === 157 && bytes[24] === 1 && bytes[25] === 42) {
      width = v.getUint16(26, true) & 16383; height = v.getUint16(28, true) & 16383;
    } else if (kind === 'VP8L' && bytes[20] === 47) {
      const bits = v.getUint32(21, true); width = 1 + (bits & 16383); height = 1 + ((bits >>> 14) & 16383);
    }
  }
  return width > 0 && height > 0 && width <= 100000 && height <= 100000 ? { width, height } : null;
}
const raster = /\.(?:jpe?g|png|webp)$/i;
const thumbnail = /(?:encrypted-tbn|tbn\d?\.|\/thumbnails?\/|[-_]\d{2,3}x\d{2,3}\.(?:jpe?g|png|webp))/i;

export async function reviewImages(files: DraftFile[]): Promise<ImageReview> {
  const warnings: string[] = [], blockers: string[] = [];
  const manifestFile = files.find(file => file.path === imageManifestPath);
  let entries: ImageProvenance[] = [];
  if (manifestFile) {
    try {
      const manifest = imageManifestSchema.parse(JSON.parse(manifestFile.content));
      if (new Set(manifest.images.map(image => image.path)).size !== manifest.images.length) throw Error();
      entries = manifest.images;
    } catch { blockers.push('pitch-images.json is invalid. Use the documented image provenance format.'); }
  }
  // Inspect every bundled raster, including dynamically referenced assets. This
  // intentionally errs toward reviewing an unused bundled photo rather than
  // silently missing a JS-inserted photograph.
  const images: ReviewedImage[] = [];
  for (const file of files.filter(file => raster.test(file.path))) {
    const bytes = bytesFor(file), dimensions = imageDimensions(bytes), digest = await sha256(bytes);
    const provenance = entries.find(entry => entry.path === file.path);
    const image: ReviewedImage = { path: file.path, width: dimensions?.width ?? null, height: dimensions?.height ?? null, bytes: bytes.length, sha256: digest, provenance, warnings: [], blockers: [] };
    if (!dimensions) image.warnings.push('Image dimensions could not be verified; replace or inspect the decoded image.');
    if (!provenance) image.blockers.push('Record source, credit, placement and usage approval in pitch-images.json.');
    else {
      if (provenance.sha256 !== digest) image.blockers.push('Image changed since provenance was recorded. Recheck the source and usage, then update its SHA-256.');
      if (provenance.usage !== 'approved') image.blockers.push('Usage approval is pending. Private draft only.');
      if (provenance.originalUrl && thumbnail.test(provenance.originalUrl)) image.warnings.push('Source URL looks like a thumbnail. Retrieve the largest available original from the source page.');
      if (dimensions && (dimensions.width < provenance.displayWidth * 2 || dimensions.height < provenance.displayHeight * 2)) image.warnings.push(`Below the 2× placement target (${provenance.displayWidth * 2} × ${provenance.displayHeight * 2}). Use a larger original or reduce the placement.`);
    }
    images.push(image);
  }
  const paths = new Set(files.map(file => file.path));
  // Check HTML sources/srcsets/posters and CSS backgrounds without fetching any
  // URL. Remote URLs and inline rasters cannot bypass the local provenance gate.
  const check = (value: string, path: string) => {
    if (!value || value.startsWith('#')) return;
    if (/^data:image\/svg\+xml/i.test(value) || /^data:(?:font\/|application\/(?:font|x-font|vnd\.ms-fontobject))/i.test(value)) return;
    if (/^data:/i.test(value)) { blockers.push(`${path}: bundle inline raster images as local files with provenance.`); return; }
    try {
      const url = new URL(value, `https://pitch-files.invalid/${path}`);
      if (url.hostname === 'image.mux.com' && url.protocol === 'https:') return;
      if (url.origin !== 'https://pitch-files.invalid') { blockers.push(`${path}: external imagery must be bundled locally with source and usage details.`); return; }
      const localPath = decodeURIComponent(url.pathname.slice(1));
      if (!paths.has(localPath)) blockers.push(`${path}: a referenced image file is missing.`);
      else if (!/\.(?:svg|woff2)$/i.test(localPath) && !raster.test(localPath)) blockers.push(`${path}: unsupported image format; use JPEG, PNG, WebP or SVG.`);
    } catch { blockers.push(`${path}: an image reference is invalid.`); }
  };
  for (const file of files.filter(file => file.encoding !== 'base64' && /\.(?:html|css)$/i.test(file.path))) {
    const cssUrls = (css: string) => { for (const match of css.matchAll(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/gi)) if (!/\.(?:woff2?|ttf|otf)(?:[?#]|$)/i.test(match[2])) check(match[2], file.path); };
    if (file.path.endsWith('.css')) { cssUrls(file.content); continue; }
    const doc = parseDocument(file.content);
    for (const node of DomUtils.findAll(() => true, doc.children)) {
      if (node.name === 'img' || node.name === 'image' || node.name === 'input' && node.attribs.type === 'image') check(node.attribs.src ?? node.attribs.href ?? node.attribs['xlink:href'] ?? '', file.path);
      if (node.name === 'video' && node.attribs.poster) check(node.attribs.poster, file.path);
      if ((node.name === 'img' || node.name === 'source') && node.attribs.srcset) {
        if (/data:/i.test(node.attribs.srcset)) blockers.push(`${file.path}: bundle inline srcset images locally.`);
        else for (const src of node.attribs.srcset.split(',')) check(src.trim().split(/\s+/)[0], file.path);
      }
      if (node.attribs.style) cssUrls(node.attribs.style);
      if (node.name === 'style') cssUrls(DomUtils.textContent(node));
    }
  }
  const reviewId = await sha256(new TextEncoder().encode(JSON.stringify(files.map(file => ({path:file.path,encoding:file.encoding ?? 'utf8',content:file.content})).sort((a,b) => a.path.localeCompare(b.path)))));
  return { reviewId, images, guidance: pitchImageGuidance, warnings: [...new Set(warnings)], blockers: [...new Set(blockers)], requiresReview: images.length > 0 || blockers.length > 0,
    notice: 'Dimensions are read from stored bytes. The 2× target uses declared maximum placement including crop. Inspect the private preview at desktop and phone sizes; its Image quality control measures actual rendered images. Source/usage approval is a team declaration, not a license verification. SVG graphics, dynamic JavaScript and video-provider thumbnails require visual review.' };
}
export function imagePublicationProblem(review: ImageReview, acknowledged?: string) {
  const blockers = [...review.blockers, ...review.images.flatMap(image => image.blockers.map(message => `${image.path}: ${message}`))];
  if (blockers.length) return 'Image review blocks publication: ' + blockers.slice(0, 4).join(' ');
  if (review.requiresReview && acknowledged !== review.reviewId) return 'Review the current image report and private preview, then send imageReview equal to its reviewId with separate publication approval. Any file change invalidates the review.';
  return null;
}
