import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const dir=await mkdtemp(join(tmpdir(),'tg-unbranded-'));
await build({entryPoints:['functions/_lib/mux-public.ts'],bundle:true,format:'esm',platform:'node',outfile:join(dir,'public.mjs'),plugins:[{name:'fixtures',setup(build){
 build.onResolve({filter:/^\.\/(mux|mux-state|client-public-logo)$/},args=>({path:args.path,namespace:'fixture'}));
 build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='./mux' ? `export const getMuxLibraryAsset=async(env,id)=>{if(!env.assets[id])throw Error('missing');return env.assets[id]};export const getMuxWatchAsset=getMuxLibraryAsset;export const getMuxLibraryAssets=async env=>Object.values(env.assets);export const muxSourceThumbnailUrl=()=>'';export const muxThumbnailUrl=()=>'';` : args.path==='./mux-state' ? `export const readVideoProjectStore=async env=>env.store;export const readMuxMetadata=async env=>env.metadata;` : `export const publicProjectClient=async(env,p)=>p.client;export const clientPublicLogo=async(env,p)=>p.unbrandedPublicPage&&p.client?'logo-key':null;`,loader:'js'}));
}}]});
const {publicWatchData,publicCollectionData}=await import(pathToFileURL(join(dir,'public.mjs')));
after(()=>rm(dir,{recursive:true,force:true}));
const fixture=()=>({assets:{publicAsset:{id:'publicAsset',playbackId:'publicPlayback',playbackPolicy:'public',title:'Video',aspectRatio:'16:9'},privateAsset:{id:'privateAsset',playbackId:'signedPlayback',playbackPolicy:'signed',title:'Private'}},store:{projects:[],collections:[]},metadata:{publicAsset:{client:'Client',downloadsEnabled:false}}});
test('standalone public videos automatically support unbranded and preserve download policy',async()=>{
 const env=fixture();const data=await publicWatchData(env,'publicAsset');assert.equal(data.unbrandedPublicPage,true);assert.equal(data.variants[0].downloadsEnabled,false);assert.equal(data.clientLogoUrl,'/api/watch/publicAsset/logo');
 const privateData=await publicWatchData(env,'privateAsset');assert.equal(privateData,null);
});
test('existing ratio pages get both URLs without persisted opt-in or exposing signed variants',async()=>{
 const env=fixture();env.store.projects.push({slug:'film',legacySlugs:['old-film'],title:'Film',client:'Client',unbrandedPublicPage:false,variants:[{assetId:'publicAsset',label:'Horizontal'},{assetId:'privateAsset',label:'Private'}],collectionIds:[]});
 const data=await publicWatchData(env,'film');assert.equal(data.unbrandedPublicPage,true);assert.equal(data.variants.length,1);assert.equal(data.variants[0].playbackId,'publicPlayback');assert.equal(data.clientLogoUrl,'/api/watch/film/logo');assert.deepEqual(await publicWatchData(env,'old-film'),data);assert.equal(env.store.projects[0].unbrandedPublicPage,false);
});

test('private-only projects are hidden and collection variants exclude private asset IDs',async()=>{
 const env=fixture();env.store.collections.push({id:'collection',slug:'collection'});
 env.store.projects.push({slug:'private',title:'Secret',variants:[{assetId:'privateAsset'}],collectionIds:['collection']},{slug:'mixed',title:'Public',variants:[{assetId:'privateAsset'},{assetId:'publicAsset'}],collectionIds:['collection']});
 assert.equal(await publicWatchData(env,'private'),null);
 const data=await publicCollectionData(env,'collection');assert.equal(data.projects.length,1);assert.deepEqual(data.projects[0].variants,[{assetId:'publicAsset'}]);assert.ok(!JSON.stringify(data).includes('privateAsset'));assert.ok(!JSON.stringify(data).includes('Secret'));
});

