'use client';

import { MuxVideoPlayer } from './SoloVideoPlayer';

import { PlaybackIcon } from './PlaybackIcon';

import { useState } from 'react';

type CaseStudyVideoStripProps = {
  id: string;
  playbackId: string;
  thumbnail: string;
  title: string;
};

export function CaseStudyVideoStrip({ id, playbackId, thumbnail, title }: CaseStudyVideoStripProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

  return <div className={`case-study-video-strip${isHovered ? ' is-active' : ''}${isExpanded ? ' is-expanded' : ''}`} onMouseEnter={() => !isExpanded && setIsHovered(true)} onMouseLeave={() => !isExpanded && setIsHovered(false)}>
    {!isExpanded && <button type="button" className="case-study-video-strip-trigger" onClick={() => setIsExpanded(true)} aria-label={`Play ${title}`}>
      <img src={thumbnail} alt="" />
      <span className="case-study-video-strip-wash" />
      <span className="case-study-video-strip-vignette" />
      <span className="case-study-video-strip-play" aria-hidden="true"><PlaybackIcon /></span>
    </button>}
    {isExpanded && <><div className="case-study-mux-player"><MuxVideoPlayer assetId={id} playbackId={playbackId} poster={thumbnail} title={title} autoPlay /></div><button className="case-study-video-strip-close" type="button" onClick={() => { setIsExpanded(false); setIsHovered(false); }} aria-label={`Close ${title}`}>×</button></>}
  </div>;
}
