import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, X } from 'lucide-react';
import { useSkinMotion } from '../../styles/motion';
import { initialsOf } from '../../lib/initials';
import { triggerFeedback } from '../../lib/soundFx';

export function AuroraBackdrop() {
  return (
    <div className="v3-aurora-layer" aria-hidden="true">
      <div className="v3-aurora-blob b1" />
      <div className="v3-aurora-blob b2" />
      <div className="v3-aurora-blob b3" />
    </div>
  );
}

export function GlassCard({ children, className = '', style }) {
  return (
    <div className={`v3-glass-tile ${className}`.trim()} style={style}>
      {children}
    </div>
  );
}

export function GlassButton({ variant = 'default', className = '', pulseSeq = 0, silent = false, onClick, children, ...props }) {
  const { springTap } = useSkinMotion();
  const variantClass = variant === 'primary' ? 'primary' : variant === 'danger' ? 'danger' : '';
  const handleClick = (ev) => {
    if (!silent && !props.disabled) triggerFeedback('tap');
    onClick?.(ev);
  };
  return (
    <motion.button
      type="button"
      whileTap={springTap}
      className={`v3-btn ${variantClass} ${pulseSeq > 0 ? 'v3-pulse-host' : ''} ${className}`.trim()}
      onClick={handleClick}
      {...props}
    >
      {children}
      <PulseWave seq={pulseSeq} />
    </motion.button>
  );
}

export function useHorizontalSwipe({ items = [], active, onChange, disabled = false }) {
  const swipeRef = useRef(null);
  return {
    onTouchStart: (e) => {
      if (disabled || !e.touches || e.touches.length !== 1) { swipeRef.current = null; return; }
      const t = e.target;
      if (t?.closest?.('input, textarea, select, [contenteditable="true"], .v3-calls-contacts, .v3-seg-scroll, .v3-emoji-cats, .v3-n1c-codes, .v3-msg-touch')) {
        swipeRef.current = null;
        return;
      }
      swipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, ts: Date.now() };
    },
    onTouchEnd: (e) => {
      const st = swipeRef.current;
      swipeRef.current = null;
      if (!st || disabled || !e.changedTouches || !e.changedTouches.length) return;
      const dx = e.changedTouches[0].clientX - st.x;
      const dy = e.changedTouches[0].clientY - st.y;
      const dt = Date.now() - st.ts;
      if (dt > 650 || Math.abs(dx) < 52 || Math.abs(dx) < Math.abs(dy) * 1.35) return;
      const idx = items.indexOf(active);
      if (idx < 0) return;
      if (dx < 0 && idx < items.length - 1) onChange?.(items[idx + 1]);
      else if (dx > 0 && idx > 0) onChange?.(items[idx - 1]);
    }
  };
}

export function SegmentedDock({ options = [], value, onChange, scrollable = false, variant = 'dock', layoutId = 'seg-pill', compact = false, style }) {
  const { springUi } = useSkinMotion();
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const isUnder = variant === 'underline';
  if (scrollable || isUnder) {
    return (
      <div
        className={`${scrollable ? 'v3-seg-scroll' : 'v3-seg-grid-plain'}${isUnder ? ' is-underline' : ''}${compact ? ' is-compact' : ''}`}
        role="tablist"
        style={!scrollable ? { '--seg-count': Math.max(1, options.length), ...(style || {}) } : style}
      >
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={active}
              className={`v3-seg-tab${scrollable ? ' is-scroll' : ''}${isUnder ? ' is-underline' : ''}${active ? ' active' : ''}`}
              onClick={(ev) => { if (opt.value !== value) triggerFeedback('tab'); onChange?.(opt.value, ev); }}
            >
              {active && (
                <motion.span
                  layoutId={layoutId}
                  className={isUnder ? 'v3-seg-underline-bar' : 'v3-seg-pill-bg'}
                  transition={springUi}
                  aria-hidden="true"
                />
              )}
              <span className="v3-seg-label">{opt.icon}{opt.label}</span>
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div
      className={`v3-seg-nav${compact ? ' is-compact' : ''}`}
      role="tablist"
      style={{ '--seg-count': Math.max(1, options.length), '--seg-idx': idx, ...(style || {}) }}
    >
      <div className="v3-seg-slider" aria-hidden="true" />
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={`v3-seg-tab${active ? ' active' : ''}`}
            onClick={(ev) => { if (opt.value !== value) triggerFeedback('tab'); onChange?.(opt.value, ev); }}
          >
            <span className="v3-seg-label">{opt.icon}{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function PillSwitch({ checked, onChange, label, pulseSeq = 0 }) {
  const { springUi } = useSkinMotion();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="v3-switch"
      onClick={() => { triggerFeedback(!checked ? 'toggleOn' : 'toggleOff'); onChange(!checked); }}
    >
      <motion.span
        className="v3-switch-knob"
        animate={{ x: checked ? 20 : 0 }}
        transition={springUi}
      />
      <PulseWave seq={pulseSeq} />
    </button>
  );
}

export function FloatingPortal({ children }) {
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}

export function FloatingPopover({ open, anchorRef, onClose, align = 'right', width = 188, children, className = '' }) {
  const { popover } = useSkinMotion();
  const [coords, setCoords] = useState({ top: 64, left: 12 });
  const prevPopOpenRef = useRef(false);
  useEffect(() => {
    if (open && !prevPopOpenRef.current) triggerFeedback('enter');
    else if (!open && prevPopOpenRef.current) triggerFeedback('exit');
    prevPopOpenRef.current = !!open;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const update = () => {
      const el = anchorRef?.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const left = align === 'right'
        ? Math.max(10, Math.min(window.innerWidth - width - 10, r.right - width))
        : Math.max(10, Math.min(window.innerWidth - width - 10, r.left));
      const spaceBelow = window.innerHeight - r.bottom;
      const top = spaceBelow > 180 ? r.bottom + 8 : Math.max(10, r.top - 220);
      setCoords({ top: Math.round(top), left: Math.round(left) });
    };
    update();
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('resize', update);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, anchorRef, align, width, onClose]);

  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 'var(--z-popover, 1000)', background: 'transparent' }}
      onClick={() => onClose?.()}
      onContextMenu={(e) => { e.preventDefault(); onClose?.(); }}
    >
      <motion.div
        {...popover}
        className={className}
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          top: coords.top,
          left: coords.left,
          width,
          zIndex: 'calc(var(--z-popover, 1000) + 1)'
        }}
      >
        {children}
      </motion.div>
    </div>,
    document.body
  );
}

