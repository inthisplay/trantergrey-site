import type { AdminEnvironment } from './admin';
import { clientRegistration } from './client-directory';
import type { VideoProject, VideoProjectCollection, VideoProjectVariant } from '../../lib/video-projects-shared';
import { hasDistinctRatios, ratioLabel, videoProjectSlug } from '../../lib/video-projects-shared';
import type { MuxLibraryAsset } from '../../lib/mux-shared';

export type MuxLibraryStatus = 'unreviewed' | 'published' | 'hidden';
export type MuxAssetMetadata = { client: string | null; title: string | null; tags: string[] | null; status: MuxLibraryStatus | null; thumbnailTime: number | null; downloadsEnabled: boolean | null };
export type MuxMetadataMap = Record<string, MuxAssetMetadata>;
export type VideoProjectStore = { projects: VideoProject[]; collections: VideoProjectCollection[] };

type MetadataRow = { asset_id: string; client: string | null; title: string | null; tags: string | null; status: MuxLibraryStatus | null; thumbnail_time: number | null; downloads_enabled: number | null };
type JsonRow = { value: string };

function text(value: unknown, maximum: number) { return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, maximum) : ''; }
function assetId(value: unknown) { return typeof value === 'string' && /^[A-Za-z0-9]+$/.test(value) ? value : ''; }
function tags(value: unknown) { const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []; return [...new Set(raw.map((item) => text(item, 80)).filter(Boolean))].slice(0, 50); }
function status(value: unknown): MuxLibraryStatus | null { return value === 'published' || value === 'hidden' || value === 'unreviewed' ? value : null; }
function ids(value: unknown) { return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && /^[A-Za-z0-9-]+$/.test(item)))] : []; }

export async function readMuxMetadata(env: AdminEnvironment): Promise<MuxMetadataMap> {
  const rows = await env.TG_DATA.prepare('SELECT asset_id, client, title, tags, status, thumbnail_time, downloads_enabled FROM mux_asset_metadata').all<MetadataRow>();
  return Object.fromEntries(rows.results.map((row) => [row.asset_id, { client: row.client, title: row.title, tags: row.tags === null ? null : tags(JSON.parse(row.tags)), status: status(row.status), thumbnailTime: row.thumbnail_time, downloadsEnabled: row.downloads_enabled === null ? null : row.downloads_enabled !== 0 }]));
}

export async function patchMuxMetadata(env: AdminEnvironment, rawId: unknown, patch: { client?: unknown; title?: unknown; tags?: unknown; status?: unknown; thumbnailTime?: unknown; downloadsEnabled?: unknown }) {
  const id = assetId(rawId);
  if (!id) throw new Error('A valid Mux asset ID is required.');
  const next: MuxAssetMetadata = { client: null, title: null, tags: null, status: null, thumbnailTime: null, downloadsEnabled: null };
  if ('client' in patch) next.client = text(patch.client, 120) || null;
  if ('title' in patch) next.title = text(patch.title, 240) || null;
  if ('tags' in patch) next.tags = tags(patch.tags);
  if ('status' in patch) { const value = status(patch.status); if (!value) throw new Error('Choose a valid library status.'); next.status = value; }
  if ('thumbnailTime' in patch) { const value = Number(patch.thumbnailTime); if (!Number.isFinite(value) || value < 0) throw new Error('Enter a valid thumbnail time.'); next.thumbnailTime = Math.round(value * 1000) / 1000; }
  if ('downloadsEnabled' in patch) { if (typeof patch.downloadsEnabled !== 'boolean') throw new Error('Choose a valid download setting.'); next.downloadsEnabled = patch.downloadsEnabled; }
  const fields = [
    ['client', 'client', next.client],
    ['title', 'title', next.title],
    ['tags', 'tags', JSON.stringify(next.tags)],
    ['status', 'status', next.status],
    ['thumbnailTime', 'thumbnail_time', next.thumbnailTime],
    ['downloadsEnabled', 'downloads_enabled', next.downloadsEnabled ? 1 : 0],
  ] as const;
  const updatedFields = fields.filter(([key]) => key in patch);
  const columns = ['asset_id', 'updated_at', ...updatedFields.map(([, column]) => column)];
  const assignments = columns.slice(1).map((column) => `${column}=excluded.${column}`);
  await env.TG_DATA.prepare(`INSERT INTO mux_asset_metadata (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})
    ON CONFLICT(asset_id) DO UPDATE SET ${assignments.join(', ')}`)
    .bind(id, new Date().toISOString(), ...updatedFields.map(([, , value]) => value)).run();
  return {
    assetId: id,
    ...('title' in patch ? { title: next.title } : {}),
    ...('tags' in patch ? { tags: next.tags ?? [] } : {}),
    ...('status' in patch ? { status: next.status } : {}),
    ...('thumbnailTime' in patch ? { thumbnailTime: next.thumbnailTime } : {}),
    ...('downloadsEnabled' in patch ? { downloadsEnabled: next.downloadsEnabled } : {}),
  };
}

