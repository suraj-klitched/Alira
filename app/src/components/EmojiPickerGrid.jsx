import React, { useMemo, useState } from 'react';
import { Delete, Search } from 'lucide-react';
import emojiGroups from 'unicode-emoji-json/data-by-group.json';

const GROUP_ICONS = ['😀', '👋', '🐶', '🍕', '✈️', '⚽', '💡', '❤️', '🏁'];

export const EmojiPickerGrid = React.memo(function EmojiPickerGrid({ onSelect, onBackspace }) {
  const [groupIdx, setGroupIdx] = useState(0);
  const [query, setQuery] = useState('');

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return emojiGroups[groupIdx]?.emojis || [];
    const hits = [];
    for (const grp of emojiGroups) {
      for (const em of grp.emojis || []) {
        if (em.name.toLowerCase().includes(q) || em.slug.includes(q)) {
          hits.push(em);
          if (hits.length >= 120) return hits;
        }
      }
    }
    return hits;
  }, [groupIdx, query]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <div className="v3-search-box" style={{ padding: '7px 11px', flex: 1 }}>
          <Search size={14} color="var(--text-muted)" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search 1,800+ emojis..."
          />
        </div>
        {onBackspace && (
          <button
            type="button"
            className="v3-icon-btn"
            style={{ width: 36, height: 36 }}
            onClick={onBackspace}
            aria-label="Backspace"
            title="Backspace"
          >
            <Delete size={16} />
          </button>
        )}
      </div>

      {!query.trim() && (
        <div className="v3-emoji-cats">
          {emojiGroups.map((g, idx) => (
            <button
              key={g.slug}
              type="button"
              className={`v3-chip ${groupIdx === idx ? 'active' : ''}`}
              onClick={() => setGroupIdx(idx)}
              title={g.name}
            >
              {GROUP_ICONS[idx] || '✨'}
            </button>
          ))}
        </div>
      )}

      <div className="v3-emoji-grid">
        {items.length === 0 && (
          <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: 18, color: 'var(--text-muted)', fontSize: '0.82rem' }}>
            No emojis found
          </div>
        )}
        {items.map((item) => (
          <button
            key={item.emoji}
            type="button"
            className="v3-emoji-cell"
            title={item.name}
            onClick={() => onSelect?.(item.emoji)}
          >
            {item.emoji}
          </button>
        ))}
      </div>
    </div>
  );
});
