import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

const SPEEDS = [1, 1.5, 2];

function fmtAudioTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function buildBars(seedStr, count = 26) {
  let h = 2166136261;
  const s = String(seedStr || 'voice');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const bars = [];
  for (let i = 0; i < count; i++) {
    h ^= (h << 13);
    h ^= (h >>> 17);
    h ^= (h << 5);
    const pct = 24 + (Math.abs(h) % 72);
    bars.push(pct);
  }
  return bars;
}

export const VoiceNotePlayer = React.memo(function VoiceNotePlayer({ src, isMe = false }) {
  const audioRef = useRef(null);
  const waveRef = useRef(null);
  const draggingRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(0);

  const bars = useMemo(() => buildBars(src, 26), [src]);
  const speed = SPEEDS[speedIdx] || 1;
  const progress = duration > 0 ? Math.min(1, Math.max(0, current / duration)) : 0;

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return undefined;
    const onMeta = () => {
      if (Number.isFinite(a.duration) && a.duration > 0) setDuration(a.duration);
    };
    const onTime = () => {
      if (!draggingRef.current) setCurrent(a.currentTime || 0);
      if (Number.isFinite(a.duration) && a.duration > 0) setDuration(a.duration);
    };
    const onPlay = () => {
      if (window.__samvaadActiveAudio && window.__samvaadActiveAudio !== a) {
        try { window.__samvaadActiveAudio.pause(); } catch {}
      }
      window.__samvaadActiveAudio = a;
      setPlaying(true);
    };
    const onPause = () => setPlaying(false);
    const onEnded = () => { setPlaying(false); setCurrent(0); };

    a.addEventListener('loadedmetadata', onMeta);
    a.addEventListener('durationchange', onMeta);
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('play', onPlay);
    a.addEventListener('pause', onPause);
    a.addEventListener('ended', onEnded);
    return () => {
      a.removeEventListener('loadedmetadata', onMeta);
      a.removeEventListener('durationchange', onMeta);
      a.removeEventListener('timeupdate', onTime);
      a.removeEventListener('play', onPlay);
      a.removeEventListener('pause', onPause);
      a.removeEventListener('ended', onEnded);
      if (window.__samvaadActiveAudio === a) window.__samvaadActiveAudio = null;
    };
  }, [src]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed]);

  function togglePlay(e) {
    e.stopPropagation();
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) a.play().catch(() => {});
    else a.pause();
  }

  function cycleSpeed(e) {
    e.stopPropagation();
    setSpeedIdx((i) => (i + 1) % SPEEDS.length);
  }

  function seekAtClientX(clientX) {
    const el = waveRef.current;
    const a = audioRef.current;
    if (!el || !a || !Number.isFinite(a.duration) || a.duration <= 0) return;
    const r = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - r.left) / Math.max(1, r.width)));
    const nextT = ratio * a.duration;
    a.currentTime = nextT;
    setCurrent(nextT);
  }

  return (
    <div
      className={`v3-vn-player ${isMe ? 'me' : 'other'}`}
      onClick={(e) => e.stopPropagation()}
    >
      <audio ref={audioRef} src={src} controlsList="nodownload" preload="metadata" />
      <button type="button" className="v3-vn-play" onClick={togglePlay} aria-label={playing ? 'Pause voice note' : 'Play voice note'}>
        {playing ? <Pause size={14} /> : <Play size={14} style={{ marginLeft: 1 }} />}
      </button>

      <div className="v3-vn-mid">
        <div
          ref={waveRef}
          className="v3-vn-wave"
          onPointerDown={(e) => {
            e.stopPropagation();
            draggingRef.current = true;
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
            seekAtClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            seekAtClientX(e.clientX);
          }}
          onPointerUp={(e) => {
            if (!draggingRef.current) return;
            draggingRef.current = false;
            try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
          }}
          onPointerCancel={() => { draggingRef.current = false; }}
        >
          {bars.map((pct, idx) => {
            const active = (idx / bars.length) <= progress;
            return (
              <span
                key={idx}
                className={`v3-vn-bar ${active ? 'active' : ''}`}
                style={{ height: `${pct}%` }}
              />
            );
          })}
        </div>
        <div className="v3-vn-meta">
          <span>{playing || current > 0 ? fmtAudioTime(current) : (duration > 0 ? fmtAudioTime(duration) : '0:00')}</span>
          {duration > 0 && (playing || current > 0) && <span> / {fmtAudioTime(duration)}</span>}
        </div>
      </div>

      <button type="button" className="v3-vn-speed" onClick={cycleSpeed} title="Playback speed">
        {speed}x
      </button>
    </div>
  );
});
