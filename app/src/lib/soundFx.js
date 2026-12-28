// Theme-Sensitive Soothing UI Acoustics & Tactile Engine (Web Audio API, Zero Asset Bloat)
// Synthesizes crisp, calming micro-sounds tailored to all 12 Alira skins, paired with native
// Android linear-actuator haptics and global delegated coverage across every button, tab,
// toggle, sheet, popover, Enter, Escape, send, delete, save, and back action.

import { triggerTactile } from './haptics';

let ctx = null;
let uiSoundsEnabled = true;
let uiHapticsEnabled = true;
let uiSoundLevel = 'balanced'; // 'subtle' | 'balanced' | 'rich'
let activeSkin = 'spatial';
let lastSemanticTs = 0;
let lastTapTs = 0;
let lastHapticTs = 0;
let lastPointerDownTs = 0;
let globalInstalled = false;

// Calibrated for real mobile speakers (previous 0.065/0.125/0.205 * 0.38 was <5% amplitude)
const LEVEL_GAIN = {
  subtle: 0.14,
  balanced: 0.28,
  rich: 0.44
};

// Distinct, soothing acoustic personality for every single Alira skin
const SKIN_AUDIO_PROFILES = {
  spatial:   { wave: 'sine',     base: 587.33, ratio: 1.5,  attack: 0.004, decay: 0.085, filterHz: 3400, glide: 1.03, harmonics: 0.20 }, // airy glass bell
  bento:     { wave: 'triangle', base: 440.00, ratio: 1.33, attack: 0.003, decay: 0.060, filterHz: 2400, glide: 1.00, harmonics: 0.10 }, // clean marimba pip
  liquid:    { wave: 'sine',     base: 523.25, ratio: 1.49, attack: 0.005, decay: 0.095, filterHz: 3100, glide: 1.15, harmonics: 0.16 }, // dewy water droplet
  wabisabi:  { wave: 'triangle', base: 329.63, ratio: 1.25, attack: 0.006, decay: 0.095, filterHz: 1650, glide: 0.98, harmonics: 0.08 }, // warm ceramic / wood
  swiss:     { wave: 'sine',     base: 740.00, ratio: 1.25, attack: 0.002, decay: 0.036, filterHz: 4000, glide: 1.00, harmonics: 0.06 }, // crisp Swiss click
  clay:      { wave: 'sine',     base: 392.00, ratio: 1.33, attack: 0.007, decay: 0.075, filterHz: 1850, glide: 1.09, harmonics: 0.08 }, // soft plush bubble
  brutal:    { wave: 'triangle', base: 293.66, ratio: 1.5,  attack: 0.002, decay: 0.044, filterHz: 2800, glide: 0.91, harmonics: 0.14 }, // taut punchy snap
  frutiger:  { wave: 'sine',     base: 659.25, ratio: 1.5,  attack: 0.004, decay: 0.105, filterHz: 4400, glide: 1.06, harmonics: 0.24 }, // glossy aqua sparkle
  terminal:  { wave: 'square',   base: 520.00, ratio: 1.2,  attack: 0.001, decay: 0.028, filterHz: 1900, glide: 1.00, harmonics: 0.00 }, // hushed phosphor key
  synthwave: { wave: 'sawtooth', base: 349.23, ratio: 1.5,  attack: 0.005, decay: 0.095, filterHz: 1450, glide: 1.03, harmonics: 0.18 }, // warm analog pad
  nordic:    { wave: 'sine',     base: 783.99, ratio: 1.33, attack: 0.005, decay: 0.088, filterHz: 3600, glide: 1.01, harmonics: 0.12 }, // delicate ice chime
  stealth:   { wave: 'sine',     base: 220.00, ratio: 1.2,  attack: 0.003, decay: 0.042, filterHz: 1050, glide: 0.86, harmonics: 0.00 }  // quiet OLED thud
};

function getCtx() {
  try {
    if (typeof window === 'undefined') return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ctx || ctx.state === 'closed') ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}

export function syncSoundPrefs(prefs = {}, skinId) {
  if (prefs && typeof prefs === 'object') {
    uiSoundsEnabled = prefs.uiSounds !== false && prefs.sound !== false;
    uiHapticsEnabled = prefs.uiHaptics !== false;
    if (prefs.uiSoundLevel === 'subtle' || prefs.uiSoundLevel === 'balanced' || prefs.uiSoundLevel === 'rich') {
      uiSoundLevel = prefs.uiSoundLevel;
    }
  }
  if (skinId) activeSkin = String(skinId);
}

