import React, { useEffect, useRef } from 'react';

const FADE_MS = 3200;

export function NeonTraceCanvas({ roomId, active, subscribeEvent, emitSocket }) {
  const canvasRef = useRef(null);
  const strokesRef = useRef(new Map());
  const localRef = useRef(null);
  const lastEmitRef = useRef(0);
  const rafRef = useRef(0);

  const ensureLoop = () => {
    if (rafRef.current) return;
    const tick = () => {
      const cv = canvasRef.current;
      if (!cv) {
        rafRef.current = 0;
        return;
      }
      const ctx = cv.getContext('2d');
      if (!ctx) {
        rafRef.current = 0;
        return;
      }
      const now = Date.now();
      const map = strokesRef.current;
      for (const [id, st] of map.entries()) {
        if (st.ended && now - st.lastTs >= FADE_MS) map.delete(id);
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = cv.clientWidth || 320;
      const h = cv.clientHeight || 480;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      for (const st of map.values()) {
        if (!st.pts.length) continue;
        const alpha = st.ended ? Math.max(0, 1 - (now - st.lastTs) / FADE_MS) : 1;
        if (alpha <= 0.01) continue;
        const col = st.color || '#38bdf8';

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (let i = 0; i < st.pts.length; i += 1) {
          const x = st.pts[i].x * w;
          const y = st.pts[i].y * h;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        if (st.pts.length === 1) {
          ctx.lineTo(st.pts[0].x * w + 0.5, st.pts[0].y * h + 0.5);
        }

        // Dual-pass GPU-light neon glow (no heavy mobile shadowBlur)
        ctx.strokeStyle = col;
        ctx.globalAlpha = alpha * 0.28;
        ctx.lineWidth = 10;
        ctx.stroke();

        ctx.globalAlpha = alpha * 0.95;
        ctx.lineWidth = 3.2;
        ctx.stroke();
        ctx.restore();
      }

      if (map.size > 0) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = 0;
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    strokesRef.current.clear();
    localRef.current = null;
    const cv = canvasRef.current;
    if (cv) {
      const ctx = cv.getContext('2d');
      ctx?.clearRect(0, 0, cv.width, cv.height);
    }
  }, [roomId]);

  useEffect(() => {
    if (!subscribeEvent || !roomId) return undefined;
    return subscribeEvent('n1c:trace', (payload) => {
      if (!payload || payload.roomId !== roomId || !payload.stroke) return;
      const st = payload.stroke;
      const now = Date.now();
      const map = strokesRef.current;

      if (st.id) {
        let entry = map.get(st.id);
        if (!entry) {
          entry = { id: st.id, color: st.color || '#38bdf8', pts: [], ended: false, lastTs: now };
          map.set(st.id, entry);
        }
        if (typeof st.x === 'number' && typeof st.y === 'number') {
          entry.pts.push({ x: st.x, y: st.y });
        }
        entry.lastTs = now;
        if (st.phase === 'end') entry.ended = true;
      } else if (Array.isArray(st.pts)) {
        const lid = `legacy_${now}_${Math.random().toString(36).slice(2, 6)}`;
        map.set(lid, { id: lid, color: st.color || '#38bdf8', pts: st.pts, ended: true, lastTs: now });
      }
      ensureLoop();
    });
  }, [roomId, subscribeEvent]);

  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  const normPt = (e) => {
    const cv = canvasRef.current;
    const r = cv.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1))),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / (r.height || 1)))
    };
  };

  const handlePointerDown = (e) => {
    if (!active || !roomId) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const pt = normPt(e);
    const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const color = '#f59e0b';
    const entry = { id, color, pts: [pt], ended: false, lastTs: Date.now() };
    strokesRef.current.set(id, entry);
    localRef.current = entry;
    lastEmitRef.current = performance.now();
    emitSocket?.('n1c:trace', { roomId, stroke: { id, x: pt.x, y: pt.y, phase: 'start', color } });
    ensureLoop();
  };

  const handlePointerMove = (e) => {
    const entry = localRef.current;
    if (!active || !entry || !roomId) return;
    const pt = normPt(e);
    entry.pts.push(pt);
    entry.lastTs = Date.now();
    ensureLoop();

    const nowP = performance.now();
    if (nowP - lastEmitRef.current >= 16) {
      lastEmitRef.current = nowP;
      emitSocket?.('n1c:trace', { roomId, stroke: { id: entry.id, x: pt.x, y: pt.y, phase: 'move', color: entry.color } });
    }
  };

  const finishStroke = (e) => {
    const entry = localRef.current;
    if (!entry) return;
    if (e && e.clientX) {
      const pt = normPt(e);
      entry.pts.push(pt);
    }
    entry.ended = true;
    entry.lastTs = Date.now();
    localRef.current = null;
    if (roomId) {
      const lastPt = entry.pts[entry.pts.length - 1];
      emitSocket?.('n1c:trace', {
        roomId,
        stroke: { id: entry.id, x: lastPt?.x, y: lastPt?.y, phase: 'end', color: entry.color }
      });
    }
    ensureLoop();
  };

  return (
    <canvas
      ref={canvasRef}
      className={`v3-neon-trace-cv ${active ? 'active' : ''}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishStroke}
      onPointerCancel={finishStroke}
    />
  );
}
