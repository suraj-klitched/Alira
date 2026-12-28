import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

export const SKIN_MOTION_PROFILES = {
  spatial: {
    ui: { type: 'spring', stiffness: 260, damping: 26 },
    tap: { scale: 0.96 },
    tab: {
      initial: { opacity: 0, scale: 0.965 },
      animate: { opacity: 1, scale: 1, transition: { type: 'spring', stiffness: 260, damping: 28, mass: 0.9 } },
      exit: { opacity: 0, scale: 1.015, transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] } }
    },
    popover: {
      initial: { opacity: 0, y: -8, scale: 0.94 },
      animate: { opacity: 1, y: 0, scale: 1, transition: { type: 'spring', stiffness: 290, damping: 25 } },
      exit: { opacity: 0, y: -6, scale: 0.96, transition: { duration: 0.18 } }
    },
    sheet: {
      initial: { y: '100%', scale: 0.98 },
      animate: { y: 0, scale: 1, transition: { type: 'spring', stiffness: 260, damping: 27 } },
      exit: { y: '100%', scale: 0.985, transition: { duration: 0.26, ease: [0.22, 1, 0.36, 1] } }
    }
  },
  bento: {
    ui: { type: 'spring', stiffness: 360, damping: 32 },
    tap: { scale: 0.97 },
    tab: {
      initial: { opacity: 0, y: 12, scale: 0.975 },
      animate: { opacity: 1, y: 0, scale: 1, transition: { type: 'spring', stiffness: 340, damping: 32, mass: 0.85 } },
      exit: { opacity: 0, y: -8, scale: 0.985, transition: { duration: 0.16, ease: [0.2, 0.8, 0.2, 1] } }
    },
    popover: {
      initial: { opacity: 0, y: -6, scaleY: 0.92 },
      animate: { opacity: 1, y: 0, scaleY: 1, transition: { type: 'spring', stiffness: 380, damping: 30 } },
      exit: { opacity: 0, y: -4, transition: { duration: 0.15 } }
    },
    sheet: {
      initial: { y: '100%' },
      animate: { y: 0, transition: { type: 'spring', stiffness: 340, damping: 32 } },
      exit: { y: '100%', transition: { duration: 0.24, ease: [0.2, 0.8, 0.2, 1] } }
    }
  },
  liquid: {
    ui: { type: 'spring', stiffness: 200, damping: 17 },
    tap: { scaleX: 1.035, scaleY: 0.93 },
    tab: {
      initial: { opacity: 0, y: 14, scaleY: 0.95, scaleX: 1.02 },
      animate: { opacity: 1, y: 0, scaleY: 1, scaleX: 1, transition: { type: 'spring', stiffness: 240, damping: 20, mass: 0.95 } },
      exit: { opacity: 0, y: -10, scaleY: 0.97, transition: { duration: 0.20, ease: [0.16, 1, 0.3, 1] } }
    },
    popover: {
      initial: { opacity: 0, scale: 0.86, y: -10 },
      animate: { opacity: 1, scale: 1, y: 0, transition: { type: 'spring', stiffness: 220, damping: 18 } },
      exit: { opacity: 0, scale: 0.92, transition: { duration: 0.20 } }
    },
    sheet: {
      initial: { y: '100%', scaleX: 0.97 },
      animate: { y: 0, scaleX: 1, transition: { type: 'spring', stiffness: 210, damping: 19 } },
      exit: { y: '100%', transition: { duration: 0.28, ease: [0.16, 1, 0.3, 1] } }
    }
  },
  wabisabi: {
    ui: { duration: 0.40, ease: [0.25, 0.46, 0.45, 0.94] },
    tap: { scale: 0.985 },
    tab: {
      initial: { opacity: 0, y: 8 },
      animate: { opacity: 1, y: 0, transition: { duration: 0.42, ease: [0.25, 0.46, 0.45, 0.94] } },
      exit: { opacity: 0, y: -6, transition: { duration: 0.22, ease: [0.25, 0.46, 0.45, 0.94] } }
    },
    popover: {
      initial: { opacity: 0, y: -5 },
      animate: { opacity: 1, y: 0, transition: { duration: 0.34, ease: [0.25, 0.46, 0.45, 0.94] } },
      exit: { opacity: 0, transition: { duration: 0.22 } }
    },
    sheet: {
      initial: { y: '100%' },
      animate: { y: 0, transition: { duration: 0.44, ease: [0.22, 1, 0.36, 1] } },
      exit: { y: '100%', transition: { duration: 0.30, ease: 'easeIn' } }
    }
  },
  swiss: {
    ui: { duration: 0.20, ease: [0.22, 1, 0.36, 1] },
    tap: { scale: 0.985 },
    tab: {
      initial: { opacity: 0, x: 18 },
      animate: { opacity: 1, x: 0, transition: { duration: 0.24, ease: [0.22, 1, 0.36, 1] } },
      exit: { opacity: 0, x: -12, transition: { duration: 0.16, ease: [0.22, 1, 0.36, 1] } }
    },
    popover: {
      initial: { opacity: 0, y: -6 },
      animate: { opacity: 1, y: 0, transition: { duration: 0.20, ease: [0.22, 1, 0.36, 1] } },
      exit: { opacity: 0, y: -4, transition: { duration: 0.14, ease: 'easeIn' } }
    },
    sheet: {
      initial: { y: '100%' },
      animate: { y: 0, transition: { duration: 0.26, ease: [0.22, 1, 0.36, 1] } },
      exit: { y: '100%', transition: { duration: 0.18, ease: 'easeIn' } }
    }
  },
  clay: {
    ui: { type: 'spring', stiffness: 320, damping: 16 },
    tap: { scaleX: 1.055, scaleY: 0.91 },
    tab: {
      initial: { opacity: 0, scale: 0.91 },
      animate: { opacity: 1, scale: 1, transition: { type: 'spring', stiffness: 320, damping: 20, mass: 0.85 } },
      exit: { opacity: 0, scale: 0.94, transition: { duration: 0.18 } }
    },
    popover: {
      initial: { opacity: 0, scale: 0.84, y: -8 },
      animate: { opacity: 1, scale: 1, y: 0, transition: { type: 'spring', stiffness: 340, damping: 18 } },
      exit: { opacity: 0, scale: 0.90, transition: { duration: 0.18 } }
    },
    sheet: {
      initial: { y: '100%', scale: 0.96 },
      animate: { y: 0, scale: 1, transition: { type: 'spring', stiffness: 300, damping: 20 } },
      exit: { y: '100%', transition: { duration: 0.26 } }
    }
  },
  brutal: {
    ui: { duration: 0.16, ease: [0.2, 0.8, 0.2, 1] },
    tap: { x: 3, y: 3 },
    tab: {
      initial: { opacity: 0, x: -12, y: -8 },
      animate: { opacity: 1, x: 0, y: 0, transition: { duration: 0.18, ease: [0.2, 0.8, 0.2, 1] } },
      exit: { opacity: 0, x: 8, y: 6, transition: { duration: 0.14, ease: 'easeIn' } }
    },
    popover: {
      initial: { opacity: 0, x: -6, y: -6 },
      animate: { opacity: 1, x: 0, y: 0, transition: { duration: 0.16, ease: [0.2, 0.8, 0.2, 1] } },
      exit: { opacity: 0, transition: { duration: 0.12 } }
    },
    sheet: {
      initial: { y: '100%' },
      animate: { y: 0, transition: { duration: 0.22, ease: [0.2, 0.8, 0.2, 1] } },
      exit: { y: '100%', transition: { duration: 0.16, ease: 'easeIn' } }
    }
  },
  frutiger: {
    ui: { type: 'spring', stiffness: 270, damping: 20 },
    tap: { scale: 0.94 },
    tab: {
      initial: { opacity: 0, scale: 0.93, y: 10 },
      animate: { opacity: 1, scale: 1, y: 0, transition: { type: 'spring', stiffness: 280, damping: 24, mass: 0.88 } },
      exit: { opacity: 0, scale: 0.96, y: -6, transition: { duration: 0.18 } }
    },
    popover: {
      initial: { opacity: 0, scale: 0.86, y: -10 },
      animate: { opacity: 1, scale: 1, y: 0, transition: { type: 'spring', stiffness: 290, damping: 21 } },
      exit: { opacity: 0, scale: 0.92, transition: { duration: 0.18 } }
    },
    sheet: {
      initial: { y: '100%', scale: 0.97 },
      animate: { y: 0, scale: 1, transition: { type: 'spring', stiffness: 270, damping: 22 } },
      exit: { y: '100%', transition: { duration: 0.26 } }
    }
  },
  terminal: {
    ui: { duration: 0.20, ease: [0.22, 1, 0.36, 1] },
    tap: { scale: 0.98 },
    tab: {
      initial: { opacity: 0, y: -12 },
      animate: { opacity: 1, y: 0, transition: { duration: 0.26, ease: [0.22, 1, 0.36, 1] } },
      exit: { opacity: 0, y: 8, transition: { duration: 0.16, ease: 'easeIn' } }
    },
    popover: {
      initial: { opacity: 0, y: -6 },
      animate: { opacity: 1, y: 0, transition: { duration: 0.20, ease: [0.22, 1, 0.36, 1] } },
      exit: { opacity: 0, transition: { duration: 0.14 } }
    },
    sheet: {
      initial: { y: '100%' },
      animate: { y: 0, transition: { duration: 0.26, ease: [0.22, 1, 0.36, 1] } },
      exit: { y: '100%', transition: { duration: 0.18, ease: 'easeIn' } }
    }
  },
  synthwave: {
    ui: { type: 'spring', stiffness: 300, damping: 24 },
    tap: { scale: 0.955 },
    tab: {
      initial: { opacity: 0, x: 16 },
      animate: { opacity: 1, x: 0, transition: { type: 'spring', stiffness: 300, damping: 26, mass: 0.88 } },
      exit: { opacity: 0, x: -12, transition: { duration: 0.18, ease: 'easeIn' } }
    },
    popover: {
      initial: { opacity: 0, y: -8, skewX: -2 },
      animate: { opacity: 1, y: 0, skewX: 0, transition: { type: 'spring', stiffness: 320, damping: 24 } },
      exit: { opacity: 0, y: -6, transition: { duration: 0.16 } }
    },
    sheet: {
      initial: { y: '100%' },
      animate: { y: 0, transition: { type: 'spring', stiffness: 300, damping: 26 } },
      exit: { y: '100%', transition: { duration: 0.24 } }
    }
  },
  nordic: {
    ui: { duration: 0.34, ease: [0.25, 0.1, 0.25, 1] },
    tap: { scale: 0.97 },
    tab: {
      initial: { opacity: 0, x: 14 },
      animate: { opacity: 1, x: 0, transition: { duration: 0.36, ease: [0.25, 0.1, 0.25, 1] } },
      exit: { opacity: 0, x: -10, transition: { duration: 0.18, ease: [0.25, 0.1, 0.25, 1] } }
    },
    popover: {
      initial: { opacity: 0, y: -5 },
      animate: { opacity: 1, y: 0, transition: { duration: 0.30, ease: [0.25, 0.1, 0.25, 1] } },
      exit: { opacity: 0, y: -3, transition: { duration: 0.18 } }
    },
    sheet: {
      initial: { y: '100%' },
      animate: { y: 0, transition: { duration: 0.36, ease: [0.25, 0.1, 0.25, 1] } },
      exit: { y: '100%', transition: { duration: 0.24 } }
    }
  },
  stealth: {
    ui: { duration: 0.18, ease: [0.2, 0, 0, 1] },
    tap: { opacity: 0.80 },
    tab: {
      initial: { opacity: 0 },
      animate: { opacity: 1, transition: { duration: 0.22, ease: [0.2, 0, 0, 1] } },
      exit: { opacity: 0, transition: { duration: 0.14, ease: [0.2, 0, 0, 1] } }
    },
    popover: {
      initial: { opacity: 0 },
      animate: { opacity: 1, transition: { duration: 0.18, ease: [0.2, 0, 0, 1] } },
      exit: { opacity: 0, transition: { duration: 0.12 } }
    },
    sheet: {
      initial: { y: '100%' },
      animate: { y: 0, transition: { duration: 0.24, ease: [0.2, 0, 0, 1] } },
      exit: { y: '100%', transition: { duration: 0.16 } }
    }
  }
};

