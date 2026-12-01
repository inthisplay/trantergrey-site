import type { AdminEnvironment } from '../_lib/admin';
import { publicResponse } from '../_lib/microsites/render';
import { micrositeEnvironment } from '../_lib/microsites/environment';
import { enforceRateLimit,peer,recordIntegrationEvent } from '../_lib/integration-health';
export async function onRequest({request,env}:{request:Request;env:AdminEnvironment}){
  try{
    const limited=await enforceRateLimit(env,'api','microsite_public',peer(request),600,false);if(limited)return limited;
    const storage=micrositeEnvironment(env);
    return await publicResponse(request,storage,new URL(request.url).origin,storage.CONTENT_ORIGIN);
  }catch{
    await recordIntegrationEvent(env,'api','microsite_public','server_error',503);
    return new Response('Page temporarily unavailable.',{status:503,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}});
  }
}
