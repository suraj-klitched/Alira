import React from 'react';

const MENTION_TOKEN_RE = /(@[a-zA-Z0-9._-]{2,40})/g;
const CODE_BLOCK_RE = /```(?:[a-zA-Z0-9_-]+\n)?([\s\S]*?)```/g;
const INLINE_PROTECT_RE = /(`[^`\n]+`|https?:\/\/[^\s<>"{}|\\^`[\]]+)/gi;

export function renderHighlightedSlice(str, q, keyPrefix = '') {
  if (!q || q.length < 2) return str;
  const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${esc})`, 'gi');
  const parts = String(str).split(re);
  if (parts.length <= 1) return str;
  return parts.map((p, idx) =>
    idx % 2 === 1 ? <mark key={`${keyPrefix}h${idx}`} className="v3-search-hit">{p}</mark> : p
  );
}

function renderMentionsAndHighlight(text, isGroup, q, kp) {
  const str = String(text || '');
  if (!isGroup || !str.includes('@')) return renderHighlightedSlice(str, q, kp);
  const parts = str.split(MENTION_TOKEN_RE);
  return parts.map((part, i) => {
    if (i % 2 === 1 && /^@[a-zA-Z0-9._-]{2,40}$/.test(part)) {
      return <span key={`${kp}m${i}`} className="v3-mention-pill">{renderHighlightedSlice(part, q, `${kp}mh${i}`)}</span>;
    }
    return renderHighlightedSlice(part, q, `${kp}t${i}`);
  });
}

function renderFormattedSpan(text, isGroup, q, kp, depth = 0) {
  const str = String(text || '');
  if (!str || depth > 3) return renderMentionsAndHighlight(str, isGroup, q, kp);

  const rules = [
    { kind: 'bold', re: /(^|[^\w\u0900-\u097F*])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?=$|[^\w\u0900-\u097F*])/ },
    { kind: 'italic', re: /(^|[^\w\u0900-\u097F_])_([^\s_](?:[^_\n]*?[^\s_])?)_(?=$|[^\w\u0900-\u097F_])/ },
    { kind: 'strike', re: /(^|[^\w\u0900-\u097F~])~([^\s~](?:[^~\n]*?[^\s~])?)~(?=$|[^\w\u0900-\u097F~])/ }
  ];

  let best = null;
  for (const r of rules) {
    const m = r.re.exec(str);
    if (!m) continue;
    const leadLen = m[1].length;
    const start = m.index + leadLen;
    if (!best || start < best.start) {
      best = { kind: r.kind, start, end: m.index + m[0].length, inner: m[2] };
    }
  }

  if (!best) return renderMentionsAndHighlight(str, isGroup, q, kp);

  const before = str.slice(0, best.start);
  const after = str.slice(best.end);
  const innerEl = renderFormattedSpan(best.inner, isGroup, q, `${kp}d${depth}`, depth + 1);
  let node = null;
  if (best.kind === 'bold') node = <strong key={`${kp}b${best.start}`} className="v3-md-bold">{innerEl}</strong>;
  else if (best.kind === 'italic') node = <em key={`${kp}i${best.start}`} className="v3-md-italic">{innerEl}</em>;
  else node = <del key={`${kp}s${best.start}`} className="v3-md-strike">{innerEl}</del>;

  return (
    <>
      {before ? renderMentionsAndHighlight(before, isGroup, q, `${kp}pre`) : null}
      {node}
      {after ? renderFormattedSpan(after, isGroup, q, `${kp}aft`, depth) : null}
    </>
  );
}

function renderInlineRich(line, isGroup, q, kp) {
  const str = String(line || '');
  if (!str) return null;
  const out = [];
  let last = 0;
  let idx = 0;
  INLINE_PROTECT_RE.lastIndex = 0;
  let m;
  while ((m = INLINE_PROTECT_RE.exec(str)) !== null) {
    if (m.index > last) {
      out.push(<React.Fragment key={`${kp}f${idx++}`}>{renderFormattedSpan(str.slice(last, m.index), isGroup, q, `${kp}s${idx}`)}</React.Fragment>);
    }
    const tok = m[0];
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 2) {
      out.push(<code key={`${kp}c${idx++}`} className="v3-md-code">{renderHighlightedSlice(tok.slice(1, -1), q, `${kp}ch${idx}`)}</code>);
      last = m.index + tok.length;
    } else {
      const cleanUrl = tok.replace(/[.,;:!?)]+$/, '');
      const trail = tok.slice(cleanUrl.length);
      out.push(
        <a
          key={`${kp}u${idx++}`}
          href={cleanUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="v3-md-link"
          onClick={(e) => e.stopPropagation()}
        >
          {renderHighlightedSlice(cleanUrl, q, `${kp}uh${idx}`)}
        </a>
      );
      if (trail) out.push(trail);
      last = m.index + tok.length;
    }
  }
  if (last < str.length) {
    out.push(<React.Fragment key={`${kp}e${idx}`}>{renderFormattedSpan(str.slice(last), isGroup, q, `${kp}se`)}</React.Fragment>);
  }
  return out.length ? out : str;
}

function renderTextSegment(seg, isGroup, q, kp) {
  const lines = String(seg || '').split('\n');
  return lines.map((line, i) => {
    const qm = line.match(/^\s*>\s?(.*)$/);
    if (qm) {
      return (
        <div key={`${kp}q${i}`} className="v3-md-quote">
          {qm[1] ? renderInlineRich(qm[1], isGroup, q, `${kp}qi${i}`) : '\u00A0'}
        </div>
      );
    }
    const bm = line.match(/^(\s*)([-*•])\s+(.*)$/);
    if (bm) {
      const lvl = Math.min(4, Math.floor(bm[1].length / 2));
      return (
        <div key={`${kp}bl${i}`} className="v3-md-list-row" style={{ paddingLeft: lvl * 14 }}>
          <span className="v3-md-bullet">•</span>
          <span className="v3-md-li-body">{renderInlineRich(bm[3], isGroup, q, `${kp}bi${i}`)}</span>
        </div>
      );
    }
    const nm = line.match(/^(\s*)(\d{1,3}|[a-zA-Z])\.\s+(.*)$/);
    if (nm) {
      const lvl = Math.min(4, Math.floor(nm[1].length / 2));
      return (
        <div key={`${kp}nl${i}`} className="v3-md-list-row" style={{ paddingLeft: lvl * 14 }}>
          <span className="v3-md-num">{nm[2]}.</span>
          <span className="v3-md-li-body">{renderInlineRich(nm[3], isGroup, q, `${kp}ni${i}`)}</span>
        </div>
      );
    }
    return (
      <React.Fragment key={`${kp}ln${i}`}>
        {i > 0 ? '\n' : null}
        {renderInlineRich(line, isGroup, q, `${kp}li${i}`)}
      </React.Fragment>
    );
  });
}

export function renderRichText(text, isGroup, highlightQuery) {
  const str = String(text || '');
  if (!str) return '';
  const blocks = [];
  let last = 0;
  let idx = 0;
  CODE_BLOCK_RE.lastIndex = 0;
  let m;
  while ((m = CODE_BLOCK_RE.exec(str)) !== null) {
    if (m.index > last) {
      blocks.push(<React.Fragment key={`seg${idx++}`}>{renderTextSegment(str.slice(last, m.index), isGroup, highlightQuery, `p${idx}`)}</React.Fragment>);
    }
    const code = m[1].replace(/^\n+|\n+$/g, '');
    blocks.push(
      <pre key={`pre${idx++}`} className="v3-md-pre">
        <code>{renderHighlightedSlice(code, highlightQuery, `ph${idx}`)}</code>
      </pre>
    );
    last = m.index + m[0].length;
  }
  if (last < str.length) {
    blocks.push(<React.Fragment key={`seg${idx}`}>{renderTextSegment(str.slice(last), isGroup, highlightQuery, `pe${idx}`)}</React.Fragment>);
  }
  return blocks.length === 1 ? blocks[0] : blocks;
}

export function hasRichSyntax(text) {
  const s = String(text || '');
  if (!s) return false;
  if (/```[\s\S]+```/.test(s)) return true;
  if (/`[^`\n]+`/.test(s)) return true;
  if (/(^|[^\w\u0900-\u097F*])\*[^\s*](?:[^*\n]*?[^\s*])?\*(?=$|[^\w\u0900-\u097F*])/u.test(s)) return true;
  if (/(^|[^\w\u0900-\u097F_])_[^\s_](?:[^_\n]*?[^\s_])?_(?=$|[^\w\u0900-\u097F_])/u.test(s)) return true;
  if (/(^|[^\w\u0900-\u097F~])~[^\s~](?:[^~\n]*?[^\s~])?~(?=$|[^\w\u0900-\u097F~])/u.test(s)) return true;
  if (/^\s*(?:>|[-*•]\s+|(?:\d{1,3}|[a-zA-Z])\.\s+)/m.test(s)) return true;
  return false;
}

