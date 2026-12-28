import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Eye,
  EyeOff,
  Flame,
  FlipHorizontal2,
  Maximize2,
  Minimize2,
  PenTool,
  RotateCcw,
  RotateCw,
  Scissors,
  Send,
  SlidersHorizontal,
  Smile,
  Trash2,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { FloatingPortal, GlassButton } from './ui/GlassControls';
import { EmojiPickerGrid } from './EmojiPickerGrid';

const CROP_RATIOS = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 }
];

const ADJUST_PRESETS = [
  { id: 'orig', label: 'Original', brightness: 100, contrast: 100, saturation: 100 },
  { id: 'vivid', label: 'Vivid', brightness: 105, contrast: 116, saturation: 136 },
  { id: 'warm', label: 'Warm', brightness: 106, contrast: 106, saturation: 122 },
  { id: 'crisp', label: 'Crisp', brightness: 102, contrast: 124, saturation: 104 },
  { id: 'bw', label: 'B&W', brightness: 100, contrast: 118, saturation: 0 }
];

const INK_COLORS = ['#ffffff', '#0f172a', '#f59e0b', '#ef4444', '#38bdf8', '#10b981', '#a855f7'];
const BRUSH_SIZES = [
  { id: 's', label: 'S', px: 4 },
  { id: 'm', label: 'M', px: 8 },
  { id: 'l', label: 'L', px: 15 }
];

const DEFAULT_CROP = { x: 0, y: 0, w: 1, h: 1 };
const DEFAULT_ADJ = { brightness: 100, contrast: 100, saturation: 100 };

