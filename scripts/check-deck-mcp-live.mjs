// Owner-only production smoke check. Exercises OAuth and read tools; does not modify business records.
// Explicit isolated test mode never calls the production endpoint below.
if (process.argv.includes('--microsite-test')) {
  await import('../experiments/microsite-publishing/check-live.mjs');
  process.exit(0);
}
import assert from 'node:assert/strict';
import { z } from 'zod';
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { readyPublicPreview } from './lib/video-preview-smoke.mjs';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const origin='https://trantergrey-deck-mcp-trial.t-jackson.workers.dev';
const redirectUri='https://chatgpt.com/connector_platform_oauth_redirect';
const accessCode=(await readFile('data/deck-mcp-trial-access.txt','utf8')).trim();
async function request(path,options={}) { return fetch(origin+path,{...options,redirect:'manual',signal:AbortSignal.timeout(30000)}); }
const registration=await request('/register',{method:'POST',body:JSON.stringify({redirect_uris:[redirectUri],token_endpoint_auth_method:'none'})});
assert.equal(registration.status,201,'OAuth registration');
const {client_id}=await registration.json();const verifier=crypto.randomUUID()+crypto.randomUUID();
const challenge=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))).toString('base64url');
const parameters={client_id,redirect_uri:redirectUri,response_type:'code',code_challenge_method:'S256',code_challenge:challenge,resource:origin+'/mcp',scope:['tg:personal',...(process.argv.includes('--notifications')?['notifications:send']:[]),...(process.argv.includes('--microsites')?['microsites:manage']:[]),...(process.argv.includes('--mux-review')?['mux-review:manage']:[])].join(' ')};
const consent=await request('/authorize?'+new URLSearchParams(parameters));assert.equal(consent.status,200,'Consent page');
const cookie=consent.headers.get('set-cookie').split(';')[0];const transaction=(await consent.text()).match(/name="transaction" value="([^"]+)"/)[1];
const approved=await request('/authorize',{method:'POST',headers:{origin,cookie},body:new URLSearchParams({transaction,access_code:accessCode})});assert.equal(approved.status,303,'Consent redirect');
const code=new URL(approved.headers.get('location')).searchParams.get('code');
const token=await request('/token',{method:'POST',body:new URLSearchParams({grant_type:'authorization_code',code,client_id,code_verifier:verifier,redirect_uri:redirectUri,resource:origin+'/mcp'})});assert.equal(token.status,200,'Token exchange');
const initial=await token.json(); assert.ok(initial.refresh_token,'Refresh token issued');
const refreshResponse=await request('/token',{method:'POST',body:new URLSearchParams({grant_type:'refresh_token',refresh_token:initial.refresh_token,client_id,resource:origin+'/mcp'})});
assert.equal(refreshResponse.status,200,'Refresh exchange');
const renewed=await refreshResponse.json();assert.ok(renewed.refresh_token !== initial.refresh_token,'Refresh rotation');
const access_token=renewed.access_token;console.log('Refresh token issued and rotated successfully.');
const client=new Client({name:'tg-owner-readonly-smoke',version:'0.2.0'});
try {
  await client.connect(new StreamableHTTPClientTransport(new URL(origin+'/mcp'),{requestInit:{headers:{Authorization:`Bearer ${access_token}`}}}));
  const {tools}=await client.listTools();assert.equal(tools.length,55);console.log('Discovered 55 authenticated tools.');
  for(const name of ['get_page_draft','save_page_draft']) {const tool=tools.find(t=>t.name===name);assert.equal(tool._meta.ui,undefined);assert.equal(tool._meta['openai/outputTemplate'],undefined);}
  const editorUri=tools.find(t=>t.name==='open_page_draft')._meta.ui.resourceUri;assert.equal(editorUri,'ui://trantergrey/draft-editor.html');
  const launcher=(await client.readResource({uri:editorUri})).contents[0];
  assert.ok(launcher.text.includes(origin+'/assets/draft-editor.mjs'));assert.ok(launcher._meta.ui.csp.resourceDomains.includes(origin));
  const editor=await request('/assets/draft-editor.mjs?open='+crypto.randomUUID());assert.equal(editor.status,200);assert.equal(editor.headers.get('Cache-Control'),'no-store');
  const editorMarkup=await editor.text();assert.ok(editorMarkup.includes('function globalsResult'));assert.ok(editorMarkup.includes('Retry preview'));assert.ok(editorMarkup.includes('Find a Mux video'));assert.ok(editorMarkup.includes('Close preview of '));assert.ok(editorMarkup.includes('draft-controls draft-submit'));assert.ok(editorMarkup.includes('Convert to PDF'));assert.ok(editorMarkup.includes('Choose files…'));assert.ok(editorMarkup.includes('attachment-options'));console.log('Quiet draft tool metadata and freshly loaded editor module: passed.');
  for(const name of ['check_page_slug','get_design_options','publish_page','list_pages','list_page_drafts','save_page_draft']) for(const term of ['Pitch Pages','pitch','proposal']) assert.ok(tools.find(tool=>tool.name===name).description.includes(term),name+' exposes '+term+' terminology');
  const widgetUri=tools.find(tool=>tool.name==='get_deck_card')._meta.ui.resourceUri;
  assert.equal(tools.find(tool=>tool.name==='get_video')._meta.ui.resourceUri,widgetUri);
  assert.equal((await client.readResource({uri:widgetUri})).contents[0].mimeType,'text/html;profile=mcp-app');
  console.log('Deck widget discovery passed.');
  // This SDK version strips unknown capability keys on the client side.
  // Verify the extension on the raw wire, then use an explicit result schema.
  const initialized=await request('/mcp',{method:'POST',headers:{Authorization:`Bearer ${access_token}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'event-discovery-smoke',version:'1'}}})});
  assert.equal(initialized.status,200);assert.deepEqual((await initialized.json()).result.capabilities.events,{});
  const events=await client.request({method:'events/list',params:{}},z.object({events:z.array(z.object({name:z.string()}))}));
  assert.deepEqual(events.events.map(e=>e.name),['mux.asset.ready']);console.log('Authenticated event capability and discovery: passed');
  // Automated checks must leave the owner's chat announcement pending.
  const smokeTool = params => client.callTool({...params, _meta:{'tg/suppressReleaseNotice':true}});
  async function call(name,args={}) { const r=await smokeTool({name,arguments:args});assert.ok(!r.isError,`${name} failed`);console.log(`${name}: passed`);return r.structuredContent; }
  if(!process.argv.includes('--microsites')) {
    const denied=await smokeTool({name:'check_page_slug',arguments:{slug:'readonly-permission-check'}});
    assert.equal(denied.isError,true);const challenge=denied._meta?.['mcp/www_authenticate']?.[0];
    assert.match(challenge,/error="insufficient_scope"/);assert.match(challenge,/error_description="[^"]+"/);assert.match(challenge,/scope="tg:personal microsites:manage"/);
    assert.ok(challenge.includes(origin+'/.well-known/oauth-protected-resource'));
    console.log('Base-only grant correctly requests explicit microsite reauthorization.');
  }
  if(process.argv.includes('--microsites')) {
    await call('list_pages');await call('list_page_drafts');
    const templates=await call('list_pitch_templates');assert.equal(templates.total,4);
    const template=await call('get_pitch_template',{templateId:'timeline'});assert.ok(template.template.prompt.includes('DESIGN RULE LIST'));assert.ok(template.template.formatRules.some(rule=>rule.includes('ABOVE the timeline')));
    const templateUri=tools.find(t=>t.name==='list_pitch_templates')._meta.ui.resourceUri;assert.equal((await client.readResource({uri:templateUri})).contents[0].mimeType,'text/html;profile=mcp-app');
    const references=await smokeTool({name:'get_design_options',arguments:{}});assert.ok(!references.isError);assert.equal(references.content.filter(x=>x.type==='image').length,5);
    const galleryUri=tools.find(t=>t.name==='get_design_options')._meta.ui.resourceUri;assert.equal((await client.readResource({uri:galleryUri})).contents[0].mimeType,'text/html;profile=mcp-app');
    const check=await smokeTool({name:'check_page_slug',arguments:{slug:'readonly-check-'+crypto.randomUUID().slice(0,8)}});assert.ok(!check.isError);assert.match(JSON.parse(check.content[0].text).url,/^https:\/\/trantergrey.com\/p\//);
    const picker=await call('search_microsite_videos',{limit:3});assert.equal(picker.enabled,true);
    const video=picker.videos.find(v=>v.selectable);if(video)await call('get_microsite_video',{assetId:video.assetId});
    console.log('Microsite listing, original gallery, production URL checks and live Mux picker passed without business writes.');
  }
  if(process.argv.includes('--mux-review')) {
    const documented=JSON.parse(await readFile('docs/mux-review-queue-tools.json','utf8')).tools;
    for(const tool of documented) assert.deepEqual(tools.find(candidate=>candidate.name===tool.name)?.inputSchema,tool.inputSchema,tool.name+' schema matches release');
    const queue=await call('get_mux_review_queue'); assert.equal(queue.activationCutoff,null,'New queue remains disabled until Dot explicitly activates future events');
    const due=await call('list_due_mux_reviews',{limit:1});assert.equal(due.items.length,0);assert.equal(due.nextCursor,null);
    console.log('Private review queue: schema parity, explicit consent, disabled cutoff and no due work passed without mutations.');
  }
  if(process.argv.includes('--notifications'))await call('list_notification_recipients');
  const columns=await call('list_deck_columns');
  const cards=await call('search_deck_cards',{limit:1});
  if(cards.data[0]) { await call('get_deck_card',{cardId:cards.data[0].id});await call('get_deck_card_activity',{cardId:cards.data[0].id});await call('get_deck_card_comments',{cardId:cards.data[0].id,limit:2}); }
  const clients=await call('list_clients');
  const firstClient=clients.data.clients.find(c=>c.id);
  if(firstClient) { await call('preview_client_deletion',{clientId:firstClient.id}); await call('get_client_workspace',{clientId:firstClient.id});await call('get_client_related',{clientId:firstClient.id}); }
  const videos=await call('search_videos',{limit:10});
  if(videos.data[0]) {await call('get_video',{assetId:videos.data[0].id});await call('list_video_cards',{assetId:videos.data[0].id});}
  await call('get_video_workspace');
  if(videos.data.some(v=>v.playbackPolicy==='public'&&v.playbackId)) {
    const {video:publicVideo,result:preview}=await readyPublicPreview(videos.data,
      assetId=>smokeTool({name:'load_video_preview',arguments:{assetId}}),console.log);
    await call('get_video_share_link',{assetIdOrSlug:publicVideo.id});
    const url=new URL(preview._meta.preview.url);
    assert.equal(url.origin,'https://player.mux.com');assert.equal(url.search,'');
    assert.ok((await fetch(url,{signal:AbortSignal.timeout(30000)})).ok,'Mux player should respond');
    const stream=await fetch(`https://stream.mux.com/${encodeURIComponent(url.pathname.slice(1))}.m3u8`,{signal:AbortSignal.timeout(30000)});
    assert.ok(stream.ok,'Public video stream should respond');
    assert.match(await stream.text(), /^#EXTM3U/, 'Public video stream should be a playable HLS manifest');
    console.log('Public inline video preview passed.');
  }
  const done=columns.columns.find(c=>/done|complete|delivered/i.test(c.name))||columns.columns[0];
  if(done) await call('report_deck_moves',{columnSourceId:done.id,limit:1});
  console.log('Read-only production smoke passed. No cards, comments, client items or video associations were changed.');
} finally {
  await client.close();
  const revoked=await request('/revoke',{method:'POST',body:new URLSearchParams({token:renewed.refresh_token,client_id})});assert.equal(revoked.status,200);
  const denied=await request('/mcp',{method:'POST',headers:{Authorization:`Bearer ${access_token}`},body:'{}'});assert.equal(denied.status,401,'Revoked access must fail');
  console.log('Smoke connection revoked; access denied as expected.');
}
