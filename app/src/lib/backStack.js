import { useEffect, useRef } from 'react';
import { triggerFeedback } from './soundFx';

const layers = [];
let ignoreNextPopCount = 0;
let seq = 0;

export function consumeIgnoredPop() {
  if (ignoreNextPopCount > 0) {
    ignoreNextPopCount -= 1;
    return true;
  }
  return false;
}

export function popHistoryIfState(predicate) {
  if (typeof window === 'undefined') return false;
  try {
    if (predicate(window.history.state)) {
      ignoreNextPopCount += 1;
      window.history.back();
      return true;
    }
  } catch {}
  return false;
}

export function consumeTopBackLayer() {
  if (!layers.length) return false;
  const top = layers.pop();
  triggerFeedback('back');
  try {
    top.close?.();
  } catch {}
  return true;
}

export function pushBackLayer(key, closeFn) {
  const token = `${key}_${++seq}`;
  layers.push({ token, close: closeFn });
  try {
    window.history.pushState({ v3Scope: 'samvaad', v3LayerToken: token }, '');
  } catch {}
  return token;
}

export function removeBackLayer(token) {
  if (!token) return;
  const idx = layers.findIndex((l) => l.token === token);
  if (idx === -1) return;
  const isTop = idx === layers.length - 1;
  layers.splice(idx, 1);
  if (isTop && typeof window !== 'undefined' && window.history.state?.v3LayerToken === token) {
    ignoreNextPopCount += 1;
    try {
      window.history.back();
    } catch {
      ignoreNextPopCount = Math.max(0, ignoreNextPopCount - 1);
    }
  }
}

export function useBackLayer(isOpen, onClose, key = 'layer') {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return undefined;
    const token = pushBackLayer(key, () => onCloseRef.current?.());
    return () => removeBackLayer(token);
  }, [isOpen, key]);
}
