import React, { useEffect, useRef, useState } from 'react';
import { Check, Maximize2, RotateCw, Square, X, ZoomIn } from 'lucide-react';
import { GlassButton } from './ui/GlassControls';

const OUTPUT_SIZE = 1080;
const PREVIEW_SIZE = 280;

const FIT_MODES = [
  { id: 'crop', label: 'Crop 1:1' },
  { id: 'blur', label: 'Square Blur Fit' },
  { id: 'dark', label: 'Dark Frame' },
  { id: 'light', label: 'Porcelaine Frame' }
];

export function AvatarStudioModal({ open, file, targetLabel = 'Default Avatar (Everyone)', onCancel, onConfirm }) {
  const canvasRef = useRef(null);
  const dragRef = useRef({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  const [imgObj, setImgObj] = useState(null);
  const [fitMode, setFitMode] = useState('crop');
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !file) {
      setImgObj(null);
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setImgObj(img);
      setFitMode('crop');
      setZoom(1);
      setRotation(0);
      setOffset({ x: 0, y: 0 });
      setSaving(false);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      onCancel?.();
    };
    img.src = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [open, file, onCancel]);

  function drawToCanvas(ctx, size, img, mode, z, rotDeg, off) {
    ctx.clearRect(0, 0, size, size);

    const isSwap = rotDeg % 180 !== 0;
    const rw = isSwap ? img.naturalHeight : img.naturalWidth;
    const rh = isSwap ? img.naturalWidth : img.naturalHeight;

    const coverScale = Math.max(size / rw, size / rh);
    const containScale = Math.min(size / rw, size / rh);
    const baseScale = mode === 'crop' ? coverScale : containScale;
    const scale = baseScale * z;

    if (mode === 'dark') {
      ctx.fillStyle = '#090d16';
      ctx.fillRect(0, 0, size, size);
    } else if (mode === 'light') {
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(0, 0, size, size);
    } else if (mode === 'blur') {
      ctx.save();
      ctx.translate(size / 2, size / 2);
      ctx.rotate((rotDeg * Math.PI) / 180);
      const bgScale = coverScale * 1.12;
      ctx.filter = `blur(${Math.max(10, Math.round(size * 0.032))}px) brightness(0.68) saturate(1.15)`;
      ctx.drawImage(
        img,
        -(img.naturalWidth * bgScale) / 2,
        -(img.naturalHeight * bgScale) / 2,
        img.naturalWidth * bgScale,
        img.naturalHeight * bgScale
      );
      ctx.restore();
      ctx.filter = 'none';
    } else {
      ctx.fillStyle = '#090d16';
      ctx.fillRect(0, 0, size, size);
    }

    const ratio = size / PREVIEW_SIZE;
    ctx.save();
    ctx.translate(size / 2 + off.x * ratio, size / 2 + off.y * ratio);
    ctx.rotate((rotDeg * Math.PI) / 180);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  }

  useEffect(() => {
    if (!open || !imgObj || !canvasRef.current) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cvs = canvasRef.current;
    cvs.width = PREVIEW_SIZE * dpr;
    cvs.height = PREVIEW_SIZE * dpr;
    const ctx = cvs.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawToCanvas(ctx, PREVIEW_SIZE, imgObj, fitMode, zoom, rotation, offset);
  }, [open, imgObj, fitMode, zoom, rotation, offset]);

  if (!open || !file) return null;

  function onPointerDown(e) {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y
    };
  }

  function onPointerMove(e) {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setOffset({
      x: Math.max(-240, Math.min(240, dragRef.current.origX + dx)),
      y: Math.max(-240, Math.min(240, dragRef.current.origY + dy))
    });
  }

  function onPointerUp() {
    dragRef.current.active = false;
  }

  async function handleExport() {
    if (!imgObj || saving) return;
    setSaving(true);
    try {
      const outCanvas = document.createElement('canvas');
      outCanvas.width = OUTPUT_SIZE;
      outCanvas.height = OUTPUT_SIZE;
      const ctx = outCanvas.getContext('2d');
      drawToCanvas(ctx, OUTPUT_SIZE, imgObj, fitMode, zoom, rotation, offset);
      const blob = await new Promise((resolve, reject) => {
        outCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Export failed'))), 'image/jpeg', 0.92);
      });
      const outFile = new File([blob], `avatar_1080_${Date.now()}.jpg`, { type: 'image/jpeg' });
      await onConfirm?.(outFile);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 310,
        background: 'rgba(6, 9, 16, 0.82)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16
      }}
      onClick={() => !saving && onCancel?.()}
    >
      <div
        className="v3-glass-strong"
        style={{
          width: '100%',
          maxWidth: 400,
          borderRadius: 24,
          padding: 18,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          boxShadow: '0 24px 60px rgba(0,0,0,0.55)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: '1rem' }}>Avatar Studio</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {targetLabel} · 1080 × 1080 px (1:1)
            </div>
          </div>
          <button type="button" className="v3-icon-btn" onClick={() => !saving && onCancel?.()} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <div
            style={{
              position: 'relative',
              width: PREVIEW_SIZE,
              height: PREVIEW_SIZE,
              borderRadius: 24,
              overflow: 'hidden',
              border: '1px solid var(--border-glass-strong)',
              touchAction: 'none',
              cursor: 'grab',
              userSelect: 'none'
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <canvas ref={canvasRef} style={{ width: PREVIEW_SIZE, height: PREVIEW_SIZE, display: 'block' }} />
            <div
              style={{
                position: 'absolute',
                inset: 0,
                borderRadius: '50%',
                border: '1.5px dashed rgba(255,255,255,0.38)',
                pointerEvents: 'none',
                boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.22)'
              }}
            />
          </div>
        </div>

        <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', textAlign: 'center' }}>
          Drag photo to position · Choose Crop or Square Border Fit
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
          {FIT_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`v3-chip ${fitMode === m.id ? 'active' : ''}`}
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, fontSize: '0.76rem', padding: '7px 8px' }}
              onClick={() => {
                setFitMode(m.id);
                setOffset({ x: 0, y: 0 });
                setZoom(1);
              }}
            >
              {m.id === 'crop' ? <Maximize2 size={12} /> : <Square size={12} />}
              {m.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <ZoomIn size={15} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
          <input
            type="range"
            min={0.6}
            max={3.2}
            step={0.02}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            style={{ flex: 1, accentColor: 'var(--accent-solid)' }}
          />
          <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', width: 38, textAlign: 'right' }}>
            {zoom.toFixed(1)}×
          </span>
          <GlassButton
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            style={{ padding: '7px 10px', fontSize: '0.78rem' }}
            title="Rotate 90°"
          >
            <RotateCw size={14} /> 90°
          </GlassButton>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
          <GlassButton type="button" onClick={() => !saving && onCancel?.()} disabled={saving}>
            Cancel
          </GlassButton>
          <GlassButton type="button" variant="primary" onClick={handleExport} disabled={saving || !imgObj}>
            <Check size={15} /> {saving ? 'Saving 1080×1080…' : 'Save 1080×1080'}
          </GlassButton>
        </div>
      </div>
    </div>
  );
}