/** Applies one shared metadata patch in a single D1 batch for bulk admin actions. */
export async function patchMuxMetadataBatch(env: AdminEnvironment, rawIds: unknown, patch: { client?: unknown; tags?: unknown; status?: unknown }) {
  const assetIds = Array.isArray(rawIds) ? [...new Set(rawIds.map(assetId).filter(Boolean))] : [];
  if (!assetIds.length) throw new Error('Select at least one video.');
  const next: MuxAssetMetadata = { client: null, title: null, tags: null, status: null, thumbnailTime: null, downloadsEnabled: null };
  if ('client' in patch) next.client = text(patch.client, 120) || null;
  if ('tags' in patch) next.tags = tags(patch.tags);
  if ('status' in patch) { const value = status(patch.status); if (!value) throw new Error('Choose a valid library status.'); next.status = value; }
  const fields = [['client', 'client', next.client], ['tags', 'tags', JSON.stringify(next.tags)], ['status', 'status', next.status]] as const;
  const updatedFields = fields.filter(([key]) => key in patch); if (!updatedFields.length) throw new Error('Choose metadata to update.');
  const columns = ['asset_id', 'updated_at', ...updatedFields.map(([, column]) => column)]; const assignments = columns.slice(1).map((column) => `${column}=excluded.${column}`); const now = new Date().toISOString();
  const statements = assetIds.map((id) => env.TG_DATA.prepare(`INSERT INTO mux_asset_metadata (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ON CONFLICT(asset_id) DO UPDATE SET ${assignments.join(', ')}`).bind(id, now, ...updatedFields.map(([, , value]) => value)));
  for (let start = 0; start < statements.length; start += 75) await env.TG_DATA.batch(statements.slice(start, start + 75));
  return { assetIds, ...('client' in patch ? { client: next.client } : {}), ...('tags' in patch ? { tags: next.tags ?? [] } : {}), ...('status' in patch ? { status: next.status } : {}) };
}

export async function deleteMuxMetadata(env: AdminEnvironment, assetIds: string[]) {
  for (const id of assetIds) await env.TG_DATA.prepare('DELETE FROM mux_asset_metadata WHERE asset_id = ?').bind(id).run();
}

export async function readVideoProjectStore(env: AdminEnvironment): Promise<VideoProjectStore> {
  const [projectRows, collectionRows] = await Promise.all([
    env.TG_DATA.prepare('SELECT value FROM mux_video_projects ORDER BY updated_at DESC').all<JsonRow>(),
    env.TG_DATA.prepare('SELECT value FROM mux_video_collections ORDER BY updated_at DESC').all<JsonRow>(),
  ]);
  return {
    projects: projectRows.results.flatMap((row) => { try { return [JSON.parse(row.value) as VideoProject]; } catch { return []; } }),
    collections: collectionRows.results.flatMap((row) => { try { return [JSON.parse(row.value) as VideoProjectCollection]; } catch { return []; } }),
  };
}

function projectWrite(env: AdminEnvironment, project: VideoProject) {
  return env.TG_DATA.prepare(`INSERT INTO mux_video_projects (id, slug, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET slug=excluded.slug, value=excluded.value, updated_at=excluded.updated_at`)
    .bind(project.id, project.slug, JSON.stringify(project), project.createdAt, project.updatedAt);
}

async function saveProject(env: AdminEnvironment, project: VideoProject) {
  await projectWrite(env, project).run();
}

