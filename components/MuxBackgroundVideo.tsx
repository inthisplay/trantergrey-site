'use client';

import { useState } from 'react';
import { MuxVideo } from '@videojs/react/media/mux-video';

export function MuxBackgroundVideo({ id, playbackId, title, posterTime = 1, hideUntilPlaying = false }: { id?: string; playbackId: string; title: string; posterTime?: number; hideUntilPlaying?: boolean }) {
  const [hasPlayed, setHasPlayed] = useState(false);

  return <MuxVideo id={id} className={hideUntilPlaying && !hasPlayed ? 'is-loading' : undefined} onPlaying={() => setHasPlayed(true)} source={{ playbackId }} poster={`https://image.mux.com/${playbackId}/thumbnail.jpg?time=${posterTime}&width=1920`} autoPlay muted loop playsInline preload="auto" crossOrigin="anonymous" aria-label={title} />;
}
