import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bot, Dices, Flame, Gamepad2, Ticket, X } from 'lucide-react';
import { GlassButton, GlassCard, PillSwitch, SheetHandle } from './ui/GlassControls';
import { getSkinMotion } from '../styles/motion';

const DICE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const LUDO_COLS = ['#f59e0b', '#38bdf8', '#10b981', '#f43f5e'];
const LUDO_STARTS = [0, 9, 18, 27];
const LUDO_SAFE = new Set([0, 6, 9, 15, 18, 24, 27, 33]);
const LUDO_TRACK = [
  [4,0],[4,1],[4,2],[4,3],[3,4],[2,4],[1,4],[0,4],[0,5],
  [0,6],[1,6],[2,6],[3,6],[4,7],[4,8],[4,9],[4,10],[5,10],
  [6,10],[6,9],[6,8],[6,7],[7,6],[8,6],[9,6],[10,6],[10,5],
  [10,4],[9,4],[8,4],[7,4],[6,3],[6,2],[6,1],[6,0],[5,0]
];
const LUDO_STRETCH = [[[5,1],[5,2],[5,3]], [[1,5],[2,5],[3,5]], [[5,9],[5,8],[5,7]], [[9,5],[8,5],[7,5]]];
const LUDO_YARDS = [[[1,1],[2,2]], [[1,8],[2,9]], [[8,8],[9,9]], [[8,1],[9,2]]];

function snCenter(num) {
  const idx = num - 1, rB = Math.floor(idx / 10), cR = idx % 10;
  const col = rB % 2 === 0 ? cR : (9 - cR), row = 9 - rB;
  return { x: col * 100 + 50, y: row * 100 + 50 };
}

