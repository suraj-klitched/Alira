import React, { useRef } from 'react';
import { Edit3, Heart, Reply } from 'lucide-react';
import { triggerHaptic } from '../lib/haptics';

const SWIPE_MAX = 72;
const SWIPE_TRIGGER = 50;
const LONG_PRESS_MS = 250;

export const SwipeableMessage = React.memo(function SwipeableMessage({
  disabled,
  onLongPress,
  onSwipeReply,
  onSwipeRight,
  rightSwipeKind = 'heart',
  children
}) {
  const innerRef = useRef(null);
  const leftIndRef = useRef(null);
  const rightIndRef = useRef(null);
  const stateRef = useRef({
    active: false,
    id: null,
    x: 0,
    y: 0,
    swiping: false,
    dir: null, // 'left' = Reply | 'right' = Info
    triggered: false,
    lpFired: false,
    lpTimer: null,
    suppressClickUntil: 0,
    capturedEl: null
  });

  function clearLp() {
    const st = stateRef.current;
    if (st.lpTimer) {
      clearTimeout(st.lpTimer);
      st.lpTimer = null;
    }
  }

  function applyVisual(dx, animate) {
    const inner = innerRef.current;
    const leftInd = leftIndRef.current;
    const rightInd = rightIndRef.current;
    if (inner) {
      if (animate) {
        const cs = getComputedStyle(document.documentElement);
        const motionTiming = cs.getPropertyValue('--motion-timing').trim() || '200ms';
        const motionEase = cs.getPropertyValue('--motion-ease').trim() || 'cubic-bezier(0.22, 1, 0.36, 1)';
        inner.style.transition = `transform ${motionTiming} ${motionEase}`;
        inner.style.transform = dx !== 0 ? `translate3d(${dx}px, 0, 0)` : '';
        if (dx === 0) {
          setTimeout(() => {
            if (innerRef.current && !stateRef.current.swiping) {
              innerRef.current.style.willChange = '';
            }
          }, 260);
        }
      } else {
        inner.style.willChange = 'transform';
        inner.style.transition = 'none';
        inner.style.transform = dx !== 0 ? `translate3d(${dx}px, 0, 0)` : '';
      }
    }
    if (leftInd) {
      if (dx > 8) {
        const ratio = Math.min(1, dx / SWIPE_TRIGGER);
        leftInd.style.opacity = String(ratio);
        leftInd.style.transform = `scale(${dx >= SWIPE_TRIGGER ? 1.12 : 0.88 + ratio * 0.14})`;
      } else {
        leftInd.style.opacity = '0';
        leftInd.style.transform = 'scale(0.8)';
      }
    }
    if (rightInd) {
      if (dx < -8) {
        const adx = Math.abs(dx);
        const ratio = Math.min(1, adx / SWIPE_TRIGGER);
        rightInd.style.opacity = String(ratio);
        rightInd.style.transform = `scale(${adx >= SWIPE_TRIGGER ? 1.12 : 0.88 + ratio * 0.14})`;
      } else {
        rightInd.style.opacity = '0';
        rightInd.style.transform = 'scale(0.8)';
      }
    }
  }

  function releaseCapture() {
    const st = stateRef.current;
    if (st.capturedEl && st.id !== null) {
      try { st.capturedEl.releasePointerCapture(st.id); } catch {}
    }
    st.capturedEl = null;
  }

  function onPointerDown(e) {
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('button, a, audio, video, input')) return;

    const st = stateRef.current;
    clearLp();
    st.active = true;
    st.id = e.pointerId;
    st.x = e.clientX;
    st.y = e.clientY;
    st.swiping = false;
    st.dir = null;
    st.triggered = false;
    st.lpFired = false;

    st.lpTimer = setTimeout(() => {
      st.lpTimer = null;
      if (st.active && !st.swiping) {
        st.lpFired = true;
        st.suppressClickUntil = Date.now() + 500;
        window.getSelection?.()?.removeAllRanges?.();
        triggerHaptic(16);
        onLongPress?.({ x: st.x, y: st.y });
      }
    }, LONG_PRESS_MS);
  }

  function onPointerMove(e) {
    const st = stateRef.current;
    if (!st.active || e.pointerId !== st.id) return;

    const dx = e.clientX - st.x;
    const dy = e.clientY - st.y;

    if (Math.abs(dx) > 12 || Math.abs(dy) > 12) clearLp();

    if (!st.swiping) {
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx > 0 && !onSwipeRight) return;
        if (dx < 0 && !onSwipeReply) return;
        st.swiping = true;
        st.dir = dx < 0 ? 'left' : 'right';
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
          st.capturedEl = e.currentTarget;
        } catch {}
      } else if (Math.abs(dy) > 14) {
        st.active = false;
        clearLp();
        return;
      }
    }

    if (st.swiping) {
      const clamped = st.dir === 'left'
        ? Math.max(-SWIPE_MAX, Math.min(0, dx))
        : Math.max(0, Math.min(SWIPE_MAX, dx));
      applyVisual(clamped, false);
      if (Math.abs(clamped) >= SWIPE_TRIGGER && !st.triggered) {
        st.triggered = true;
        triggerHaptic(14);
      }
    }
  }

  function finish() {
    const st = stateRef.current;
    if (!st.active && !st.swiping) return;
    clearLp();
    releaseCapture();
    const fireDir = st.swiping && st.triggered ? st.dir : null;
    if (st.swiping) st.suppressClickUntil = Date.now() + 300;
    st.active = false;
    st.id = null;
    st.swiping = false;
    st.dir = null;
    st.triggered = false;
    applyVisual(0, true);
    if (fireDir === 'left') onSwipeReply?.();
    else if (fireDir === 'right') onSwipeRight?.();
  }

  return (
    <div
      className="v3-msg-touch"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onClickCapture={(e) => {
        if (Date.now() < stateRef.current.suppressClickUntil) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      onContextMenu={(e) => {
        if (disabled) return;
        e.preventDefault();
        const st = stateRef.current;
        clearLp();
        if (st.lpFired || Date.now() < st.suppressClickUntil) return;
        st.lpFired = true;
        st.suppressClickUntil = Date.now() + 500;
        window.getSelection?.()?.removeAllRanges?.();
        triggerHaptic(16);
        onLongPress?.({ x: e.clientX, y: e.clientY });
      }}
    >
      <div
        ref={leftIndRef}
        className="v3-swipe-indicator left"
        style={{
          opacity: 0,
          transform: 'scale(0.8)',
          background: 'var(--accent-glow)',
          borderColor: 'var(--accent-solid)',
          color: 'var(--accent-solid)',
          boxShadow: 'var(--shadow-glass)'
        }}
      >
        {rightSwipeKind === 'edit' ? <Edit3 size={15} /> : <Heart size={15} />}
      </div>

      <div
        ref={rightIndRef}
        className="v3-swipe-indicator right"
        style={{
          opacity: 0,
          transform: 'scale(0.8)',
          background: 'var(--accent-glow)',
          borderColor: 'var(--accent-solid)',
          color: 'var(--accent-solid)',
          boxShadow: 'var(--shadow-glass)'
        }}
      >
        <Reply size={15} />
      </div>

      <div ref={innerRef} className="v3-swipe-inner">
        {children}
      </div>
    </div>
  );
});