async function saveCollection(env: AdminEnvironment, collection: VideoProjectCollection) {
  await env.TG_DATA.prepare(`INSERT INTO mux_video_collections (id, slug, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET slug=excluded.slug, value=excluded.value, updated_at=excluded.updated_at`)
    .bind(collection.id, collection.slug, JSON.stringify(collection), collection.createdAt, collection.updatedAt).run();
}

function shortVideoSlug(existing: Set<string>) {
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    const slug = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
    if (!existing.has(slug)) return slug;
  }
  throw new Error('Could not reserve a short video URL. Please try again.');
}

function uniqueCollectionSlug(value: string, existing: Set<string>) {
  const base = videoProjectSlug(value).slice(0, 48).replace(/-+$/g, '') || 'collection';
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    const suffix = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
    const slug = `${base}-${suffix}`;
    if (!existing.has(slug)) return slug;
  }
  throw new Error('Could not reserve a collection URL. Please try again.');
}

export async function createVideoProject(env: AdminEnvironment, input: { title?: unknown; slug?: unknown; client?: unknown; description?: unknown; collectionIds?: unknown; variants?: Array<{ assetId?: unknown; label?: unknown }>; mergeExisting?: unknown; reuseSolo?: unknown }, assets: MuxLibraryAsset[]) {
  const store = await readVideoProjectStore(env);
  const title = text(input.title, 160); const requestedSlug = text(input.slug, 100); const slug = requestedSlug ? videoProjectSlug(requestedSlug) : shortVideoSlug(new Set(store.projects.map((item) => item.slug)));
  if (!title || !slug) throw new Error('Give this video project a title and usable URL.');
  if (store.projects.some((item) => item.slug === slug)) throw new Error('That video URL is already in use.');
  const byId = new Map(assets.map((item) => [item.id, item])); const seen = new Set<string>();
  const variants = (input.variants ?? []).map((raw, index) => { const id = assetId(raw.assetId); const asset = byId.get(id); if (!asset || seen.has(id)) return null; seen.add(id); return { assetId: id, label: text(raw.label, 30) || ratioLabel(asset.aspectRatio), aspectRatio: asset.aspectRatio, order: index } satisfies VideoProjectVariant; }).filter((item): item is VideoProjectVariant => Boolean(item));
  if (!variants.length) throw new Error('Choose at least one Mux asset for this project.');
  const selectedIds = new Set(variants.map((item) => item.assetId));
  const conflicts = store.projects.filter((project) => project.variants.some((variant) => selectedIds.has(variant.assetId)));
  if (input.reuseSolo === true && variants.length === 1 && conflicts.length === 1 && conflicts[0].variants.length === 1) {
    const existing = conflicts[0];
    const project = { ...existing, title, client: text(input.client, 120) || existing.client, updatedAt: new Date().toISOString() };
    if (input.mergeExisting === true && typeof input.client === 'string') {
      const register = clientRegistration(env, input.client);
      await env.TG_DATA.batch([projectWrite(env, project), ...(register ? [register] : [])]);
    } else {
      await saveProject(env, project);
    }
    return project;
  }
  if (conflicts.length && input.mergeExisting === true) {
    if (conflicts.some((project) => project.variants.some((variant) => !selectedIds.has(variant.assetId)))) throw new Error('A selected asset belongs to a page with other video variants. Manage that page before regrouping it.');
  } else if (conflicts.length) throw new Error('One or more selected assets already belong to a video page.');
  if (variants.some((item) => { const asset = byId.get(item.assetId); return !asset?.playbackId || asset.playbackPolicy !== 'public'; })) throw new Error('Every selected asset needs a public Mux playback ID.');
  const validCollections = new Set(store.collections.map((item) => item.id)); const now = new Date().toISOString();
  const project: VideoProject = { id: crypto.randomUUID(), title, slug, client: text(input.client, 120) || null, description: text(input.description, 1200) || null, unbrandedPublicPage: false, variants, collectionIds: ids(input.collectionIds).filter((id) => validCollections.has(id)), createdAt: now, updatedAt: now };
  if (input.mergeExisting === true) {
    // A D1 batch rolls back the deletes if a concurrent change or the insert fails.
    const sourceGuards = conflicts.map((item) => env.TG_DATA.prepare(
      "SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM mux_video_projects WHERE id = ? AND updated_at = ?) THEN json('stale video project') END",
    ).bind(item.id, item.updatedAt));
    const ownershipGuard = env.TG_DATA.prepare(
      `SELECT CASE WHEN EXISTS (
        SELECT 1 FROM mux_video_projects AS project
        JOIN json_each(project.value, '$.variants') AS variant
        WHERE json_extract(variant.value, '$.assetId') IN (SELECT value FROM json_each(?))
          AND project.id NOT IN (SELECT value FROM json_each(?))
      ) THEN json('stale video project') END`,
    ).bind(JSON.stringify([...selectedIds]), JSON.stringify(conflicts.map((item) => item.id)));
    const deletes = conflicts.map((item) => env.TG_DATA.prepare('DELETE FROM mux_video_projects WHERE id = ?').bind(item.id));
    const register = typeof input.client === 'string' ? clientRegistration(env, input.client) : undefined;
    try {
      await env.TG_DATA.batch([...sourceGuards, ownershipGuard, ...deletes, projectWrite(env, project), ...(register ? [register] : [])]);
    } catch {
      throw new Error('Could not save the video group. Refresh the library and try again.');
    }
  } else {
    await saveProject(env, project);
  }
  return project;
}

