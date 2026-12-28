export const DEFAULT_CODE_EMOJIS = [
  { emoji: '☕', meaning: 'Coffee Break' },
  { emoji: '🎧', meaning: 'Listening / Focus' },
  { emoji: '🚗', meaning: 'On the Move' },
  { emoji: '🌙', meaning: 'Late Night' },
  { emoji: '❤️', meaning: 'Thinking of You' }
];

export const DEFAULT_HAPTIC_PINGS = [
  { emoji: '💓', label: 'Heartbeat', pattern: [120, 80, 120, 240, 120, 80, 120] },
  { emoji: '👆', label: 'Double-Tap', pattern: [90, 70, 90] },
  { emoji: '⚡', label: 'Check-In', pattern: [220, 90, 220, 90, 420] },
  { emoji: '🌊', label: 'Gentle Wave', pattern: [60, 40, 110, 40, 180, 40, 110, 40, 60] },
  { emoji: '🔥', label: 'Urgent Tap', pattern: [180, 60, 180, 60, 180] }
];

export const HAPTIC_PATTERN_PRESETS = [
  { value: '120,80,120,240,120,80,120', label: 'Heartbeat (ba-dum)' },
  { value: '90,70,90', label: 'Double-Tap' },
  { value: '220,90,220,90,420', label: 'Check-In Pulse' },
  { value: '60,40,110,40,180,40,110,40,60', label: 'Gentle Wave' },
  { value: '180,60,180,60,180', label: 'Triple Urgent' },
  { value: '350', label: 'Single Long Buzz' }
];

export function normalizeCodeEmojis(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return DEFAULT_CODE_EMOJIS.map((x) => ({ ...x }));
  const out = [];
  for (let i = 0; i < 5; i += 1) {
    const item = raw[i];
    const fallback = DEFAULT_CODE_EMOJIS[i];
    if (typeof item === 'string' && item.trim()) {
      out.push({ emoji: item.trim().slice(0, 12), meaning: fallback.meaning });
    } else if (item && typeof item === 'object' && String(item.emoji || '').trim()) {
      out.push({
        emoji: String(item.emoji).trim().slice(0, 12),
        meaning: String(item.meaning || '').trim().slice(0, 40) || fallback.meaning
      });
    } else {
      out.push({ ...fallback });
    }
  }
  return out;
}

export function parsePatternInput(raw) {
  const parts = Array.isArray(raw)
    ? raw
    : String(raw || '')
        .split(/[,\s]+/)
        .filter(Boolean);
  const safe = parts
    .map((n) => Math.min(800, Math.max(20, Math.round(Number(n) || 0))))
    .filter((n) => Number.isFinite(n) && n > 0)
    .slice(0, 12);
  return safe.length ? safe : [120, 80, 120];
}

export function normalizeHapticPings(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return DEFAULT_HAPTIC_PINGS.map((x) => ({ ...x, pattern: [...x.pattern] }));
  const out = [];
  for (const item of raw.slice(0, 5)) {
    if (!item || typeof item !== 'object') continue;
    const emoji = String(item.emoji || '📳').trim().slice(0, 8) || '📳';
    const label = String(item.label || 'Pulse').trim().slice(0, 20) || 'Pulse';
    const pattern = parsePatternInput(item.pattern);
    out.push({ emoji, label, pattern });
  }
  return out.length ? out : DEFAULT_HAPTIC_PINGS.map((x) => ({ ...x, pattern: [...x.pattern] }));
}