export function setActiveSoundSkin(skinId) {
  if (skinId) activeSkin = String(skinId);
}

function getProfile(skinId) {
  const docSkin = typeof document !== 'undefined' ? document.documentElement.getAttribute('data-skin') : '';
  return SKIN_AUDIO_PROFILES[skinId || activeSkin || docSkin] || SKIN_AUDIO_PROFILES.spatial;
}

function playTone(ac, freqStart, freqEnd, startOffset, dur, gainMul, prof, waveOverride) {
  const t0 = ac.currentTime + startOffset;
  const master = Math.min(0.65, (LEVEL_GAIN[uiSoundLevel] || LEVEL_GAIN.balanced) * gainMul);
  if (master <= 0.001) return;

  const osc = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const env = ac.createGain();

  osc.type = waveOverride || prof.wave;
  osc.frequency.setValueAtTime(Math.max(55, freqStart), t0);
  if (Math.abs(freqEnd - freqStart) > 1) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(55, freqEnd), t0 + dur);
  }

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(prof.filterHz, t0);
  filter.Q.setValueAtTime(0.85, t0);

  env.gain.setValueAtTime(0.0001, t0);
  env.gain.linearRampToValueAtTime(master, t0 + Math.min(prof.attack, dur * 0.35));
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  osc.connect(filter);
  filter.connect(env);
  env.connect(ac.destination);

  osc.onended = () => {
    try { osc.disconnect(); filter.disconnect(); env.disconnect(); } catch {}
  };
  osc.start(t0);
  osc.stop(t0 + dur + 0.018);

  if (prof.harmonics > 0 && gainMul >= 0.45 && dur >= 0.042) {
    const hOsc = ac.createOscillator();
    const hEnv = ac.createGain();
    hOsc.type = 'sine';
    hOsc.frequency.setValueAtTime(Math.max(110, freqStart * 2), t0);
    hEnv.gain.setValueAtTime(0.0001, t0);
    hEnv.gain.linearRampToValueAtTime(master * prof.harmonics, t0 + prof.attack);
    hEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * 0.72);
    hOsc.connect(hEnv);
    hEnv.connect(ac.destination);
    hOsc.onended = () => {
      try { hOsc.disconnect(); hEnv.disconnect(); } catch {}
    };
    hOsc.start(t0);
    hOsc.stop(t0 + dur * 0.8 + 0.012);
  }
}

function dispatchNotes(ac, event, skinId) {
  const p = getProfile(skinId);
  const b = p.base;
  switch (event) {
    case 'tap':
      playTone(ac, b * 0.94, b * 0.94 * p.glide, 0, Math.min(0.046, p.decay * 0.68), 0.56, p);
      break;
    case 'tab':
      playTone(ac, b * 0.86, b * 1.06, 0, Math.min(0.060, p.decay * 0.82), 0.62, p);
      break;
    case 'enter':
      playTone(ac, b * 0.84, b * 1.08, 0, 0.066, 0.62, p);
      playTone(ac, b * 1.24, b * 1.28, 0.030, 0.072, 0.42, p, 'sine');
      break;
    case 'exit':
      playTone(ac, b * 0.98, b * 0.70, 0, 0.072, 0.58, p);
      break;
    case 'toggleOn':
      playTone(ac, b * 0.86, b * 0.94, 0, 0.046, 0.58, p);
      playTone(ac, b * 1.20, b * 1.28, 0.038, 0.072, 0.68, p);
      break;
    case 'toggleOff':
      playTone(ac, b * 1.14, b * 1.02, 0, 0.046, 0.54, p);
      playTone(ac, b * 0.78, b * 0.70, 0.036, 0.068, 0.56, p);
      break;
    case 'back':
      playTone(ac, b * 0.94, b * 0.66, 0, Math.min(0.076, p.decay * 0.95), 0.64, p);
      break;
    case 'send':
      playTone(ac, b * 0.88, b * 1.20, 0, 0.072, 0.72, p);
      playTone(ac, b * 1.34, b * 1.54, 0.034, 0.105, 0.52, p, 'sine');
      break;
    case 'receive':
      playTone(ac, b, b * p.glide, 0, Math.max(0.090, p.decay), 0.70, p);
      playTone(ac, b * p.ratio, b * p.ratio, 0.068, Math.max(0.115, p.decay * 1.25), 0.60, p, 'sine');
      break;
    case 'delete':
      playTone(ac, b * 0.72, b * 0.34, 0, 0.096, 0.82, { ...p, filterHz: Math.min(p.filterHz, 1250) });
      playTone(ac, Math.max(95, b * 0.34), Math.max(66, b * 0.21), 0.048, 0.085, 0.58, p, 'sine');
      break;
    case 'saved':
      playTone(ac, b, b, 0, 0.088, 0.68, p, 'sine');
      playTone(ac, b * 1.498, b * 1.498, 0.066, 0.145, 0.62, p, 'sine');
      break;
    case 'themeShift':
      playTone(ac, b * 0.75, b * 0.75, 0, 0.125, 0.58, p);
      playTone(ac, b, b * p.glide, 0.040, 0.140, 0.64, p, 'sine');
      playTone(ac, b * p.ratio, b * p.ratio, 0.080, 0.175, 0.58, p, 'sine');
      break;
    case 'reveal':
      playTone(ac, b * 0.74, b * 1.15, 0, 0.092, 0.64, p, 'sine');
      break;
    case 'hide':
      playTone(ac, b * 1.04, b * 0.66, 0, 0.082, 0.58, p, 'sine');
      break;
    case 'react':
      playTone(ac, b * 1.06, b * 1.44, 0, 0.066, 0.62, p, 'sine');
      break;
    case 'error':
      playTone(ac, 230, 170, 0, 0.092, 0.72, { ...p, filterHz: 950 }, 'triangle');
      playTone(ac, 185, 134, 0.098, 0.118, 0.64, { ...p, filterHz: 850 }, 'triangle');
      break;
    default:
      playTone(ac, b, b * p.glide, 0, 0.052, 0.52, p);
      break;
  }
}

