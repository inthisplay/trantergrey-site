import type { Storage } from './commands';

// Large immutable source and retry snapshots live in private R2, not D1 rows.
// Old inline JSON remains readable without a migration.
export async function storeSourceJson(env:Storage,value:unknown){
  const json=JSON.stringify(value);
  if(new TextEncoder().encode(json).length<=65536)return json;
  const key=`draft-json/${crypto.randomUUID()}.json`;
  await env.MICROSITE_FILES.put(key,json,{httpMetadata:{contentType:'application/json'}});
  return JSON.stringify({r2Json:key});
}
export async function readSourceJson<T>(env:Storage,json:string):Promise<T>{
  const parsed=JSON.parse(json);
  if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)&&Object.keys(parsed).length===1&&typeof parsed.r2Json==='string'){
    if(!/^draft-json\/[a-f0-9-]{36}\.json$/.test(parsed.r2Json))throw Error('Invalid source reference.');
    const object=await env.MICROSITE_FILES.get(parsed.r2Json);
    if(!object||object.size>12*1024*1024)throw Error('Source unavailable.');
    return JSON.parse(await new Response(object.body).text()) as T;
  }
  return parsed as T;
}
export const MICROSITE_BODY_LIMIT=12*1024*1024;
export async function readMicrositeBody(request:Request){
  if(Number(request.headers.get('content-length'))>MICROSITE_BODY_LIMIT)return null;
  const reader=request.body?.getReader();const chunks:Uint8Array[]=[];let size=0;
  if(reader)while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>MICROSITE_BODY_LIMIT){await reader.cancel();return null;}chunks.push(value);}
  const body=new Uint8Array(size);let offset=0;for(const chunk of chunks){body.set(chunk,offset);offset+=chunk.length;}
  return new TextDecoder().decode(body);
}
