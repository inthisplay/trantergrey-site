import type { AdminEnvironment } from './admin';

export async function deckRevision(env: AdminEnvironment) {
  const state = await env.TG_DATA.prepare("SELECT revision FROM deck_board_state WHERE id='board'").first<{ revision: number }>();
  if (!state) throw new Error('Deck revision is unavailable.');
  return state.revision;
}

export function deckRevisionMatches(request: Request, etag: string) {
  return request.headers.get('If-None-Match')?.split(',').some(value => {
    const tag = value.trim().replace(/^W\//, '');
    return tag === etag || tag === '*';
  });
}
