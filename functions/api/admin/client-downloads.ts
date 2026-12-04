import { adminResponse,type AdminEnvironment } from '../../_lib/admin';
import { deliveryHeaders, deliveryClient, deliverySummary, DownloadError, saveDelivery, type Delivery } from '../../_lib/client-downloads';
export async function onRequest({request,env}:{request:Request;env:AdminEnvironment}){
 const denied=await adminResponse(request,env);if(denied)return denied;
 try{
  if(request.method==='GET'){
   const url=new URL(request.url),client=url.searchParams.get('client')||'';await deliveryClient(env,client);
   const raw=url.searchParams.get('offset')||'0';if(!/^\d{1,7}$/.test(raw))throw new DownloadError('Invalid page offset.');const offset=Number(raw);
   const rows=await env.TG_DATA.prepare('SELECT * FROM client_download_pages WHERE client_id=? ORDER BY created_at DESC,id LIMIT 21 OFFSET ?').bind(client,offset).all<Delivery>();
   return Response.json({pages:rows.results.slice(0,20).map(deliverySummary),nextOffset:rows.results.length>20?offset+20:null},{headers:deliveryHeaders});
  }
  if(request.method!=='POST')return new Response(null,{status:405,headers:{...deliveryHeaders,Allow:'GET, POST'}});
  if(request.headers.get('origin')!==new URL(request.url).origin)throw new DownloadError('This request must come from the same site.',403);
  const body=await request.json() as Record<string,unknown>;
  if(!body||typeof body!=='object'||Array.isArray(body))throw new DownloadError('Send a page change.');
  return Response.json({page:deliverySummary(await saveDelivery(request,env,body))},{headers:deliveryHeaders});
 }catch(error){if(error instanceof DownloadError)return Response.json({error:error.message},{status:error.status,headers:deliveryHeaders});return Response.json({error:'Could not complete this download page request. Please try again.'},{status:503,headers:deliveryHeaders});}
}