export function getActiveSkin() {
  if (typeof document === 'undefined') return 'spatial';
  return document.documentElement.getAttribute('data-skin') || 'spatial';
}

// Single shared MutationObserver for the entire app (avoids ~40+ observers firing per theme switch)
let _skinObs = null;
let _lastSkin = null;
const _skinSubscribers = new Set();

function _subscribeSkin(fn) {
  _skinSubscribers.add(fn);
  if (!_skinObs && typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
    _lastSkin = getActiveSkin();
    _skinObs = new MutationObserver(() => {
      const next = getActiveSkin();
      if (next === _lastSkin) return;
      _lastSkin = next;
      for (const cb of _skinSubscribers) {
        try { cb(next); } catch {}
      }
    });
    _skinObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-skin'] });
  }
  return () => {
    _skinSubscribers.delete(fn);
  };
}

export function getSkinMotion(skinName = getActiveSkin()) {
  const p = SKIN_MOTION_PROFILES[skinName] || SKIN_MOTION_PROFILES.spatial;
  return {
    springUi: p.ui,
    springTap: { ...p.tap, transition: p.ui },
    popover: p.popover,
    sheet: p.sheet,
    tab: p.tab
  };
}

export function useActiveSkin() {
  const [skin, setSkin] = useState(getActiveSkin);
  useEffect(() => _subscribeSkin(setSkin), []);
  return skin;
}

