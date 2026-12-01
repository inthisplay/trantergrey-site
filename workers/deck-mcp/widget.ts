import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

export const deckWidgetUri = 'ui://trantergrey/deck-preview-v1.html';

export function registerDeckWidget(server: McpServer, deckOrigin: string) {
  server.registerResource('Deck preview', deckWidgetUri, {}, async () => ({
    contents: [{
      uri: deckWidgetUri,
      mimeType: 'text/html;profile=mcp-app',
      text: widgetHtml.replace("https://trantergrey.com/app/deck", new URL("/app/deck", deckOrigin).href),
      _meta: {
        ui: { csp: { frameDomains: ['https://player.mux.com'] }, prefersBorder: true },
      },
    }],
  }));
}

const widgetHtml = String.raw`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TranterGrey Deck</title>
<style>
  :root { color-scheme: light dark; font: 15px/1.5 system-ui, sans-serif; }
  body { margin: 0; color: CanvasText; }
  main { padding: 18px; }
  h1 { font-size: 1.3rem; line-height: 1.25; margin: 0 0 10px; overflow-wrap: anywhere; }
  h2 { font-size: .9rem; margin: 16px 0 5px; }
  p { margin: 6px 0; overflow-wrap: anywhere; }
  .notes { white-space: pre-wrap; max-height: 12rem; overflow: auto; }
  .facts, .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .fact, button { border: 1px solid color-mix(in srgb, CanvasText 22%, transparent); border-radius: 8px; padding: 5px 9px; }
  button { font: inherit; color: CanvasText; background: Canvas; cursor: pointer; }
  button:disabled { opacity: .55; cursor: wait; }
  iframe { display: block; border: 0; width: 100%; aspect-ratio: 16 / 9; border-radius: 8px; background: #151515; margin-top: 10px; }
</style>
<main id="view" aria-label="TranterGrey Deck"><p>Loading Deck preview…</p></main>
<script type="module">
  const view = document.querySelector('#view');
  const pending = new Map();
  let nextId = 0;
  let hostOrigin = '*';
  let renderVersion = 0;

  function post(message) {
    parent.postMessage({ jsonrpc: '2.0', ...message }, hostOrigin);
  }

  function call(method, params) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Deck took too long to respond.'));
      }, 20000);
      pending.set(id, message => {
        clearTimeout(timeout);
        if (message.error) reject(new Error('The Deck request failed.'));
        else resolve(message.result);
      });
      post({ id, method, params });
    });
  }

  function add(parent, tag, text, className) {
    const element = document.createElement(tag);
    element.textContent = text ?? '';
    if (className) element.className = className;
    parent.append(element);
    return element;
  }

  function plainNotes(html) {
    // Template contents remain inert. Insert only the resulting plain text.
    const template = document.createElement('template');
    template.innerHTML = html.slice(0, 50000).replace(/<\/(?:p|div|li|h[1-6])>|<br\s*\/?\s*>/gi, '$&\n');
    template.content.querySelectorAll('script,style,template').forEach(element => element.remove());
    return template.content.textContent.trim();
  }

  function assignees(json) {
    try {
      const people = JSON.parse(json);
      return Array.isArray(people) ? people.map(person => typeof person === 'string' ? person : person?.name).filter(Boolean).join(', ') : '';
    } catch { return ''; }
  }

  function render(result) {
    const version = ++renderVersion;
    view.replaceChildren();
    const data = result?.structuredContent?.data;
    if (!data) {
      add(view, 'p', result?.content?.[0]?.text || 'The Deck record is unavailable.');
      return;
    }
    const isCard = Array.isArray(data.videoLinks);
    add(view, 'h1', data.title);
    const facts = add(view, 'div', '', 'facts');
    const names = isCard ? assignees(data.assigneesJson) : '';
    for (const fact of [data.client, data.column?.name, names && 'Assigned to ' + names, data.dueOn && 'Due ' + data.dueOn.slice(0, 10), data.archived && 'Archived']) {
      if (fact) add(facts, 'span', fact, 'fact');
    }
    if (isCard) {
      const open = add(view, 'button', 'Open in Deck');
      open.style.marginTop = '10px';
      open.addEventListener('click', () => {
        const url = 'https://trantergrey.com/app/deck?card=' + encodeURIComponent(data.id);
        call('ui/open-link', { url }).catch(() => { status.textContent = 'Could not open Deck.'; });
      });
      const notes = typeof data.notesHtml === 'string' ? plainNotes(data.notesHtml) : '';
      if (notes) {
        add(view, 'h2', 'Notes');
        add(view, 'p', notes, 'notes').tabIndex = 0;
      }
      if (data.videoLinks.length) add(view, 'h2', 'Linked videos');
    }
    const actions = add(view, 'div', '', 'actions');
    const status = add(view, 'p', '');
    status.setAttribute('role', 'status');
    const player = add(view, 'div', '');
    const videos = isCard ? data.videoLinks : [{ assetId: data.id }];
    for (const [index, video] of videos.entries()) {
      const label = isCard && videos.length > 1 ? 'Load video ' + (index + 1) : 'Load preview';
      const button = add(actions, 'button', label);
      button.addEventListener('click', async () => {
        for (const control of actions.children) control.disabled = true;
        player.replaceChildren();
        status.textContent = 'Loading video…';
        try {
          const reply = await call('tools/call', { name: 'load_video_preview', arguments: { assetId: video.assetId } });
          if (version !== renderVersion) return;
          if (reply?.isError) {
            status.textContent = reply.content?.[0]?.text || 'Video preview unavailable.';
            return;
          }
          const url = new URL(reply?._meta?.preview?.url);
          if (url.origin !== 'https://player.mux.com') throw new Error('Unexpected player origin.');
          const iframe = document.createElement('iframe');
          iframe.title = isCard ? 'Linked Mux video ' + (index + 1) : data.title;
          iframe.referrerPolicy = 'no-referrer';
          iframe.allow = 'encrypted-media; fullscreen; picture-in-picture';
          iframe.allowFullscreen = true;
          iframe.src = url.href;
          player.append(iframe);
          status.textContent = '';
        } catch {
          status.textContent = 'Unable to load the video preview. Try again.';
        } finally {
          for (const control of actions.children) control.disabled = false;
        }
      });
    }
  }

  window.addEventListener('message', event => {
    const message = event.data;
    if (event.source !== parent || message?.jsonrpc !== '2.0') return;
    if (hostOrigin !== '*' && event.origin !== hostOrigin) return;
    if (message.method === 'ui/notifications/tool-result') render(message.params);
    const reply = pending.get(message.id);
    if (reply) {
      pending.delete(message.id);
      if (message.id === 1 && event.origin !== 'null') hostOrigin = event.origin;
      reply(message);
    }
  });

  call('ui/initialize', { appInfo: { name: 'TranterGrey Deck', version: '1.0.0' }, appCapabilities: {}, protocolVersion: '2026-01-26' })
    .then(() => {
      post({ method: 'ui/notifications/initialized' });
      new ResizeObserver(() => post({
        method: 'ui/notifications/size-changed',
        params: { height: Math.ceil(view.getBoundingClientRect().height) },
      })).observe(view);
    })
    .catch(() => { view.textContent = 'The Deck preview could not connect to ChatGPT.'; });
</script>
</html>`;