export function playUiSound(event = 'tap', { skinId, force = false } = {}) {
  if (!force && !uiSoundsEnabled) return;
  const now = performance.now();
  if (!force && event === 'tap' && now - lastTapTs < 42) return;
  if (event !== 'tap') lastSemanticTs = now;
  if (event === 'tap') lastTapTs = now;

  const ac = getCtx();
  if (!ac) return;
  // Never silently drop the very first tap when AudioContext is suspended — resume and play!
  if (ac.state === 'suspended') {
    ac.resume().then(() => {
      try { dispatchNotes(ac, event, skinId); } catch {}
    }).catch(() => {});
    return;
  }
  try { dispatchNotes(ac, event, skinId); } catch {}
}

const HAPTIC_FOR_EVENT = {
  tap: 'tick',
  tab: 'tick',
  enter: 'tick',
  exit: 'tick',
  toggleOn: 'click',
  toggleOff: 'tick',
  back: 'tick',
  send: 'click',
  receive: 'double',
  delete: 'heavy',
  saved: 'click',
  themeShift: 'click',
  reveal: 'tick',
  hide: 'tick',
  react: 'tick',
  error: 'heavy'
};

export function triggerFeedback(event = 'tap', opts = {}) {
  const now = performance.now();
  if (event !== 'tap') lastSemanticTs = now;
  const kind = opts.haptic || HAPTIC_FOR_EVENT[event] || 'tick';
  // Single crisp haptic per touch: skip follow-up tick/click right after pointerdown already ticked!
  const isDistinctAlert = kind === 'heavy' || kind === 'double';
  const justTickedOnPress = !isDistinctAlert && !opts.forceHaptic && (now - lastPointerDownTs < 280);
  if ((uiHapticsEnabled || opts.forceHaptic) && !justTickedOnPress && (isDistinctAlert || opts.forceHaptic || now - lastHapticTs > 48)) {
    lastHapticTs = now;
    triggerTactile(kind);
  }
  if (!opts.hapticOnly) {
    playUiSound(event, opts);
  }
}

const INTERACTIVE_SEL = [
  'button',
  'a[href]',
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="radio"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
  'input[type="submit"]',
  'select',
  '.v3-room-item',
  '.v3-settings-row',
  '.v3-settings-hero',
  '.v3-ctx-item',
  '.v3-nav-tab',
  '.v3-icon-btn',
  '.v3-chip',
  '.v3-select-trigger',
  '.v3-select-option',
  '.v3-fab',
  '.v3-reaction-btn',
  '.v3-craft-pill'
].join(',');

function findInteractiveTarget(raw) {
  if (!raw || typeof raw.closest !== 'function') return null;
  if (raw.closest('[data-silent-fx="true"]')) return null;
  const el = raw.closest(INTERACTIVE_SEL);
  if (!el) return null;
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return null;
  return el;
}

