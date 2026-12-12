'use client';

import { UiIcon } from '@/components/UiIcon';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MuxVideoPlayer } from '@/components/SoloVideoPlayer';
import type { Video } from '@/lib/videos';

export type ModalVideo = Pick<Video, 'id' | 'title' | 'client' | 'thumbnail' | 'muxPlaybackId'>;

export function VideoModal({ video, onClose, children }: { video: ModalVideo | null; onClose: () => void; children?: ReactNode }) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [toolbarHeight, setToolbarHeight] = useState(44);
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const [aspectRatio, setAspectRatio] = useState(16 / 9);
  const registerVideo = useCallback((_assetId: string, element: HTMLVideoElement | null) => setVideoElement(element), []);
  const marketing = !children;

  useEffect(() => {
    if (!videoElement) return;
    const update = () => setAspectRatio(videoElement.videoWidth > 0 && videoElement.videoHeight > 0 ? videoElement.videoWidth / videoElement.videoHeight : 16 / 9);
    update();
    videoElement.addEventListener('loadedmetadata', update);
    videoElement.addEventListener('resize', update);
    return () => {
      videoElement.removeEventListener('loadedmetadata', update);
      videoElement.removeEventListener('resize', update);
    };
  }, [videoElement]);

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!marketing || !video || !toolbar) return;
    const update = () => setToolbarHeight(toolbar.getBoundingClientRect().height);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, [marketing, video]);

  useEffect(() => {
    if (!video) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', onKeyDown); };
  }, [video, onClose]);

  if (!video?.muxPlaybackId || typeof document === 'undefined') return null;
  return createPortal(
    <div className={`video-modal${marketing ? ' marketing-video-modal' : ''}`} role="dialog" aria-modal="true" aria-label={video.title} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal-shell" style={marketing ? { '--modal-video-ratio': aspectRatio, '--modal-toolbar-height': `${toolbarHeight}px` } as CSSProperties : undefined}>
        <div className="modal-bar" ref={toolbarRef}><p>{[video.client, video.title].filter(Boolean).join(' — ')}</p><button autoFocus onClick={onClose}>Close <UiIcon name="close" /></button></div>
        {children ? <div className="modal-body">{children}</div> : <div className="modal-player"><MuxVideoPlayer key={video.muxPlaybackId} assetId={video.id} playbackId={video.muxPlaybackId} poster={video.thumbnail} title={video.title} onVideoElement={registerVideo} /></div>}
      </div>
    </div>,
    document.body,
  );
}