export function useSkinMotion() {
  const [skin, setSkin] = useState(getActiveSkin);
  useEffect(() => _subscribeSkin(setSkin), []);
  return getSkinMotion(skin);
}

export const SPRING_UI = SKIN_MOTION_PROFILES.spatial.ui;
export const SPRING_TAP = { ...SKIN_MOTION_PROFILES.spatial.tap, transition: SPRING_UI };
export const POPOVER_MOTION = SKIN_MOTION_PROFILES.spatial.popover;
export const SHEET_MOTION = SKIN_MOTION_PROFILES.spatial.sheet;

export function runThemeWipe(commit, originEv) {
  if (typeof commit !== 'function') return Promise.resolve();
  if (typeof document === 'undefined') { commit(); return Promise.resolve(); }
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const root = document.documentElement;
  let xPct = 88;
  let yPct = 8;
  if (originEv && typeof window !== 'undefined' && window.innerWidth > 0 && window.innerHeight > 0) {
    const el = originEv.currentTarget || originEv.target;
    if (el && typeof el.getBoundingClientRect === 'function') {
      const r = el.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        xPct = Math.max(0, Math.min(100, Math.round(((r.left + r.width / 2) / window.innerWidth) * 100)));
        yPct = Math.max(0, Math.min(100, Math.round(((r.top + r.height / 2) / window.innerHeight) * 100)));
      }
    } else if (typeof originEv.clientX === 'number' && typeof originEv.clientY === 'number') {
      xPct = Math.max(0, Math.min(100, Math.round((originEv.clientX / window.innerWidth) * 100)));
      yPct = Math.max(0, Math.min(100, Math.round((originEv.clientY / window.innerHeight) * 100)));
    }
  }
  root.style.setProperty('--wipe-x', `${xPct}%`);
  root.style.setProperty('--wipe-y', `${yPct}%`);
  const runCommit = () => {
    try { flushSync(() => { commit(); }); } catch { commit(); }
  };
  if (!reduce && typeof document.startViewTransition === 'function') {
    try {
      root.classList.add('v3-theme-wiping');
      const vt = document.startViewTransition(runCommit);
      return Promise.resolve(vt?.finished).catch(() => {}).finally(() => {
        root.classList.remove('v3-theme-wiping');
      });
    } catch {
      root.classList.remove('v3-theme-wiping');
    }
  }
  root.classList.add('v3-theme-wiping');
  runCommit();
  requestAnimationFrame(() => root.classList.remove('v3-theme-wiping'));
  return Promise.resolve();
}
