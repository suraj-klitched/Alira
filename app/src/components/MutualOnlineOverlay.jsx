import React, { useMemo } from 'react';

export function MutualOnlineOverlay({ burst }) {
  const particles = useMemo(() => {
    if (!burst) return [];
    const list = [];
    for (let i = 0; i < 16; i += 1) {
      list.push({
        id: `${burst.id}_${i}`,
        left: `${6 + ((i * 19 + (i % 3) * 7) % 88)}%`,
        delay: `${(i % 6) * 0.14}s`,
        duration: `${2.1 + (i % 4) * 0.3}s`,
        size: `${20 + (i % 4) * 6}px`,
        drift: `${(i % 2 === 0 ? 1 : -1) * (10 + (i % 5) * 6)}px`
      });
    }
    return list;
  }, [burst]);

  if (!burst) return null;

  return (
    <div className="v3-mutual-burst" aria-hidden="true">
      {particles.map((p) => (
        <span
          key={p.id}
          className="v3-mutual-emoji"
          style={{
            left: p.left,
            fontSize: p.size,
            animationDelay: p.delay,
            animationDuration: p.duration,
            '--drift-x': p.drift
          }}
        >
          {burst.emoji || '✨'}
        </span>
      ))}
      {burst.caption && (
        <div className="v3-mutual-caption">
          <span>{burst.emoji || '✨'}</span>
          <span>{burst.caption}</span>
        </div>
      )}
    </div>
  );
}