function fmtVideoTime(sec) {
  const s = Math.max(0, Number(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s - m * 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function computeAspectCrop(imgW, imgH, targetRatio) {
  if (!imgW || !imgH || !targetRatio) return { ...DEFAULT_CROP };
  const imgRatio = imgW / imgH;
  if (imgRatio > targetRatio) {
    const w = targetRatio / imgRatio;
    return { x: (1 - w) / 2, y: 0, w, h: 1 };
  }
  const h = imgRatio / targetRatio;
  return { x: 0, y: (1 - h) / 2, w: 1, h };
}

function isImageEdited(it) {
  if (!it || it.isVideo) return false;
  const rot = ((it.rotation || 0) % 360 + 360) % 360;
  const c = it.crop || DEFAULT_CROP;
  const a = it.adjust || DEFAULT_ADJ;
  const cropChanged = Math.abs(c.x) > 0.004 || Math.abs(c.y) > 0.004 || Math.abs(c.w - 1) > 0.004 || Math.abs(c.h - 1) > 0.004;
  const adjChanged = a.brightness !== 100 || a.contrast !== 100 || a.saturation !== 100;
  return rot !== 0 || !!it.flipH || cropChanged || adjChanged || (it.strokes?.length > 0) || (it.texts?.length > 0) || (it.stickers?.length > 0);
}

function loadImg(url) {
  return new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = reject;
    i.src = url;
  });
}

function drawTransformedBase(img, outCanvas, rotation, flipH, adjust, crop, maxDim = 0) {
  const nw = img.naturalWidth || img.width || 1;
  const nh = img.naturalHeight || img.height || 1;
  const rot = ((rotation % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const rotW = swap ? nh : nw;
  const rotH = swap ? nw : nh;

  const base = document.createElement('canvas');
  base.width = rotW;
  base.height = rotH;
  const bctx = base.getContext('2d');
  bctx.save();
  if (adjust && (adjust.brightness !== 100 || adjust.contrast !== 100 || adjust.saturation !== 100)) {
    bctx.filter = `brightness(${adjust.brightness}%) contrast(${adjust.contrast}%) saturate(${adjust.saturation}%)`;
  }
  bctx.translate(rotW / 2, rotH / 2);
  bctx.rotate((rot * Math.PI) / 180);
  if (flipH) bctx.scale(-1, 1);
  bctx.drawImage(img, -nw / 2, -nh / 2, nw, nh);
  bctx.restore();

  const c = crop || DEFAULT_CROP;
  const sx = Math.round(clamp(c.x, 0, 0.98) * rotW);
  const sy = Math.round(clamp(c.y, 0, 0.98) * rotH);
  const sw = Math.max(2, Math.round(clamp(c.w, 0.02, 1 - c.x) * rotW));
  const sh = Math.max(2, Math.round(clamp(c.h, 0.02, 1 - c.y) * rotH));

  let dstW = sw;
  let dstH = sh;
  if (maxDim > 0 && (dstW > maxDim || dstH > maxDim)) {
    const s = maxDim / Math.max(dstW, dstH);
    dstW = Math.max(2, Math.round(dstW * s));
    dstH = Math.max(2, Math.round(dstH * s));
  }

  outCanvas.width = dstW;
  outCanvas.height = dstH;
  const octx = outCanvas.getContext('2d');
  octx.clearRect(0, 0, dstW, dstH);
  octx.drawImage(base, sx, sy, sw, sh, 0, 0, dstW, dstH);
  return { dstW, dstH };
}

async function bakeEditedImage(item) {
  if (!isImageEdited(item)) return item.file;
  const url = URL.createObjectURL(item.file);
  try {
    const img = await loadImg(url);
    const canvas = document.createElement('canvas');
    const { dstW, dstH } = drawTransformedBase(
      img,
      canvas,
      item.rotation || 0,
      !!item.flipH,
      item.adjust || DEFAULT_ADJ,
      item.crop || DEFAULT_CROP,
      0
    );
    const ctx = canvas.getContext('2d');
    const scaleRef = Math.max(dstW, dstH) / 420;

    // 1. Doodle Strokes
    for (const st of item.strokes || []) {
      if (!st.points || st.points.length < 1) continue;
      ctx.save();
      ctx.strokeStyle = st.color || '#f59e0b';
      ctx.lineWidth = Math.max(2, (st.size || 8) * scaleRef);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      const p0 = st.points[0];
      ctx.moveTo(p0.x * dstW, p0.y * dstH);
      if (st.points.length === 1) {
        ctx.lineTo(p0.x * dstW + 0.1, p0.y * dstH + 0.1);
      } else {
        for (let i = 1; i < st.points.length; i++) {
          ctx.lineTo(st.points[i].x * dstW, st.points[i].y * dstH);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // 2. Emoji / Sticker Overlays
    for (const sk of item.stickers || []) {
      const px = (sk.x ?? 0.5) * dstW;
      const py = (sk.y ?? 0.5) * dstH;
      const fontSize = Math.round(44 * (sk.scale || 1) * scaleRef);
      ctx.save();
      ctx.font = `${fontSize}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(sk.emoji, px, py);
      ctx.restore();
    }

    // 3. Text Overlays
    for (const tx of item.texts || []) {
      if (!tx.text) continue;
      const px = (tx.x ?? 0.5) * dstW;
      const py = (tx.y ?? 0.5) * dstH;
      const fontSize = Math.round(22 * (tx.scale || 1) * scaleRef);
      ctx.save();
      ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lines = String(tx.text).split('\n');
      const lineH = fontSize * 1.24;
      const totalH = lines.length * lineH;
      const maxW = Math.max(...lines.map((l) => ctx.measureText(l).width), 20);
      if (tx.bgStyle === 'pill') {
        const padX = fontSize * 0.55;
        const padY = fontSize * 0.3;
        const rx = px - maxW / 2 - padX;
        const ry = py - totalH / 2 - padY;
        const rw = maxW + padX * 2;
        const rh = totalH + padY * 2;
        const rad = Math.min(18 * scaleRef, rh / 2);
        ctx.fillStyle = tx.color === '#0f172a' ? 'rgba(255,255,255,0.92)' : 'rgba(15,23,42,0.82)';
        ctx.beginPath();
        ctx.roundRect(rx, ry, rw, rh, rad);
        ctx.fill();
      } else {
        ctx.shadowColor = 'rgba(0,0,0,0.85)';
        ctx.shadowBlur = Math.max(4, 6 * scaleRef);
        ctx.shadowOffsetY = Math.max(1, 2 * scaleRef);
      }
      ctx.fillStyle = tx.color || '#ffffff';
      lines.forEach((line, idx) => {
        const ly = py - totalH / 2 + lineH * (idx + 0.5);
        ctx.fillText(line, px, ly);
      });
      ctx.restore();
    }

    const outMime = item.file.type === 'image/png' ? 'image/png' : (item.file.type === 'image/webp' ? 'image/webp' : 'image/jpeg');
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas export failed'))), outMime, 0.92);
    });
    const base = (item.file.name || 'image').replace(/\.[^.]+$/, '');
    const ext = outMime === 'image/png' ? 'png' : (outMime === 'image/webp' ? 'webp' : 'jpg');
    return new File([blob], `${base}.${ext}`, { type: outMime });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function MediaEditorModal({
  open,
  files,
  initialViewOnce = false,
  initialSpoiler = false,
  initialCaption = '',
  onCancel,
  onSend
}) {
  const [items, setItems] = useState([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [tool, setTool] = useState('preview'); // preview | crop | adjust | doodle | text | emoji | trim
  const [viewOnce, setViewOnce] = useState(false);
  const [spoiler, setSpoiler] = useState(false);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');

  // Tool controls
  const [inkColor, setInkColor] = useState('#f59e0b');
  const [brushSize, setBrushSize] = useState(8);
  const [textDraft, setTextDraft] = useState('');
  const [textColor, setTextColor] = useState('#ffffff');
  const [textBg, setTextBg] = useState('pill');
  const [selectedOverlay, setSelectedOverlay] = useState(null); // { kind: 'text'|'sticker', id }
  const [cropAspect, setCropAspect] = useState('free');

  const previewCanvasRef = useRef(null);
  const loadedImgRef = useRef(null);
  const videoRef = useRef(null);
  const stageBoxRef = useRef(null);
  const [stageDims, setStageDims] = useState({ w: 320, h: 320 });
  const drawStrokeRef = useRef(null);
  const dragOverlayRef = useRef(null);
  const cropDragRef = useRef(null);

  useEffect(() => {
    if (!open || !Array.isArray(files) || files.length === 0) {
      setItems((prev) => {
        prev.forEach((it) => { try { URL.revokeObjectURL(it.url); } catch {} });
        return [];
      });
      return;
    }
    const created = files.map((f, idx) => {
      const mime = String(f.type || '').toLowerCase();
      const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(f.name || '');
      return {
        id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        file: f,
        url: URL.createObjectURL(f),
        isVideo,
        rotation: 0,
        flipH: false,
        crop: { ...DEFAULT_CROP },
        adjust: { ...DEFAULT_ADJ },
        strokes: [],
        texts: [],
        stickers: [],
        fit: 'contain',
        caption: idx === 0 ? (initialCaption || '') : '',
        muteAudio: false,
        duration: 0,
        trimStart: 0,
        trimEnd: 0
      };
    });
    setItems(created);
    setActiveIdx(0);
    setTool('preview');
    setViewOnce(!!initialViewOnce);
    setSpoiler(!!initialSpoiler);
    setSending(false);
    setErr('');
    setSelectedOverlay(null);
    setCropAspect('free');

    return () => {
      created.forEach((it) => { try { URL.revokeObjectURL(it.url); } catch {} });
    };
  }, [open, files]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape' && !sending) onCancel?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, sending, onCancel]);

  const safeIdx = Math.min(activeIdx, Math.max(0, items.length - 1));
  const current = items[safeIdx] || null;

  const updateCurrent = useCallback((updater) => {
    setItems((prev) => prev.map((it, i) => {
      if (i !== safeIdx) return it;
      const patch = typeof updater === 'function' ? updater(it) : updater;
      return { ...it, ...patch };
    }));
  }, [safeIdx]);

  // Load current image into ref and draw live preview canvas
  useEffect(() => {
    if (!open || !current || current.isVideo) {
      loadedImgRef.current = null;
      return;
    }
    let dead = false;
    loadImg(current.url).then((img) => {
      if (dead) return;
      loadedImgRef.current = img;
      const c = previewCanvasRef.current;
      if (!c) return;
      const activeCrop = tool === 'crop' ? DEFAULT_CROP : (current.crop || DEFAULT_CROP);
      const { dstW, dstH } = drawTransformedBase(
        img,
        c,
        current.rotation || 0,
        !!current.flipH,
        current.adjust || DEFAULT_ADJ,
        activeCrop,
        1100
      );
      setStageDims({ w: dstW, h: dstH });
    }).catch(() => {});
    return () => { dead = true; };
  }, [
    open,
    current?.id,
    current?.url,
    current?.isVideo,
    current?.rotation,
    current?.flipH,
    current?.adjust,
    current?.crop,
    tool
  ]);

  // Switch away from invalid tool when flipping between image & video items
  useEffect(() => {
    if (!current) return;
    if (current.isVideo && !['preview', 'trim'].includes(tool)) setTool('preview');
    if (!current.isVideo && tool === 'trim') setTool('preview');
  }, [current?.id, current?.isVideo, tool]);

  if (!open || !current) return null;

  function removeItem(idx) {
    if (sending) return;
    if (items.length <= 1) {
      onCancel?.();
      return;
    }
    const target = items[idx];
    if (target?.url) {
      try { URL.revokeObjectURL(target.url); } catch {}
    }
    const next = items.filter((_, i) => i !== idx);
    setItems(next);
    setActiveIdx((cur) => Math.max(0, Math.min(cur, next.length - 1)));
  }

  function applyAspect(aspectObj) {
    setCropAspect(aspectObj.id);
    if (!aspectObj.ratio) return;
    const img = loadedImgRef.current;
    if (!img) return;
    const rot = ((current.rotation || 0) % 360 + 360) % 360;
    const swap = rot === 90 || rot === 270;
    const rw = swap ? img.naturalHeight : img.naturalWidth;
    const rh = swap ? img.naturalWidth : img.naturalHeight;
    updateCurrent({ crop: computeAspectCrop(rw, rh, aspectObj.ratio) });
  }

  function getNormPoint(e) {
    const rect = stageBoxRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return { x: 0.5, y: 0.5 };
    return {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((e.clientY - rect.top) / rect.height, 0, 1)
    };
  }

  function onStagePointerDown(e) {
    if (tool === 'doodle' && !current.isVideo) {
      e.preventDefault();
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
      const pt = getNormPoint(e);
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      drawStrokeRef.current = { id, pointerId: e.pointerId };
      updateCurrent((it) => ({
        strokes: [...(it.strokes || []), { id, color: inkColor, size: brushSize, points: [pt] }]
      }));
      return;
    }
    if (tool === 'text' || tool === 'emoji') {
      setSelectedOverlay(null);
    }
  }

  function onStagePointerMove(e) {
    if (drawStrokeRef.current && drawStrokeRef.current.pointerId === e.pointerId) {
      const pt = getNormPoint(e);
      const sid = drawStrokeRef.current.id;
      updateCurrent((it) => ({
        strokes: (it.strokes || []).map((st) => (st.id === sid ? { ...st, points: [...st.points, pt] } : st))
      }));
      return;
    }

    if (dragOverlayRef.current && dragOverlayRef.current.pointerId === e.pointerId) {
      const rect = stageBoxRef.current?.getBoundingClientRect();
      if (!rect || !rect.width || !rect.height) return;
      const dx = (e.clientX - dragOverlayRef.current.startX) / rect.width;
      const dy = (e.clientY - dragOverlayRef.current.startY) / rect.height;
      const nx = clamp(dragOverlayRef.current.origX + dx, 0.04, 0.96);
      const ny = clamp(dragOverlayRef.current.origY + dy, 0.04, 0.96);
      const { kind, id } = dragOverlayRef.current;
      updateCurrent((it) => ({
        [kind === 'text' ? 'texts' : 'stickers']: (it[kind === 'text' ? 'texts' : 'stickers'] || []).map((o) => (
          o.id === id ? { ...o, x: nx, y: ny } : o
        ))
      }));
      return;
    }

    if (cropDragRef.current && cropDragRef.current.pointerId === e.pointerId) {
      const rect = stageBoxRef.current?.getBoundingClientRect();
      if (!rect || !rect.width || !rect.height) return;
      const dx = (e.clientX - cropDragRef.current.startX) / rect.width;
      const dy = (e.clientY - cropDragRef.current.startY) / rect.height;
      const o = cropDragRef.current.orig;
      const mode = cropDragRef.current.mode;
      const minSize = 0.14;
      let next = { ...o };
      if (mode === 'move') {
        next.x = clamp(o.x + dx, 0, 1 - o.w);
        next.y = clamp(o.y + dy, 0, 1 - o.h);
      } else {
        if (mode.includes('w')) {
          const nx = clamp(o.x + dx, 0, o.x + o.w - minSize);
          next.w = o.w + (o.x - nx);
          next.x = nx;
        }
        if (mode.includes('e')) {
          next.w = clamp(o.w + dx, minSize, 1 - o.x);
        }
        if (mode.includes('n')) {
          const ny = clamp(o.y + dy, 0, o.y + o.h - minSize);
          next.h = o.h + (o.y - ny);
          next.y = ny;
        }
        if (mode.includes('s')) {
          next.h = clamp(o.h + dy, minSize, 1 - o.y);
        }
        const asp = CROP_RATIOS.find((r) => r.id === cropAspect)?.ratio;
        if (asp && stageDims.w && stageDims.h) {
          const imgRatio = stageDims.w / stageDims.h;
          const wantedNormRatio = asp / imgRatio; // w_norm / h_norm
          if (mode.includes('e') || mode.includes('w')) {
            const targetH = next.w / wantedNormRatio;
            if (next.y + targetH <= 1 && targetH >= minSize) next.h = targetH;
            else {
              next.h = clamp(1 - next.y, minSize, targetH);
              next.w = next.h * wantedNormRatio;
            }
          } else {
            const targetW = next.h * wantedNormRatio;
            if (next.x + targetW <= 1 && targetW >= minSize) next.w = targetW;
            else {
              next.w = clamp(1 - next.x, minSize, targetW);
              next.h = next.w / wantedNormRatio;
            }
          }
        }
      }
      updateCurrent({ crop: next });
    }
  }

  function onStagePointerUp(e) {
    if (drawStrokeRef.current?.pointerId === e.pointerId) drawStrokeRef.current = null;
    if (dragOverlayRef.current?.pointerId === e.pointerId) dragOverlayRef.current = null;
    if (cropDragRef.current?.pointerId === e.pointerId) cropDragRef.current = null;
  }

  function addTextOverlay(e) {
    e?.preventDefault();
    const txt = textDraft.trim();
    if (!txt) return;
    const id = `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    updateCurrent((it) => ({
      texts: [...(it.texts || []), { id, text: txt, color: textColor, bgStyle: textBg, x: 0.5, y: 0.5, scale: 1 }]
    }));
    setTextDraft('');
    setSelectedOverlay({ kind: 'text', id });
  }

  function addStickerOverlay(emoji) {
    const id = `sk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    updateCurrent((it) => ({
      stickers: [...(it.stickers || []), { id, emoji, x: 0.5, y: 0.5, scale: 1 }]
    }));
    setSelectedOverlay({ kind: 'sticker', id });
  }

  function adjustSelectedScale(delta) {
    if (!selectedOverlay) return;
    const key = selectedOverlay.kind === 'text' ? 'texts' : 'stickers';
    updateCurrent((it) => ({
      [key]: (it[key] || []).map((o) => (
        o.id === selectedOverlay.id ? { ...o, scale: clamp((o.scale || 1) + delta, 0.55, 2.8) } : o
      ))
    }));
  }

  function deleteSelectedOverlay() {
    if (!selectedOverlay) return;
    const key = selectedOverlay.kind === 'text' ? 'texts' : 'stickers';
    updateCurrent((it) => ({
      [key]: (it[key] || []).filter((o) => o.id !== selectedOverlay.id)
    }));
    setSelectedOverlay(null);
  }

  async function handleSendAll(e) {
    e?.preventDefault();
    if (sending || items.length === 0) return;
    setSending(true);
    setErr('');
    try {
      const prepared = [];
      for (const it of items) {
        if (it.isVideo) {
          const trimmed = it.duration > 0 && (it.trimStart > 0.05 || it.trimEnd < it.duration - 0.1);
          prepared.push({
            file: it.file,
            caption: (it.caption || '').trim(),
            muteAudio: !!it.muteAudio,
            trimStart: trimmed ? Number(it.trimStart.toFixed(2)) : null,
            trimEnd: trimmed ? Number(it.trimEnd.toFixed(2)) : null
          });
        } else {
          const finalFile = await bakeEditedImage(it);
          prepared.push({
            file: finalFile,
            caption: (it.caption || '').trim()
          });
        }
      }
      onSend?.({ items: prepared, viewOnce, spoiler });
    } catch (ex) {
      setErr(ex?.message || 'Could not send media');
      setSending(false);
    }
  }

  const adj = current.adjust || DEFAULT_ADJ;
  const crop = current.crop || DEFAULT_CROP;
  const editedBadge = current.isVideo
    ? (current.muteAudio || (current.duration > 0 && (current.trimStart > 0.05 || current.trimEnd < current.duration - 0.1)))
    : isImageEdited(current);

  const stageAspect = stageDims.w && stageDims.h ? `${stageDims.w} / ${stageDims.h}` : '1 / 1';

  return (
    <FloatingPortal>
      <div
        className="v3-no-select"
        style={{
          position: 'fixed',
          inset: 0,
          height: '100dvh',
          zIndex: 'calc(var(--z-modal, 500) + 25)',
          background: '#05070c',
          color: '#f8fafc',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
      >
        <style>{`
          .v3-trim-range { position: absolute; inset: 0; width: 100%; margin: 0; background: transparent; pointer-events: none; -webkit-appearance: none; appearance: none; }
          .v3-trim-range::-webkit-slider-thumb { pointer-events: auto; -webkit-appearance: none; appearance: none; width: 18px; height: 28px; border-radius: 6px; background: var(--accent-solid, #f59e0b); border: 2px solid #fff; cursor: ew-resize; box-shadow: 0 2px 6px rgba(0,0,0,0.6); }
          .v3-trim-range::-moz-range-thumb { pointer-events: auto; width: 18px; height: 28px; border-radius: 6px; background: var(--accent-solid, #f59e0b); border: 2px solid #fff; cursor: ew-resize; box-shadow: 0 2px 6px rgba(0,0,0,0.6); }
        `}</style>

        {/* Top Bar */}
        <header
          style={{
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: 'calc(10px + var(--safe-top)) 12px 10px',
            background: 'rgba(15, 23, 42, 0.84)',
            backdropFilter: 'var(--blur-glass)',
            WebkitBackdropFilter: 'var(--blur-glass)',
            borderBottom: '1px solid rgba(255, 255, 255, 0.14)'
          }}
        >
          <button
            type="button"
            className="v3-icon-btn"
            style={{ background: 'rgba(255,255,255,0.1)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' }}
            disabled={sending}
            onClick={onCancel}
            aria-label="Close Media Editor"
          >
            <X size={17} />
          </button>

          <div style={{ fontWeight: 700, fontSize: '0.92rem', textAlign: 'center', minWidth: 0 }}>
            {items.length > 1 ? `Media Studio (${safeIdx + 1} / ${items.length})` : 'Media Studio'}
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            {current.isVideo ? (
              <button
                type="button"
                className={`v3-icon-btn ${current.muteAudio ? 'accent' : ''}`}
                style={current.muteAudio ? undefined : { background: 'rgba(255,255,255,0.1)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' }}
                disabled={sending}
                onClick={() => updateCurrent({ muteAudio: !current.muteAudio })}
                title={current.muteAudio ? 'Audio Muted (tap to unmute)' : 'Mute Video Audio'}
                aria-label="Toggle Mute Audio"
              >
                {current.muteAudio ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
            ) : (
              <button
                type="button"
                className="v3-icon-btn"
                style={{ background: 'rgba(255,255,255,0.1)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' }}
                disabled={sending}
                onClick={() => updateCurrent({ rotation: (current.rotation + 90) % 360, crop: { ...DEFAULT_CROP } })}
                title="Rotate 90° Clockwise"
                aria-label="Rotate 90°"
              >
                <RotateCw size={16} />
              </button>
            )}
            <button
              type="button"
              className={`v3-icon-btn ${current.fit === 'cover' ? 'accent' : ''}`}
              style={current.fit === 'cover' ? undefined : { background: 'rgba(255,255,255,0.1)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' }}
              onClick={() => updateCurrent({ fit: current.fit === 'contain' ? 'cover' : 'contain' })}
              title={current.fit === 'contain' ? 'Switch to Fill' : 'Switch to Fit'}
              aria-label="Toggle Fit or Fill"
            >
              {current.fit === 'contain' ? <Maximize2 size={15} /> : <Minimize2 size={15} />}
            </button>
            {items.length > 1 && (
              <button
                type="button"
                className="v3-icon-btn"
                style={{ background: 'rgba(239,68,68,0.22)', color: '#fca5a5', borderColor: 'rgba(239,68,68,0.4)' }}
                disabled={sending}
                onClick={() => removeItem(safeIdx)}
                title="Remove from batch"
                aria-label="Remove item"
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
        </header>

        {/* Tool Bar */}
        <div
          style={{
            flexShrink: 0,
            display: 'flex',
            gap: 6,
            padding: '8px 12px',
            overflowX: 'auto',
            background: 'rgba(15, 23, 42, 0.65)',
            borderBottom: '1px solid rgba(255,255,255,0.08)'
          }}
        >
          {current.isVideo ? (
            <>
              <button type="button" className={`v3-chip ${tool === 'preview' ? 'active' : ''}`} onClick={() => setTool('preview')}>
                Preview
              </button>
              <button type="button" className={`v3-chip ${tool === 'trim' ? 'active' : ''}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }} onClick={() => setTool((t) => (t === 'trim' ? 'preview' : 'trim'))}>
                <Scissors size={13} /> Trim
              </button>
              <button
                type="button"
                className={`v3-chip ${current.muteAudio ? 'active' : ''}`}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                onClick={() => updateCurrent({ muteAudio: !current.muteAudio })}
              >
                {current.muteAudio ? <VolumeX size={13} /> : <Volume2 size={13} />}
                {current.muteAudio ? 'Audio Muted' : 'Mute Audio'}
              </button>
            </>
          ) : (
            [
              ['preview', 'Preview', null],
              ['crop', 'Crop', Crop],
              ['adjust', 'Adjust', SlidersHorizontal],
              ['doodle', 'Doodle', PenTool],
              ['text', 'Text', Type],
              ['emoji', 'Emoji', Smile]
            ].map(([id, lbl, IconComp]) => (
              <button
                key={id}
                type="button"
                className={`v3-chip ${tool === id ? 'active' : ''}`}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}
                onClick={() => { setSelectedOverlay(null); setTool(id); }}
              >
                {IconComp && <IconComp size={13} />} {lbl}
              </button>
            ))
          )}
        </div>

        {/* Main Preview Stage */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            padding: current.fit === 'cover' && tool === 'preview' ? 0 : 12
          }}
        >
          {current.isVideo ? (
            <video
              key={current.id}
              ref={videoRef}
              src={current.url}
              controls
              playsInline
              muted={!!current.muteAudio}
              onLoadedMetadata={(e) => {
                const dur = Number(e.currentTarget.duration || 0);
                if (Number.isFinite(dur) && dur > 0) {
                  updateCurrent((it) => ({
                    duration: dur,
                    trimStart: it.trimStart || 0,
                    trimEnd: it.trimEnd > 0 ? Math.min(it.trimEnd, dur) : dur
                  }));
                }
              }}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (!current.duration || current.trimEnd <= current.trimStart) return;
                if (v.currentTime < current.trimStart - 0.05) {
                  v.currentTime = current.trimStart;
                } else if (v.currentTime >= current.trimEnd) {
                  v.currentTime = current.trimStart;
                  if (!v.paused) v.play().catch(() => {});
                }
              }}
              style={{
                width: '100%',
                height: '100%',
                objectFit: current.fit,
                borderRadius: current.fit === 'cover' ? 0 : 14,
                filter: spoiler ? 'blur(18px) brightness(0.7)' : 'none',
                transition: 'filter 160ms ease'
              }}
            />
          ) : (
            <div
              ref={stageBoxRef}
              onPointerDown={onStagePointerDown}
              onPointerMove={onStagePointerMove}
              onPointerUp={onStagePointerUp}
              onPointerCancel={onStagePointerUp}
              style={{
                position: 'relative',
                aspectRatio: stageAspect,
                maxWidth: '100%',
                maxHeight: '100%',
                width: stageDims.w >= stageDims.h ? '100%' : 'auto',
                height: stageDims.h > stageDims.w ? '100%' : 'auto',
                borderRadius: 12,
                overflow: 'hidden',
                touchAction: 'none',
                boxShadow: '0 12px 40px rgba(0,0,0,0.65)',
                filter: spoiler ? 'blur(18px) brightness(0.7)' : 'none',
                cursor: tool === 'doodle' ? 'crosshair' : 'default'
              }}
            >
              <canvas
                ref={previewCanvasRef}
                style={{ width: '100%', height: '100%', display: 'block', objectFit: 'contain' }}
              />

              {/* Live SVG Doodle Layer (hidden only while actively cropping uncropped frame) */}
              {tool !== 'crop' && (current.strokes?.length > 0) && (
                <svg
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
                >
                  {current.strokes.map((st) => {
                    const d = (st.points || [])
                      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${(pt.x * 1000).toFixed(1)} ${(pt.y * 1000).toFixed(1)}`)
                      .join(' ');
                    return (
                      <path
                        key={st.id}
                        d={d}
                        fill="none"
                        stroke={st.color || '#f59e0b'}
                        strokeWidth={Math.max(4, (st.size || 8) * 2.4)}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    );
                  })}
                </svg>
              )}

              {/* Draggable Emoji Stickers */}
              {tool !== 'crop' && (current.stickers || []).map((sk) => {
                const isSel = selectedOverlay?.kind === 'sticker' && selectedOverlay.id === sk.id;
                return (
                  <div
                    key={sk.id}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      try { stageBoxRef.current?.setPointerCapture(e.pointerId); } catch {}
                      setSelectedOverlay({ kind: 'sticker', id: sk.id });
                      dragOverlayRef.current = { kind: 'sticker', id: sk.id, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origX: sk.x, origY: sk.y };
                    }}
                    style={{
                      position: 'absolute',
                      left: `${(sk.x ?? 0.5) * 100}%`,
                      top: `${(sk.y ?? 0.5) * 100}%`,
                      transform: `translate(-50%, -50%) scale(${sk.scale || 1})`,
                      fontSize: '2.25rem',
                      lineHeight: 1,
                      cursor: 'grab',
                      padding: 4,
                      borderRadius: 10,
                      border: isSel ? '1.5px dashed var(--accent-solid)' : '1.5px solid transparent',
                      userSelect: 'none'
                    }}
                  >
                    {sk.emoji}
                  </div>
                );
              })}

              {/* Draggable Text Overlays */}
              {tool !== 'crop' && (current.texts || []).map((tx) => {
                const isSel = selectedOverlay?.kind === 'text' && selectedOverlay.id === tx.id;
                const isPill = tx.bgStyle === 'pill';
                return (
                  <div
                    key={tx.id}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      try { stageBoxRef.current?.setPointerCapture(e.pointerId); } catch {}
                      setSelectedOverlay({ kind: 'text', id: tx.id });
                      dragOverlayRef.current = { kind: 'text', id: tx.id, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origX: tx.x, origY: tx.y };
                    }}
                    style={{
                      position: 'absolute',
                      left: `${(tx.x ?? 0.5) * 100}%`,
                      top: `${(tx.y ?? 0.5) * 100}%`,
                      transform: `translate(-50%, -50%) scale(${tx.scale || 1})`,
                      fontSize: '1.08rem',
                      fontWeight: 700,
                      color: tx.color || '#ffffff',
                      background: isPill ? (tx.color === '#0f172a' ? 'rgba(255,255,255,0.92)' : 'rgba(15,23,42,0.82)') : 'transparent',
                      padding: isPill ? '5px 11px' : '2px 4px',
                      borderRadius: isPill ? 12 : 4,
                      textShadow: isPill ? 'none' : '0 2px 6px rgba(0,0,0,0.9)',
                      border: isSel ? '1.5px dashed var(--accent-solid)' : 'none',
                      whiteSpace: 'pre-wrap',
                      textAlign: 'center',
                      maxWidth: '85%',
                      cursor: 'grab',
                      userSelect: 'none'
                    }}
                  >
                    {tx.text}
                  </div>
                );
              })}

              {/* Interactive Crop Box */}
              {tool === 'crop' && (
                <div style={{ position: 'absolute', inset: 0 }}>
                  <div
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      try { stageBoxRef.current?.setPointerCapture(e.pointerId); } catch {}
                      cropDragRef.current = { mode: 'move', pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, orig: { ...crop } };
                    }}
                    style={{
                      position: 'absolute',
                      left: `${crop.x * 100}%`,
                      top: `${crop.y * 100}%`,
                      width: `${crop.w * 100}%`,
                      height: `${crop.h * 100}%`,
                      border: '2px solid #fff',
                      boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.58)',
                      cursor: 'move',
                      boxSizing: 'border-box'
                    }}
                  >
                    {/* Rule of thirds grid */}
                    <div style={{ position: 'absolute', left: '33.33%', top: 0, bottom: 0, width: 1, background: 'rgba(255,255,255,0.3)' }} />
                    <div style={{ position: 'absolute', left: '66.66%', top: 0, bottom: 0, width: 1, background: 'rgba(255,255,255,0.3)' }} />
                    <div style={{ position: 'absolute', top: '33.33%', left: 0, right: 0, height: 1, background: 'rgba(255,255,255,0.3)' }} />
                    <div style={{ position: 'absolute', top: '66.66%', left: 0, right: 0, height: 1, background: 'rgba(255,255,255,0.3)' }} />

                    {[
                      ['nw', { top: -7, left: -7, cursor: 'nwse-resize' }],
                      ['ne', { top: -7, right: -7, cursor: 'nesw-resize' }],
                      ['sw', { bottom: -7, left: -7, cursor: 'nesw-resize' }],
                      ['se', { bottom: -7, right: -7, cursor: 'nwse-resize' }]
                    ].map(([corner, posStyle]) => (
                      <div
                        key={corner}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          try { stageBoxRef.current?.setPointerCapture(e.pointerId); } catch {}
                          cropDragRef.current = { mode: corner, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, orig: { ...crop } };
                        }}
                        style={{
                          position: 'absolute',
                          width: 16,
                          height: 16,
                          borderRadius: 4,
                          background: 'var(--accent-solid, #f59e0b)',
                          border: '2px solid #fff',
                          ...posStyle
                        }}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {spoiler && (
            <div
              style={{
                position: 'absolute',
                padding: '6px 14px',
                borderRadius: 999,
                background: 'rgba(15, 23, 42, 0.82)',
                border: '1px solid rgba(255, 255, 255, 0.24)',
                fontSize: '0.8rem',
                fontWeight: 700,
                pointerEvents: 'none'
              }}
            >
              👁️ Spoiler Blur Armed
            </div>
          )}

          {selectedOverlay && tool !== 'crop' && !current.isVideo && (
            <div
              style={{
                position: 'absolute',
                bottom: 10,
                left: '50%',
                transform: 'translateX(-50%)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 10px',
                borderRadius: 999,
                background: 'rgba(15, 23, 42, 0.9)',
                border: '1px solid rgba(255,255,255,0.22)',
                zIndex: 4
              }}
            >
              <button type="button" className="v3-chip" style={{ padding: '3px 9px' }} onClick={() => adjustSelectedScale(-0.18)}>A-</button>
              <button type="button" className="v3-chip" style={{ padding: '3px 9px' }} onClick={() => adjustSelectedScale(0.18)}>A+</button>
              <button type="button" className="v3-chip" style={{ padding: '3px 9px', color: '#fca5a5' }} onClick={deleteSelectedOverlay}>
                <Trash2 size={12} />
              </button>
            </div>
          )}
        </div>

        {/* Active Tool Panel */}
        {tool !== 'preview' && (
          <div
            style={{
              flexShrink: 0,
              padding: '10px 14px',
              background: 'rgba(15, 23, 42, 0.94)',
              borderTop: '1px solid rgba(255,255,255,0.12)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              maxHeight: tool === 'emoji' ? '34dvh' : 'auto',
              overflowY: tool === 'emoji' ? 'auto' : 'visible'
            }}
          >
            {tool === 'trim' && current.isVideo && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', color: 'rgba(255,255,255,0.85)' }}>
                  <span>Trim: <strong>{fmtVideoTime(current.trimStart)}</strong> – <strong>{fmtVideoTime(current.trimEnd)}</strong></span>
                  <span>Clip: <strong>{fmtVideoTime(Math.max(0, current.trimEnd - current.trimStart))}</strong> / {fmtVideoTime(current.duration)}</span>
                </div>
                <div style={{ position: 'relative', height: 28, display: 'flex', alignItems: 'center' }}>
                  <div style={{ position: 'absolute', left: 0, right: 0, height: 6, borderRadius: 99, background: 'rgba(255,255,255,0.18)' }} />
                  {current.duration > 0 && (
                    <div
                      style={{
                        position: 'absolute',
                        height: 6,
                        borderRadius: 99,
                        background: 'var(--accent-solid, #f59e0b)',
                        left: `${(current.trimStart / current.duration) * 100}%`,
                        width: `${Math.max(0, ((current.trimEnd - current.trimStart) / current.duration) * 100)}%`
                      }}
                    />
                  )}
                  <input
                    type="range"
                    className="v3-trim-range"
                    min={0}
                    max={Math.max(0.5, current.duration || 1)}
                    step={0.1}
                    value={current.trimStart}
                    onChange={(e) => {
                      const val = Math.min(Number(e.target.value), Math.max(0, (current.trimEnd || current.duration) - 0.5));
                      updateCurrent({ trimStart: val });
                      if (videoRef.current) videoRef.current.currentTime = val;
                    }}
                  />
                  <input
                    type="range"
                    className="v3-trim-range"
                    min={0}
                    max={Math.max(0.5, current.duration || 1)}
                    step={0.1}
                    value={current.trimEnd || current.duration}
                    onChange={(e) => {
                      const val = Math.max(Number(e.target.value), (current.trimStart || 0) + 0.5);
                      updateCurrent({ trimEnd: val });
                      if (videoRef.current) videoRef.current.currentTime = Math.max(current.trimStart, val - 0.4);
                    }}
                  />
                </div>
              </div>
            )}

            {tool === 'crop' && !current.isVideo && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  {CROP_RATIOS.map((r) => (
                    <button key={r.id} type="button" className={`v3-chip ${cropAspect === r.id ? 'active' : ''}`} onClick={() => applyAspect(r)}>
                      {r.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="v3-chip"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    onClick={() => updateCurrent({ flipH: !current.flipH })}
                  >
                    <FlipHorizontal2 size={13} /> Flip H
                  </button>
                  <button
                    type="button"
                    className="v3-chip"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    onClick={() => { setCropAspect('free'); updateCurrent({ crop: { ...DEFAULT_CROP }, rotation: 0, flipH: false }); }}
                  >
                    <RotateCcw size={12} /> Reset
                  </button>
                  <button
                    type="button"
                    className="v3-chip active"
                    style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    onClick={() => setTool('preview')}
                  >
                    <Check size={13} /> Apply Crop
                  </button>
                </div>
              </div>
            )}

            {tool === 'adjust' && !current.isVideo && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 6, overflowX: 'auto' }}>
                  {ADJUST_PRESETS.map((pr) => {
                    const act = adj.brightness === pr.brightness && adj.contrast === pr.contrast && adj.saturation === pr.saturation;
                    return (
                      <button
                        key={pr.id}
                        type="button"
                        className={`v3-chip ${act ? 'active' : ''}`}
                        onClick={() => updateCurrent({ adjust: { brightness: pr.brightness, contrast: pr.contrast, saturation: pr.saturation } })}
                      >
                        {pr.label}
                      </button>
                    );
                  })}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  {[
                    ['brightness', 'Bright'],
                    ['contrast', 'Contrast'],
                    ['saturation', 'Saturate']
                  ].map(([k, lbl]) => (
                    <label key={k} style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: '0.72rem', color: 'rgba(255,255,255,0.8)' }}>
                      <span>{lbl} ({adj[k]}%)</span>
                      <input
                        type="range"
                        min={50}
                        max={160}
                        step={2}
                        value={adj[k]}
                        onChange={(e) => updateCurrent({ adjust: { ...adj, [k]: Number(e.target.value) } })}
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}

            {tool === 'doodle' && !current.isVideo && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {INK_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setInkColor(c)}
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: '50%',
                        background: c,
                        border: inkColor === c ? '2px solid var(--accent-solid, #f59e0b)' : '1px solid rgba(255,255,255,0.4)',
                        cursor: 'pointer',
                        padding: 0
                      }}
                      aria-label={`Color ${c}`}
                    />
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                  {BRUSH_SIZES.map((b) => (
                    <button key={b.id} type="button" className={`v3-chip ${brushSize === b.px ? 'active' : ''}`} style={{ padding: '4px 9px' }} onClick={() => setBrushSize(b.px)}>
                      {b.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="v3-chip"
                    style={{ padding: '4px 9px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    onClick={() => updateCurrent((it) => ({ strokes: (it.strokes || []).slice(0, -1) }))}
                  >
                    <Undo2 size={12} /> Undo
                  </button>
                  <button
                    type="button"
                    className="v3-chip"
                    style={{ padding: '4px 9px' }}
                    onClick={() => updateCurrent({ strokes: [] })}
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}

            {tool === 'text' && !current.isVideo && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  {INK_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setTextColor(c)}
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: '50%',
                        background: c,
                        border: textColor === c ? '2px solid var(--accent-solid, #f59e0b)' : '1px solid rgba(255,255,255,0.4)',
                        cursor: 'pointer',
                        padding: 0
                      }}
                    />
                  ))}
                  <button
                    type="button"
                    className={`v3-chip ${textBg === 'pill' ? 'active' : ''}`}
                    style={{ padding: '3px 9px', marginLeft: 'auto' }}
                    onClick={() => setTextBg((b) => (b === 'pill' ? 'plain' : 'pill'))}
                  >
                    {textBg === 'pill' ? 'Backdrop: Pill' : 'Backdrop: Shadow'}
                  </button>
                </div>
                <form onSubmit={addTextOverlay} style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="v3-input"
                    style={{ flex: 1, background: 'rgba(255,255,255,0.08)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' }}
                    placeholder="Type overlay text (drag on photo after adding)..."
                    value={textDraft}
                    maxLength={120}
                    onChange={(e) => setTextDraft(e.target.value)}
                  />
                  <GlassButton type="submit" variant="primary" disabled={!textDraft.trim()} style={{ padding: '6px 12px' }}>
                    Add Text
                  </GlassButton>
                </form>
              </div>
            )}

            {tool === 'emoji' && !current.isVideo && (
              <EmojiPickerGrid onSelect={(em) => { addStickerOverlay(em); setTool('preview'); }} />
            )}
          </div>
        )}

        {/* Footer Controls */}
        <form
          onSubmit={handleSendAll}
          style={{
            flexShrink: 0,
            padding: '10px 14px calc(14px + var(--safe-bottom))',
            background: 'rgba(15, 23, 42, 0.94)',
            borderTop: '1px solid rgba(255, 255, 255, 0.14)',
            display: 'flex',
            flexDirection: 'column',
            gap: 9
          }}
        >
          {/* Multi-Asset Carousel Thumbnail Strip */}
          {items.length > 1 && (
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 2 }}>
              {items.map((it, idx) => {
                const active = idx === safeIdx;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => { setSelectedOverlay(null); setActiveIdx(idx); }}
                    style={{
                      position: 'relative',
                      width: 52,
                      height: 52,
                      borderRadius: 10,
                      overflow: 'hidden',
                      flexShrink: 0,
                      padding: 0,
                      border: active ? '2px solid var(--accent-solid)' : '1px solid rgba(255,255,255,0.22)',
                      background: '#0f172a',
                      cursor: 'pointer'
                    }}
                  >
                    {it.isVideo ? (
                      <video src={it.url} muted style={{ width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none' }} />
                    ) : (
                      <img
                        src={it.url}
                        alt=""
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
                          transform: `rotate(${it.rotation}deg) scaleX(${it.flipH ? -1 : 1})`
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {err && (
            <div style={{ fontSize: '0.78rem', color: '#fca5a5', textAlign: 'center' }}>{err}</div>
          )}

          {/* 1x View-Once + Spoiler Blur Toggles */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`v3-chip ${viewOnce ? 'active' : ''}`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 12px' }}
              onClick={() => setViewOnce((v) => !v)}
            >
              <Flame size={13} /> 1x View-Once: {viewOnce ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              className={`v3-chip ${spoiler ? 'active' : ''}`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 12px' }}
              onClick={() => setSpoiler((v) => !v)}
            >
              {spoiler ? <EyeOff size={13} /> : <Eye size={13} />} Spoiler: {spoiler ? 'ON' : 'OFF'}
            </button>
            {editedBadge && (
              <span style={{ fontSize: '0.73rem', color: 'var(--accent-solid)', fontWeight: 700 }}>
                ✦ Edited
              </span>
            )}
          </div>

          {/* Caption & Send */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="text"
              className="v3-input"
              style={{ flex: 1, background: 'rgba(255,255,255,0.08)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' }}
              placeholder={items.length > 1 ? `Caption for item ${safeIdx + 1}...` : 'Add a caption...'}
              value={current.caption}
              maxLength={1500}
              disabled={sending}
              onChange={(e) => updateCurrent({ caption: e.target.value })}
            />
            <GlassButton type="submit" variant="primary" disabled={sending} style={{ padding: '10px 16px', flexShrink: 0 }}>
              <Send size={15} /> {sending ? 'Sending...' : (items.length > 1 ? `Send ${items.length}` : 'Send')}
            </GlassButton>
          </div>
        </form>
      </div>
    </FloatingPortal>
  );
}
