import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

test('real HTMLRewriter adds unbranded group/collection titles through friendly routes without changing the player shell', async () => {
 const output=await build({stdin:{contents:`
  import {onRequest} from './functions/_middleware';
  import {onRequestGet as video} from './functions/watch/u/[slug]';
  import {onRequestGet as collectionRoute} from './functions/watch/u/collection/[slug]';
  const project={id:'group',slug:'film',title:'Client & <review>',variants:[{assetId:'asset'}],collectionIds:['set']};
  const collection={id:'set',slug:'set',name:'Client collection'};
  const asset={id:'asset',title:'Asset',status:'ready',playbackPolicy:'public',playbackId:'publicPlayback',thumbnailUrl:'https://image.mux.com/publicPlayback/thumbnail.jpg'};
  const env={TG_DATA:{prepare(sql){return {bind(){return this;},async first(){return sql.includes('FROM mux_library_assets')?{value:JSON.stringify(asset)}:null;},async all(){return {results:sql.includes('FROM mux_video_projects')?[{value:JSON.stringify(project)}]:sql.includes('FROM mux_video_collections')?[{value:JSON.stringify(collection)}]:[]};}};}}};
  async function handle(request){
   const url=new URL(request.url),parts=url.pathname.split('/');
   return onRequest({request,env,next:()=>{
    if(url.pathname.startsWith('/watch/u/collection/'))return collectionRoute({request,params:{slug:parts.at(-1)}});
    if(url.pathname.startsWith('/watch/u/'))return video({request,params:{slug:parts.at(-1)}});
    return Promise.resolve(new Response('<html><head><title>Video</title></head><body><main id="player-shell">Unchanged player</main></body></html>',{headers:{'Content-Type':'text/html','ETag':'static-shell'}}));
   }});
  }
  globalThis.fetch=async input=>{const request=new Request(input);if(new URL(request.url).hostname!=='fixture.test')throw Error('Fixture blocks provider calls');return handle(request);};
  export default {fetch:handle};
 `,resolveDir:process.cwd(),loader:'ts'},bundle:true,format:'esm',platform:'browser',write:false});
 const runtime=new Miniflare({workers:[{config:{name:'fixture',compatibilityDate:'2026-10-20',manifest:{mainModule:'index.js',modules:{'index.js':{type:'esm',contents:output.outputFiles[0].text}}}}}]});
 try {
  for(const [path,title] of [['/watch-u?slug=film','Client &amp; &lt;review&gt;'],['/watch-u.html?slug=film','Client &amp; &lt;review&gt;'],['/watch/u/film','Client &amp; &lt;review&gt;'],['/watch/u/collection/set','Client collection']]) {
   const response=await runtime.dispatchFetch('https://fixture.test'+path);const html=await response.text();
   assert.equal(response.status,200);assert.ok(html.includes('<title>'+title+'</title>'));
   assert.ok(html.includes('property="og:title" content="'+title+'"'));
   assert.equal((html.match(/property="og:title"/g)||[]).length,1);
   assert.ok(html.includes('<main id="player-shell">Unchanged player</main>'));
   assert.equal(response.headers.get('ETag'),null);assert.match(response.headers.get('X-Robots-Tag'),/noindex/);
   assert.ok(!html.includes('TranterGrey'));assert.ok(html.includes('https://fixture.test/watch/u/'));
  }
  const branded=await (await runtime.dispatchFetch('https://fixture.test/watch?slug=film')).text();
  assert.ok(branded.includes('— TranterGrey</title>'));assert.ok(branded.includes('property="og:site_name" content="TranterGrey"'));
 } finally {await runtime.dispose();}
});