function nextAlphaMarker(ch) {
  if (ch === 'z') return 'a';
  if (ch === 'Z') return 'A';
  return String.fromCharCode(ch.charCodeAt(0) + 1);
}

export function computeNextListLine(value, selStart) {
  const val = String(value || '');
  const lineStart = val.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1;
  const beforeCaret = val.slice(lineStart, selStart);
  const afterCaret = val.slice(selStart);

  const checks = [
    { re: /^(\s*)(\d{1,3})\.\s+(.*)$/, next: (m) => `${m[1]}${Number(m[2]) + 1}. ` },
    { re: /^(\s*)([a-zA-Z])\.\s+(.*)$/, next: (m) => `${m[1]}${nextAlphaMarker(m[2])}. ` },
    { re: /^(\s*)([-*•])\s+(.*)$/, next: (m) => `${m[1]}${m[2]} ` },
    { re: /^(\s*)(>)\s+(.*)$/, next: (m) => `${m[1]}> ` }
  ];

  for (const c of checks) {
    const m = beforeCaret.match(c.re);
    if (!m) continue;
    const body = m[3];
    if (!body.trim() && !afterCaret.split('\n')[0].trim()) {
      const nextVal = val.slice(0, lineStart) + afterCaret;
      return { value: nextVal, start: lineStart, end: lineStart };
    }
    const prefix = `\n${c.next(m)}`;
    const nextVal = val.slice(0, selStart) + prefix + afterCaret;
    const pos = selStart + prefix.length;
    return { value: nextVal, start: pos, end: pos };
  }
  return null;
}

