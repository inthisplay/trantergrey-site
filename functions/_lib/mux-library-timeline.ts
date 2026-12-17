import type { AdminEnvironment } from './admin';
import { muxCatalogRevision } from './mux-catalog-control';
import { readMuxBrowseAssetsById, readMuxLibraryBrowsePage, type MuxBrowseFilters } from './mux-library';
import { readMuxMetadata, readVideoProjectStore } from './mux-state';
import { videoProjectTitle } from '../../lib/video-projects-shared';
import { buildMuxDisplayItems, groupMuxDisplayItems, muxDisplayItemKey } from '../../lib/mux-library-layout';

async function buildSnapshot(env: AdminEnvironment, filters: MuxBrowseFilters, timeZone: string) {
  const [all, store, metadata] = await Promise.all([
    readMuxLibraryBrowsePage(env, { ...filters, cursor: 0 }, { includeFacets: false, allMatches: true }),
    readVideoProjectStore(env), readMuxMetadata(env),
  ]);
  const projects = store.projects.map(project => ({ ...project, title: videoProjectTitle(project, metadata) }));
  const ids = new Set(all.pageAssetIds);
  const byAsset = new Map(projects.flatMap(project => project.variants.map(variant => [variant.assetId, project] as const)));
  for (const id of all.pageAssetIds) {
    const project = byAsset.get(id);
    if (!project) continue;
    const linked = project.collectionIds[0] ? projects.filter(item => item.collectionIds.includes(project.collectionIds[0])) : [project];
    linked.flatMap(item => item.variants).forEach(variant => ids.add(variant.assetId));
  }
  // Exact-ID recovery reads include replacement originals. Ordinary timeline cards must not.
  const assets = (await readMuxBrowseAssetsById(env, ids)).filter(asset => !asset.replacedByAssetId);
  const showHiddenMatches = filters.status === 'visible' && Boolean(filters.query?.trim() || (filters.client && filters.client !== 'All'));
  const items = buildMuxDisplayItems({ matches: all.assets, assets, projects, collections: store.collections, statusFilter: filters.status || 'all', showHiddenMatches });
  const groups = groupMuxDisplayItems(items, 'date', showHiddenMatches, timeZone);
  const months = groups.map(({ key, title, eyebrow, items }) => ({ key, title, eyebrow, count: items.length, slots: items.map(item => ({ key: muxDisplayItemKey(item), kind: item.kind })) }));
  return { months, groups, assets, pageAssetIds: all.pageAssetIds, projects, collections: store.collections };
}

type Snapshot = Awaited<ReturnType<typeof buildSnapshot>>;
// Isolate-local, bounded, and shared by concurrent index/month reads. No HTTP caching
// of private data; callers still authenticate and check the database revision.
const snapshots = new WeakMap<AdminEnvironment['TG_DATA'], Map<string, { expires: number; value: Promise<Snapshot> }>>();
async function timelineRevision(env: AdminEnvironment) {
  const [revision, replacements] = await Promise.all([
    muxCatalogRevision(env),
    // The recovery ledger predates catalog revision triggers. Observe it directly
    // so even an older writer cannot leave originals in a warm timeline cache.
    env.TG_DATA.prepare('SELECT asset_id, replacement_asset_id FROM mux_asset_replacements ORDER BY asset_id').all<{ asset_id: string; replacement_asset_id: string }>(),
  ]);
  return JSON.stringify([revision, replacements.results]);
}
export async function readMuxTimelineSnapshot(env: AdminEnvironment, filters: MuxBrowseFilters, timeZone: string) {
  let cache = snapshots.get(env.TG_DATA);
  if (!cache) { cache = new Map(); snapshots.set(env.TG_DATA, cache); }
  for (let attempt = 0; attempt < 3; attempt++) {
    const revision = await timelineRevision(env);
    const key = JSON.stringify([revision, filters.query || '', filters.client || 'All', filters.status || 'all', filters.thumbnail || 'all', filters.dateStart || '', filters.dateEnd || '', timeZone]);
    for (const [key, entry] of cache) if (entry.expires <= Date.now()) cache.delete(key);
    let entry = cache.get(key);
    if (!entry) {
      if (cache.size >= 4) cache.delete(cache.keys().next().value!);
      entry = { expires: Date.now() + 30_000, value: buildSnapshot(env, filters, timeZone) };
      cache.set(key, entry);
    }
    let snapshot: Snapshot;
    try { snapshot = await entry.value; }
    catch (error) {
      if (cache.get(key) === entry) cache.delete(key);
      if (revision !== await timelineRevision(env)) continue;
      throw error;
    }
    if (revision === await timelineRevision(env)) return snapshot;
    cache.delete(key);
  }
  throw new Error('The library is changing. Please try again.');
}
