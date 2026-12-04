import { deliveryHeaders, deliveryTokenPattern } from '../_lib/client-downloads';
import { recordIntegrationEvent } from '../_lib/integration-health';
import type { AdminEnvironment } from '../_lib/admin';
type Context={request:Request;params:{key:string};env:AdminEnvironment&{ASSETS:{fetch(request:Request):Promise<Response>}}};
export async function onRequest({request,params,env}:Context){
 if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:{...deliveryHeaders,Allow:'GET, HEAD'}});
 if(!deliveryTokenPattern.test(params.key))return new Response('Download link unavailable.',{status:404,headers:deliveryHeaders});
 try{
  const response=await env.ASSETS.fetch(new Request(new URL('/downloads',request.url),{method:request.method}));
  const headers=new Headers(response.headers);for(const [key,value] of Object.entries(deliveryHeaders))headers.set(key,value);
  return new Response(response.body,{status:response.status,headers});
 }catch{
  await recordIntegrationEvent(env,'api','client-downloads/page','server_error',503);
  return new Response('Download page temporarily unavailable.',{status:503,headers:deliveryHeaders});
 }
}
