export const SKINS = [
  { id: 'spatial',   name: 'Spatial UI',         tag: 'Floating glass depth',       bg: 'linear-gradient(135deg,#07090e,#1e293b)', accent: '#f59e0b', border: 'rgba(255,255,255,0.22)', lightBg: 'linear-gradient(135deg,#f8fafc,#e2e8f0)', lightAccent: '#d97706', lightBorder: 'rgba(15,23,42,0.18)' },
  { id: 'bento',     name: 'Bento Grid',         tag: 'Structured micro-cards',     bg: 'linear-gradient(135deg,#0c1018,#182030)', accent: '#38bdf8', border: 'rgba(148,163,184,0.32)', lightBg: 'linear-gradient(135deg,#ffffff,#e6ecf5)', lightAccent: '#0284c7', lightBorder: 'rgba(15,23,42,0.20)' },
  { id: 'liquid',    name: 'Liquid Glass',       tag: 'Chromatic high refraction',  bg: 'linear-gradient(135deg,#0a1026,#2b1d4e)', accent: '#c084fc', border: 'rgba(255,255,255,0.36)', lightBg: 'linear-gradient(135deg,#eef2ff,#e0e7ff)', lightAccent: '#7c3aed', lightBorder: 'rgba(99,102,241,0.30)' },
  { id: 'wabisabi',  name: 'Wabi-Sabi',          tag: 'Warm stone & muted earth',   bg: 'linear-gradient(135deg,#1b1815,#2c2621)', accent: '#d4a373', border: 'rgba(214,199,180,0.24)', lightBg: 'linear-gradient(135deg,#fbf8f1,#ebe2d2)', lightAccent: '#9c5d2c', lightBorder: 'rgba(92,77,60,0.26)' },
  { id: 'swiss',     name: 'Swiss Editorial',    tag: 'Crisp monochrome grid',      bg: 'linear-gradient(135deg,#111111,#1f1f1f)', accent: '#ff3b30', border: 'rgba(255,255,255,0.45)', lightBg: 'linear-gradient(135deg,#ffffff,#f3f3f0)', lightAccent: '#e11d13', lightBorder: '#0a0a0a' },
  { id: 'clay',      name: 'Claymorphism',       tag: 'Soft inflated 3D pills',     bg: 'linear-gradient(135deg,#1a1f2e,#262e45)', accent: '#fb7185', border: 'rgba(255,255,255,0.22)', lightBg: 'linear-gradient(135deg,#f8fbff,#dfe8f6)', lightAccent: '#e11d48', lightBorder: 'rgba(100,116,139,0.32)' },
  { id: 'brutal',    name: 'Neo-Brutalism',      tag: 'Thick ink & hard shadows',   bg: 'linear-gradient(135deg,#161616,#262626)', accent: '#facc15', border: '#ffffff',                lightBg: 'linear-gradient(135deg,#fef9c3,#fef08a)', lightAccent: '#000000', lightBorder: '#000000' },
  { id: 'frutiger',  name: 'Frutiger Aero',      tag: 'Glossy sky sheen & aqua',    bg: 'linear-gradient(135deg,#062a42,#0b4f6c)', accent: '#38bdf8', border: 'rgba(186,230,253,0.45)', lightBg: 'linear-gradient(135deg,#e0f2fe,#bae6fd)', lightAccent: '#0284c7', lightBorder: 'rgba(2,132,199,0.38)' },
  { id: 'terminal',  name: 'Retro Terminal',     tag: 'CRT phosphor monospace',     bg: 'linear-gradient(135deg,#040a05,#07190a)', accent: '#22c55e', border: 'rgba(34,197,94,0.52)',   lightBg: 'linear-gradient(135deg,#fbf9f2,#ebe5d3)', lightAccent: '#b45309', lightBorder: 'rgba(180,83,9,0.46)' },
  { id: 'synthwave', name: 'Synthwave',          tag: 'Neon magenta & cyan grid',   bg: 'linear-gradient(135deg,#140824,#2d0b45)', accent: '#f43f5e', border: 'rgba(244,63,94,0.48)',   lightBg: 'linear-gradient(135deg,#fdf2f8,#fae8ff)', lightAccent: '#db2777', lightBorder: 'rgba(192,38,211,0.34)' },
  { id: 'nordic',    name: 'Nordic Slate',       tag: 'Arctic matte frost',         bg: 'linear-gradient(135deg,#141a21,#222b36)', accent: '#7dd3fc', border: 'rgba(203,213,225,0.20)', lightBg: 'linear-gradient(135deg,#f8fafc,#dce4ed)', lightAccent: '#0369a1', lightBorder: 'rgba(51,65,85,0.22)' },
  { id: 'stealth',   name: 'Monochrome Stealth', tag: 'OLED #000 & carbon',         bg: 'linear-gradient(135deg,#000000,#101012)', accent: '#e4e4e7', border: 'rgba(255,255,255,0.16)', lightBg: 'linear-gradient(135deg,#ffffff,#ececef)', lightAccent: '#18181b', lightBorder: 'rgba(0,0,0,0.24)' }
];