export function indentActiveLines(value, selStart, selEnd, delta) {
  const val = String(value || '');
  const blockStart = val.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1;
  let blockEnd = val.indexOf('\n', selEnd);
  if (blockEnd === -1) blockEnd = val.length;
  const slice = val.slice(blockStart, blockEnd);
  const lines = slice.split('\n');
  const isListLine = (ln) => /^\s*(?:[-*•]\s+|(?:\d{1,3}|[a-zA-Z])\.\s+|>\s?)/.test(ln);
  if (!lines.some(isListLine)) return null;

  let firstShift = 0;
  let totalShift = 0;
  const updated = lines.map((ln, i) => {
    if (delta > 0) {
      if (i === 0) firstShift = 2;
      totalShift += 2;
      return '  ' + ln;
    }
    const rem = ln.startsWith('  ') ? 2 : (ln.startsWith(' ') ? 1 : 0);
    if (i === 0) firstShift = -rem;
    totalShift -= rem;
    return ln.slice(rem);
  });
  const nextVal = val.slice(0, blockStart) + updated.join('\n') + val.slice(blockEnd);
  const newStart = Math.max(blockStart, selStart + firstShift);
  const newEnd = Math.max(newStart, selEnd + totalShift);
  return { value: nextVal, start: newStart, end: newEnd };
}

export function applyInlineFormat(value, selStart, selEnd, marker) {
  const val = String(value || '');
  let s = selStart;
  let e = selEnd;

  // Expand to current word if selection is collapsed inside a word
  if (s === e) {
    while (s > 0 && /[\w\u0900-\u097F]/.test(val[s - 1])) s--;
    while (e < val.length && /[\w\u0900-\u097F]/.test(val[e])) e++;
  }

  const rawSel = val.slice(s, e);
  const mLen = marker.length;

  // Unwrap if already wrapped cleanly
  if (s >= mLen && val.slice(s - mLen, s) === marker && val.slice(e, e + mLen) === marker) {
    const nextVal = val.slice(0, s - mLen) + rawSel + val.slice(e + mLen);
    return { value: nextVal, start: s - mLen, end: e - mLen };
  }
  if (rawSel.length > mLen * 2 && rawSel.startsWith(marker) && rawSel.endsWith(marker)) {
    const inner = rawSel.slice(mLen, -mLen);
    const nextVal = val.slice(0, s) + inner + val.slice(e);
    return { value: nextVal, start: s, end: s + inner.length };
  }

  if (!rawSel) {
    const ins = marker === '```' ? '```\n\n```' : `${marker}${marker}`;
    const caret = marker === '```' ? s + 4 : s + mLen;
    return { value: val.slice(0, s) + ins + val.slice(e), start: caret, end: caret };
  }

  const leadSp = (rawSel.match(/^\s*/) || [''])[0];
  const trailSp = (rawSel.match(/\s*$/) || [''])[0];
  const core = rawSel.slice(leadSp.length, rawSel.length - trailSp.length);
  if (!core) return null;

  const wrapped = marker === '```'
    ? `\`\`\`\n${core}\n\`\`\``
    : `${marker}${core}${marker}`;
  const nextVal = val.slice(0, s) + leadSp + wrapped + trailSp + val.slice(e);
  const nStart = s + leadSp.length + (marker === '```' ? 4 : mLen);
  const nEnd = nStart + core.length;
  return { value: nextVal, start: nStart, end: nEnd };
}

