// Opt-in real Chromium QA against the in-memory production MCP/content fixtures.
// TG_PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node scripts/test-deck-mcp.mjs
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
export async function micrositeBrowserQA(t,{client,call,tools,editorFetch,contentFetch,pageCount}) {
 const {chromium}=await import(process.env.TG_PLAYWRIGHT_MODULE);
 const browser=await chromium.launch({channel:'chrome',headless:true});t.after(()=>browser.close());
 const context=await browser.newContext();const errors=[];const calls=[];const messages=[];
 context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
 const templates=await call('list_pitch_templates');assert.equal(templates.structuredContent.total,4);
 const template=await call('get_pitch_template',{templateId:'microsite'});assert.ok(template.structuredContent.template.prompt);
 assert.equal((await call('check_page_slug',{slug:'browser-workflow'})).isError,undefined);
 let source='<h1>Original headline</h1><p>Original copy</p>';
 let saved=await call('save_page_draft',{title:'Browser workflow',slug:'browser-workflow',files:[{path:'index.html',content:source},{path:'asset.css',content:'body { color: black; }'}],requestId:crypto.randomUUID()});
 let draft=saved.structuredContent.draft;assert.equal(pageCount(),0);
 const opened=await call('open_page_draft',{draftId:draft.id});
 const markup=(await client.readResource({uri:tools.find(x=>x.name==='open_page_draft')._meta.ui.resourceUri})).contents[0].text;
 const launches=new Set();
 let failNextEditorLoad=true;
 await context.route('https://mcp.test/assets/draft-editor.mjs*',async route=>{
  const url=route.request().url();assert.ok(new URL(url).searchParams.get('open'));assert.ok(!launches.has(url));launches.add(url);
  if(failNextEditorLoad){failNextEditorLoad=false;await route.fulfill({status:503,body:'Temporarily unavailable'});return}
  const response=await editorFetch(url);await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
 });
 async function host({mode='rpc',result=saved,brokenPreview=false,stallInit=false,retryModule=false}={}) {
  const page=await context.newPage();await page.clock.install();let failPreview=brokenPreview;
  await page.exposeFunction('__call',async(name,args)=>{calls.push(name);return call(name,args)});
  await page.exposeFunction('__followup',async prompt=>{messages.push(prompt);return {}});
  await page.route('https://player.mux.com/playBrowser',route=>route.fulfill({contentType:'text/html',body:'Fixture player'}));
  await page.route('https://content.test/**',async route=>{
   if(failPreview){await route.fulfill({status:503,body:'Preview temporarily unavailable'});return}
   const response=await contentFetch(new Request(route.request().url()));await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
  });
  await page.route('https://widgets.web-sandbox.oaiusercontent.com/**',async route=>{
   const globals=mode==='globals'?`<script>window.openai={toolOutput:${JSON.stringify(result.structuredContent)},toolResponseMetadata:${JSON.stringify(result._meta)},toolInput:{draftId:${JSON.stringify(draft.id)}},callTool:(name,args)=>window.__call(name,args),sendFollowUpMessage:({prompt})=>window.__followup(prompt)};</script>`:'';
   await route.fulfill({contentType:'text/html',body:globals+markup});
  });
  await page.route('https://chatgpt.com/**',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><script>
  const result=${JSON.stringify(result)},mode=${JSON.stringify(mode)};
  addEventListener('message',async event=>{const m=event.data;const reply=result=>event.source.postMessage({jsonrpc:'2.0',id:m.id,result},'*');
   if(m.method==='ui/initialize'){if(!${stallInit})reply({hostContext:{displayMode:'inline'}});}
   if(m.method==='ui/notifications/initialized'&&mode==='rpc'){event.source.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-input',params:{arguments:{draftId:${JSON.stringify(draft.id)}}}},'*');event.source.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:result},'*');}
   if(m.method==='tools/call'&&!window.stallReads)reply(await window.__call(m.params.name,m.params.arguments));
   if(m.method==='ui/message')reply(await window.__followup(m.params.content[0].text));
  });</script><iframe title="Microsite editor" src="https://widgets.web-sandbox.oaiusercontent.com/editor" style="position:fixed;inset:0;width:100%;height:100%;border:0"></iframe>`}));
  await page.goto('https://chatgpt.com/');const ui=page.frameLocator('iframe[title="Microsite editor"]');
  if(retryModule)await ui.getByRole('button',{name:'Retry loading editor'}).click();
  await ui.locator('#view').waitFor({state:'attached'});
  return {page,ui,repair:()=>{failPreview=false},widget:()=>page.frames().find(f=>f.url()==='https://widgets.web-sandbox.oaiusercontent.com/editor')};
 }
 const h=await host({result:opened,retryModule:true});await h.ui.getByRole('heading',{name:'Browser workflow',exact:true}).waitFor();
 async function checkControlPositions(){
  const preview=await h.ui.locator('iframe.preview').boundingBox();
  const toolbar=await h.ui.locator('.draft-heading .draft-controls').boundingBox();
  const submit=await h.ui.locator('#submit-changes').boundingBox();
  assert.ok(toolbar.y+toolbar.height<=preview.y);
  assert.ok(submit.y>=preview.y+preview.height);
  assert.ok(Math.abs(submit.x+submit.width-preview.x-preview.width)<2);
 }
 const editorFrame=await h.ui.locator('iframe.preview').getAttribute('src');
 for(let round=1;round<=3;round++) {
  const preview=h.ui.frameLocator('iframe.preview');await h.ui.locator('iframe.preview').scrollIntoViewIfNeeded();await preview.locator('html[data-tg-edit=true]').waitFor();await preview.getByRole('heading').click();if(round===1){
   assert.ok(await h.ui.locator('#change').isVisible());
   const previewBox=await h.ui.locator('iframe.preview').boundingBox();
   const bubble=await h.ui.locator('#edit-panel').boundingBox();
   assert.ok(bubble.x>=previewBox.x&&bubble.x+bubble.width<=previewBox.x+previewBox.width);
   await checkControlPositions();
   await h.ui.getByRole('button',{name:'Dismiss'}).click();assert.ok(await h.ui.locator('#edit-panel').isHidden());
   await h.ui.getByRole('button',{name:'Close preview'}).click();assert.ok(await h.ui.locator('iframe.preview').isHidden());
   await h.ui.getByRole('button',{name:'Reopen preview'}).click();
   await h.page.setViewportSize({width:390,height:844});
   await checkControlPositions();
   await preview.locator('body').evaluate(body=>{body.style.minHeight='2400px';body.style.paddingTop='100px'});
   await preview.getByRole('heading').click();
   await h.ui.locator('#edit-panel').waitFor();
   const top=await h.ui.locator('#edit-panel').evaluate(node=>node.offsetTop);
   await preview.locator('body').evaluate(body=>body.ownerDocument.defaultView.scrollBy(0,45));
   await h.page.clock.runFor(100);
   await h.widget().waitForFunction(y=>document.querySelector('#edit-panel').offsetTop<y-30,top,{polling:50,timeout:3000});
   const after=await h.ui.locator('#edit-panel').evaluate(node=>node.offsetTop);
   const scroll=await preview.locator('html').evaluate(el=>el.ownerDocument.defaultView.scrollY);
   assert.ok(after<top-30,'bubble follows the selected element '+JSON.stringify({top,after,scroll}));
   await preview.locator('body').evaluate(body=>{body.tabIndex=-1;body.focus({preventScroll:true})});
   await h.page.keyboard.down('Space');await h.ui.getByRole('button',{name:'Edit mode: paused (Space)',exact:true}).waitFor();
   assert.ok(await h.ui.locator('#edit-panel').isHidden());await h.page.keyboard.up('Space');
   await h.ui.getByRole('button',{name:'Edit mode: on',exact:true}).waitFor();
   await preview.getByRole('heading').click();
  }
  if(round===3){
   async function drop(names){
    await preview.getByRole('heading').evaluate((target,names)=>{
     const dt=new DataTransfer();for(const name of names)dt.items.add(new File(['Fixture text'],name));
     const rect=target.getBoundingClientRect();target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt,clientX:rect.left+4,clientY:rect.top+4}));
    },names);
   }
   await h.ui.getByRole('button',{name:'Dismiss'}).click();
   const paths=['location','monitor'].map(name=>resolve('public/assets/case-studies/taylor-bmw/bts-'+name+'.jpeg'));
   const session=await context.newCDPSession(h.page);
   await preview.getByRole('heading').scrollIntoViewIfNeeded();
   const box=await preview.getByRole('heading').boundingBox();
   const drag={x:box.x+8,y:box.y+8,data:{items:[],files:paths,dragOperationsMask:1}};
   for(const type of ['dragEnter','dragOver','drop'])await session.send('Input.dispatchDragEvent',{type,...drag});
   await session.detach();
   await h.ui.getByLabel('How should this gallery appear?').waitFor({timeout:5000});
   for(const colorScheme of ['dark','light']){
    await h.page.emulateMedia({colorScheme});
    const highlight=await h.ui.locator('.attachment-options').evaluate(box=>{
     const control=box.querySelector('select').getBoundingClientRect(),bounds=box.getBoundingClientRect();
     return {background:getComputedStyle(box).backgroundColor,border:getComputedStyle(box).borderInlineStartWidth,fits:control.right<=bounds.right&&control.left>=bounds.left};
    });
    assert.equal(highlight.background,colorScheme==='dark'?'rgb(32, 47, 69)':'rgb(237, 244, 255)');
    assert.equal(highlight.border,'4px');assert.ok(highlight.fits);
   }
   assert.ok(await h.ui.getByText('bts-location.jpeg, bts-monitor.jpeg',{exact:true}).isVisible());
   await h.ui.getByRole('button',{name:'Remove attachments'}).click();
   await drop(['photo.heic']);await h.ui.getByText(/photo.heic is unsupported/).waitFor();
   const chooserEvent=h.page.waitForEvent('filechooser');
   await h.ui.getByRole('button',{name:'Choose files…'}).click();
   await (await chooserEvent).setFiles(paths);
   await h.ui.getByLabel('How should this gallery appear?').waitFor();
   assert.ok(await h.ui.getByText('bts-location.jpeg, bts-monitor.jpeg',{exact:true}).isVisible());
   await h.ui.getByRole('button',{name:'Remove attachments'}).click();
   for(const [names,option] of [[['a.jpg'],'Photo popup with thumbnail'],[['a.jpg','b.png'],'Full width images in carousel']]){
    await drop(names);await h.ui.getByRole('option',{name:option}).waitFor({state:'attached'});
    await h.ui.getByRole('button',{name:/Remove attachment/}).click();
   }
   await drop(['brief.txt']);const choice=h.ui.getByLabel('How should this document be used?');
   assert.deepEqual(await choice.locator('option').allTextContents(),['Choose an option','Update this section from document','Add download button pointing to this document','Preview and print','Convert to PDF']);
   await choice.selectOption('Add download button pointing to this document');
  }else if(round===2){
   const lookup=h.ui.getByLabel('Find a Mux video');
   await h.ui.locator('#change').fill('demux');assert.ok(await lookup.isHidden());
   await h.ui.locator('#change').fill('Put a MUX video here.');await lookup.fill('Browser clip');
   await h.ui.getByRole('button',{name:'Search library'}).click();
   const watch=h.ui.getByRole('button',{name:'Preview Browser clip',exact:true});
   const player=h.ui.locator('.mux-matches iframe');
   await watch.click();await player.waitFor();
   assert.equal(await player.getAttribute('src'),'https://player.mux.com/playBrowser');
   assert.equal(await h.ui.locator('#change').inputValue(),'Put a MUX video here.');
   await h.ui.getByRole('button',{name:'Close preview of Browser clip'}).click();
   assert.equal(await player.count(),0);
   await watch.click();await player.waitFor();
   await h.ui.getByRole('button',{name:'Choose Browser clip',exact:true}).click();
   await h.ui.getByText('Video added to this change.').waitFor();
   assert.match(await h.ui.locator('#change').inputValue(),/browserClip.*player.mux.com\/playBrowser/);
  }else await h.ui.locator('#change').fill('Use headline '+round);
  await h.ui.locator('#add-change').click();
  if(round===1){
   await h.ui.getByRole('button',{name:'Hide prompts',exact:true}).click();
   assert.ok(await h.ui.locator('#submit-changes').isEnabled());
   await h.ui.getByRole('button',{name:'Show prompts',exact:true}).click();
   await preview.getByRole('button',{name:'Edit queued change 1'}).click();
   await h.ui.locator('#change').waitFor();assert.equal(await h.ui.locator('#change').inputValue(),'Use headline 1');
   await h.ui.getByRole('button',{name:'Save change',exact:true}).click();
  }
  // Duplicate host delivery must not erase the unsent queue.
  if(round===1){await h.page.evaluate(result=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:result},'*'),opened);assert.equal(await h.ui.locator('.queue-item').count(),1)}
  await h.ui.locator('#submit-changes').click();await h.ui.getByText(/Waiting for the revised draft/).waitFor();
  if(round===2)assert.match(messages.at(-1),/player.mux.com\/playBrowser/);
  assert.match(messages.at(-1),/do not call open_page_draft/);
  const latest=(await call('get_page_draft',{draftId:draft.id,sourcePath:'index.html'})).structuredContent.draft;
  assert.equal(latest.revision,draft.revision);source='<h1>Headline '+round+'</h1><p>Original copy</p>';
  let attachmentRequestId;
  if(round===3){
   const receipt=JSON.parse(messages.at(-1).split('Change list: ').at(-1));
   attachmentRequestId=receipt.changeRequestId;
   const path=receipt.changes[0].attachments[0].path;
   assert.equal(receipt.changes[0].attachments[0].content,undefined);
   assert.equal(receipt.privateFiles,undefined);
   assert.ok(!messages.at(-1).includes(Buffer.from('Fixture text').toString('base64')));
   assert.ok((await call('get_page_draft',{draftId:draft.id,attachmentRequestId:crypto.randomUUID(),attachmentPath:path})).isError);
   const read=await call('get_page_draft',{draftId:draft.id,attachmentRequestId,attachmentPath:path});
   assert.equal(Buffer.from(read.structuredContent.attachment.content,'base64').toString(),'Fixture text');
   source+='<a download href="'+path+'?download=1">Download fixture</a>';
  }
  saved=await call('save_page_draft',{...(attachmentRequestId?{attachmentRequestId}:{}),draftId:draft.id,expectedRevision:draft.revision,title:draft.title,slug:draft.slug,edits:[{path:'index.html',content:source}],requestId:crypto.randomUUID()});assert.ok(!saved.isError);draft=saved.structuredContent.draft;
  await h.page.clock.fastForward(10100);await preview.getByRole('heading',{name:'Headline '+round,exact:true}).waitFor();assert.equal(draft.fileManifest.length,round===3?3:2,'partial edits preserve the stylesheet');assert.equal(context.pages().length,1,'edits keep the original browser tab');assert.equal(await h.ui.locator('iframe.preview').count(),1);
 }
 assert.notEqual(await h.ui.locator('iframe.preview').getAttribute('src'),editorFrame);
 assert.equal(calls.filter(x=>x==='request_page_changes').length,3);assert.ok(!calls.includes('open_page_draft'),'widget refreshes only through quiet reads');
 assert.equal(pageCount(),0,'editing never publishes');
 const publish=await call('publish_page_draft',{draftId:draft.id,expectedRevision:draft.revision,approved:true,imageReview:draft.imageReview.reviewId,requestId:crypto.randomUUID()});assert.ok(!publish.isError,JSON.stringify(publish));assert.equal(pageCount(),1);
 const pageData=JSON.parse(publish.content[0].text);const published=await contentFetch(new Request('https://content.test/s/browser-workflow/index.html'));assert.equal(published.status,200);assert.match(await published.text(),/Headline 3/);
 const downloadUrl='https://content.test/s/browser-workflow/'+draft.fileManifest.find(file=>file.path.endsWith('.txt')).path+'?download=1';
 const download=await contentFetch(new Request(downloadUrl));assert.match(download.headers.get('content-disposition'),/^attachment/);assert.equal(await download.text(),'Fixture text');
 assert.ok(!(await call('unpublish_page',{id:pageData.id,expectedRevision:pageData.revision,approved:true,requestId:crypto.randomUUID()})).isError);
 assert.equal((await contentFetch(new Request(downloadUrl))).status,404);
 // A host that never answers Refresh must release the button and allow retry.
 await h.page.evaluate(()=>{window.stallReads=true});await h.ui.getByRole('button',{name:'Refresh draft',exact:true}).click();await h.page.clock.fastForward(26000);await h.ui.locator('#status').filter({hasText:/respond|timed out/}).waitFor();assert.equal(await h.ui.getByRole('button',{name:'Refresh draft',exact:true}).isEnabled(),true);
 await h.page.evaluate(()=>{window.stallReads=false});await h.ui.getByRole('button',{name:'Refresh draft',exact:true}).click();await h.ui.frameLocator('iframe.preview').getByRole('heading',{name:'Headline 3',exact:true}).waitFor();
 await h.page.close();
 // Standard OpenAI globals must render without waiting for a JSON-RPC handshake.
 const globals=await host({mode:'globals',stallInit:true});await globals.ui.getByRole('heading',{name:'Browser workflow',exact:true}).waitFor();await globals.page.clock.fastForward(26000);assert.equal(await globals.ui.getByText('Opening microsite tools…').count(),0);assert.equal(await globals.ui.getByRole('heading',{name:'Browser workflow',exact:true}).count(),1);// A stalled OpenAI follow-up must unlock the same durable receipt for retry.
 await globals.widget().evaluate(()=>{window.openai.sendFollowUpMessage=()=>new Promise(()=>{})});await globals.ui.frameLocator('iframe.preview').getByRole('heading').click();await globals.ui.locator('#change').fill('A retryable change');await globals.ui.locator('#add-change').click();await globals.ui.locator('#submit-changes').click();await globals.page.clock.fastForward(26000);await globals.ui.locator('#status').filter({hasText:'did not confirm'}).waitFor();assert.equal(await globals.ui.locator('#submit-changes').isEnabled(),true);assert.equal(await globals.ui.locator('#change-queue .queue-item').count(),1);
 await globals.widget().evaluate(()=>{window.openai.sendFollowUpMessage=({prompt})=>window.__followup(prompt)});await globals.ui.locator('#submit-changes').click();await globals.ui.getByText(/Waiting for the revised draft/).waitFor();
 await globals.page.close();
 // Successful handshake with no result must also reach a recoverable error.
 const missing=await host({mode:'missing'});await missing.page.clock.fastForward(16000);await missing.ui.getByRole('button',{name:'Retry loading',exact:true}).waitFor();
 await missing.widget().evaluate(id=>{window.openai={toolInput:{draftId:id}}},draft.id);await missing.ui.getByRole('button',{name:'Retry loading',exact:true}).click();await missing.ui.getByRole('heading',{name:'Browser workflow',exact:true}).waitFor();assert.equal(context.pages().length,1);await missing.page.close();
 // A globals event arriving after the watchdog recovers in the same tab.
 const delayed=await host({mode:'missing'});await delayed.page.clock.fastForward(16000);await delayed.ui.getByRole('button',{name:'Retry loading',exact:true}).waitFor();
 await delayed.widget().evaluate(result=>dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{toolOutput:result.structuredContent,toolResponseMetadata:result._meta}}})),saved);await delayed.ui.getByRole('heading',{name:'Browser workflow',exact:true}).waitFor();await delayed.page.close();
 const handshake=await host({mode:'missing',stallInit:true});await handshake.page.clock.fastForward(26000);await handshake.ui.getByRole('button',{name:'Retry loading',exact:true}).waitFor();await handshake.widget().evaluate(id=>{window.openai={toolInput:{draftId:id}}},draft.id);await handshake.ui.getByRole('button',{name:'Retry loading',exact:true}).click();await handshake.ui.frameLocator('iframe.preview').getByRole('heading',{name:'Headline 3',exact:true}).waitFor();await handshake.page.close();
 const toolError=await host({result:{isError:true,content:[{type:'text',text:'Temporary failure'}]}});await toolError.ui.getByRole('button',{name:'Retry loading',exact:true}).waitFor();await toolError.widget().evaluate(id=>{window.openai={toolInput:{draftId:id}}},draft.id);await toolError.ui.getByRole('button',{name:'Retry loading',exact:true}).click();await toolError.ui.frameLocator('iframe.preview').getByRole('heading',{name:'Headline 3',exact:true}).waitFor();await toolError.page.close();
 const broken=await host({brokenPreview:true});await broken.ui.getByRole('heading',{name:'Browser workflow',exact:true}).waitFor();await broken.page.clock.fastForward(16000);await broken.ui.getByRole('button',{name:'Retry preview',exact:true}).waitFor();broken.repair();await broken.ui.getByRole('button',{name:'Retry preview',exact:true}).click();await broken.ui.frameLocator('iframe.preview').getByRole('heading',{name:'Headline 3',exact:true}).waitFor();await broken.page.close();
 assert.deepEqual(errors,[],'all tested hosts render without JavaScript errors');
}
