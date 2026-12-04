// Explicit deployment migration: no files or Drive permissions are changed.
import { build } from 'esbuild';
import { getPlatformProxy } from 'wrangler';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const target=process.argv.slice(2);
if(target.length!==1||!['--local','--remote'].includes(target[0]))throw new Error('Specify exactly --local or --remote. Apply migration 0069 to that database first.');
const remote=target[0]==='--remote',project=process.cwd();
const config=JSON.parse(await readFile('wrangler.jsonc','utf8'));
const database=config.d1_databases.find(binding=>binding.binding==='TG_DATA');
if(!database)throw new Error('TG_DATA binding is required.');
const directory=await mkdtemp(resolve('.wrangler/short-download-links-'));
let proxy;
try{
 const configPath=join(directory,'wrangler.json');
 await writeFile(configPath,JSON.stringify({name:'tg-download-link-migration',compatibility_date:config.compatibility_date,compatibility_flags:['nodejs_compat'],d1_databases:[{...database,remote}]}));
 const modulePath=join(directory,'command.mjs');
 await build({entryPoints:['functions/_lib/client-downloads.ts'],bundle:true,platform:'node',format:'esm',outfile:modulePath,logLevel:'silent'});
 const {shortenDeliveryLink}=await import(pathToFileURL(modulePath));
 proxy=await getPlatformProxy({configPath,envFiles:[],persist:{path:resolve(project,'.wrangler/state/v3')},remoteBindings:remote});
 const actor={id:'migration:client-download-short-links',name:'Download link migration'};
 let count=0;
 for(;;){
  const {results}=await proxy.env.TG_DATA.prepare('SELECT id,client_id,version FROM client_download_pages WHERE length(share_token)=64 ORDER BY id LIMIT 100').all();
  if(!results.length)break;
  for(const page of results){
   await shortenDeliveryLink(proxy.env,actor,{clientId:page.client_id,id:page.id,expectedVersion:page.version,requestId:page.id});count++;
  }
 }
 console.log(`Shortened ${count} ${remote?'production':'local'} download links. Original links, files, expiration and disabled status are preserved.`);
}catch{
 console.error('Download link migration could not finish. Verify migration 0069 and database access, then rerun for the same target. Completed pages are safe to retry.');
 process.exitCode=1;
}finally{
 await proxy?.dispose();
 await rm(directory,{recursive:true,force:true});
}