export async function regroupVideoRatios(env: AdminEnvironment, input: { collectionId?: unknown; assetIds?: unknown; title?: unknown }, libraryAssets?: MuxLibraryAsset[]) {
  const collectionId = text(input.collectionId, 100);
  const title = text(input.title, 160);
  const selectedIds = ids(input.assetIds);
  if (!title || selectedIds.length < 2) throw new Error('Enter a group title and choose at least two videos.');

  const store = await readVideoProjectStore(env);
  if (!libraryAssets && !store.collections.some((collection) => collection.id === collectionId)) throw new Error('That collection could not be found.');
  const selected = new Set(selectedIds);
  const sources = store.projects.filter((project) => project.variants.some((variant) => selected.has(variant.assetId)));
  if (!libraryAssets && sources.some((project) => !project.collectionIds.includes(collectionId))) throw new Error('All selected videos must belong to this collection.');
  const variantsById = new Map(sources.flatMap((project) => project.variants.map((variant) => [variant.assetId, variant] as const)));
  const assetsById = libraryAssets && new Map(libraryAssets.map((asset) => [asset.id, asset]));
  const variants = selectedIds.map((id, order) => {
    const variant = variantsById.get(id);
    if (assetsById) {
      const asset = assetsById.get(id);
      if (!asset?.playbackId || asset.playbackPolicy !== 'public' || asset.status !== 'ready') {
        throw new Error('Every selected video must be ready with public playback.');
      }
      return { assetId: id, label: ratioLabel(asset.aspectRatio), aspectRatio: asset.aspectRatio, order };
    }
    if (!variant) throw new Error('A selected video is no longer in this collection. Refresh and try again.');
    return { ...variant, order };
  });
  if (assetsById && !hasDistinctRatios(variants)) throw new Error('Choose videos with different aspect ratios.');

  const consumed = sources.filter((project) => project.variants.every((variant) => selected.has(variant.assetId)));
  const survivor = consumed[0];
  const now = new Date().toISOString();
  const project: VideoProject = {
    id: survivor?.id ?? crypto.randomUUID(),
    slug: survivor?.slug ?? shortVideoSlug(new Set(store.projects.flatMap((item) => [item.slug, ...(item.legacySlugs ?? [])]))),
    legacySlugs: [...new Set(consumed.flatMap((item) => [item.slug, ...(item.legacySlugs ?? [])]))].filter((slug) => slug !== survivor?.slug),
    title,
    client: survivor?.client ?? sources[0]?.client ?? null,
    description: survivor?.description ?? null,
    unbrandedPublicPage: survivor?.unbrandedPublicPage ?? false,
    variants,
    collectionIds: [...new Set(sources.flatMap((item) => item.collectionIds))],
    createdAt: survivor?.createdAt ?? now,
    updatedAt: now,
  };
  const writes = sources.filter((item) => item.id !== survivor?.id).map((item) => {
    const remaining = item.variants.filter((variant) => !selected.has(variant.assetId)).map((variant, order) => ({ ...variant, order }));
    return remaining.length
      ? projectWrite(env, { ...item, variants: remaining, updatedAt: now })
      : env.TG_DATA.prepare('DELETE FROM mux_video_projects WHERE id = ?').bind(item.id);
  });
  // Abort the entire batch if another request changed a source after it was read.
  const guards = sources.map((item) => env.TG_DATA.prepare(
    "SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM mux_video_projects WHERE id = ? AND updated_at = ?) THEN json('stale ratio group') END",
  ).bind(item.id, item.updatedAt));
  const newAssetGuards = selectedIds.filter((id) => !variantsById.has(id)).map((id) => env.TG_DATA.prepare(
    "SELECT CASE WHEN EXISTS (SELECT 1 FROM mux_video_projects, json_each(mux_video_projects.value, '$.variants') AS variant WHERE json_extract(variant.value, '$.assetId') = ?) THEN json('stale ratio group') END",
  ).bind(id));
  try {
    await env.TG_DATA.batch([...guards, ...newAssetGuards, ...writes, projectWrite(env, project)]);
  } catch {
    throw new Error('Could not regroup these videos. Refresh the library and try again.');
  }
  return project;
}