export const VALID_SKIN_IDS = new Set(SKINS.map((s) => s.id));

export const OKLCH_PALETTE_DOTS = [
  { id: 'amber',   name: 'Amber',   hex: '#f59e0b', oklch: 'oklch(0.77 0.17 70)',  start: 'oklch(0.81 0.17 76)',  end: 'oklch(0.67 0.17 60)',  glow: 'oklch(0.77 0.17 70 / 0.28)',  onAccent: '#0b0f17' },
  { id: 'cyan',    name: 'Cyan',    hex: '#38bdf8', oklch: 'oklch(0.76 0.14 220)', start: 'oklch(0.80 0.14 216)', end: 'oklch(0.64 0.15 230)', glow: 'oklch(0.76 0.14 220 / 0.28)', onAccent: '#06131c' },
  { id: 'violet',  name: 'Violet',  hex: '#a855f7', oklch: 'oklch(0.67 0.21 296)', start: 'oklch(0.72 0.20 296)', end: 'oklch(0.55 0.22 290)', glow: 'oklch(0.67 0.21 296 / 0.28)', onAccent: '#ffffff' },
  { id: 'rose',    name: 'Rose',    hex: '#fb7185', oklch: 'oklch(0.70 0.19 14)',  start: 'oklch(0.74 0.18 16)',  end: 'oklch(0.58 0.22 8)',   glow: 'oklch(0.70 0.19 14 / 0.28)',  onAccent: '#ffffff' },
  { id: 'emerald', name: 'Emerald', hex: '#10b981', oklch: 'oklch(0.72 0.17 160)', start: 'oklch(0.76 0.16 158)', end: 'oklch(0.59 0.17 164)', glow: 'oklch(0.72 0.17 160 / 0.28)', onAccent: '#041a12' },
  { id: 'crimson', name: 'Crimson', hex: '#ef4444', oklch: 'oklch(0.64 0.23 26)',  start: 'oklch(0.68 0.22 28)',  end: 'oklch(0.54 0.22 24)',  glow: 'oklch(0.64 0.23 26 / 0.28)',  onAccent: '#ffffff' },
  { id: 'indigo',  name: 'Indigo',  hex: '#6366f1', oklch: 'oklch(0.61 0.20 266)', start: 'oklch(0.67 0.19 264)', end: 'oklch(0.51 0.21 268)', glow: 'oklch(0.61 0.20 266 / 0.28)', onAccent: '#ffffff' },
  { id: 'pearl',   name: 'Pearl',   hex: '#cbd5e1', oklch: 'oklch(0.86 0.01 250)', start: 'oklch(0.92 0.01 250)', end: 'oklch(0.72 0.02 250)', glow: 'oklch(0.86 0.01 250 / 0.24)', onAccent: '#09090b' }
];

export const AUTOPILOT_30_SCHEDULE = [
  'spatial', 'liquid', 'bento', 'wabisabi', 'nordic', 'frutiger',
  'swiss', 'clay', 'synthwave', 'stealth', 'terminal', 'brutal',
  'spatial', 'wabisabi', 'liquid', 'nordic', 'bento', 'clay',
  'frutiger', 'swiss', 'stealth', 'synthwave', 'brutal', 'terminal',
  'liquid', 'bento', 'nordic', 'wabisabi', 'frutiger', 'spatial'
];

