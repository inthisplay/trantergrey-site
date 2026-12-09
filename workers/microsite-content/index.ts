import { isolatedPitchOrigin } from '../../lib/pitch-sandbox';
import type { AdminEnvironment } from '../../functions/_lib/admin';
import { publicResponse } from '../../functions/_lib/microsites/render';
import { draftPreviewResponse } from '../../functions/_lib/microsites/draft-preview';
import { enforceRateLimit,peer,recordIntegrationEvent,cleanupIntegrationHealth } from '../../functions/_lib/integration-health';
import { hash } from '../../functions/_lib/microsites/drafts';
import type { Storage } from '../../functions/_lib/microsites/commands';
type Environment=Storage & {CONTENT_ORIGIN:string;MCP_ORIGIN:string;MICROSITE_AUTH:NonNullable<AdminEnvironment['MICROSITE_AUTH']>};
export default {
  async fetch(request:Request,env:Environment){
    if(!isolatedPitchOrigin(env.MICROSITE_ORIGIN,env.CONTENT_ORIGIN))return new Response('Page temporarily unavailable.',{status:503,headers:{'Cache-Control':'no-store'}});
    if(new URL(request.url).origin!==env.CONTENT_ORIGIN)return new Response(null,{status:403});
    try{
      const limited=await enforceRateLimit({TG_DATA:env.MICROSITE_DATA},'api','microsite_content',peer(request),600,false);if(limited)return limited;
      if(new URL(request.url).pathname==='/draft-preview'){
        const token=new URL(request.url).searchParams.get('ticket')??'';
        if(!/^[a-f0-9-]{72}$/.test(token))return new Response('Preview unavailable.',{status:404,headers:{'Cache-Control':'no-store'}});
        const response=await env.MICROSITE_AUTH.fetch(new Request(`${env.MCP_ORIGIN}/microsite-preview-access/${await hash(token)}`));
        if(!response.ok||!(await response.json() as {active?:boolean}).active)return new Response('Preview expired. Refresh it in ChatGPT or admin.',{status:404,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
        return draftPreviewResponse(request,env);
      }
      return await publicResponse(request,env,env.MICROSITE_ORIGIN,env.CONTENT_ORIGIN);
    }catch{
      await recordIntegrationEvent({TG_DATA:env.MICROSITE_DATA},'api','microsite_content','server_error',503);
      return new Response('Page temporarily unavailable.',{status:503,headers:{'Cache-Control':'no-store'}});
    }
  },
  async scheduled(_event:unknown,env:Environment){await cleanupIntegrationHealth({TG_DATA:env.MICROSITE_DATA});}
};