function classifyElementEvent(el) {
  const forced = el.getAttribute('data-fx');
  if (forced === 'none') return null;
  if (forced) return forced;

  const tag = (el.tagName || '').toLowerCase();
  const type = (el.getAttribute('type') || '').toLowerCase();
  const role = (el.getAttribute('role') || '').toLowerCase();
  const aria = (el.getAttribute('aria-label') || '').toLowerCase();
  const cls = typeof el.className === 'string' ? el.className.toLowerCase() : '';
  const txt = (el.textContent || '').trim();

  if (role === 'switch' || type === 'checkbox' || type === 'radio') {
    const nextOn = tag === 'input' ? !!el.checked : el.getAttribute('aria-checked') === 'true';
    return nextOn ? 'toggleOn' : 'toggleOff';
  }
  if (cls.includes('settings-back') || /\b(back|close|dismiss|cancel)\b/.test(aria) || txt === '✕' || txt === '×') {
    return 'exit';
  }
  if (role === 'tab' || cls.includes('nav-tab') || cls.includes('seg-tab') || cls.includes('select-option')) {
    return 'tab';
  }
  if (cls.includes('room-item') || cls.includes('settings-row') || cls.includes('settings-hero')) {
    return 'enter';
  }
  return 'tap';
}

export function installGlobalUiFeedback() {
  if (typeof window === 'undefined' || globalInstalled) return;
  globalInstalled = true;

  // 1. Unlock Web Audio immediately on first touch/key + instant Gboard-fast tactile tick on touch!
  window.addEventListener('pointerdown', (ev) => {
    const ac = getCtx();
    if (ac && ac.state === 'suspended') ac.resume().catch(() => {});
    const el = findInteractiveTarget(ev.target);
    if (!el || el.getAttribute('data-fx') === 'none') return;
    const nowP = performance.now();
    if (uiHapticsEnabled && nowP - lastHapticTs > 48) {
      lastHapticTs = nowP;
      lastPointerDownTs = nowP;
      triggerTactile('tick');
    }
  }, { capture: true, passive: true });

  // 2. Global bubble fallback on click: ANY control that didn't already trigger a semantic sound gets its exact cue!
  window.addEventListener('click', (ev) => {
    if (performance.now() - lastSemanticTs < 95) return;
    const el = findInteractiveTarget(ev.target);
    if (!el) return;
    const evName = classifyElementEvent(el);
    if (!evName) return;
    playUiSound(evName);
  }, { passive: true });

  // 3. Native checkbox / radio / select change coverage
  window.addEventListener('change', (ev) => {
    if (performance.now() - lastSemanticTs < 95) return;
    const el = ev.target;
    if (!el || !el.tagName) return;
    const tag = el.tagName.toLowerCase();
    const type = (el.type || '').toLowerCase();
    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) {
      triggerFeedback(el.checked ? 'toggleOn' : 'toggleOff');
    } else if (tag === 'select') {
      triggerFeedback('tab');
    }
  }, { passive: true });

  // 4. Global Escape (exit) & Enter (confirm/enter) keyboard cues
  window.addEventListener('keydown', (ev) => {
    const ac = getCtx();
    if (ac && ac.state === 'suspended') ac.resume().catch(() => {});
    if (ev.repeat || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.key === 'Escape') {
      setTimeout(() => {
        if (performance.now() - lastSemanticTs >= 95) triggerFeedback('exit');
      }, 0);
    } else if (ev.key === 'Enter' && !ev.shiftKey) {
      const t = ev.target;
      if (t && (t.tagName === 'BUTTON' || t.tagName === 'A' || t.tagName === 'INPUT')) {
        setTimeout(() => {
          if (performance.now() - lastSemanticTs >= 95) triggerFeedback('enter');
        }, 0);
      }
    }
  }, { capture: true, passive: true });
}

// Auto-install cleanly once loaded in browser
if (typeof window !== 'undefined') {
  installGlobalUiFeedback();
}

export function getSkinSoundDescription(skinId) {
  const map = {
    spatial: 'Airy glass bell',
    bento: 'Clean marimba pip',
    liquid: 'Dewy droplet',
    wabisabi: 'Warm ceramic pluck',
    swiss: 'Crisp mechanical click',
    clay: 'Soft plush bubble',
    brutal: 'Taut percussive snap',
    frutiger: 'Glossy aqua sparkle',
    terminal: 'Soft phosphor key',
    synthwave: 'Warm analog blip',
    nordic: 'Arctic crystal tap',
    stealth: 'Whisper OLED thud'
  };
  return map[skinId] || 'Airy glass bell';
}