test('collections retain every public solo/ratio group and choose the single shared client logo', async () => {
 const env=fixture();
 env.assets.vertical={id:'vertical',playbackId:'verticalPlayback',playbackPolicy:'public',aspectRatio:'9:16'};
 env.store.collections.push({id:'set',slug:'client-set',name:'Client set'});
 env.store.projects.push(
  {id:'ratio',slug:'ratio',title:'Ratio group',client:'Client',variants:[{assetId:'vertical',label:'9:16'},{assetId:'publicAsset',label:'16:9'},{assetId:'privateAsset',label:'Private'}],collectionIds:['set']},
  {id:'solo',slug:'solo',title:'Solo',client:'client',variants:[{assetId:'publicAsset',label:'Main'}],collectionIds:['set']}
 );
 const data=await publicCollectionData(env,'client-set');
 assert.equal(data.projects.length,2);
 assert.deepEqual(data.projects.map(p=>p.variants.length),[2,1]);
 assert.equal(data.client,'Client');
 assert.equal(data.clientLogoUrl,'/api/watch/collection/client-set/logo');
 assert.deepEqual(data.downloadAssetIds,['vertical']);
 assert.ok(!JSON.stringify(data).includes('privateAsset'));
 env.store.projects[1].client='Other';
 const mixed=await publicCollectionData(env,'client-set');assert.equal(mixed.clientLogoUrl,null);assert.equal(mixed.client,null);
 env.store.projects[1].client=null;
 assert.equal((await publicCollectionData(env,'client-set')).clientLogoUrl,null);
});

test('empty and private-only collections never expose a client logo',async()=>{
 const env=fixture();env.store.collections.push({id:'set',slug:'set'});
 env.store.projects.push({slug:'private',title:'Private',client:'Client',variants:[{assetId:'privateAsset'}],collectionIds:['set']});
 const data=await publicCollectionData(env,'set');assert.deepEqual(data.projects,[]);assert.equal(data.clientLogoUrl,null);
});

const logoFile=join(dir,'collection-logo.mjs');
await build({entryPoints:['functions/api/watch/collection/[slug]/logo.ts'],bundle:true,format:'esm',platform:'node',outfile:logoFile,plugins:[{name:'logo-fixtures',setup(build){
 build.onResolve({filter:/\/_lib\/(mux-public|client-public-logo)$/},args=>({path:args.path,namespace:'logo-fixture'}));
 build.onLoad({filter:/.*/,namespace:'logo-fixture'},args=>({contents:args.path.endsWith('mux-public')?'export const publicCollectionData=async env=>env.collectionData;':'export const clientPublicLogo=async env=>env.logoKey;',loader:'js'}));
}}]});
const {onRequestGet:readCollectionLogo}=await import(pathToFileURL(logoFile));
test('collection logo streams only an eligible shared client logo and never reveals its key',async()=>{
 const reads=[];const env={collectionData:{client:'Client',clientLogoUrl:'/api/watch/collection/set/logo'},logoKey:'private-logo-key',PRODUCTION_ARCHIVE:{get:async key=>{reads.push(key);return {body:'image bytes',httpMetadata:{contentType:'image/png'}};}}};
 const response=await readCollectionLogo({env,params:{slug:'set'}});
 assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/png');assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(await response.text(),'image bytes');assert.deepEqual(reads,['private-logo-key']);
 for(const data of [null,{client:null,clientLogoUrl:null},{client:'Client',clientLogoUrl:null}]){
  env.collectionData=data;assert.equal((await readCollectionLogo({env,params:{slug:'set'}})).status,404);
 }
 assert.equal(reads.length,1);
});

const routeFile=join(dir,'collection-route.mjs');
await build({entryPoints:['functions/watch/u/collection/[slug].ts'],bundle:true,format:'esm',platform:'node',outfile:routeFile});
const collectionRoute=await import(pathToFileURL(routeFile));
test('unbranded collection route loads the collection shell, never a single video',async t=>{
 let target;t.mock.method(globalThis,'fetch',async url=>{target=new URL(url);return new Response('shell');});
 const response=await collectionRoute.onRequestGet({request:new Request('https://test/watch/u/collection/client-set'),params:{slug:'client-set'}});
 assert.equal(await response.text(),'shell');assert.equal(target.pathname,'/watch-u');assert.equal(target.searchParams.get('collection'),'client-set');assert.equal(target.searchParams.has('slug'),false);
});
