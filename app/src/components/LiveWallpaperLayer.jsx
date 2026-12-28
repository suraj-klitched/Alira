import React from 'react';
import { isLeanApp } from '../lib/nativeBridge';

export const LIVE_WALLPAPER_PRESETS = [
  { id: 'aurora-silk', name: 'Aurora Silk' },
  { id: 'midnight-nebula', name: 'Cosmic Nebula' },
  { id: 'velvet-rose', name: 'Velvet Rose' },
  { id: 'ocean-glow', name: 'Ocean Glow' },
  { id: 'golden-embers', name: 'Amber Embers' },
  { id: 'emerald-mist', name: 'Emerald Mist' }
];

export function isVideoWallpaperUrl(url, wallpaperType) {
  if (wallpaperType === 'video') return true;
  return /\.(mp4|webm|mov|m4v)(\?.*)?$/i.test(String(url || ''));
}

export function LiveWallpaperLayer({ wallpaper, wallpaperType, wallpaperPrefs }) {
  if (!wallpaper) return null;
  const wp = wallpaperPrefs || {};
  const dim = Number.isFinite(Number(wp.dim)) ? Number(wp.dim) : 35;
  const speed = Math.min(2, Math.max(0.5, Number(wp.speed) || 1));

  if (isLeanApp() && (String(wallpaper).startsWith('live:') || isVideoWallpaperUrl(wallpaper, wallpaperType))) return null;
  if (String(wallpaper).startsWith('live:')) {
    const presetId = String(wallpaper).slice(5) || 'aurora-silk';
    const durStyle = {
      '--wp-dur-a': `${(18 / speed).toFixed(1)}s`,
      '--wp-dur-b': `${(22 / speed).toFixed(1)}s`,
      '--wp-dur-c': `${(26 / speed).toFixed(1)}s`,
      '--wp-dur-spin': `${(38 / speed).toFixed(1)}s`
    };
    return (
      <div className="v3-wallpaper-layer">
        <div className={`v3-live-wp v3-live-wp--${presetId}`} style={durStyle}>
          <div className="v3-live-orb a" />
          <div className="v3-live-orb b" />
          <div className="v3-live-orb c" />
          <div className="v3-live-sheen" />
        </div>
        <div className="v3-wallpaper-scrim" style={{ opacity: dim / 100 }} />
      </div>
    );
  }

  const posStyle = {
    objectPosition: `${wp.posX ?? 50}% ${wp.posY ?? 50}%`,
    transform: `scale(${wp.zoom ?? 1})`,
    transformOrigin: `${wp.posX ?? 50}% ${wp.posY ?? 50}%`
  };
  const isVid = isVideoWallpaperUrl(wallpaper, wallpaperType);

  return (
    <div className="v3-wallpaper-layer">
      {isVid ? (
        <video
          key={wallpaper}
          src={wallpaper}
          autoPlay
          loop
          muted
          playsInline
          poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
          onLoadedData={(e) => { e.currentTarget.classList.add("is-ready"); }}
          onPlaying={(e) => { e.currentTarget.classList.add("is-ready"); }}
          className="v3-wallpaper-img v3-wallpaper-vid"
          style={posStyle}
        />
      ) : (
        <img
          src={wallpaper}
          alt=""
          decoding="async"
          draggable={false}
          className="v3-wallpaper-img"
          style={posStyle}
        />
      )}
      <div className="v3-wallpaper-scrim" style={{ opacity: dim / 100 }} />
    </div>
  );
}