function SnakesBoard({ g }) {
  const cells = useMemo(() => {
    const out = [];
    for (let row = 9; row >= 0; row--) {
      for (let c = 0; c < 10; c++) {
        const num = row % 2 === 0 ? (row * 10 + c + 1) : (row * 10 + (10 - c));
        out.push({ num, parity: (row + c) % 2 === 0 ? 'even' : 'odd' });
      }
    }
    return out;
  }, []);
  const snCols = ['#ef4444', '#f97316', '#ec4899', '#a855f7'];
  return (
    <div className="v3-snakes-wrap">
      <div className="v3-snakes-grid">
        {cells.map(({ num, parity }) => {
          const pawns = g.players.filter((p) => (g.pos?.[p.id] || 1) === num);
          return (
            <div key={num} className={`v3-sn-cell ${parity} ${num === 100 ? 'goal' : num === 1 ? 'start' : ''}`}>
              <span className="v3-sn-num">{num}</span>
              <div className="v3-sn-pawns">
                {pawns.map((p) => <span key={p.id} className="v3-sn-pawn" style={{ background: p.color }} title={p.name} />)}
              </div>
            </div>
          );
        })}
      </div>
      <svg viewBox="0 0 1000 1000" className="v3-snakes-svg">
        {Object.entries(g.ladders || {}).map(([sStr, eNum]) => {
          const a = snCenter(Number(sStr)), b = snCenter(Number(eNum));
          const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
          const nx = (-dy / len) * 14, ny = (dx / len) * 14, steps = Math.max(3, Math.floor(len / 34));
          const rungs = Array.from({ length: steps - 1 }, (_, i) => {
            const t = (i + 1) / steps, rx = a.x + dx * t, ry = a.y + dy * t;
            return <line key={i} x1={rx + nx} y1={ry + ny} x2={rx - nx} y2={ry - ny} stroke="#a7f3d0" strokeWidth="5" strokeLinecap="round" />;
          });
          return (
            <g key={`l-${sStr}`}>
              <line x1={a.x + nx} y1={a.y + ny} x2={b.x + nx} y2={b.y + ny} stroke="#34d399" strokeWidth="7" strokeLinecap="round" opacity="0.92" />
              <line x1={a.x - nx} y1={a.y - ny} x2={b.x - nx} y2={b.y - ny} stroke="#34d399" strokeWidth="7" strokeLinecap="round" opacity="0.92" />
              {rungs}
            </g>
          );
        })}
        {Object.entries(g.snakes || {}).map(([hStr, tNum], idx) => {
          const a = snCenter(Number(hStr)), b = snCenter(Number(tNum));
          const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
          const nx = (-dy / len) * 48, ny = (dx / len) * 48, col = snCols[idx % snCols.length];
          const d = `M ${a.x} ${a.y} C ${a.x + dx * 0.33 + nx} ${a.y + dy * 0.33 + ny}, ${a.x + dx * 0.66 - nx} ${a.y + dy * 0.66 - ny}, ${b.x} ${b.y}`;
          return (
            <g key={`s-${hStr}`}>
              <path d={d} fill="none" stroke="#0b0f17" strokeWidth="17" strokeLinecap="round" opacity="0.55" />
              <path d={d} fill="none" stroke={col} strokeWidth="12" strokeLinecap="round" opacity="0.92" />
              <path d={d} fill="none" stroke="#fef08a" strokeWidth="4" strokeDasharray="10 14" strokeLinecap="round" opacity="0.75" />
              <circle cx={a.x} cy={a.y} r="14" fill={col} stroke="#fff" strokeWidth="2" />
              <circle cx={a.x - 4} cy={a.y - 3} r="2.5" fill="#fff" />
              <circle cx={a.x + 4} cy={a.y - 3} r="2.5" fill="#fff" />
              <circle cx={a.x - 4} cy={a.y - 3} r="1.1" fill="#000" />
              <circle cx={a.x + 4} cy={a.y - 3} r="1.1" fill="#000" />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function LudoBoard({ g, meId, isMyTurn, onMove }) {
  const { trackMap, stretchMap } = useMemo(() => {
    const tm = new Map(LUDO_TRACK.map(([r, c], i) => [`${r},${c}`, i]));
    const sm = new Map();
    LUDO_STRETCH.forEach((arr, pi) => arr.forEach(([r, c], si) => sm.set(`${r},${c}`, { pi, si })));
    return { trackMap: tm, stretchMap: sm };
  }, []);

  const tok = (p, ti, st, inYard) => {
    const pick = isMyTurn && p.id === meId && g.pendingRoll && ((st === -1 && g.pendingRoll === 6) || (st >= 0 && st < 38 && st + g.pendingRoll <= 38));
    return (
      <button key={`${p.id}-${ti}`} type="button" disabled={!pick} onClick={() => pick && onMove(ti)}
        className={`v3-ld-tok ${pick ? 'pickable' : ''} ${inYard ? 'in-yard' : ''}`} style={{ background: p.color }}>
        {ti + 1}
      </button>
    );
  };

  const cells = [];
  for (let r = 0; r < 11; r++) {
    for (let c = 0; c < 11; c++) {
      const key = `${r},${c}`;
      const yIdx = (r < 4 && c < 4) ? 0 : ((r < 4 && c > 6) ? 1 : ((r > 6 && c > 6) ? 2 : ((r > 6 && c < 4) ? 3 : -1)));
      if (yIdx >= 0) {
        const p = g.players[yIdx], slot = LUDO_YARDS[yIdx].findIndex(([sr, sc]) => sr === r && sc === c);
        cells.push(
          <div key={key} className={`v3-ldx-cell yard ${slot >= 0 ? 'yard-slot' : ''}`}
            style={{ background: `${LUDO_COLS[yIdx]}28`, borderColor: slot >= 0 ? LUDO_COLS[yIdx] : `${LUDO_COLS[yIdx]}55` }}>
            {slot >= 0 && p && (g.tokens?.[p.id]?.[slot] ?? -1) === -1 && tok(p, slot, -1, true)}
          </div>
        );
      } else if (r >= 4 && r <= 6 && c >= 4 && c <= 6) {
        const fin = [];
        g.players.forEach((p, pi) => (g.tokens?.[p.id] || []).forEach((st, ti) => { if (st === 38) fin.push({ p, ti, pi }); }));
        const showPi = (r === 5 && c === 4) ? 0 : (r === 4 && c === 5) ? 1 : (r === 5 && c === 6) ? 2 : (r === 6 && c === 5) ? 3 : -1;
        cells.push(
          <div key={key} className="v3-ldx-cell home-finish">
            {r === 5 && c === 5 ? <span style={{ fontSize: 15 }}>🏆</span> : fin.filter((x) => x.pi === showPi).map((x) => tok(x.p, x.ti, 38, false))}
          </div>
        );
      } else if (stretchMap.has(key)) {
        const { pi, si } = stretchMap.get(key), p = g.players[pi];
        cells.push(
          <div key={key} className="v3-ldx-cell stretch" style={{ background: `${LUDO_COLS[pi]}44`, borderColor: `${LUDO_COLS[pi]}aa` }}>
            {p && (g.tokens?.[p.id] || []).map((st, ti) => (st === 35 + si ? tok(p, ti, st, false) : null))}
          </div>
        );
      } else if (trackMap.has(key)) {
        const tIdx = trackMap.get(key), owner = LUDO_STARTS.indexOf(tIdx);
        const toks = [];
        g.players.forEach((p, pi) => (g.tokens?.[p.id] || []).forEach((st, ti) => {
          if (st >= 0 && st < 35 && (LUDO_STARTS[pi % 4] + st) % 36 === tIdx) toks.push(tok(p, ti, st, false));
        }));
        cells.push(
          <div key={key} className={`v3-ldx-cell track ${LUDO_SAFE.has(tIdx) ? 'safe' : ''}`}
            style={owner >= 0 ? { background: `${LUDO_COLS[owner]}44`, borderColor: LUDO_COLS[owner] } : undefined}>
            {LUDO_SAFE.has(tIdx) && <span className="v3-ld-star">★</span>}
            {toks}
          </div>
        );
      } else {
        cells.push(<div key={key} className="v3-ldx-cell empty" />);
      }
    }
  }
  return <div className="v3-ludo-cross-grid">{cells}</div>;
}

export function ArcadeModal({ open, onClose, sv }) {
  const roomId = sv.activeRoomId;
  const meId = sv.me?.id;

  const [vsBot, setVsBot] = useState(true);
  const [arcadeView, setArcadeView] = useState("auto");
  const [todReply, setTodReply] = useState('');
  const [customTodOpen, setCustomTodOpen] = useState(false);
  const [customTodText, setCustomTodText] = useState('');
  const [wishText, setWishText] = useState('');

  useEffect(() => {
    if (open && roomId) {
      sv.emitSocket('game:sync', { roomId });
    }
  }, [open, roomId, sv.emitSocket]);

  const rawG = sv.activeGame?.roomId === roomId ? sv.activeGame : null;
  const rawTod = sv.activeTod?.roomId === roomId ? sv.activeTod : null;
  const rawTrivia = sv.activeTrivia?.roomId === roomId ? sv.activeTrivia : null;
  const activeMode = arcadeView !== 'auto'
    ? arcadeView
    : (rawTod ? 'tod' : rawTrivia ? 'trivia' : rawG ? 'board' : 'none');
  const g = activeMode === 'board' ? rawG : null;
  const tod = activeMode === 'tod' ? rawTod : null;
  const trivia = activeMode === 'trivia' ? rawTrivia : null;

  const isInGame = !!g?.players?.some((p) => p.id === meId);
  const maxP = g?.gameType === 'ttt' ? 2 : 4;
  const isMyTurn = !!g && !g.winner && g.players?.[g.turnIdx]?.id === meId;

  function startBoard(gameType) {
    if (!roomId) return;
    if (rawTod) sv.emitSocket('n1d:tod:purge', { roomId });
    setArcadeView('board');
    sv.emitSocket('game:start', { roomId, gameType, vsBot });
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="v3-sheet-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div className="v3-sheet-panel v3-arena-sheet" {...getSkinMotion().sheet} onClick={(e) => e.stopPropagation()}>
            <SheetHandle onClose={onClose} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <h3 style={{ margin: 0, fontSize: '1.06rem', display: 'flex', alignItems: 'center', gap: 7 }}>
                <Gamepad2 size={18} color="var(--accent-solid)" /> Alira Arcade
              </h3>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <GlassButton onClick={onClose} style={{ padding: '6px 8px', borderRadius: 12 }} aria-label="Close"><X size={16} /></GlassButton>
              </div>
            </div>

            {/* Game Picker Row */}
            <div className="v3-arcade-picker">
              <button type="button" className={`v3-chip ${g?.gameType === 'ttt' ? 'active' : ''}`} onClick={() => startBoard('ttt')}>❌⭕ Tic-Tac-Toe</button>
              <button type="button" className={`v3-chip ${g?.gameType === 'snakes' ? 'active' : ''}`} onClick={() => startBoard('snakes')}>🐍 Snakes</button>
              <button type="button" className={`v3-chip ${g?.gameType === 'ludo' ? 'active' : ''}`} onClick={() => startBoard('ludo')}>🎲 Ludo</button>
              <button type="button" className={`v3-chip ${tod ? 'active' : ''}`} onClick={() => { if (!roomId) return; if (rawG) sv.emitSocket('game:end', { roomId }); setArcadeView('tod'); sv.emitSocket('n1d:tod:draw', { roomId, tier: 'flirty' }); }}>🔥 Truth/Dare</button>
              <button type="button" className={`v3-chip ${trivia ? 'active' : ''}`} onClick={() => { if (!roomId) return; if (rawG) sv.emitSocket('game:end', { roomId }); if (rawTod) sv.emitSocket('n1d:tod:purge', { roomId }); setArcadeView('trivia'); sv.emitSocket('n1d:trivia:start', { roomId, vsBot }); }}>🎟️ Couples Bet</button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 2px', marginBottom: 8 }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Bot size={14} color="var(--accent-solid)" /> Solo Practice vs Alira Bot
              </span>
              <PillSwitch checked={vsBot} onChange={setVsBot} label="Play vs Bot" />
            </div>

            {/* Active Truth or Dare */}
            {tod ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Flame size={14} color="var(--accent-solid)" /> RAM-only · Auto-purge
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <GlassButton onClick={() => sv.emitSocket('n1d:tod:draw', { roomId })}>Next Card</GlassButton>
                    <GlassButton onClick={() => setCustomTodOpen((v) => !v)}>Custom</GlassButton>
                  </div>
                </div>
                {customTodOpen && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input className="v3-input" placeholder="Write your own Truth or Dare..." value={customTodText} onChange={(e) => setCustomTodText(e.target.value)} />
                    <GlassButton variant="primary" onClick={() => { if (customTodText.trim()) { sv.emitSocket('n1d:tod:draw', { roomId, customPrompt: customTodText.trim() }); setCustomTodText(''); setCustomTodOpen(false); } }}>Send</GlassButton>
                  </div>
                )}
                <GlassCard style={{ padding: 16, textAlign: 'center', fontWeight: 700, fontSize: '0.98rem' }}>{tod.prompt}</GlassCard>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 110, overflowY: 'auto' }}>
                  {(tod.answers || []).map((a, i) => (
                    <div key={i} style={{ fontSize: '0.82rem' }}><strong style={{ color: 'var(--accent-solid)' }}>{a.by}:</strong> {a.text}</div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="v3-input" placeholder="Reply (RAM-only)..." value={todReply} onChange={(e) => setTodReply(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && todReply.trim()) { sv.emitSocket('n1d:tod:answer', { roomId, text: todReply.trim() }); setTodReply(''); } }} />
                  <GlassButton variant="primary" onClick={() => { if (todReply.trim()) { sv.emitSocket('n1d:tod:answer', { roomId, text: todReply.trim() }); setTodReply(''); } }}>Reply</GlassButton>
                </div>
                <GlassButton variant="danger" onClick={() => sv.emitSocket('n1d:tod:purge', { roomId })}>Purge Round</GlassButton>
              </div>
            ) : trivia ? (
              /* Active Couples Bet Trivia */
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 650, color: 'var(--accent-solid)', textAlign: 'center' }}>
                  {trivia.winnerId ? `🏆 ${trivia.winnerName} WON!` : `Round ${trivia.round + 1} / ${trivia.questions.length}`}
                  {' · '}
                  {Object.entries(trivia.players || {}).map(([id, n]) => `${n}: ${trivia.scores?.[id] || 0}`).join(' · ')}
                </div>
                {trivia.winnerId ? (
                  <div style={{ display: 'flex', justifyContent: 'center' }}>
                    <GlassButton variant="primary" onClick={() => sv.emitSocket('n1d:trivia:start', { roomId, vsBot })}>Play Again</GlassButton>
                  </div>
                ) : (
                  <>
                    <GlassCard style={{ padding: 14, textAlign: 'center', fontWeight: 700 }}>{trivia.questions[trivia.round]?.q}</GlassCard>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      {(trivia.questions[trivia.round]?.opts || []).map((opt, idx) => (
                        <GlassButton key={idx} disabled={trivia.answeredThisRound?.[meId] !== undefined} onClick={() => sv.emitSocket('n1d:trivia:answer', { roomId, optIdx: idx })}>
                          {opt}
                        </GlassButton>
                      ))}
                    </div>
                    {trivia.answeredThisRound?.[meId] !== undefined && (
                      <div style={{ textAlign: 'center', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>Locked in! Waiting for partner...</div>
                    )}
                  </>
                )}
              </div>
            ) : g ? (
              /* Active Board Game (TTT / Snakes / Ludo) */
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                <div style={{ fontSize: '0.84rem', fontWeight: 650, textAlign: 'center' }}>{g.log}</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                  {g.players.map((p, idx) => (
                    <span key={p.id} className={`v3-gp-pill ${idx === g.turnIdx && !g.winner ? 'active' : ''}`} style={{ borderColor: p.color }}>
                      <span className="v3-gp-dot" style={{ background: p.color }} />
                      {p.name}{g.gameType === 'ttt' ? (idx === 0 ? ' (X)' : ' (O)') : ''}
                    </span>
                  ))}
                </div>

                {g.lastRoll && g.gameType !== 'ttt' && (
                  <div className="v3-dice-pill">
                    <span style={{ fontSize: '1.25rem' }}>{DICE[g.lastRoll] || '🎲'}</span>
                    <span>{g.pendingRoll ? 'Tap a glowing token!' : `Last roll: ${g.lastRoll}`}</span>
                  </div>
                )}

                {g.gameType === 'ttt' && (
                  <div className="v3-ttt-grid">
                    {g.board.map((val, idx) => (
                      <motion.button key={idx} whileTap={getSkinMotion().springTap} type="button" className={`v3-ttt-cell ${val ? 'filled' : ''}`}
                        disabled={!isMyTurn || !!val || g.players.length < 2}
                        onClick={() => sv.emitSocket('game:action', { roomId, action: { cell: idx } })}>
                        {val || ''}
                      </motion.button>
                    ))}
                  </div>
                )}
                {g.gameType === 'snakes' && <SnakesBoard g={g} />}
                {g.gameType === 'ludo' && (
                  <LudoBoard g={g} meId={meId} isMyTurn={isMyTurn} onMove={(ti) => sv.emitSocket('game:action', { roomId, action: { type: 'move', tokenIdx: ti } })} />
                )}

                <div style={{ display: 'flex', gap: 8, width: '100%', justifyContent: 'center', marginTop: 4 }}>
                  {!isInGame && !g.winner && g.players.length < maxP && (
                    <GlassButton variant="primary" onClick={() => sv.emitSocket('game:join', { roomId })}>Join Game</GlassButton>
                  )}
                  {isMyTurn && g.gameType !== 'ttt' && !(g.gameType === 'ludo' && g.pendingRoll) && (
                    <GlassButton variant="primary" onClick={() => sv.emitSocket('game:action', { roomId, action: { type: 'roll' } })}>
                      <Dices size={15} /> Roll Dice
                    </GlassButton>
                  )}
                  <GlassButton variant="danger" onClick={() => sv.emitSocket('game:end', { roomId })}>End Game</GlassButton>
                </div>
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '24px 10px', color: 'var(--text-secondary)', fontSize: '0.86rem' }}>
                Pick a game above to play live with this chat!
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