export async function updateVideoProject(env: AdminEnvironment, rawId: unknown, patch: { title?: unknown; unbrandedPublicPage?: unknown }) {
  const id = text(rawId, 100);
  const store = await readVideoProjectStore(env);
  const existing = store.projects.find((item) => item.id === id);
  if (!existing) throw new Error('That video page could not be found.');
  const title = 'title' in patch ? text(patch.title, 160) : existing.title;
  if (!title) throw new Error('Give this ratio group a title.');
  if ('unbrandedPublicPage' in patch && typeof patch.unbrandedPublicPage !== 'boolean') throw new Error('Choose a valid public-page style.');
  const unbrandedPublicPage = typeof patch.unbrandedPublicPage === 'boolean' ? patch.unbrandedPublicPage : existing.unbrandedPublicPage;
  const project: VideoProject = { ...existing, title, unbrandedPublicPage, updatedAt: new Date().toISOString() };
  await saveProject(env, project);
  return project;
}

export async function assignShortVideoUrls(env: AdminEnvironment, assets: MuxLibraryAsset[], options: { actor?: string; includeRecent?: boolean } = {}) {
  const [store, metadata] = await Promise.all([readVideoProjectStore(env), readMuxMetadata(env)]);
  const issued = await env.TG_DATA.prepare('SELECT slug FROM mux_short_url_assignments').all<{ slug: string }>();
  const used = new Set([...store.projects.flatMap((item) => [item.slug, ...(item.legacySlugs ?? [])]), ...issued.results.map(item => item.slug)]);
  const now = new Date().toISOString();
  const updates: Array<{ project: VideoProject; previous?: VideoProject; assetId?: string }> = [];
  const candidateIds = new Set(assets.map(asset => asset.id));
  const assigned = new Set(store.projects.flatMap((item) => item.variants.map((variant) => variant.assetId)));
  for (const project of store.projects) {
    if (!project.variants.some(variant => candidateIds.has(variant.assetId))) continue;
    if (/^[A-Za-z0-9]{4}$/.test(project.slug)) continue;
    const slug = shortVideoSlug(used); used.add(slug);
    updates.push({ project: { ...project, slug, legacySlugs: [...new Set([...(project.legacySlugs ?? []), project.slug])], updatedAt: now }, previous: project });
  }
  const uploadGracePeriod = Date.now() - 5 * 60 * 1000;
  for (const asset of assets) {
    if (assigned.has(asset.id) || asset.status !== 'ready' || !asset.playbackId || asset.playbackPolicy !== 'public') continue;
    if (!options.includeRecent && asset.createdAt && new Date(asset.createdAt).getTime() > uploadGracePeriod) continue;
    const slug = shortVideoSlug(used); used.add(slug);
    const saved = metadata[asset.id];
    updates.push({ assetId: asset.id, project: { id: crypto.randomUUID(), title: saved?.title || asset.title, slug, client: saved?.client || null, description: null, unbrandedPublicPage: false, variants: [{ assetId: asset.id, label: ratioLabel(asset.aspectRatio), aspectRatio: asset.aspectRatio, order: 0 }], collectionIds: [], createdAt: now, updatedAt: now } });
    assigned.add(asset.id);
  }
  let updated = 0;
  for (const { project, previous, assetId: id } of updates) {
    // The asset ID is the durable retry key. Check current ownership inside the
    // write, so concurrent imports/repairs cannot create duplicate solo pages.
    const availableSlug = `NOT EXISTS (SELECT 1 FROM mux_video_projects p, json_each(p.value, '$.legacySlugs') old WHERE old.value=?)
      AND NOT EXISTS (SELECT 1 FROM mux_short_url_assignments WHERE slug=?)`;
    const write = previous
      ? env.TG_DATA.prepare(`UPDATE mux_video_projects SET slug=?,value=?,updated_at=? WHERE id=? AND value=? AND ${availableSlug}`)
        .bind(project.slug, JSON.stringify(project), now, previous.id, JSON.stringify(previous), project.slug, project.slug)
      : env.TG_DATA.prepare(`INSERT INTO mux_video_projects(id,slug,value,created_at,updated_at)
        SELECT ?,?,?,?,? WHERE NOT EXISTS (
          SELECT 1 FROM mux_video_projects p, json_each(p.value, '$.variants') v WHERE json_extract(v.value,'$.assetId')=?
        ) AND NOT EXISTS (SELECT 1 FROM mux_asset_deletions WHERE asset_id=?)
          AND NOT EXISTS (SELECT 1 FROM mux_asset_replacements WHERE asset_id=?) AND ${availableSlug}
        ON CONFLICT DO NOTHING`)
        .bind(project.id, project.slug, JSON.stringify(project), now, now, id!, id!, id!, project.slug, project.slug);
    const audit = env.TG_DATA.prepare(`INSERT INTO mux_short_url_assignments(project_id,asset_id,slug,previous_slug,assigned_by,assigned_at)
      SELECT id,?,?,?, ?,? FROM mux_video_projects WHERE id=? AND slug=? ON CONFLICT DO NOTHING`)
      .bind(id ?? null, project.slug, previous?.slug ?? null, options.actor || 'system:mux-catalog', now, project.id, project.slug);
    const results = await env.TG_DATA.batch([write, audit]) as Array<{ meta?: { changes?: number } }>;
    updated += results[0]?.meta?.changes ?? 0;
  }
  return { updated };
}

