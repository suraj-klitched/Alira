export const RINGTONE_PRESETS = [
  { value: 'pulse', label: 'Porcelaine Pulse' },
  { value: 'sonar', label: 'Midnight Sonar' },
  { value: 'aurora', label: 'Aurora Cascade' },
  { value: 'classic', label: 'Classic Ring' }
];

export const TONE_PRESETS = [
  { value: 'glass', label: 'Glass Drop' },
  { value: 'chime', label: 'Warm Chime' },
  { value: 'tap', label: 'Subtle Tap' },
  { value: 'silent', label: 'Silent' }
];

function playSynthNotes(notes, wave = 'sine', gainLevel = 0.22) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const g = ctx.createGain();
    g.gain.value = gainLevel;
    g.connect(ctx.destination);
    let maxEnd = 0.5;
    for (const [freq, start, dur, type] of notes) {
      const o = ctx.createOscillator();
      const ng = ctx.createGain();
      o.type = type || wave;
      o.frequency.setValueAtTime(freq, ctx.currentTime + start);
      ng.gain.setValueAtTime(0.001, ctx.currentTime + start);
      ng.gain.exponentialRampToValueAtTime(1, ctx.currentTime + start + 0.015);
      ng.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
      o.connect(ng);
      ng.connect(g);
      o.start(ctx.currentTime + start);
      o.stop(ctx.currentTime + start + dur + 0.02);
      if (start + dur > maxEnd) maxEnd = start + dur;
    }
    setTimeout(() => { try { ctx.close(); } catch {} }, Math.round((maxEnd + 0.25) * 1000));
  } catch {}
  return null;
}

export function playRingtonePreset(preset = 'pulse') {
  if (preset === 'sonar') {
    return playSynthNotes([[392, 0, 0.28], [587.33, 0.28, 0.36], [392, 0.72, 0.28]], 'sine', 0.24);
  }
  if (preset === 'aurora') {
    return playSynthNotes([[523.25, 0, 0.14], [659.25, 0.13, 0.14], [783.99, 0.26, 0.16], [1046.5, 0.40, 0.34]], 'triangle', 0.22);
  }
  if (preset === 'classic') {
    return playSynthNotes([[440, 0, 0.18, 'triangle'], [480, 0, 0.18, 'triangle'], [440, 0.24, 0.26, 'triangle'], [480, 0.24, 0.26, 'triangle']], 'triangle', 0.16);
  }
  return playSynthNotes([[523.25, 0, 0.18], [659.25, 0.2, 0.22], [783.99, 0.44, 0.28]], 'sine', 0.22);
}

export function playMessageTonePreset(preset = 'glass') {
  if (preset === 'silent') return null;
  if (preset === 'chime') {
    return playSynthNotes([[659.25, 0, 0.12], [880, 0.11, 0.22]], 'sine', 0.18);
  }
  if (preset === 'tap') {
    return playSynthNotes([[520, 0, 0.07]], 'sine', 0.12);
  }
  return playSynthNotes([[783.99, 0, 0.09], [1046.5, 0.08, 0.16]], 'sine', 0.16);
}

export function playRingtone(prefs = {}) {
  if (prefs?.customRingtoneUrl && prefs?.ringtone === 'custom') {
    try {
      const a = new Audio(prefs.customRingtoneUrl);
      a.volume = 0.85;
      a.play().catch(() => {});
      return a;
    } catch {}
  }
  return playRingtonePreset(prefs?.ringtone || 'pulse');
}

export function playMessageTone(prefs = {}) {
  if (prefs?.sound === false || prefs?.tone === 'silent') return null;
  if (prefs?.customToneUrl && prefs?.tone === 'custom') {
    try {
      const a = new Audio(prefs.customToneUrl);
      a.volume = 0.85;
      a.play().catch(() => {});
      return a;
    } catch {}
  }
  return playMessageTonePreset(prefs?.tone || 'glass');
}
