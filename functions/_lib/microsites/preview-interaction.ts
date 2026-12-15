// Runs only inside the sandboxed private draft document, never published source.
export function previewInteraction(channel:string,path:string){
 const config=JSON.stringify({channel,path}).replace(/</g,'\\u003c');
 return String.raw`(()=>{
 const cfg=${config};let requested=false,localSpace=false,remoteSpace=false,hovered=null,point=null,raf=0,lease=0;
 const send=(type,extra={})=>parent.postMessage({type,channel:cfg.channel,path:cfg.path,...extra},'*');
 const active=()=>requested&&!localSpace&&!remoteSpace;
 const typing=e=>e.composedPath().some(node=>node instanceof Element&&(node.isContentEditable||node.matches('textarea,select,[role="textbox"]')||node.matches('input')&&!['button','checkbox','radio','submit','reset','range','color','file'].includes(node.type)));
 const overlay=document.createElement('div');overlay.setAttribute('aria-hidden','true');overlay.dataset.tgEditorOverlay='';overlay.style.cssText='all:initial;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;overflow:hidden!important;display:none!important;';
 const shadow=overlay.attachShadow({mode:'closed'}),style=document.createElement('style');style.textContent=':host{pointer-events:none}div{position:absolute;box-sizing:border-box;pointer-events:none;background:rgba(144,221,57,.035);box-shadow:0 0 0 200vmax rgba(0,0,0,.09);border-radius:3px}';shadow.append(style);const spot=document.createElement('div');shadow.append(spot);
 function clear(){if(hovered)hovered.removeAttribute('data-tg-editor-hover');hovered=null;overlay.style.setProperty('display','none','important');}
 function draw(){raf=0;if(!active()||!hovered?.isConnected){clear();return}const rect=hovered.getBoundingClientRect();if(!rect.width||!rect.height){clear();return}const root=hovered.closest('dialog[open]')||document.body;if(overlay.parentNode!==root)root.append(overlay);overlay.style.setProperty('display','block','important');spot.style.cssText='left:'+(rect.left-4)+'px;top:'+(rect.top-4)+'px;width:'+(rect.width+8)+'px;height:'+(rect.height+8)+'px';}
 function schedule(){if(!raf)raf=requestAnimationFrame(draw)}
 function mark(target){const next=target instanceof Element?target.closest('[data-tg-element]'):null;if(next!==hovered){clear();hovered=next;if(hovered)hovered.setAttribute('data-tg-editor-hover','true')}schedule()}
 function mode(){drawPins();document.documentElement.dataset.tgEdit=String(active());if(!active())clear();else if(point)mark(document.elementFromPoint(point.x,point.y));}
 function release(){clearTimeout(lease);lease=0;const held=localSpace||remoteSpace;localSpace=false;remoteSpace=false;mode();if(held)send('tg-space-state',{held:false})}
 function renew(){clearTimeout(lease);lease=setTimeout(release,10000)}
 let anchor=null,anchorFrame=0,pins=[];
 const pinLayer=document.createElement('div');pinLayer.dataset.tgEditorOverlay='';
 pinLayer.style.cssText='all:initial;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important';
 const pinRoot=pinLayer.attachShadow({mode:'open'});
 function drawPins(){
  for(const pin of pins){
   const rect=pin.node.getBoundingClientRect(),x=rect.left+rect.width*pin.fx,y=rect.top+rect.height*pin.fy;
   pin.button.hidden=!active()||!rect.width||!rect.height||x<0||x>innerWidth||y<0||y>innerHeight;
   pin.button.style.left=Math.min(innerWidth-26,Math.max(0,x-12))+'px';
   pin.button.style.top=Math.min(innerHeight-26,Math.max(0,y-12))+'px';
  }
 }
 addEventListener('message',e=>{
  const m=e.data;if(e.source!==parent||m?.channel!==cfg.channel||m.type!=='tg-pins'||!Array.isArray(m.items))return;
  pins=[];pinRoot.replaceChildren();pinLayer.remove();
  for(const item of m.items.slice(0,10)){
   if(item.path!==cfg.path||!/^e[0-9]{1,5}$/.test(item.elementId))continue;
   const node=document.querySelector('[data-tg-element="'+item.elementId+'"]');if(!node)continue;
   const button=document.createElement('button');button.type='button';button.textContent=String(item.number);button.setAttribute('aria-label','Edit queued change '+item.number);
   button.style.cssText='position:absolute;pointer-events:auto;width:26px;height:26px;border-radius:50%;padding:0;border:2px solid white;background:#1959bc;color:white;font:600 13px system-ui;cursor:pointer;box-shadow:0 1px 6px #0007';
   button.onclick=()=>{if(!active())return;const r=node.getBoundingClientRect();send('tg-element-selected',{elementId:item.elementId,tag:node.localName,label:node.textContent.trim().slice(0,180),fx:item.fx,fy:item.fy,x:r.left+r.width*item.fx,y:r.top+r.height*item.fy})};
   pinRoot.append(button);pins.push({node,button,fx:item.fx,fy:item.fy});
  }
  if(pins.length){document.body.append(pinLayer);drawPins()}
 });
 function scheduleAnchor(){if((anchor||pins.length)&&!anchorFrame)anchorFrame=requestAnimationFrame(trackAnchor)}
 const anchorObserver=new ResizeObserver(scheduleAnchor);
 addEventListener('scroll',scheduleAnchor,true);addEventListener('resize',scheduleAnchor);
 if(window.PerformanceObserver?.supportedEntryTypes?.includes('layout-shift'))new PerformanceObserver(scheduleAnchor).observe({type:'layout-shift'});
 function trackAnchor(){
  anchorFrame=0;drawPins();
  if(!anchor)return;
  const rect=anchor.node.getBoundingClientRect(),x=rect.left+anchor.x*rect.width,y=rect.top+anchor.y*rect.height;
  const visible=anchor.node.isConnected&&rect.width>0&&rect.height>0&&x>=0&&x<=innerWidth&&y>=0&&y<=innerHeight;
  const key=[Math.round(x),Math.round(y),visible].join(',');
  if(key!==anchor.last){anchor.last=key;send('tg-anchor',{elementId:anchor.node.dataset.tgElement,x,y,visible})}
 }
 addEventListener('message',e=>{
  const m=e.data;if(e.source!==parent||m?.channel!==cfg.channel||m.type!=='tg-track-anchor')return;
  anchor=null;anchorObserver.disconnect();cancelAnimationFrame(anchorFrame);anchorFrame=0;
  if(m.path!==cfg.path||!/^e[0-9]{1,5}$/.test(m.elementId))return;
  const node=document.querySelector('[data-tg-element="'+m.elementId+'"]');if(!node)return;
  if(m.reveal)node.scrollIntoView({block:'center',behavior:'instant'});
  anchor={node,x:Math.max(0,Math.min(1,Number(m.fx)||0)),y:Math.max(0,Math.min(1,Number(m.fy)||0))};anchorObserver.observe(node);trackAnchor();
 });
 addEventListener('message',e=>{if(e.source!==parent||e.data?.channel!==cfg.channel||e.data.type!=='tg-edit-mode')return;requested=e.data.enabled===true;remoteSpace=e.data.spaceHeld===true;if(remoteSpace)renew();if(!requested){localSpace=false;remoteSpace=false;clearTimeout(lease)}mode()});
 addEventListener('keydown',e=>{if((e.code!=='Space'&&e.key!==' ')||!requested||e.altKey||e.ctrlKey||e.metaKey||typing(e))return;e.preventDefault();e.stopImmediatePropagation();if(!localSpace){localSpace=true;mode();send('tg-space-state',{held:true})}renew()},true);
 addEventListener('keyup',e=>{if(e.code!=='Space'&&e.key!==' ')return;if(localSpace||remoteSpace){if(!typing(e))e.preventDefault();release()}},true);
 addEventListener('blur',()=>setTimeout(()=>{if(!document.hasFocus()){release();clear()}},0));
 addEventListener('visibilitychange',()=>{if(document.hidden){release();clear()}});
 addEventListener('pointermove',e=>{point={x:e.clientX,y:e.clientY};if((localSpace||remoteSpace)&&e.relatedTarget instanceof Element&&e.relatedTarget.tagName==='IFRAME')release();if(active())mark(e.target)},true);
 addEventListener('pointerover',e=>{if((localSpace||remoteSpace)&&e.relatedTarget instanceof Element&&e.relatedTarget.tagName==='IFRAME')release()},true);
 addEventListener('pointerout',e=>{if(!e.relatedTarget){point=null;clear()}},true);
 addEventListener('scroll',()=>{if(active()&&hovered)schedule()},true);addEventListener('resize',schedule);
 const targetFor=e=>e.target instanceof Element?e.target.closest('[data-tg-element]'):null;
 function selectTarget(e,target,extra={}){const rect=target.getBoundingClientRect();send('tg-element-selected',{...extra,x:e.clientX,y:e.clientY,fx:(e.clientX-rect.left)/(rect.width||1),fy:(e.clientY-rect.top)/(rect.height||1),elementId:target.getAttribute('data-tg-element'),tag:target.tagName.toLowerCase(),label:(target.textContent||target.getAttribute('alt')||target.tagName).replace(/\s+/g,' ').trim().slice(0,180)})}
 addEventListener('click',e=>{const target=targetFor(e);if(!active()||!target)return;e.preventDefault();e.stopImmediatePropagation();selectTarget(e,target)},true);
 addEventListener('dragover',e=>{if(!active()||!Array.from(e.dataTransfer?.types||[]).includes('Files'))return;e.preventDefault();e.dataTransfer.dropEffect='copy';mark(e.target)},true);
 addEventListener('drop',e=>{if(!active()||!e.dataTransfer)return;e.preventDefault();e.stopImmediatePropagation();const target=targetFor(e);if(!target)return;let files=Array.from(e.dataTransfer.files);if(!files.length)files=Array.from(e.dataTransfer.items||[]).filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter(Boolean);try{selectTarget(e,target,{files})}catch{selectTarget(e,target,{files:[]})}},true);
 send('tg-draft-ready');
})();`;
}