export async function deleteVideoProject(env: AdminEnvironment, rawId: unknown) {
  const id = text(rawId, 100); const store = await readVideoProjectStore(env); const project = store.projects.find((item) => item.id === id);
  if (!project) throw new Error('That video page could not be found.');
  await env.TG_DATA.prepare('DELETE FROM mux_video_projects WHERE id = ?').bind(id).run(); return project;
}

export async function deleteVideoCollection(env: AdminEnvironment, rawId: unknown) {
  const id = text(rawId, 100);
  const store = await readVideoProjectStore(env);
  const collection = store.collections.find((item) => item.id === id);
  if (!collection) throw new Error('That collection could not be found.');
  const now = new Date().toISOString();
  for (const project of store.projects) {
    if (!project.collectionIds.includes(id)) continue;
    await saveProject(env, { ...project, collectionIds: project.collectionIds.filter((collectionId) => collectionId !== id), updatedAt: now });
  }
  await env.TG_DATA.prepare('DELETE FROM mux_video_collections WHERE id = ?').bind(id).run();
  return collection;
}

export async function detachAssetsFromVideoPages(env: AdminEnvironment, assetIds: string[]) {
  const selected = new Set(assetIds);
  const store = await readVideoProjectStore(env);
  const now = new Date().toISOString();
  const updatedProjectIds: string[] = [];
  const deletedProjectIds: string[] = [];
  const affectedCollectionIds = new Set<string>();

  for (const project of store.projects) {
    if (!project.variants.some((variant) => selected.has(variant.assetId))) continue;
    project.collectionIds.forEach((id) => affectedCollectionIds.add(id));
    const variants = project.variants.filter((variant) => !selected.has(variant.assetId));
    if (variants.length) {
      await saveProject(env, { ...project, variants, updatedAt: now });
      updatedProjectIds.push(project.id);
    } else {
      await env.TG_DATA.prepare('DELETE FROM mux_video_projects WHERE id = ?').bind(project.id).run();
      deletedProjectIds.push(project.id);
    }
  }

  const remainingProjects = store.projects.filter((project) => !deletedProjectIds.includes(project.id));
  const deletedCollectionIds: string[] = [];
  for (const collectionId of affectedCollectionIds) {
    if (remainingProjects.some((project) => project.collectionIds.includes(collectionId))) continue;
    await env.TG_DATA.prepare('DELETE FROM mux_video_collections WHERE id = ?').bind(collectionId).run();
    deletedCollectionIds.push(collectionId);
  }
  return { updatedProjectIds, deletedProjectIds, deletedCollectionIds };
}

