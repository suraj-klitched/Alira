import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, Send, Trash2 } from 'lucide-react';
import { triggerHaptic } from '../lib/haptics';

function fmtDur(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const VoiceRecorderBar = React.memo(function VoiceRecorderBar({ onSendBlob, onCancel, onError }) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [paused, setPaused] = useState(false);
  const [sending, setSending] = useState(false);

  const barRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const recRef = useRef(null);
  const chunksRef = useRef([]);
  const audioCtxRef = useRef(null);
  const rafRef = useRef(0);
  const pausedRef = useRef(false);
  const discardRef = useRef(false);
  const elapsedMsRef = useRef(0);
  const startTsRef = useRef(0);
  const dragXRef = useRef(null);

  pausedRef.current = paused;

  useEffect(() => {
    let active = true;
    let timerId = null;

    async function start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const cands = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
        const chosen = MediaRecorder.isTypeSupported ? (cands.find((m) => MediaRecorder.isTypeSupported(m)) || '') : '';
        const mr = chosen ? new MediaRecorder(stream, { mimeType: chosen }) : new MediaRecorder(stream);
        recRef.current = mr;
        chunksRef.current = [];
        elapsedMsRef.current = 0;
        startTsRef.current = Date.now();

        mr.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
        };

        mr.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          if (discardRef.current) return;
          const type = mr.mimeType || chosen || 'audio/webm';
          const blob = new Blob(chunksRef.current, { type });
          if (blob.size > 100) await onSendBlob(blob, type);
          else onCancel();
        };

        mr.start();

        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          const ctx = new AC();
          if (ctx.state === 'suspended') ctx.resume().catch(() => {});
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          src.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const canvas = canvasRef.current;
          const g = canvas ? canvas.getContext('2d') : null;

          if (canvas && g) {
            const w = canvas.width;
            const h = canvas.height;
            const bars = 28;
            const step = Math.max(1, Math.floor(data.length / bars));
            const bw = w / bars;
            const barW = Math.max(2, bw - 2);
            g.fillStyle = '#f59e0b';

            const draw = () => {
              if (!active) return;
              rafRef.current = requestAnimationFrame(draw);
              if (!pausedRef.current) analyser.getByteFrequencyData(data);
              g.clearRect(0, 0, w, h);
              for (let i = 0; i < bars; i++) {
                const v = pausedRef.current ? 0.08 : Math.max(0.12, data[i * step] / 255);
                const bh = Math.max(3, v * (h - 4));
                g.fillRect(i * bw + 1, (h - bh) / 2, barW, bh);
              }
            };
            draw();
          }
        } catch {}

        timerId = setInterval(() => {
          const tot = elapsedMsRef.current + (pausedRef.current ? 0 : (Date.now() - startTsRef.current));
          const sec = Math.floor(tot / 1000);
          setElapsedSec((prev) => (prev === sec ? prev : sec));
        }, 250);
      } catch (err) {
        onError?.(err.message || 'Microphone access denied');
        onCancel();
      }
    }

    start();
    return () => {
      active = false;
      if (timerId) clearInterval(timerId);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      try { audioCtxRef.current?.close(); } catch {}
      if (recRef.current && recRef.current.state !== 'inactive') {
        discardRef.current = true;
        try { recRef.current.stop(); } catch {}
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  function togglePause() {
    const mr = recRef.current;
    if (!mr || mr.state === 'inactive') return;
    try {
      if (!paused && typeof mr.pause === 'function') {
        elapsedMsRef.current += Date.now() - startTsRef.current;
        mr.pause();
        setPaused(true);
      } else if (paused && typeof mr.resume === 'function') {
        startTsRef.current = Date.now();
        mr.resume();
        setPaused(false);
      }
    } catch {}
  }

  function discard() {
    discardRef.current = true;
    if (recRef.current && recRef.current.state !== 'inactive') {
      try { recRef.current.stop(); } catch {}
    }
    onCancel();
  }

  function finishAndSend() {
    if (sending) return;
    setSending(true);
    discardRef.current = false;
    if (recRef.current && recRef.current.state !== 'inactive') {
      try { recRef.current.stop(); } catch { onCancel(); }
    } else {
      onCancel();
    }
  }

  function onTouchStart(e) {
    if (e.target.closest('button')) return;
    dragXRef.current = e.touches[0].clientX;
    if (barRef.current) barRef.current.style.transition = 'none';
  }

  function onTouchMove(e) {
    if (dragXRef.current === null || !barRef.current) return;
    const dx = Math.min(0, Math.max(-130, e.touches[0].clientX - dragXRef.current));
    barRef.current.style.transform = `translate3d(${dx}px, 0, 0)`;
    barRef.current.style.opacity = String(Math.max(0.35, 1 + dx / 140));
  }

  function onTouchEnd(e) {
    if (dragXRef.current === null) return;
    const dx = e.changedTouches[0].clientX - dragXRef.current;
    dragXRef.current = null;
    if (dx < -95) {
      triggerHaptic(20);
      discard();
      return;
    }
    if (barRef.current) {
      barRef.current.style.transition = 'transform 180ms ease, opacity 180ms ease';
      barRef.current.style.transform = '';
      barRef.current.style.opacity = '1';
    }
  }

  return (
    <div
      ref={barRef}
      className="v3-no-select"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '6px 8px',
        borderRadius: 18,
        background: 'var(--bg-input)',
        border: '1px solid rgba(245, 158, 11, 0.45)',
        willChange: 'transform, opacity'
      }}
    >
      <button type="button" className="v3-icon-btn" onClick={discard} aria-label="Discard voice note" style={{ color: 'var(--danger)' }}>
        <Trash2 size={16} />
      </button>

      <span style={{ width: 9, height: 9, borderRadius: '50%', background: paused ? 'var(--text-muted)' : 'var(--danger)', flexShrink: 0 }} />
      <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.84rem', fontWeight: 700, minWidth: 44 }}>
        {fmtDur(elapsedSec)}
      </span>

      <canvas ref={canvasRef} width={150} height={28} style={{ flex: 1, minWidth: 60, height: 28 }} />

      <button type="button" className="v3-icon-btn" onClick={togglePause} aria-label={paused ? 'Resume' : 'Pause'}>
        {paused ? <Play size={15} /> : <Pause size={15} />}
      </button>

      <button type="button" className="v3-icon-btn accent" onClick={finishAndSend} disabled={sending} aria-label="Send voice note">
        <Send size={15} />
      </button>
    </div>
  );
});
