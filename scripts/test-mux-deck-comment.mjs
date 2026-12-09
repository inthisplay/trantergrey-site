import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const dir = await mkdtemp(join(tmpdir(), 'mux-deck-comment-'));
const modules = {};
for (const [name, file] of Object.entries({ comment:'lib/mux-deck-comment.ts',html:'lib/production-comment-html.ts',sanitize:'lib/production-html.ts',references:'functions/_lib/card-comments.ts' })) {
  await build({entryPoints:[file],bundle:true,platform:'node',format:'esm',banner:{js:"import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"},outfile:join(dir,name+'.mjs')});
  modules[name] = await import(pathToFileURL(join(dir,name+'.mjs')));
}
after(() => rm(dir,{recursive:true,force:true}));
const videos = [
  {id:'assetLandscape',title:'Landscape',client:'Client',playerUrl:'https://player.mux.com/playLandscape'},
  {id:'assetPortrait',title:'Portrait',client:'Client',playerUrl:'https://player.mux.com/playPortrait'},
];
for (const kind of ['collection','ratio-group']) test(`${kind}: one comment block preserves every exact asset and puts the public-page button before all players`, () => {
  const href = kind==='collection' ? '/watch/collection/campaign' : '/watch/campaign';
  const body = modules.comment.muxDeckComment([...videos,videos[0]],{id:'group-123456',kind,title:'Campaign <review>',href});
  assert.equal(body.length,1);
  assert.deepEqual(body[0].media.map(video=>video.id),videos.map(video=>video.id));
  const html = modules.sanitize.sanitizeProductionHtml(modules.html.slateHtml(body));
  assert.equal((html.match(/<iframe /g)||[]).length,2);
  assert.match(html,new RegExp(`href="${href}"`));
  assert.ok(html.indexOf('Open public page')<html.indexOf('<iframe'));
  assert.match(html,/Campaign &lt;review&gt;/);
  const references=modules.references.readCommentReferences({bodyHtml:html,bodyJson:JSON.stringify(body)});
  assert.deepEqual(references.assetIds,videos.map(video=>video.id));
  assert.equal(references.assetIds.includes('group-123456'),false);
  assert.ok(JSON.stringify(body).length<10000);
});
test('solo and upload batches retain individual links and do not become a group',()=>{
  const body=modules.comment.muxDeckComment(videos);
  assert.equal(body.length,2);
  assert.equal(body[0].itemKind,'video');
  assert.equal(body[0].href,'/watch/assetLandscape');
  const html=modules.html.slateHtml(body);
  assert.ok(html.indexOf('<iframe')<html.indexOf('Open public page'));
});
