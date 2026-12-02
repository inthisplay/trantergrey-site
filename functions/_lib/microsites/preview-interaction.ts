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
 function mode(){document.documentElement.dataset.tgEdit=String(active());if(!active())clear();else if(point)mark(document.elementFromPoint(point.x,point.y));}
 function release(){clearTimeout(lease);lease=0;const held=localSpace||remoteSpace;localSpace=false;remoteSpace=false;mode();if(held)send('tg-space-state',{held:false})}
 function renew(){clearTimeout(lease);lease=setTimeout(release,10000)}
 addEventListener('message',e=>{if(e.source!==parent||e.data?.channel!==cfg.channel||e.data.type!=='tg-edit-mode')return;requested=e.data.enabled===true;remoteSpace=e.data.spaceHeld===true;if(remoteSpace)renew();if(!requested){localSpace=false;remoteSpace=false;clearTimeout(lease)}mode()});
 addEventListener('keydown',e=>{if((e.code!=='Space'&&e.key!==' ')||!requested||e.altKey||e.ctrlKey||e.metaKey||typing(e))return;e.preventDefault();e.stopImmediatePropagation();if(!localSpace){localSpace=true;mode();send('tg-space-state',{held:true})}renew()},true);
 addEventListener('keyup',e=>{if(e.code!=='Space'&&e.key!==' ')return;if(localSpace||remoteSpace){if(!typing(e))e.preventDefault();release()}},true);
 addEventListener('blur',()=>setTimeout(()=>{if(!document.hasFocus()){release();clear()}},0));
 addEventListener('visibilitychange',()=>{if(document.hidden){release();clear()}});
 addEventListener('pointermove',e=>{point={x:e.clientX,y:e.clientY};if((localSpace||remoteSpace)&&e.relatedTarget instanceof Element&&e.relatedTarget.tagName==='IFRAME')release();if(active())mark(e.target)},true);
 addEventListener('pointerover',e=>{if((localSpace||remoteSpace)&&e.relatedTarget instanceof Element&&e.relatedTarget.tagName==='IFRAME')release()},true);
 addEventListener('pointerout',e=>{if(!e.relatedTarget){point=null;clear()}},true);
 addEventListener('scroll',()=>{if(active()&&hovered)schedule()},true);addEventListener('resize',schedule);
 addEventListener('click',e=>{if(!active())return;const target=e.target instanceof Element?e.target.closest('[data-tg-element]'):null;if(!target)return;e.preventDefault();e.stopImmediatePropagation();send('tg-element-selected',{elementId:target.getAttribute('data-tg-element'),tag:target.tagName.toLowerCase(),label:(target.textContent||target.getAttribute('alt')||target.tagName).replace(/\s+/g,' ').trim().slice(0,180)})},true);
 send('tg-draft-ready');
})();`;
}
