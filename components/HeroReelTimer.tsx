'use client';

import { useEffect, useRef, useState } from 'react';

const formatTime = (seconds: number) => {
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(wholeSeconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(wholeSeconds % 60).padStart(2, '0')}`;
};

export function HeroReelTimer() {
  const [elapsed, setElapsed] = useState(0);
  const [isAudible, setIsAudible] = useState(false);
  const playerRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const player = document.getElementById('hero-reel');
    if (!(player instanceof HTMLVideoElement)) return;
    playerRef.current = player;
    const updateTime = () => setElapsed(player.currentTime);
    const updateAudio = () => {
      const audible = !player.muted && player.volume > 0;
      setIsAudible(audible);
      document.querySelector('.hero')?.classList.toggle('is-reel-playing', audible);
    };
    player.addEventListener('timeupdate', updateTime);
    player.addEventListener('volumechange', updateAudio);
    updateTime();
    return () => {
      player.removeEventListener('timeupdate', updateTime);
      player.removeEventListener('volumechange', updateAudio);
      playerRef.current = null;
    };
  }, []);

  const toggleAudio = async () => {
    const player = playerRef.current;
    const hero = document.querySelector<HTMLElement>('.hero');
    if (!player || !hero) return;

    if (isAudible) {
      hero.classList.remove('is-reel-playing');
      setIsAudible(false);
      player.muted = true;
      return;
    }

    // Update the site immediately while playback starts.
    hero.classList.add('is-reel-playing');
    setIsAudible(true);
    try {
      player.muted = false;
      player.volume = 1;
      await player.play();
    } catch {
      player.muted = true;
      hero.classList.remove('is-reel-playing');
      setIsAudible(false);
    }
  };

  return <p className="video-label">TG Demo Reel / <time>{formatTime(elapsed)}</time><button className={`hero-audio-toggle${isAudible ? ' is-audible' : ''}`} type="button" onClick={() => void toggleAudio()} aria-pressed={isAudible} aria-label={isAudible ? 'Mute TG Demo Reel' : 'Unmute TG Demo Reel'}><span className="hero-audio-bars" aria-hidden="true"><i /><i /><i /></span><svg className="hero-audio-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none"><path d="M4 10v4h4l5 4V6L8 10H4Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />{isAudible ? <><path d="M16 9.5a4 4 0 0 1 0 5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /><path d="M18.8 6.7a8 8 0 0 1 0 10.6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></> : <path d="m16 9 5 6m0-6-5 6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />}</svg></button></p>;
}
