import { MuxVideoPlayer } from './SoloVideoPlayer';

export function CaseStudyVideoPlayer({ id, playbackId, title }: { id: string; playbackId: string; title: string }) {
  return <MuxVideoPlayer assetId={id} playbackId={playbackId} poster={`https://image.mux.com/${playbackId}/thumbnail.jpg?time=1&width=1920`} title={title} />;
}
