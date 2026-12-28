import React, { useEffect, useRef, useState } from 'react';
import { getActiveSkin } from '../../styles/motion';

const ASCII_POOL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+-/<>=?@[]';

function prefersReduced() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
}

function scrambleAscii(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const code = ch.charCodeAt(0);
    const isAlnum = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    out += isAlnum ? ASCII_POOL[(Math.random() * ASCII_POOL.length) | 0] : ch;
  }
  return out;
}

function runDecodeCycle(text, setScrambled) {
  const str = String(text || '');
  if (!str || prefersReduced()) {
    setScrambled(null);
    return () => {};
  }
  let step = 0;
  const frames = 4;
  setScrambled(scrambleAscii(str));
  const timer = setInterval(() => {
    step += 1;
    if (step >= frames) {
      clearInterval(timer);
      setScrambled(null);
    } else {
      setScrambled(scrambleAscii(str));
    }
  }, 30);
  return () => clearInterval(timer);
}

export function TerminalDecodeText({ text, skin, triggerKey }) {
  const [scrambled, setScrambled] = useState(null);
  const isTerminal = skin === 'terminal';
  const prevRef = useRef('');

  useEffect(() => {
    if (!isTerminal || !text) {
      setScrambled(null);
      return undefined;
    }
    const sig = `${triggerKey ?? ''}:${text}`;
    if (prevRef.current === sig) return undefined;
    prevRef.current = sig;
    return runDecodeCycle(text, setScrambled);
  }, [isTerminal, text, triggerKey]);

  if (!isTerminal || scrambled === null) return text;

  return (
    <span className="v3-decode-wrap is-block" style={{ verticalAlign: 'bottom', whiteSpace: 'inherit', overflow: 'inherit', textOverflow: 'inherit' }}>
      <span className="v3-decode-real is-decoding">{text}</span>
      <span className="v3-decode-overlay" aria-hidden="true">{scrambled}</span>
    </span>
  );
}

export function TerminalDecodeMessage({ text, active = false, children }) {
  const canDecode = useRef(null);
  if (canDecode.current === null) {
    const str = String(text || '');
    const isPlain = str.length > 0 && str.length <= 320 && !/[`*_~@]/.test(str) && !/https?:\/\//i.test(str);
    canDecode.current = Boolean(active && isPlain && getActiveSkin() === 'terminal' && !prefersReduced());
  }
  const [scrambled, setScrambled] = useState(() => (canDecode.current ? scrambleAscii(String(text || '')) : null));

  useEffect(() => {
    if (!canDecode.current) return undefined;
    return runDecodeCycle(text, setScrambled);
  }, []);

  if (scrambled === null) return children;

  return (
    <span className="v3-decode-wrap is-block" style={{ verticalAlign: 'bottom', whiteSpace: 'pre-wrap' }}>
      <span className="v3-decode-real is-decoding">{children}</span>
      <span className="v3-decode-overlay" aria-hidden="true">{scrambled}</span>
    </span>
  );
}
