// Private preview only. Shadow DOM isolates the review controls from proposal CSS;
// they never enter the published page or normal document flow.
export function imagePreviewCheck() {
  return `(${installImageCheck.toString()})();`;
}
function installImageCheck() {
  const host = document.createElement('div');
  host.setAttribute('data-tg-image-check', '');
  host.style.cssText = 'position:fixed!important;bottom:12px!important;right:12px!important;z-index:2147483647!important';
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = ':host{font:13px/1.5 system-ui;color:#171717}button{font:inherit;border:1px solid #777;border-radius:7px;background:#fff;color:#171717;padding:8px 12px;cursor:pointer}section{background:#fff;color:#171717;border:1px solid #777;border-radius:8px;padding:16px;margin-bottom:8px;width:min(370px,calc(100vw - 56px));max-height:55vh;overflow:auto;box-shadow:0 6px 24px #0003}h2{font-size:16px;margin:0 0 8px}p{margin:8px 0}ul{padding-left:20px}button:focus-visible{outline:3px solid #99434a;outline-offset:3px}';
  const panel = document.createElement('section'); panel.hidden = true;
  panel.setAttribute('aria-label', 'Rendered image quality');
  const button = document.createElement('button'); button.type = 'button'; button.setAttribute('aria-expanded', 'false');
  button.onclick = () => { panel.hidden = !panel.hidden; button.setAttribute('aria-expanded', String(!panel.hidden)); };
  root.append(style, panel, button); document.body.append(host);
  let frame = 0;
  const observed = new WeakSet<Element>();
  const resize = new ResizeObserver(() => schedule());
  function schedule() { if (!frame) frame = requestAnimationFrame(check); }
  function check() {
    frame = 0; const issues: string[] = []; let count = 0, pending = 0;
    for (const image of Array.from(document.images)) {
      if (!observed.has(image)) { observed.add(image); resize.observe(image); }
      const box = image.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(image).visibility === 'hidden') continue;
      count++;
      const label = (image.alt || 'Image').slice(0, 100);
      if (!image.complete) { pending++; continue; }
      if (!image.naturalWidth || !image.naturalHeight) { issues.push(label + ': failed to decode or load.'); continue; }
      if (/^(data:image\/svg\+xml)|\.svg(?:[?#]|$)/i.test(image.currentSrc)) continue;
      const fit = getComputedStyle(image).objectFit;
      const scale = fit === 'cover' ? Math.max(box.width / image.naturalWidth, box.height / image.naturalHeight) : fit === 'contain' || fit === 'scale-down' ? Math.min(box.width / image.naturalWidth, box.height / image.naturalHeight) : Math.max(box.width / image.naturalWidth, box.height / image.naturalHeight);
      const density = scale * Math.max(1, window.devicePixelRatio || 1);
      if (density > 1.05) issues.push(label + ': ' + image.naturalWidth + ' × ' + image.naturalHeight + ' source for ' + Math.round(box.width) + ' × ' + Math.round(box.height) + ' CSS pixels at ' + (window.devicePixelRatio || 1) + '× display density. Use a larger original or smaller placement.');
    }
    button.textContent = 'Image quality: ' + issues.length + (issues.length === 1 ? ' issue' : ' issues') + (pending ? ' · loading' : '');
    panel.replaceChildren();
    const title = document.createElement('h2'); title.textContent = 'Image quality at this size'; panel.append(title);
    const note = document.createElement('p'); note.textContent = count + ' rendered images checked. ' + (pending ? pending + ' still loading. ' : '') + 'Resize and scroll through the complete draft. Review sharpness, crop and source approval before publication.'; panel.append(note);
    const list = document.createElement('ul');
    for (const issue of issues) { const item = document.createElement('li'); item.textContent = issue; list.append(item); }
    panel.append(list);
  }
  document.addEventListener('load', schedule, true); document.addEventListener('error', schedule, true);
  window.addEventListener('resize', schedule);
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'style', 'class'] });
  schedule();
}
