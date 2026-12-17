import { build } from 'esbuild';
import { z } from 'zod';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir=await mkdtemp(join(tmpdir(),'tg-review-schemas-'));
try {
  await build({entryPoints:['workers/deck-mcp/mux-review-queue.ts','functions/_lib/mux-review-queue.ts'],outbase:'.',outdir:dir,bundle:true,platform:'node',format:'esm'});
  const {muxReviewTools}=await import(pathToFileURL(join(dir,'workers/deck-mcp/mux-review-queue.js')));
  const {muxReviewSchemas,muxReviewScopes}=await import(pathToFileURL(join(dir,'functions/_lib/mux-review-queue.js')));
  const tools=muxReviewTools.map(tool=>({name:tool.name,description:tool.description,inputSchema:z.toJSONSchema(muxReviewSchemas[tool.operation],{target:'draft-7',io:'input'}),annotations:{readOnlyHint:['get','list'].includes(tool.operation),destructiveHint:false,idempotentHint:true,openWorldHint:false},securitySchemes:[{type:'oauth2',scopes:['tg:personal','mux-review:manage']}],apiOperation:tool.operation,apiScope:muxReviewScopes[tool.operation]}));
  await writeFile('docs/mux-review-queue-tools.json',JSON.stringify({tools},null,2)+'\n');
  console.log(`Exported ${tools.length} exact review tool schemas.`);
} finally {await rm(dir,{recursive:true,force:true});}
