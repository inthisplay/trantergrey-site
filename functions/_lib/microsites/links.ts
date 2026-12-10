import { parseDocument, DomUtils } from 'htmlparser2';
import { isTag, Element, Text, type AnyNode } from 'domhandler';

// Keep local pages/fragments in the proposal. Destinations outside the content
// origin must leave the iframe (many explicitly forbid being embedded).
export function externalPitchLink(href: string, base: string): boolean {
  try {
    const url = new URL(href, base);
    return ['mailto:', 'tel:'].includes(url.protocol) ||
      ['https:', 'http:'].includes(url.protocol) && url.origin !== new URL(base).origin;
  } catch { return false; }
}

export function preparePitchLinks(html: string, base: string): string {
  const document = parseDocument(html);
  const visit = (nodes: AnyNode[]) => {
    for (const node of nodes) if (isTag(node)) {
      if (node.name === 'a' && externalPitchLink(node.attribs.href ?? '', base)) {
        node.attribs.target = '_blank';
        node.attribs.rel = [...new Set((node.attribs.rel ?? '').split(/\s+/).filter(Boolean).concat('noopener', 'noreferrer'))].join(' ');
      }
      visit(node.children);
    }
  };
  visit(document.children);
  // Also covers links created later by the page. Native anchor activation keeps
  // keyboard, modified clicks and mail handlers working without window.open().
  const source = `(()=>{const external=${externalPitchLink.toString()};document.addEventListener('click',event=>{const a=event.target?.closest?.('a[href]');if(!a||!external(a.getAttribute('href'),location.href))return;a.target='_blank';a.relList.add('noopener','noreferrer');},true);})();`;
  const script = new Element('script', { 'data-tg-pitch-links': '' }, [new Text(source)]);
  script.children[0].parent = script;
  DomUtils.appendChild(DomUtils.findOne(node => node.name === 'body', document.children, true) ?? document, script);
  return DomUtils.getOuterHTML(document);
}