export async function createVideoCollection(env: AdminEnvironment, input: { collectionId?: unknown; name?: unknown; slug?: unknown; description?: unknown; assetIds?: unknown; clientsByAssetId?: unknown; allowEmpty?: unknown }, assets: MuxLibraryAsset[]) {
  const store = await readVideoProjectStore(env); const name = text(input.name, 120); const requestedCollectionId = text(input.collectionId, 100);
  const existing = requestedCollectionId ? store.collections.find((item) => item.id === requestedCollectionId) : undefined;
  if (requestedCollectionId && !existing) throw new Error('That collection could not be found.');
  const slug = existing?.slug ?? uniqueCollectionSlug(text(input.slug, 100) || name, new Set(store.collections.map((item) => item.slug)));
  if (!name || !slug) throw new Error('Give this collection a name and usable URL.');
  const selectedIds = ids(input.assetIds); if (!selectedIds.length && input.allowEmpty !== true) throw new Error('Choose at least one Mux asset for this collection.');
  const byId = new Map(assets.map((item) => [item.id, item])); const selected = selectedIds.map((id) => byId.get(id)).filter((item): item is MuxLibraryAsset => Boolean(item));
  if (selected.length !== selectedIds.length) throw new Error('One or more selected Mux assets could not be found.');
  const now = new Date().toISOString();
  const collection: VideoProjectCollection = existing ? { ...existing, name, description: text(input.description, 600) || existing.description, updatedAt: now } : { id: crypto.randomUUID(), name, slug, description: text(input.description, 600) || null, tags: [], createdAt: now, updatedAt: now };
  await saveCollection(env, collection);
  const selectedSet = new Set(selectedIds); const attached = new Set<string>();
  for (const project of store.projects) {
    if (!project.variants.some((variant) => selectedSet.has(variant.assetId))) continue;
    project.variants.forEach((variant) => { if (selectedSet.has(variant.assetId)) attached.add(variant.assetId); });
    if (!project.collectionIds.includes(collection.id)) await saveProject(env, { ...project, collectionIds: [...project.collectionIds, collection.id], updatedAt: now });
  }
  const clients = input.clientsByAssetId && typeof input.clientsByAssetId === 'object' ? input.clientsByAssetId as Record<string, unknown> : {};
  const used = new Set(store.projects.map((item) => item.slug));
  for (const asset of selected.filter((item) => !attached.has(item.id))) {
    const projectSlug = shortVideoSlug(used); used.add(projectSlug);
    await saveProject(env, { id: crypto.randomUUID(), title: asset.title, slug: projectSlug, client: text(clients[asset.id], 120) || null, description: null, variants: [{ assetId: asset.id, label: ratioLabel(asset.aspectRatio), aspectRatio: asset.aspectRatio, order: 0 }], collectionIds: [collection.id], createdAt: now, updatedAt: now });
  }
  return { collection, ...(await readVideoProjectStore(env)), reused: Boolean(existing) };
}

export async function updateVideoCollection(env: AdminEnvironment, rawId: unknown, patch: { name?: unknown; tags?: unknown }) {
  const id = text(rawId, 100); const store = await readVideoProjectStore(env); const existing = store.collections.find((item) => item.id === id); if (!existing) throw new Error('That collection could not be found.');
  const name = 'name' in patch ? text(patch.name, 160) : existing.name;
  if (!name) throw new Error('Give the collection a name.');
  const collection = { ...existing, name, tags: 'tags' in patch ? tags(patch.tags) : existing.tags, updatedAt: new Date().toISOString() }; await saveCollection(env, collection); return collection;
}
