// Unified Cross-Platform Haptics (Native Android Linear Actuator + Web Vibration + iOS Switch Taptic + 58Hz Acoustic Thump)

let switchLabel = null;
let sharedAc = null;
let acousticEnabled = true;

export function setAcousticHapticsEnabled(val) {
  acousticEnabled = val !== false;
}

export function isAppleMobile() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function getOrCreateSwitch() {
  if (typeof document === 'undefined') return null;
  if (switchLabel && switchLabel.isConnected) return switchLabel;
  const lbl = document.createElement('label');
  lbl.setAttribute('aria-hidden', 'true');
  lbl.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0.001;pointer-events:none;overflow:hidden;';
  const inp = document.createElement('input');
  inp.type = 'checkbox';
  inp.setAttribute('switch', '');
  lbl.appendChild(inp);
  document.body?.appendChild(lbl);
  switchLabel = lbl;
  return lbl;
}

function unlockAudio() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!sharedAc || sharedAc.state === 'closed') sharedAc = new AC();
    if (sharedAc.state === 'suspended') sharedAc.resume().catch(() => {});
    return sharedAc;
  } catch {
    return null;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => {
    if (isAppleMobile()) unlockAudio();
  }, { passive: true });
}

function playAcousticThumpPattern(pattern) {
  if (!acousticEnabled) return;
  const ac = unlockAudio();
  if (!ac) return;
  const arr = Array.isArray(pattern) ? pattern : [Number(pattern) || 35];
  let offsetSec = 0;
  let pulses = 0;
  for (let i = 0; i < arr.length && pulses < 6; i++) {
    const ms = Math.max(15, Math.min(600, Number(arr[i]) || 35));
    if (i % 2 === 0) {
      const dur = Math.min(0.055, Math.max(0.026, ms / 1400));
      const t0 = ac.currentTime + offsetSec;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(62, t0);
      osc.frequency.exponentialRampToValueAtTime(26, t0 + dur);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.42, t0 + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.006);
      pulses++;
    }
    offsetSec += ms / 1000;
  }
}

const TACTILE_FALLBACK_MS = {
  tick: 7,
  click: 12,
  double: [10, 42, 10],
  heavy: 22,
  back: 8
};

// Crisp Gboard-style micro-haptics for UI touch, back, toggles, send, delete, saved
export function triggerTactile(kind = 'tick') {
  try {
    if (typeof window !== 'undefined' && window.AliraNative && typeof window.AliraNative.performHaptic === 'function') {
      window.AliraNative.performHaptic(String(kind || 'tick'));
      return;
    }
  } catch {}

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' && !isAppleMobile()) {
      navigator.vibrate(TACTILE_FALLBACK_MS[kind] || 9);
      return;
    }
  } catch {}

  if (isAppleMobile()) {
    try {
      const lbl = getOrCreateSwitch();
      if (lbl) lbl.click();
    } catch {}
  }
}

export function triggerHaptic(pattern = 14, { gesture = true, acoustic = false } = {}) {
  try {
    if (typeof window !== 'undefined' && window.AliraNative && typeof window.AliraNative.vibratePattern === 'function') {
      const arr = Array.isArray(pattern) ? pattern : [Number(pattern) || 14];
      window.AliraNative.vibratePattern(JSON.stringify(arr));
      return;
    }
  } catch {}

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' && !isAppleMobile()) {
      navigator.vibrate(pattern);
      return;
    }
  } catch {}

  if (!isAppleMobile()) return;

  if (gesture) {
    try {
      const lbl = getOrCreateSwitch();
      if (lbl) lbl.click();
    } catch {}
  }

  if (acoustic) {
    playAcousticThumpPattern(pattern);
  }
}
