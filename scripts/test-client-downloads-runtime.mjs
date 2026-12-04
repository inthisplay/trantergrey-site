import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ZipReader,BlobReader,TextWriter} from '@zip.js/zip.js';

test('ZIP STORE stream runs in the actual Workers runtime without asset URLs or Node APIs',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'tg-delivery-runtime-'));
 let runtime;
 try{
  const output=await build({stdin:{contents:`
   import {deliveryZip} from './functions/_lib/client-download-zip';
   // This isolated runtime has no bindings, credentials or live record access.
   globalThis.fetch=async()=>new Response('runtime fixture',{headers:{'Content-Length':'15'}});
   export default {fetch(request,env,ctx){
    const zip=deliveryZip(request,'fixture',[{id:'fixture',name:'hello.txt',mimeType:'text/plain',size:'15'}],'Fixture',async()=>{});
    ctx.waitUntil(zip.completion);return zip.response;
   }};
  `,resolveDir:process.cwd(),sourcefile:'download-runtime-fixture.ts',loader:'ts'},bundle:true,format:'esm',platform:'browser',write:false});
  runtime=new Miniflare({workers:[{config:{name:'fixture',compatibilityDate:'2026-10-20',manifest:{mainModule:'index.js',modules:{'index.js':{type:'esm',contents:output.outputFiles[0].text}}}}}]});
  const response=await runtime.dispatchFetch('https://fixture.test/');assert.equal(response.status,200);
  const reader=new ZipReader(new BlobReader(await response.blob()),{useWebWorkers:false}),entries=await reader.getEntries();
  assert.equal(entries.length,1);assert.equal(entries[0].filename,'hello.txt');assert.equal(await entries[0].getData(new TextWriter()),'runtime fixture');await reader.close();
 }finally{await runtime?.dispose();await rm(dir,{recursive:true,force:true});}
});
