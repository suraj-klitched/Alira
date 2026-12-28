import React, { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { GlassSheet, GlassButton } from './ui/GlassControls';
import { DEFAULT_CODE_EMOJIS, normalizeCodeEmojis } from '../lib/n1cPrefs';

export function CodeEmojiModal({ open, onClose, initialItems, onSave }) {
  const [items, setItems] = useState(() => normalizeCodeEmojis(initialItems));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setItems(normalizeCodeEmojis(initialItems));
  }, [open, initialItems]);

  const updateSlot = (idx, key, val) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [key]: val } : it)));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await onSave(normalizeCodeEmojis(items));
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <GlassSheet open={open} onClose={onClose} title="Customize 5 Code-Emojis" zIndex={320}>
      <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
          Set 5 quick status emojis and their meanings. Tapping one replaces your online dot in the peer&apos;s chat header; tap again or tap Off to clear.
        </div>
        {items.map((it, idx) => (
          <div key={idx} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              className="v3-input"
              style={{ width: 58, textAlign: 'center', fontSize: '1.15rem', padding: '8px 6px' }}
              value={it.emoji}
              maxLength={12}
              onChange={(e) => updateSlot(idx, 'emoji', e.target.value)}
              placeholder="☕"
              required
            />
            <input
              className="v3-input"
              style={{ flex: 1 }}
              value={it.meaning}
              maxLength={40}
              onChange={(e) => updateSlot(idx, 'meaning', e.target.value)}
              placeholder="Status meaning..."
              required
            />
          </div>
        ))}
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 4 }}>
          <GlassButton
            type="button"
            onClick={() => setItems(DEFAULT_CODE_EMOJIS.map((x) => ({ ...x })))}
          >
            <RotateCcw size={14} /> Reset
          </GlassButton>
          <GlassButton type="submit" variant="primary" disabled={saving}>
            {saving ? 'Saving...' : 'Save Code-Emojis'}
          </GlassButton>
        </div>
      </form>
    </GlassSheet>
  );
}