export function GlassSelect({ options, value, onChange, placeholder = 'Select...' }) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, width: 170 });
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const updateCoords = () => {
    if (!triggerRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    const estH = Math.min(220, Math.max(52, options.length * 40 + 14));
    const menuW = Math.min(window.innerWidth - 20, Math.max(Math.round(r.width), 210));
    const spaceBelow = window.innerHeight - r.bottom - 76;
    const top = spaceBelow >= estH + 8 ? r.bottom + 6 : Math.max(10, r.top - estH - 6);
    const idealLeft = r.right - menuW;
    const left = Math.max(10, Math.min(window.innerWidth - menuW - 10, idealLeft));
    setCoords({
      top: Math.round(top),
      left: Math.round(left),
      width: Math.round(menuW)
    });
  };

  useEffect(() => {
    if (!open) return;
    updateCoords();
    const onScrollOrResize = (e) => {
      if (e?.type === 'scroll' && menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setOpen(false);
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  const { springTap, popover } = useSkinMotion();
  const current = options.find((o) => o.value === value);

  return (
    <div className="v3-select-wrap">
      <motion.button
        ref={triggerRef}
        type="button"
        whileTap={springTap}
        className="v3-select-trigger"
        onClick={() => {
          updateCoords();
          setOpen((v) => !v);
        }}
        aria-expanded={open}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {current ? current.label : placeholder}
        </span>
        <ChevronDown
          size={16}
          style={{
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 180ms ease'
          }}
        />
      </motion.button>

      {open && typeof document !== 'undefined' && createPortal(
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 'var(--z-popover, 1000)', background: 'transparent' }}
          onClick={() => setOpen(false)}
        >
          <motion.div
            ref={menuRef}
            className="v3-select-menu"
            {...popover}
            role="listbox"
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: coords.width,
              maxHeight: 220,
              overflowY: 'auto',
              touchAction: 'pan-y',
              WebkitOverflowScrolling: 'touch',
              background: 'var(--bg-glass-strong)',
              backdropFilter: 'var(--blur-glass)',
              WebkitBackdropFilter: 'var(--blur-glass)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-glass-strong)',
              boxShadow: 'var(--shadow-glass)',
              borderRadius: 14,
              padding: 4,
              zIndex: 'calc(var(--z-popover, 1000) + 1)'
            }}
          >
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`v3-select-option ${active ? 'active' : ''}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{opt.label}</span>
                  {active && <Check size={15} className="v3-check-draw" />}
                </button>
              );
            })}
          </motion.div>
        </div>,
        document.body
      )}
    </div>
  );
}

export function SheetHandle({ onClose, style }) {
  const dragYRef = useRef(null);
  const togglePanel = (el, dir) => {
    const panel = el?.closest?.('.v3-sheet-panel');
    if (!panel) return;
    const isExp = panel.classList.contains('v3-sheet-expanded');
    if (dir === 'down') {
      if (isExp) panel.classList.remove('v3-sheet-expanded');
      else onClose?.();
    } else if (dir === 'up') {
      panel.classList.add('v3-sheet-expanded');
    } else {
      panel.classList.toggle('v3-sheet-expanded');
    }
  };
  return (
    <div
      className="v3-sheet-handle-zone"
      style={style}
      onPointerDown={(e) => {
        dragYRef.current = e.clientY;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
      }}
      onPointerUp={(e) => {
        if (dragYRef.current === null) return;
        const dy = e.clientY - dragYRef.current;
        dragYRef.current = null;
        if (dy > 50) togglePanel(e.currentTarget, 'down');
        else if (dy < -30) togglePanel(e.currentTarget, 'up');
        else if (Math.abs(dy) < 12) togglePanel(e.currentTarget, 'toggle');
      }}
      onPointerCancel={() => { dragYRef.current = null; }}
      title="Tap or drag up to resize · Drag down to close"
    >
      <div className="v3-sheet-handle" />
    </div>
  );
}

export function GlassSheet({ open, onClose, title, zIndex, children }) {
  const { sheet } = useSkinMotion();
  const prevOpenRef = useRef(false);
  useEffect(() => {
    if (open && !prevOpenRef.current) triggerFeedback('enter');
    else if (!open && prevOpenRef.current) triggerFeedback('exit');
    prevOpenRef.current = !!open;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="v3-sheet-backdrop"
          style={zIndex ? { zIndex } : undefined}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            className="v3-sheet-panel"
            {...sheet}
            onClick={(e) => e.stopPropagation()}
          >
            <SheetHandle onClose={onClose} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: '1.05rem' }}>{title}</h3>
              <GlassButton onClick={onClose} style={{ padding: '6px 8px', borderRadius: 12 }} aria-label="Close">
                <X size={16} />
              </GlassButton>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function SpeechBubble({ side = 'other', sender, text, time, status }) {
  return (
    <div className={`v3-bubble-row ${side}`}>
      <div className={`v3-bubble ${side}`}>
        {side === 'other' && sender && (
          <div style={{ fontSize: '0.74rem', fontWeight: 700, opacity: 0.78, marginBottom: 3 }}>
            {sender}
          </div>
        )}
        <div>{text}</div>
        <div className="v3-bubble-meta">
          <span>{time}</span>
          {status && <span>{status}</span>}
        </div>
      </div>
    </div>
  );
}


export function Avatar({ src, name, size, radius, className = '', style, icon = null, onClick, title }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const mergedStyle = {
    ...(size ? { width: size, height: size } : {}),
    ...(radius !== undefined ? { borderRadius: radius } : {}),
    ...(style || {})
  };

  return (
    <div
      className={`v3-avatar ${className}`.trim()}
      style={Object.keys(mergedStyle).length ? mergedStyle : undefined}
      onClick={onClick}
      title={title}
    >
      {icon ? (
        icon
      ) : src && !failed ? (
        <img src={src} alt="" onError={() => setFailed(true)} />
      ) : (
        initialsOf(name)
      )}
    </div>
  );
}

export function PulseWave({ seq }) {
  if (!seq) return null;
  return <span key={seq} className="v3-pulse-wave" aria-hidden="true" />;
}

export function usePulse(ms = 600) {
  const [seq, setSeq] = useState(0);
  const timerRef = useRef(null);
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);
  const fire = useCallback(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    setSeq((n) => n + 1);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setSeq(0);
    }, ms);
  }, [ms]);
  return [seq, fire];
}

export function OdometerNumber({ value, className = '' }) {
  const isNum = value !== null && value !== undefined && value !== '' && typeof value !== 'boolean' && Number.isFinite(Number(value));
  const num = isNum ? Number(value) : NaN;
  const display = isNum ? String(num) : String(value ?? '');
  const prevRef = useRef(num);
  const [anim, setAnim] = useState(null);
  const seqRef = useRef(0);

  useEffect(() => {
    if (!isNum) return;
    const prev = prevRef.current;
    if (!Number.isFinite(prev)) {
      prevRef.current = num;
      return;
    }
    if (prev === num) return;
    prevRef.current = num;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
      setAnim(null);
      return;
    }
    const seq = ++seqRef.current;
    setAnim({ fromStr: String(prev), toStr: String(num), dir: num > prev ? 'up' : 'down', seq });
    const t = setTimeout(() => {
      setAnim((cur) => (cur && cur.seq === seq ? null : cur));
    }, 340);
    return () => clearTimeout(t);
  }, [isNum, num]);

  if (!isNum || !anim) {
    return <span className={`v3-odo-num ${className}`.trim()}>{display}</span>;
  }

  const len = Math.max(anim.fromStr.length, anim.toStr.length);
  const fromPad = anim.fromStr.padStart(len, ' ');
  const toPad = anim.toStr.padStart(len, ' ');
  const outCls = anim.dir === 'up' ? 'v3-odo-out-up' : 'v3-odo-out-down';
  const inCls = anim.dir === 'up' ? 'v3-odo-in-up' : 'v3-odo-in-down';

  return (
    <span className={`v3-odo-num ${className}`.trim()} aria-label={display}>
      {toPad.split('').map((ch, i) => {
        const oldCh = fromPad[i];
        const colKey = len - i;
        if (ch === oldCh) {
          return <span key={colKey} className="v3-odo-char">{ch}</span>;
        }
        return (
          <span key={`${colKey}-${anim.seq}`} className="v3-odo-slot">
            <span className="v3-odo-spacer" aria-hidden="true">{ch !== ' ' ? ch : oldCh}</span>
            {oldCh !== ' ' && <span className={`v3-odo-prev ${outCls}`} aria-hidden="true">{oldCh}</span>}
            {ch !== ' ' && <span className={`v3-odo-curr ${inCls}`}>{ch}</span>}
          </span>
        );
      })}
    </span>
  );
}