export function toggleLinePrefix(value, selStart, selEnd, kind) {
  const val = String(value || '');
  const blockStart = val.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1;
  let blockEnd = val.indexOf('\n', selEnd);
  if (blockEnd === -1) blockEnd = val.length;
  const lines = val.slice(blockStart, blockEnd).split('\n');

  const prefixRe = /^(\s*)(?:[-*•]\s+|(?:\d{1,3}|[a-zA-Z])\.\s+|>\s?)/;
  const allMatch = lines.every((ln) => {
    if (kind === 'bullet') return /^\s*[-*•]\s+/.test(ln);
    if (kind === 'num') return /^\s*\d{1,3}\.\s+/.test(ln);
    if (kind === 'alpha') return /^\s*[a-zA-Z]\.\s+/.test(ln);
    if (kind === 'quote') return /^\s*>\s?/.test(ln);
    return false;
  });

  const updated = lines.map((ln, idx) => {
    const indent = (ln.match(/^(\s*)/) || [''])[0];
    const clean = ln.replace(prefixRe, '$1');
    if (allMatch) return clean;
    const body = clean.slice(indent.length);
    if (kind === 'bullet') return `${indent}- ${body}`;
    if (kind === 'num') return `${indent}${idx + 1}. ${body}`;
    if (kind === 'alpha') {
      const ch = String.fromCharCode(97 + (idx % 26));
      return `${indent}${ch}. ${body}`;
    }
    return `${indent}> ${body}`;
  });

  const joined = updated.join('\n');
  const nextVal = val.slice(0, blockStart) + joined + val.slice(blockEnd);
  return { value: nextVal, start: blockStart, end: blockStart + joined.length };
}
function renderMirrorSpan(text, kp, depth = 0) {
  const str = String(text || '');
  if (!str || depth > 3) return str;

  const rules = [
    { kind: 'code', re: /(`)([^`\n]+?)(`)/ },
    { kind: 'bold', re: /(^|[^\w\u0900-\u097F*])(\*)([^\s*](?:[^*\n]*?[^\s*])?)(\*)(?=$|[^\w\u0900-\u097F*])/ },
    { kind: 'italic', re: /(^|[^\w\u0900-\u097F_])(_)([^\s_](?:[^_\n]*?[^\s_])?)(_)(?=$|[^\w\u0900-\u097F_])/ },
    { kind: 'strike', re: /(^|[^\w\u0900-\u097F~])(~)([^\s~](?:[^~\n]*?[^\s~])?)(~)(?=$|[^\w\u0900-\u097F~])/ }
  ];

  let best = null;
  for (const r of rules) {
    const m = r.re.exec(str);
    if (!m) continue;
    const isCode = r.kind === 'code';
    const leadLen = isCode ? 0 : m[1].length;
    const start = m.index + leadLen;
    if (!best || start < best.start) {
      best = isCode
        ? { kind: 'code', start, end: m.index + m[0].length, open: m[1], inner: m[2], close: m[3] }
        : { kind: r.kind, start, end: m.index + m[0].length, open: m[2], inner: m[3], close: m[4] };
    }
  }
  if (!best) return str;

  const before = str.slice(0, best.start);
  const after = str.slice(best.end);
  const innerEl = best.kind === 'code' ? best.inner : renderMirrorSpan(best.inner, `${kp}d${depth}`, depth + 1);
  const cls = best.kind === 'bold' ? 'v3-cm-bold' : best.kind === 'italic' ? 'v3-cm-italic' : best.kind === 'strike' ? 'v3-cm-strike' : 'v3-cm-code';

  return (
    <>
      {before}
      <span className={cls}>
        <span className="v3-cm-syntax">{best.open}</span>
        {innerEl}
        <span className="v3-cm-syntax">{best.close}</span>
      </span>
      {after ? renderMirrorSpan(after, `${kp}a`, depth) : null}
    </>
  );
}

export function renderComposerMirror(text) {
  const str = String(text || '');
  if (!str) return null;
  const lines = str.split('\n');
  const rendered = lines.map((line, i) => {
    let content = null;
    const qm = line.match(/^(\s*> ?)(.*)$/);
    const bm = !qm && line.match(/^(\s*[-*•] )(.*)$/);
    const nm = !qm && !bm && line.match(/^(\s*(?:\d{1,3}|[a-zA-Z])\. )(.*)$/);
    if (qm) {
      content = <><span className="v3-cm-prefix">{qm[1]}</span>{renderMirrorSpan(qm[2], `mq${i}`)}</>;
    } else if (bm) {
      content = <><span className="v3-cm-prefix">{bm[1]}</span>{renderMirrorSpan(bm[2], `mb${i}`)}</>;
    } else if (nm) {
      content = <><span className="v3-cm-prefix">{nm[1]}</span>{renderMirrorSpan(nm[2], `mn${i}`)}</>;
    } else {
      content = renderMirrorSpan(line, `ml${i}`);
    }
    return (
      <React.Fragment key={`m${i}`}>
        {i > 0 ? '\n' : null}
        {content}
      </React.Fragment>
    );
  });
  return (
    <>
      {rendered}
      {str.endsWith('\n') ? '\u200B' : null}
    </>
  );
}
