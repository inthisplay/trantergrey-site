import { parseDocument, DomUtils } from 'htmlparser2';
import { isTag, Element, Text, type AnyNode } from 'domhandler';
import type { DraftFile } from './drafts';
import { MicrositeError } from './commands';

function walk(nodes: AnyNode[], run: (node: Element) => void, inHead = false) {
  for (const node of [...nodes]) if (isTag(node)) {
    const hidden = inHead || ['head', 'script', 'style', 'template', 'noscript'].includes(node.name);
    if (!hidden && !['html', 'body', 'meta', 'link', 'title', 'base'].includes(node.name)) run(node);
    if (!hidden) walk(node.children, run);
  }
}
export function elementsForFile(html: string) {
  const document = parseDocument(html); const result: { id: string; tag: string; text: string; html: string }[] = [];
  walk(document.children, node => {
    result.push({ id: `e${result.length + 1}`, tag: node.name, text: DomUtils.textContent(node).replace(/\s+/g, ' ').trim().slice(0, 180), html: DomUtils.getOuterHTML(node).slice(0, 1200) });
  });
  return result;
}
function bytes(file: DraftFile) { return file.encoding === 'base64' ? Uint8Array.from(atob(file.content), c => c.charCodeAt(0)) : new TextEncoder().encode(file.content); }
function encode(value: Uint8Array) { let binary = ''; for (let n = 0; n < value.length; n += 8192) binary += String.fromCharCode(...value.subarray(n, n + 8192)); return btoa(binary); }
const mime: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', woff2: 'font/woff2', json: 'application/json' };

export function compileDraft(files: DraftFile[], path: string, channel: string, previewUrl: string) {
  const file = files.find(f => f.path === path && f.encoding === 'utf8' && f.path.endsWith('.html'));
  if (!file) throw new MicrositeError('Draft HTML page not found.');
  const document = parseDocument(file.content); let number = 0;
  walk(document.children, node => { node.attribs['data-tg-element'] = `e${++number}`; });
  const local = (value: string, base = path) => {
    try { const url = new URL(value, `https://files.invalid/${base}`); return url.origin === 'https://files.invalid' ? files.find(f => f.path === decodeURIComponent(url.pathname.slice(1))) : undefined; } catch { return undefined; }
  };
  const data = (value: string, base = path) => { const f = local(value, base); return f && mime[f.path.split('.').pop()!] ? `data:${mime[f.path.split('.').pop()!]};base64,${encode(bytes(f))}` : value; };
  const css = (value: string, base: string) => value.replace(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/g, (_match, _quote: string, url: string) => `url("${data(url, base)}")`);
  const all = (nodes: AnyNode[]) => { for (const node of [...nodes]) if (isTag(node)) {
    if (node.name === 'base' || node.name === 'meta' && node.attribs['http-equiv']?.toLowerCase() === 'refresh') { DomUtils.removeElement(node); continue; }
    if (node.name === 'link' && node.attribs.rel?.toLowerCase() === 'stylesheet') {
      const f = local(node.attribs.href ?? '');
      if (f?.path.endsWith('.css') && f.encoding === 'utf8') {
        node.name = 'style'; node.attribs = {}; node.children = [new Text(css(f.content, f.path).replace(/<\/style/gi, '<\\/style'))];
      }
    }
    if (node.name === 'script' && node.attribs.src) {
      const f = local(node.attribs.src);
      if (!f || !f.path.endsWith('.js') || f.encoding !== 'utf8') throw new MicrositeError('Draft previews require bundled local JavaScript. External script dependencies are blocked.');
      if (/\bimport\s*(?:[({*]|[A-Za-z_$])|\bexport\s+[^;]+\bfrom\s*['"]/.test(f.content)) throw new MicrositeError('Bundle JavaScript modules before saving a draft preview.');
      delete node.attribs.src; node.children = [new Text(f.content.replace(/<\/script/gi, '<\\/script'))];
    }
    for (const attr of ['src', 'poster']) if (node.attribs[attr] && node.name !== 'script' && node.name !== 'iframe') node.attribs[attr] = data(node.attribs[attr]);
    if (node.attribs.srcset) delete node.attribs.srcset; // Use the declared src in this small static preview.
    if (node.attribs.style) node.attribs.style = css(node.attribs.style, path);
    if (node.name === 'style') for (const child of node.children) if (child.type === 'text') child.data = css(child.data, path);
    if (node.name === 'a' && node.attribs.href) {
      const target = local(node.attribs.href);
      if (target?.path.endsWith('.html')) { const url = new URL(previewUrl); url.searchParams.set('path', target.path); node.attribs.href = url.href; }
    }
    all(node.children);
  } };
  all(document.children);
  const style = new Element('style', {}, [new Text('html[data-tg-edit="true"] [data-tg-element]{cursor:crosshair!important}html[data-tg-edit="true"] [data-tg-element]:hover{outline:2px solid #90dd39!important;outline-offset:3px}html[data-tg-edit="true"] iframe{pointer-events:none!important}')]);
  const config = JSON.stringify({ channel, path }).replace(/</g, '\\u003c');
  const script = new Element('script', {}, [new Text(`(()=>{const cfg=${config};let edit=false;const send=(type,extra={})=>parent.postMessage({type,channel:cfg.channel,path:cfg.path,...extra},'*');addEventListener('message',e=>{if(e.source!==parent||e.data?.channel!==cfg.channel||e.data.type!=='tg-edit-mode')return;edit=e.data.enabled===true;document.documentElement.dataset.tgEdit=String(edit)});addEventListener('click',e=>{if(!edit)return;const target=e.target instanceof Element?e.target.closest('[data-tg-element]'):null;if(!target)return;e.preventDefault();e.stopImmediatePropagation();send('tg-element-selected',{elementId:target.getAttribute('data-tg-element'),tag:target.tagName.toLowerCase(),label:(target.textContent||target.getAttribute('alt')||target.tagName).replace(/\\s+/g,' ').trim().slice(0,180)})},true);send('tg-draft-ready')})();`)]);
  const body = DomUtils.findOne(node => node.name === 'body', document.children, true) ?? document;
  DomUtils.appendChild(body, style); DomUtils.appendChild(body, script);
  // Serializer needs real parent links to keep script/style text raw, rather
  // than HTML-escaping JavaScript operators or CSS data URLs.
  const parents = (nodes: AnyNode[]) => { for (const node of nodes) if ('children' in node) { for (const child of node.children) child.parent = node; parents(node.children); } };
  parents(document.children);
  return DomUtils.getOuterHTML(document);
}
