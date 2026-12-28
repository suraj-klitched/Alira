import React, { useEffect, useState } from 'react';
import { Plus, RotateCcw, Trash2, Vibrate } from 'lucide-react';
import { GlassSheet, GlassButton, GlassSelect } from './ui/GlassControls';
import {
  DEFAULT_HAPTIC_PINGS,
  HAPTIC_PATTERN_PRESETS,
  normalizeHapticPings,
  parsePatternInput
} from '../lib/n1cPrefs';

export function HapticPingsModal({ open, onClose, initialItems, onSave }) {
  const [items, setItems] = useState(() => normalizeHapticPings(initialItems));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setItems(normalizeHapticPings(initialItems));
  }, [open, initialItems]);

  const updateItem = (idx, patch) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const addItem = () => {
    if (items.length >= 5) return;
    setItems((prev) => [...prev, { emoji: '✨', label: 'New Pulse', pattern: [120, 80, 120] }]);
  };

  const removeItem = (idx) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await onSave(normalizeHapticPings(items));
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <GlassSheet open={open} onClose={onClose} title="Custom Haptic Pings (Max 5)" zIndex={320}>
      <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
          Customize up to 5 one-tap haptic pulses triggered from the translucent chat strip.
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {items.map((it, idx) => {
            const patStr = Array.isArray(it.pattern) ? it.pattern.join(',') : '120,80,120';
            const presetMatch = HAPTIC_PATTERN_PRESETS.some((p) => p.value === patStr) ? patStr : 'custom';
            return (
              <div
                key={idx}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: 10,
                  borderRadius: 14,
                  background: 'var(--bg-glass-subtle)',
                  border: '1px solid var(--border-glass)'
                }}
              >
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    className="v3-input"
                    style={{ width: 52, textAlign: 'center', fontSize: '1.05rem', padding: '7px 4px' }}
                    value={it.emoji}
                    maxLength={8}
                    onChange={(e) => updateItem(idx, { emoji: e.target.value })}
                    required
                  />
                  <input
                    className="v3-input"
                    style={{ flex: 1 }}
                    value={it.label}
                    maxLength={20}
                    onChange={(e) => updateItem(idx, { label: e.target.value })}
                    placeholder="Label..."
                    required
                  />
                  <GlassButton
                    type="button"
                    onClick={() => navigator.vibrate?.(parsePatternInput(it.pattern))}
                    style={{ padding: '7px 9px' }}
                    title="Test Vibration"
                  >
                    <Vibrate size={14} />
                  </GlassButton>
                  {items.length > 1 && (
                    <GlassButton
                      type="button"
                      onClick={() => removeItem(idx)}
                      style={{ padding: '7px 9px', color: 'var(--danger)' }}
                      title="Remove"
                    >
                      <Trash2 size={14} />
                    </GlassButton>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <div style={{ flex: 1 }}>
                    <GlassSelect
                      options={[...HAPTIC_PATTERN_PRESETS, { value: 'custom', label: 'Custom ms timings' }]}
                      value={presetMatch}
                      onChange={(v) => {
                        if (v !== 'custom') updateItem(idx, { pattern: parsePatternInput(v) });
                      }}
                    />
                  </div>
                  <input
                    className="v3-input"
                    style={{ width: 130, fontSize: '0.78rem', padding: '7px 8px' }}
                    value={patStr}
                    onChange={(e) => updateItem(idx, { pattern: e.target.value.split(',').map((s) => s.trim()) })}
                    onBlur={(e) => updateItem(idx, { pattern: parsePatternInput(e.target.value) })}
                    placeholder="120,80,120"
                    title="Vibration pattern (ms)"
                  />
                </div>
              </div>
            );
          })}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
          <div style={{ display: 'flex', gap: 6 }}>
            {items.length < 5 && (
              <GlassButton type="button" onClick={addItem}>
                <Plus size={14} /> Add ({items.length}/5)
              </GlassButton>
            )}
            <GlassButton
              type="button"
              onClick={() => setItems(DEFAULT_HAPTIC_PINGS.map((x) => ({ ...x, pattern: [...x.pattern] })))}
            >
              <RotateCcw size={14} /> Reset
            </GlassButton>
          </div>
          <GlassButton type="submit" variant="primary" disabled={saving}>
            {saving ? 'Saving...' : 'Save Haptics'}
          </GlassButton>
        </div>
      </form>
    </GlassSheet>
  );
}
