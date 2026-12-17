import type { MatchedMuxLibraryAsset } from './mux-matching';
import { preferredVideoCover, type VideoProject, type VideoProjectCollection } from './video-projects-shared';
export type LibraryDisplayItem =
  | { kind: 'asset'; asset: MatchedMuxLibraryAsset }
  | { kind: 'collection'; collection: VideoProjectCollection; assets: MatchedMuxLibraryAsset[]; representative: MatchedMuxLibraryAsset }
  | { kind: 'project'; project: VideoProject; assets: MatchedMuxLibraryAsset[]; representative: MatchedMuxLibraryAsset };
export type TimelineMonthIndex = { key: string; title: string; eyebrow: string; count: number; slots: { key: string; kind: LibraryDisplayItem['kind'] }[] };
export function muxDisplayItemKey(item: LibraryDisplayItem) { return `${item.kind}:${item.kind === 'asset' ? item.asset.id : item.kind === 'project' ? item.project.id : item.collection.id}`; }
export function dateParts(createdAt: string | null, timeZone?: string) {
  if (!createdAt) return { key: 'undated', eyebrow: 'Date unavailable', title: 'Undated' };
  const dateOnly = createdAt.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const [, year, month] = dateOnly;
    return {
      key: `${year}-${month}`,
      eyebrow: year,
      title: new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' }).format(new Date(`${year}-${month}-15T12:00:00Z`)),
    };
  }
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return { key: 'undated', eyebrow: 'Date unavailable', title: 'Undated' };
  const parts = new Intl.DateTimeFormat('en', { year: 'numeric', month: '2-digit', timeZone }).formatToParts(date);
  const year = parts.find(part => part.type === 'year')!.value;
  const month = parts.find(part => part.type === 'month')!.value;
  return { key: `${year}-${month}`, eyebrow: year, title: new Intl.DateTimeFormat('en', { month: 'short', timeZone }).format(date) };
}

function libraryDate(asset: MatchedMuxLibraryAsset) {
  return asset.historicCreatedAt || asset.createdAt;
}

function libraryDateTimestamp(asset: MatchedMuxLibraryAsset) {
  const value = libraryDate(asset);
  if (!value) return Number.NEGATIVE_INFINITY;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value);
  return Number.isNaN(date.getTime()) ? Number.NEGATIVE_INFINITY : date.getTime();
}

const clientName = (asset: MatchedMuxLibraryAsset) => asset.client?.trim() || 'Unassigned';
export function buildMuxDisplayItems({ matches, assets, projects, collections, statusFilter, showHiddenMatches }: { matches: MatchedMuxLibraryAsset[]; assets: MatchedMuxLibraryAsset[]; projects: VideoProject[]; collections: VideoProjectCollection[]; statusFilter: string; showHiddenMatches: boolean }): LibraryDisplayItem[] {
  const assetsById = new Map(assets.map(asset => [asset.id, asset]));
  const projectByAssetId = new Map(projects.flatMap(project => project.variants.map(variant => [variant.assetId, project] as const)));

    const assetsByCollectionId = new Map<string, MatchedMuxLibraryAsset[]>();
    const collectionIdByAssetId = new Map<string, string>();
    for (const collection of collections) {
      const collectionAssets: MatchedMuxLibraryAsset[] = [];
      for (const project of projects) {
        if (!project.collectionIds.includes(collection.id)) continue;
        for (const variant of project.variants) {
          const asset = assetsById.get(variant.assetId);
          if (!asset || (statusFilter === 'visible' && asset.libraryStatus === 'hidden') || collectionIdByAssetId.has(asset.id)) continue;
          collectionAssets.push(asset);
          collectionIdByAssetId.set(asset.id, collection.id);
        }
      }
      if (collectionAssets.length) assetsByCollectionId.set(collection.id, collectionAssets);
    }

    const emittedCollections = new Set<string>();
    const emittedProjects = new Set<string>();
    return matches.flatMap((asset): LibraryDisplayItem[] => {
      // Hidden matches stay separate so they cannot supply a visible group's cover.
      if (showHiddenMatches && asset.libraryStatus === 'hidden') return [{ kind: 'asset', asset }];
      const collectionId = collectionIdByAssetId.get(asset.id);
      if (collectionId) {
        if (emittedCollections.has(collectionId)) return [];
        const collection = collections.find((item) => item.id === collectionId);
        const collectionAssets = assetsByCollectionId.get(collectionId);
        if (!collection || !collectionAssets?.length) return [{ kind: 'asset', asset }];
        emittedCollections.add(collectionId);
        return [{ kind: 'collection', collection, assets: collectionAssets, representative: preferredVideoCover(collectionAssets)! }];
      }
      const project = projectByAssetId.get(asset.id);
      if (!project || project.variants.length < 2) return [{ kind: 'asset', asset }];
      if (emittedProjects.has(project.id)) return [];
      const projectAssets = project.variants.map((variant) => ({ variant, asset: assetsById.get(variant.assetId) })).filter((item): item is { variant: VideoProject['variants'][number]; asset: MatchedMuxLibraryAsset } => Boolean(item.asset) && (statusFilter !== 'visible' || item.asset!.libraryStatus !== 'hidden'));
      if (!projectAssets.length) return [{ kind: 'asset', asset }];
      emittedProjects.add(project.id);
      const cover = preferredVideoCover(projectAssets.map(item => item.asset))!;
      const orderedAssets = [cover, ...projectAssets.filter(item => item.asset.id !== cover.id).map(item => item.asset)];
      return [{ kind: 'project', project, assets: orderedAssets, representative: orderedAssets[0] }];
    });

}
export function groupMuxDisplayItems(displayItems: LibraryDisplayItem[], groupMode: 'date' | 'client', showHiddenMatches: boolean, timeZone?: string) {
    const grouped = new Map<string, { key: string; eyebrow: string; title: string; items: LibraryDisplayItem[] }>();
    const hiddenMatches = showHiddenMatches ? displayItems.filter(item => item.kind === 'asset' && item.asset.libraryStatus === 'hidden') : [];
    const visibleItems = displayItems.filter(item => !hiddenMatches.includes(item));
    const orderedItems = groupMode === 'date'
      ? [...visibleItems].sort((first, second) => {
        const firstAsset = first.kind === 'asset' ? first.asset : first.representative;
        const secondAsset = second.kind === 'asset' ? second.asset : second.representative;
        return libraryDateTimestamp(secondAsset) - libraryDateTimestamp(firstAsset);
      })
      : visibleItems;
    for (const item of orderedItems) {
      const asset = item.kind === 'asset' ? item.asset : item.representative;
      const parts = groupMode === 'date'
        ? dateParts(libraryDate(asset), timeZone)
        : { key: clientName(asset), eyebrow: 'Client group', title: clientName(asset) };
      const group = grouped.get(parts.key) ?? { ...parts, items: [] };
      group.items.push(item);
      grouped.set(parts.key, group);
    }
    const values = [...grouped.values()];
    const orderedGroups = groupMode === 'client' ? values.sort((first, second) => first.title.localeCompare(second.title)) : values;
    if (hiddenMatches.length) orderedGroups.push({ key: 'hidden-search-matches', title: 'Hidden matches', eyebrow: 'Hidden videos', items: hiddenMatches });
    return orderedGroups;

}