export function getLocalDayKey(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function resolveAutopilotSkin(themeObj = {}) {
  const manual = VALID_SKIN_IDS.has(themeObj?.v3Skin) ? themeObj.v3Skin : 'spatial';
  if (!themeObj?.autopilot) {
    return { skinId: manual, scheduledSkin: manual, dayNumber: 1, isAutopilot: false, isOverriddenToday: false };
  }
  const todayKey = getLocalDayKey();
  const s = new Date(Number(themeObj.autopilotStartMs || Date.now()));
  s.setHours(0, 0, 0, 0);
  const n = new Date();
  n.setHours(0, 0, 0, 0);
  const diffDays = Math.max(0, Math.floor((n.getTime() - s.getTime()) / 86400000));
  const offset = Number(themeObj.autopilotStepOffset || 0);
  const idx = (diffDays + offset) % AUTOPILOT_30_SCHEDULE.length;
  const scheduled = AUTOPILOT_30_SCHEDULE[idx] || 'spatial';
  const overridden = themeObj.autopilotOverrideDay === todayKey && VALID_SKIN_IDS.has(themeObj.autopilotOverrideSkin);
  return {
    skinId: overridden ? themeObj.autopilotOverrideSkin : scheduled,
    scheduledSkin: scheduled,
    dayNumber: idx + 1,
    isAutopilot: true,
    isOverriddenToday: overridden
  };
}

function hexLuminance(hex) {
  const c = String(hex || '').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(c)) return 0.5;
  return (0.2126 * parseInt(c.slice(0, 2), 16) + 0.7152 * parseInt(c.slice(2, 4), 16) + 0.0722 * parseInt(c.slice(4, 6), 16)) / 255;
}

export function applyAccentOverrideToRoot(root, themeObj = {}) {
  if (!root) return;
  const vars = ['--accent-start', '--accent-end', '--accent-solid', '--accent-glow', '--border-focus', '--text-on-accent', '--bubble-me-border', '--bubble-me-bg', '--bubble-me-text'];
  const dotId = themeObj?.accentDot || '';
  const customHex = themeObj?.customAccentHex || '';

  if (dotId === 'custom' && /^#[0-9a-fA-F]{6}$/.test(customHex)) {
    root.style.setProperty('--accent-solid', customHex);
    root.style.setProperty('--accent-start', `color-mix(in oklch, ${customHex} 88%, white 12%)`);
    root.style.setProperty('--accent-end', `color-mix(in oklch, ${customHex} 82%, black 18%)`);
    root.style.setProperty('--accent-glow', `color-mix(in srgb, ${customHex} 28%, transparent)`);
    root.style.setProperty('--border-focus', `color-mix(in srgb, ${customHex} 65%, transparent)`);
    root.style.setProperty('--text-on-accent', hexLuminance(customHex) > 0.54 ? '#0b0f17' : '#ffffff');
    root.style.setProperty('--bubble-me-border', `color-mix(in srgb, ${customHex} 54%, transparent)`);
    root.style.setProperty('--bubble-me-bg', `linear-gradient(135deg, color-mix(in srgb, ${customHex} 24%, var(--bg-glass-strong)), var(--bg-glass-strong))`);
    root.style.setProperty('--bubble-me-text', 'var(--text-primary)');
    return;
  }

  const preset = OKLCH_PALETTE_DOTS.find((d) => d.id === dotId);
  if (preset) {
    root.style.setProperty('--accent-solid', preset.oklch);
    root.style.setProperty('--accent-start', preset.start);
    root.style.setProperty('--accent-end', preset.end);
    root.style.setProperty('--accent-glow', preset.glow);
    root.style.setProperty('--border-focus', preset.oklch);
    root.style.setProperty('--text-on-accent', preset.onAccent);
    root.style.setProperty('--bubble-me-border', `color-mix(in oklch, ${preset.oklch} 54%, transparent)`);
    root.style.setProperty('--bubble-me-bg', `linear-gradient(135deg, color-mix(in oklch, ${preset.oklch} 24%, var(--bg-glass-strong)), var(--bg-glass-strong))`);
    root.style.setProperty('--bubble-me-text', 'var(--text-primary)');
    return;
  }

  for (const v of vars) root.style.removeProperty(v);
}
