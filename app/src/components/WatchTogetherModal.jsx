import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Hls from 'hls.js';
import {
  ChevronLeft, Eye, Film, ListPlus, ListVideo, Maximize2, Minimize2, Pause,
  PictureInPicture2, Play, RotateCcw, RotateCw, Search, Sparkles, Trash2,
  Tv, Video, Volume2, VolumeX, X
} from 'lucide-react';
import { api } from '../lib/api';
import { GlassButton, GlassCard, SheetHandle } from './ui/GlassControls';
import { getSkinMotion } from '../styles/motion';

function extractYtId(raw) {
  const m = String(raw || '').match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : null;
}

function fmtHms(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function loadYtApi() {
  return new Promise((resolve) => {
    if (window.YT && window.YT.Player) return resolve(window.YT);
    if (!document.getElementById('v3-yt-api')) {
      const sc = document.createElement('script');
      sc.id = 'v3-yt-api';
      sc.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(sc);
    }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { if (prev) prev(); resolve(window.YT); };
    const t = setInterval(() => { if (window.YT && window.YT.Player) { clearInterval(t); resolve(window.YT); } }, 180);
  });
}

function avgEdgeColor(data, w, x0, x1, y0, y1) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * w + x) * 4;
      const pr = data[i], pg = data[i + 1], pb = data[i + 2];
      if (pr + pg + pb < 22) continue;
      r += pr; g += pg; b += pb; n++;
    }
  }
  if (!n) return 'rgba(245,158,11,0.28)';
  r /= n; g /= n; b /= n;
  const maxC = Math.max(r, g, b, 1), boost = Math.min(2.1, 210 / maxC);
  r = Math.min(255, Math.round(r * boost));
  g = Math.min(255, Math.round(g * boost));
  b = Math.min(255, Math.round(b * boost));
  return `rgba(${r},${g},${b},0.88)`;
}

export function WatchPickerModal({ open, onClose, sv, onStartMedia, onJoinLive, activeSession }) {
  const roomId = sv.activeRoomId;
  const [tab, setTab] = useState('yt'); // yt | chal | vault
  const [ytUrl, setYtUrl] = useState('');
  const [chalKind, setChalKind] = useState('movies');
  const [chalQ, setChalQ] = useState('');
  const [chalCfg, setChalCfg] = useState({ configured: false, engine: 'jellyfin' });
  const [chalItems, setChalItems] = useState([]);
  const [chalSeries, setChalSeries] = useState(null);
  const [chalEpisodes, setChalEpisodes] = useState([]);
  const [chalLoading, setChalLoading] = useState(false);
  const [chalErr, setChalErr] = useState('');
  const [vaultVids, setVaultVids] = useState([]);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [pickToast, setPickToast] = useState('');

  const liveState = roomId ? sv.watchByRoom?.[roomId] : null;
  const liveQueue = liveState?.queue || [];

  const flashPick = (txt) => {
    setPickToast(txt);
    setTimeout(() => setPickToast((c) => (c === txt ? '' : c)), 2000);
  };

  const queueItem = (item) => {
    if (!roomId || !item?.source) return;
    sv.emitSocket('n1d:watch:queue', { roomId, action: 'add', item });
    flashPick(`Added "${item.title}" to queue`);
  };

  const loadChal = useCallback(async (q = chalQ, kind = chalKind) => {
    setChalLoading(true);
    setChalErr('');
    setChalSeries(null);
    try {
      const cfg = await api.getChalChitraConfig();
      setChalCfg(cfg);
      if (!cfg.configured) { setChalItems([]); return; }
      const d = await api.searchChalChitra(q, kind, roomId || '');
      setChalItems(Array.isArray(d.items) ? d.items : []);
      if (d.error) setChalErr(d.error);
    } catch (e) {
      setChalErr(e.message || 'Could not load ChalChitra');
    } finally {
      setChalLoading(false);
    }
  }, [chalKind, chalQ, roomId]);

  const loadVault = useCallback(async () => {
    if (!roomId) return;
    setVaultLoading(true);
    try {
      const d = await api.getShared(roomId);
      setVaultVids((d.messages || []).filter((m) => (m.file_mime || '').startsWith('video/') && m.media_url));
    } catch {} finally {
      setVaultLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    if (!open) return;
    if (tab === 'chal') loadChal(chalQ, chalKind);
    if (tab === 'vault') loadVault();
  }, [open, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  async function openItem(it) {
    if (it.isSeries) {
      setChalLoading(true);
      try {
        const d = await api.getChalChitraEpisodes(it.id, roomId || '');
        setChalSeries(it);
        setChalEpisodes(Array.isArray(d.items) ? d.items : []);
      } finally {
        setChalLoading(false);
      }
      return;
    }
    onStartMedia('video', it.streamUrl, it.name, true, {
      itemId: it.id, hlsUrl: it.hlsUrl, durationSec: it.durationSec, startSec: it.resumeSec || 0, autoplay: true
    });
    onClose();
  }

  function playEpisode(ep, idx) {
    const title = `${chalSeries?.name ? `${chalSeries.name} • ` : ''}${ep.name}`;
    onStartMedia('video', ep.streamUrl, title, true, {
      itemId: ep.id, hlsUrl: ep.hlsUrl, durationSec: ep.durationSec, startSec: ep.resumeSec || 0, autoplay: true
    });
    // Auto-queue the next episode seamlessly
    const nextEp = chalEpisodes[idx + 1];
    if (nextEp && roomId) {
      sv.emitSocket('n1d:watch:queue', {
        roomId,
        action: 'add',
        item: {
          kind: 'video',
          source: nextEp.streamUrl,
          title: `${chalSeries?.name ? `${chalSeries.name} • ` : ''}${nextEp.name}`,
          itemId: nextEp.id,
          hlsUrl: nextEp.hlsUrl || '',
          durationSec: nextEp.durationSec || 0,
          startSec: 0
        }
      });
    }
    onClose();
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="v3-sheet-backdrop" style={{ zIndex: 560 }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div className="v3-sheet-panel v3-arena-sheet" {...getSkinMotion().sheet} onClick={(e) => e.stopPropagation()}>
            <SheetHandle onClose={onClose} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: 7 }}>
                <Tv size={18} color="var(--accent-solid)" /> Watch Together
                {liveState?.active && (
                  <span className="v3-chip active" style={{ fontSize: '0.7rem', padding: '2px 8px', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Eye size={11} /> {liveState.count}
                  </span>
                )}
              </h3>
              <GlassButton onClick={onClose} style={{ padding: '6px 8px', borderRadius: 12 }} aria-label="Close"><X size={16} /></GlassButton>
            </div>

            {pickToast && (
              <div style={{ marginBottom: 8, padding: '6px 10px', borderRadius: 10, background: 'var(--accent-glow)', color: 'var(--accent-solid)', fontSize: '0.78rem', fontWeight: 650, textAlign: 'center' }}>
                {pickToast}
              </div>
            )}

            {/* Glow-to-Join Live Party Card */}
            {liveState?.active && liveState.session && (
              <GlassCard style={{ marginBottom: 12, padding: 11, borderColor: 'var(--accent-solid)', boxShadow: '0 0 18px var(--accent-glow)', display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '0.7rem', fontWeight: 750, color: 'var(--accent-solid)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>🎬 LIVE WATCH PARTY</span>
                    <span>•</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}><Eye size={11} /> {liveState.count} watching</span>
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: 2 }}>
                    {liveState.session.title}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                    At {fmtHms(liveState.session.liveTime)} · {(liveState.watchers || []).map((w) => w.name).join(', ')}
                  </div>
                </div>
                {!activeSession && (
                  <GlassButton
                    variant="primary"
                    style={{ padding: '7px 12px', fontSize: '0.78rem', flexShrink: 0 }}
                    onClick={() => {
                      onJoinLive?.(liveState.session);
                      onClose();
                    }}
                  >
                    <Play size={13} /> Join Live
                  </GlassButton>
                )}
              </GlassCard>
            )}

            <div className="v3-arcade-picker" style={{ marginBottom: 12 }}>
              <button type="button" className={`v3-chip ${tab === 'yt' ? 'active' : ''}`} onClick={() => setTab('yt')}>▶️ YouTube</button>
              <button type="button" className={`v3-chip ${tab === 'chal' ? 'active' : ''}`} onClick={() => setTab('chal')}>🍿 ChalChitra</button>
              <button type="button" className={`v3-chip ${tab === 'vault' ? 'active' : ''}`} onClick={() => setTab('vault')}>📁 Chat Videos</button>
            </div>

            {tab === 'yt' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  Paste any YouTube link — Play, Pause, Seek &amp; Speed stay locked in sync with this chat.
                </div>
                <input type="url" className="v3-input" placeholder="https://www.youtube.com/watch?v=..." value={ytUrl} onChange={(e) => setYtUrl(e.target.value)} />
                <div style={{ display: 'flex', gap: 8 }}>
                  <GlassButton
                    variant="primary"
                    style={{ flex: 1 }}
                    onClick={() => {
                      const vid = extractYtId(ytUrl.trim());
                      if (!vid) return;
                      onStartMedia('yt', vid, `YouTube • ${vid}`, true);
                      setYtUrl('');
                      onClose();
                    }}
                  >
                    <Play size={15} /> Start Synced YouTube
                  </GlassButton>
                  <GlassButton
                    onClick={() => {
                      const vid = extractYtId(ytUrl.trim());
                      if (!vid) return;
                      queueItem({ kind: 'yt', source: vid, title: `YouTube • ${vid}`, startSec: 0 });
                      setYtUrl('');
                    }}
                    title="Add to Shared Queue"
                  >
                    <ListPlus size={15} /> Queue
                  </GlassButton>
                </div>
              </div>
            )}

            {tab === 'chal' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button type="button" className={`v3-chip ${chalKind === 'movies' ? 'active' : ''}`}
                    onClick={() => { setChalKind('movies'); loadChal(chalQ, 'movies'); }}>🎬 Movies</button>
                  <button type="button" className={`v3-chip ${chalKind === 'shows' ? 'active' : ''}`}
                    onClick={() => { setChalKind('shows'); loadChal(chalQ, 'shows'); }}>📺 TV Shows</button>
                </div>

                <form style={{ display: 'flex', gap: 6 }} onSubmit={(e) => { e.preventDefault(); loadChal(chalQ, chalKind); }}>
                  <input className="v3-input" style={{ flex: 1 }} placeholder="Search ChalChitra..." value={chalQ} onChange={(e) => setChalQ(e.target.value)} />
                  <GlassButton type="submit"><Search size={15} /></GlassButton>
                </form>

                {chalSeries ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 260, overflowY: 'auto' }}>
                    <GlassButton onClick={() => setChalSeries(null)} style={{ alignSelf: 'flex-start', padding: '5px 10px', fontSize: '0.78rem' }}>
                      <ChevronLeft size={14} /> Back to Shows
                    </GlassButton>
                    {chalEpisodes.length === 0 && <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>No episodes found.</div>}
                    {chalEpisodes.map((ep, idx) => (
                      <div key={ep.id} className="v3-vault-row" style={{ gap: 6 }}>
                        <button type="button" onClick={() => playEpisode(ep, idx)} style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}>
                          <div style={{ fontWeight: 650, fontSize: '0.82rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ep.name}</div>
                          {ep.resumeSec > 10 && <div style={{ fontSize: '0.73rem', color: 'var(--accent-solid)' }}>▶ Resume {fmtHms(ep.resumeSec)}</div>}
                        </button>
                        <button
                          type="button"
                          className="v3-icon-btn"
                          style={{ width: 28, height: 28 }}
                          onClick={() => queueItem({
                            kind: 'video',
                            source: ep.streamUrl,
                            title: `${chalSeries.name} • ${ep.name}`,
                            itemId: ep.id,
                            hlsUrl: ep.hlsUrl || '',
                            durationSec: ep.durationSec || 0,
                            startSec: 0
                          })}
                          title="Add to Queue"
                        >
                          <ListPlus size={13} />
                        </button>
                        <button type="button" className="v3-icon-btn" style={{ width: 28, height: 28 }} onClick={() => playEpisode(ep, idx)} title="Play">
                          <Play size={13} color="var(--accent-solid)" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="v3-media-grid">
                    {chalLoading && <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: 18, color: 'var(--text-muted)', fontSize: '0.82rem' }}>Loading library...</div>}
                    {!chalLoading && !chalCfg.configured && (
                      <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: 18, color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                        ChalChitra is not configured yet. Admin can connect Jellyfin, Emby, or Plex in Developer Vault → Engines.
                      </div>
                    )}
                    {!chalLoading && chalCfg.configured && chalItems.length === 0 && (
                      <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: 18, color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                        {chalErr || 'Nothing found on media server.'}
                      </div>
                    )}
                    {!chalLoading && chalItems.map((it) => (
                      <div key={it.id} className="v3-media-card" style={{ position: 'relative' }}>
                        <button type="button" onClick={() => openItem(it)} style={{ border: 'none', background: 'transparent', padding: 0, color: 'inherit', textAlign: 'left', cursor: 'pointer', width: '100%' }}>
                          <img src={it.poster} alt="" loading="lazy" />
                          <div className="v3-media-card-meta">
                            <div className="v3-media-card-title">{it.name}</div>
                            <div style={{ fontSize: '0.7rem', color: it.resumeSec > 10 ? 'var(--accent-solid)' : 'var(--text-muted)' }}>
                              {it.directPlay ? '⚡ Direct · ' : ''}{it.resumeSec > 10 ? `▶ ${fmtHms(it.resumeSec)}` : (it.durationSec ? fmtHms(it.durationSec) : (it.year || ''))}
                            </div>
                          </div>
                        </button>
                        {!it.isSeries && (
                          <button
                            type="button"
                            onClick={() => queueItem({
                              kind: 'video',
                              source: it.streamUrl,
                              title: it.name,
                              itemId: it.id,
                              hlsUrl: it.hlsUrl || '',
                              durationSec: it.durationSec || 0,
                              startSec: 0
                            })}
                            title="Add to Queue"
                            style={{
                              position: 'absolute',
                              top: 6,
                              right: 6,
                              width: 26,
                              height: 26,
                              borderRadius: 8,
                              border: '1px solid rgba(255,255,255,0.28)',
                              background: 'rgba(15, 23, 42, 0.78)',
                              color: '#fff',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer'
                            }}
                          >
                            <ListPlus size={13} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'vault' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 280, overflowY: 'auto' }}>
                {vaultLoading && <div style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)', fontSize: '0.82rem' }}>Loading chat videos...</div>}
                {!vaultLoading && vaultVids.length === 0 && (
                  <div style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)', fontSize: '0.82rem' }}>No videos shared in this chat yet.</div>
                )}
                {vaultVids.map((v) => (
                  <div key={v.id} className="v3-vault-row">
                    <Video size={16} color="var(--accent-solid)" />
                    <button
                      type="button"
                      onClick={() => { onStartMedia('video', v.media_url, v.file_name || 'Chat Video', true); onClose(); }}
                      style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}
                    >
                      <div style={{ fontWeight: 650, fontSize: '0.82rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{v.file_name || 'Video'}</div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{v.sender_name}</div>
                    </button>
                    <button
                      type="button"
                      className="v3-icon-btn"
                      style={{ width: 28, height: 28 }}
                      onClick={() => queueItem({ kind: 'video', source: v.media_url, title: v.file_name || 'Chat Video', startSec: 0 })}
                      title="Add to Queue"
                    >
                      <ListPlus size={13} />
                    </button>
                    <button
                      type="button"
                      className="v3-icon-btn"
                      style={{ width: 28, height: 28 }}
                      onClick={() => { onStartMedia('video', v.media_url, v.file_name || 'Chat Video', true); onClose(); }}
                      title="Play"
                    >
                      <Play size={13} color="var(--accent-solid)" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Shared Queue Summary */}
            {liveQueue.length > 0 && (
              <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border-glass)' }}>
                <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--accent-solid)', marginBottom: 6 }}>
                  SHARED QUEUE ({liveQueue.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 110, overflowY: 'auto' }}>
                  {liveQueue.map((q, idx) => (
                    <div key={q.qId || idx} className="v3-vault-row" style={{ padding: '6px 9px' }}>
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', width: 16 }}>{idx + 1}.</span>
                      <span style={{ flex: 1, fontSize: '0.78rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{q.title}</span>
                      <button
                        type="button"
                        className="v3-icon-btn"
                        style={{ width: 24, height: 24 }}
                        onClick={() => sv.emitSocket('n1d:watch:queue', { roomId, action: 'remove', index: idx })}
                        title="Remove from Queue"
                      >
                        <Trash2 size={12} color="var(--danger)" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function WatchPlayer({ session, mode, onSetMode, onClose, onOpenPicker, onPlayingChange, sv }) {
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [curTime, setCurTime] = useState(0);
  const [durTime, setDurTime] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [ambilight, setAmbilight] = useState(true);
  const [cropFill, setCropFill] = useState(false);
  const [quality, setQuality] = useState('native');
  const [videoAr, setVideoAr] = useState(16 / 9);
  const [buffering, setBuffering] = useState(false);
  const [streamNote, setStreamNote] = useState('');
  const [hudVisible, setHudVisible] = useState(true);
  const [queueOpen, setQueueOpen] = useState(false);
  const [ended, setEnded] = useState(false);
  const [upNextSec, setUpNextSec] = useState(null);
  const [whispers, setWhispers] = useState([]);

  const stageRef = useRef(null);
  const videoRef = useRef(null);
  const ytPalettesRef = useRef([]);
  const ytBoxRef = useRef(null);
  const ytPlayerRef = useRef(null);
  const ytReadyRef = useRef(false);
  const pendingSyncRef = useRef(null);
  const hlsRef = useRef(null);
  const ambiRef = useRef(null);
  const canvasRef = useRef(null);
  const syncLockRef = useRef(false);
  const hudTimerRef = useRef(null);

  const roomId = sv.activeRoomId;
  const isTheatre = mode === 'theatre';
  const liveState = roomId ? sv.watchByRoom?.[roomId] : null;
  const watcherCount = liveState?.count || (session ? 1 : 0);
  const liveQueue = liveState?.queue || [];
  const watchersList = liveState?.watchers || [];

  useEffect(() => {
    onPlayingChange?.(!!(session && playing && !ended));
  }, [session, playing, ended, onPlayingChange]);

  // Announce join/leave cleanly on mount/unmount
  useEffect(() => {
    if (!session || !roomId) return undefined;
    sv.emitSocket('n1d:watch:join', { roomId });
    return () => {
      sv.emitSocket('n1d:watch:leave', { roomId });
    };
  }, [roomId, !!session]); // eslint-disable-line react-hooks/exhaustive-deps

  // In-screen Join/Exit Whispers
  useEffect(() => {
    if (!roomId || !session) return undefined;
    return sv.subscribeEvent('n1d:watch:whisper', (w) => {
      if (!w || w.roomId !== roomId) return;
      const wid = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const text = w.type === 'leave' ? `👋 ${w.name} left...` : `✨ ${w.name} joined...`;
      setWhispers((prev) => [...prev.slice(-2), { id: wid, text }]);
      setTimeout(() => {
        setWhispers((prev) => prev.filter((x) => x.id !== wid));
      }, 2600);
    });
  }, [roomId, !!session, sv.subscribeEvent]); // eslint-disable-line react-hooks/exhaustive-deps

  const revealHud = useCallback(() => {
    setHudVisible(true);
    clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => setHudVisible(false), 3200);
  }, []);

  const emitWatch = useCallback((override = {}) => {
    if (syncLockRef.current || !roomId || !session) return;
    const v = videoRef.current;
    const ytP = ytPlayerRef.current;
    const tNow = session.kind === 'yt'
      ? (ytReadyRef.current && ytP?.getCurrentTime ? ytP.getCurrentTime() : curTime)
      : (v?.currentTime || 0);
    const pNow = session.kind === 'yt' ? !playing : !!v?.paused;
    sv.emitSocket('n1d:watch', {
      roomId,
      payload: {
        kind: session.kind,
        source: session.source,
        itemId: session.itemId || '',
        hlsUrl: session.hlsUrl || '',
        durationSec: session.durationSec || durTime || 0,
        title: session.title,
        time: tNow,
        paused: pNow,
        ...override
      }
    });
  }, [curTime, durTime, playing, roomId, session, sv]);

  // Clean player mount/unmount & re-initialization on session.key / quality
  useEffect(() => {
    if (!session) return undefined;
    setHudVisible(true);
    setEnded(false);
    setUpNextSec(null);
    setQueueOpen(false);
    setSpeed(1);
    setCurTime(Number(session.startSec || 0));
    setDurTime(Number(session.durationSec || 0));
    setPlaying(session.autoplay !== false);
    pendingSyncRef.current = null;

    if (hlsRef.current) { try { hlsRef.current.destroy(); } catch {} hlsRef.current = null; }
    if (ytPlayerRef.current) { try { ytPlayerRef.current.destroy(); } catch {} ytPlayerRef.current = null; }
    ytReadyRef.current = false;

    if (session.kind === 'yt') {
      setBuffering(false);
      setStreamNote('');
      let dead = false;
      const mountId = `v3-yt-iframe-${Date.now()}`;
      loadYtApi().then((YT) => {
        if (dead || !ytBoxRef.current) return;
        ytBoxRef.current.textContent = ''; const ytMount = document.createElement('div'); ytMount.id = mountId; ytBoxRef.current.appendChild(ytMount);
        ytPlayerRef.current = new YT.Player(mountId, {
          width: '100%',
          height: '100%',
          videoId: session.source,
          playerVars: {
            playsinline: 1,
            rel: 0,
            controls: 0,
            modestbranding: 1,
            disablekb: 1,
            autoplay: session.autoplay === false ? 0 : 1,
            start: Math.max(0, Math.floor(Number(session.startSec || 0)))
          },
          events: {
            onReady: (ev) => {
              if (dead) return;
              ytReadyRef.current = true;
              const d = ev.target?.getDuration?.() || 0;
              if (d > 0) setDurTime(d);
              if (session.autoplay === false) {
                try { ev.target.pauseVideo(); } catch {}
              } else {
                try { ev.target.playVideo(); } catch {}
              }
              if (pendingSyncRef.current) {
                const rs = pendingSyncRef.current;
                pendingSyncRef.current = null;
                syncLockRef.current = true;
                if (typeof rs.time === 'number') ev.target.seekTo(rs.time, true);
                if (rs.paused) ev.target.pauseVideo(); else ev.target.playVideo();
                setTimeout(() => { syncLockRef.current = false; }, 350);
              }
            },
            onStateChange: (ev) => {
              if (dead) return;
              if (ev.data === 0) {
                setPlaying(false);
                setEnded(true);
                return;
              }
              if (syncLockRef.current) return;
              if (ev.data === 1 || ev.data === 2) {
                const isPlay = ev.data === 1;
                setPlaying(isPlay);
                if (isPlay) setEnded(false);
                const t = ytPlayerRef.current?.getCurrentTime?.() || 0;
                const d = ytPlayerRef.current?.getDuration?.() || 0;
                if (d > 0) setDurTime(d);
                if (roomId) sv.emitSocket('n1d:watch', {
                  roomId,
                  payload: { kind: 'yt', source: session.source, title: session.title, durationSec: d, time: t, paused: !isPlay }
                });
              }
            }
          }
        });
      });

      return () => {
        dead = true;
        ytReadyRef.current = false;
        if (ytPlayerRef.current) { try { ytPlayerRef.current.destroy(); } catch {} ytPlayerRef.current = null; }
        if (ytBoxRef.current) ytBoxRef.current.replaceChildren();
      };
    }

    const v = videoRef.current;
    if (!v) return undefined;
    const startSec = Math.max(0, Math.floor(Number(session.startSec || 0)));
    const hlsUrl = session.hlsUrl || (String(session.source || '').includes('/api/n1d/chalchitra/hls/') ? session.source : '');

    setStreamNote('');
    setVideoAr(16 / 9);
    setBuffering(true);
    const isChal = !!(session.itemId && session.kind !== 'yt');
    const useDirectNative = isChal && quality === 'native';
    const onNativeErr = () => {
      if (useDirectNative) {
        setBuffering(false);
        setStreamNote('Native codec unsupported — tap ⚡ Native for 720p');
      }
    };
    if (useDirectNative) {
      const sep = String(session.source || '').includes('?') ? '&' : '?';
      v.src = `${session.source}${sep}q=native`;
      v.addEventListener('error', onNativeErr, { once: true });
      v.onloadedmetadata = () => { if (startSec > 0) v.currentTime = startSec; };
      if (session.autoplay !== false) v.play().catch(() => {});
    } else if (hlsUrl) {
      const fullHls = `${hlsUrl}${hlsUrl.includes('?') ? '&' : '?'}q=${quality}&psid=${Date.now().toString(36)}`;
      if (v.canPlayType('application/vnd.apple.mpegurl')) {
        v.src = fullHls;
        v.onloadedmetadata = () => { if (startSec > 0) v.currentTime = startSec; if (session.autoplay !== false) v.play().catch(() => {}); };
      } else if (Hls.isSupported()) {
        const hls = new Hls({
          startPosition: startSec > 0 ? startSec : -1,
          maxBufferLength: 20,
          maxMaxBufferLength: 36,
          manifestLoadingTimeOut: 25000,
          fragLoadingTimeOut: 55000
        });
        hlsRef.current = hls;
        let recovered = false;
        hls.loadSource(fullHls);
        hls.attachMedia(v);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (startSec > 0) v.currentTime = startSec;
          if (session.autoplay !== false) v.play().catch(() => {});
        });
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (!data?.fatal) return;
          if (!recovered && data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            recovered = true;
            hls.recoverMediaError();
            return;
          }
          try { hls.destroy(); } catch {}
          hlsRef.current = null;
          const curPos = Math.floor(v.currentTime || startSec || 0);
          setStreamNote(`Transcoding ${quality}p MP4...`);
          v.src = `${session.source}${String(session.source || '').includes('?') ? '&' : '?'}q=${quality}&startSec=${curPos}`;
          v.play().catch(() => {});
        });
      } else {
        v.src = `${session.source}${String(session.source || '').includes('?') ? '&' : '?'}q=${quality}${startSec > 0 ? `&startSec=${startSec}` : ''}`;
        if (session.autoplay !== false) v.play().catch(() => {});
      }
    } else {
      v.src = session.source;
      v.onloadedmetadata = () => { if (startSec > 0) v.currentTime = startSec; };
      if (session.autoplay !== false) v.play().catch(() => {});
    }

    return () => {
      v.removeEventListener('error', onNativeErr);
      if (hlsRef.current) { try { hlsRef.current.destroy(); } catch {} hlsRef.current = null; }
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
      } catch {}
    };
  }, [session?.key, quality]); // eslint-disable-line react-hooks/exhaustive-deps

  // YouTube progress polling for unified HUD
  useEffect(() => {
    if (!session || session.kind !== 'yt') return undefined;
    const t = setInterval(() => {
      const p = ytPlayerRef.current;
      if (!ytReadyRef.current || !p) return;
      try {
        const ct = p.getCurrentTime?.() || 0;
        const dt = p.getDuration?.() || 0;
        setCurTime(ct);
        if (dt > 0) setDurTime(dt);
      } catch {}
    }, 400);
    return () => clearInterval(t);
  }, [session?.key, session?.kind]);

  // Handle remote sync updates without reloading
  useEffect(() => {
    if (!session?.remoteSync) return;
    const rs = session.remoteSync;
    setEnded(false);
    syncLockRef.current = true;
    if (session.kind === 'yt') {
      const p = ytPlayerRef.current;
      if (ytReadyRef.current && p?.seekTo) {
        if (typeof rs.time === 'number' && Math.abs((p.getCurrentTime?.() || 0) - rs.time) > 1.5) p.seekTo(rs.time, true);
        if (rs.paused) p.pauseVideo(); else p.playVideo();
        setPlaying(!rs.paused);
      } else {
        pendingSyncRef.current = rs;
      }
    } else if (videoRef.current) {
      const v = videoRef.current;
      if (typeof rs.time === 'number' && Math.abs((v.currentTime || 0) - rs.time) > 1.5) v.currentTime = rs.time;
      if (rs.paused) v.pause(); else v.play().catch(() => {});
      setPlaying(!rs.paused);
    }
    const t = setTimeout(() => { syncLockRef.current = false; }, 400);
    return () => clearTimeout(t);
  }, [session?.remoteSync]); // eslint-disable-line react-hooks/exhaustive-deps

  // ChalChitra resume progress heartbeat
  useEffect(() => {
    if (!session?.itemId || !roomId) return undefined;
    const t = setInterval(() => {
      const v = videoRef.current;
      if (!v || v.paused) return;
      const cur = Math.floor(v.currentTime || 0);
      if (cur > 5 && cur % 10 === 0) api.saveChalChitraProgress(roomId, session.itemId, cur).catch(() => {});
    }, 1000);
    return () => clearInterval(t);
  }, [roomId, session?.itemId]);

  // End-of-video Up Next 5-second countdown
  useEffect(() => {
    if (!ended || liveQueue.length === 0) {
      setUpNextSec(null);
      return undefined;
    }
    setUpNextSec(5);
    const id = setInterval(() => {
      setUpNextSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          clearInterval(id);
          const isLeader = !watchersList.length || watchersList[0]?.id === sv.me?.id;
          if (isLeader && roomId) {
            sv.emitSocket('n1d:watch:queue', { roomId, action: 'next' });
          }
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [ended, liveQueue.length, roomId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scene-Aware Ambilight (Video canvas sampling + CORS-free YouTube thumbnail sampling)
  useEffect(() => {
    if (!isTheatre || !ambilight || !session) return undefined;
    if (!canvasRef.current) {
      const c = document.createElement('canvas');
      c.width = 16; c.height = 9;
      canvasRef.current = c;
    }
    const ctx = canvasRef.current.getContext('2d', { willReadFrequently: true });

    if (session.kind === 'yt') {
      let dead = false;
      ytPalettesRef.current = [];
      const frames = ['hqdefault', '1', '2', '3'];
      const applyPalette = (pal) => {
        if (!pal || !ambiRef.current) return;
        ambiRef.current.style.background = `radial-gradient(circle at 8% 50%, ${pal.left}, transparent 56%), radial-gradient(circle at 92% 50%, ${pal.right}, transparent 56%), radial-gradient(circle at 50% 10%, ${pal.top}, transparent 56%), radial-gradient(circle at 50% 90%, ${pal.bot}, transparent 56%)`;
        if (stageRef.current) {
          stageRef.current.style.boxShadow = `0 -16px 64px ${pal.top}, 0 16px 64px ${pal.bot}, -18px 0 64px ${pal.left}, 18px 0 64px ${pal.right}`;
        }
      };

      frames.forEach((f, idx) => {
        const img = new Image();
        img.onload = () => {
          if (dead || !ctx) return;
          try {
            ctx.drawImage(img, 0, 0, 16, 9);
            const d = ctx.getImageData(0, 0, 16, 9).data;
            ytPalettesRef.current[idx] = {
              top: avgEdgeColor(d, 16, 2, 13, 2, 3),
              bot: avgEdgeColor(d, 16, 2, 13, 5, 6),
              left: avgEdgeColor(d, 16, 1, 3, 2, 6),
              right: avgEdgeColor(d, 16, 12, 14, 2, 6)
            };
            if (idx === 0) applyPalette(ytPalettesRef.current[0]);
          } catch {}
        };
        img.src = `/api/n1d/watch/yt-thumb/${encodeURIComponent(session.source)}?frame=${f}`;
      });

      const timer = setInterval(() => {
        const pals = ytPalettesRef.current.filter(Boolean);
        if (!pals.length || !ytReadyRef.current || !ytPlayerRef.current) return;
        try {
          const ct = ytPlayerRef.current.getCurrentTime?.() || 0;
          const dt = ytPlayerRef.current.getDuration?.() || 1;
          const ratio = Math.max(0, Math.min(0.999, ct / Math.max(dt, 1)));
          const sceneIdx = Math.min(pals.length - 1, Math.floor(ratio * pals.length));
          applyPalette(pals[sceneIdx]);
        } catch {}
      }, 1500);

      return () => { dead = true; clearInterval(timer); };
    }

    const t = setInterval(() => {
      const v = videoRef.current, bg = ambiRef.current;
      if (!v || !bg || v.paused || v.readyState < 2 || !ctx) return;
      try {
        ctx.drawImage(v, 0, 0, 16, 9);
        const d = ctx.getImageData(0, 0, 16, 9).data;
        const top = avgEdgeColor(d, 16, 2, 13, 2, 3);
        const bot = avgEdgeColor(d, 16, 2, 13, 5, 6);
        const left = avgEdgeColor(d, 16, 1, 3, 2, 6);
        const right = avgEdgeColor(d, 16, 12, 14, 2, 6);
        bg.style.background = `radial-gradient(circle at 8% 50%, ${left}, transparent 56%), radial-gradient(circle at 92% 50%, ${right}, transparent 56%), radial-gradient(circle at 50% 10%, ${top}, transparent 56%), radial-gradient(circle at 50% 90%, ${bot}, transparent 56%)`;
        if (stageRef.current) {
          stageRef.current.style.boxShadow = `0 -16px 64px ${top}, 0 16px 64px ${bot}, -18px 0 64px ${left}, 18px 0 64px ${right}`;
        }
      } catch {}
    }, 140);
    return () => clearInterval(t);
  }, [ambilight, isTheatre, session]);

  if (!session) return null;

  const totalDur = Math.max(durTime || 0, session.durationSec || 0, 1);

  function togglePlay() {
    setEnded(false);
    if (session.kind === 'yt') {
      const p = ytPlayerRef.current;
      if (!ytReadyRef.current || !p) return;
      if (playing) { p.pauseVideo(); setPlaying(false); emitWatch({ paused: true }); }
      else { p.playVideo(); setPlaying(true); emitWatch({ paused: false }); }
      revealHud();
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    revealHud();
  }

  function skip(delta) {
    setEnded(false);
    if (session.kind === 'yt') {
      const p = ytPlayerRef.current;
      if (!ytReadyRef.current || !p) return;
      const nextT = Math.max(0, Math.min(totalDur, (p.getCurrentTime?.() || curTime) + delta));
      p.seekTo(nextT, true);
      setCurTime(nextT);
      emitWatch({ time: nextT, paused: !playing });
      revealHud();
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(totalDur, (v.currentTime || 0) + delta));
    emitWatch({ time: v.currentTime, paused: v.paused });
    revealHud();
  }

  function cycleSpeed() {
    const speeds = [1, 1.25, 1.5, 2, 0.75];
    const next = speeds[(speeds.indexOf(speed) + 1) % speeds.length];
    setSpeed(next);
    if (session.kind === 'yt') {
      if (ytReadyRef.current && ytPlayerRef.current?.setPlaybackRate) ytPlayerRef.current.setPlaybackRate(next);
    } else if (videoRef.current) {
      videoRef.current.playbackRate = next;
    }
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    if (session.kind === 'yt') {
      if (ytReadyRef.current && ytPlayerRef.current) {
        if (next) ytPlayerRef.current.mute?.();
        else ytPlayerRef.current.unMute?.();
      }
    } else if (videoRef.current) {
      videoRef.current.muted = next;
    }
  }

  function handleReplay() {
    setEnded(false);
    if (session.kind === 'yt') {
      const p = ytPlayerRef.current;
      if (ytReadyRef.current && p) {
        p.seekTo(0, true);
        p.playVideo();
        setPlaying(true);
        emitWatch({ time: 0, paused: false });
      }
    } else if (videoRef.current) {
      videoRef.current.currentTime = 0;
      videoRef.current.play().catch(() => {});
      emitWatch({ time: 0, paused: false });
    }
  }

  async function toggleNativePip() {
    const v = videoRef.current;
    if (!v || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch {}
  }

  async function toggleFullscreen() {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await el.requestFullscreen();
    } catch {}
  }

  return (
    <div className={isTheatre ? 'v3-watch-theatre-backdrop' : 'v3-watch-pip-anchor'} onClick={isTheatre ? () => onSetMode('pip') : undefined}>
      {isTheatre && ambilight && (
        <div
          ref={ambiRef}
          className={`v3-watch-ambilight ${session.kind === 'yt' ? 'yt-aurora' : ''}`}
          aria-hidden="true"
        />
      )}

      <motion.div
        ref={stageRef}
        className={`${isTheatre ? 'v3-watch-theatre-frame' : 'v3-watch-pip-frame'} ${session.kind === 'yt' ? 'is-yt' : 'is-video'}`}
        style={isTheatre && session.kind !== 'yt' ? { '--vid-ar': String(videoAr) } : undefined}
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        onClick={(e) => { e.stopPropagation(); revealHud(); }}
        onMouseMove={revealHud}
      >
        {/* Top Glass HUD */}
        <div className={`v3-watch-top-hud ${(!isTheatre || hudVisible || !playing) ? 'show' : ''}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
            <span className="v3-watch-title">🎬 {session.title || 'Watch Together'}</span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                padding: '2px 7px',
                borderRadius: 999,
                background: 'rgba(15,23,42,0.72)',
                border: '1px solid rgba(255,255,255,0.2)',
                color: '#f8fafc',
                fontSize: '0.68rem',
                fontWeight: 700,
                flexShrink: 0
              }}
              title={watchersList.map((w) => w.name).join(', ') || 'Watching'}
            >
              <Eye size={11} /> {watcherCount}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            {isTheatre && (
              <button type="button" className={`v3-watch-hud-btn ${queueOpen ? 'active' : ''}`} onClick={() => setQueueOpen((q) => !q)} title="Shared Queue" style={{ width: 'auto', padding: '0 7px', gap: 3, fontSize: '0.68rem', fontWeight: 700 }}>
                <ListVideo size={13} />{liveQueue.length > 0 ? liveQueue.length : ''}
              </button>
            )}
            {isTheatre && (
              <button type="button" className={`v3-watch-hud-btn ${ambilight ? 'active' : ''}`} onClick={() => setAmbilight((a) => !a)} title="Ambilight Glow">
                <Sparkles size={13} />
              </button>
            )}
            {session.kind === 'video' && (
              <button type="button" className="v3-watch-hud-btn" onClick={toggleNativePip} title="System PiP">
                <PictureInPicture2 size={13} />
              </button>
            )}
            <button type="button" className="v3-watch-hud-btn" onClick={() => onSetMode(isTheatre ? 'pip' : 'theatre')} title={isTheatre ? 'Dock Top-Right' : 'Theatre Mode'}>
              {isTheatre ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
            {isTheatre && (
              <button type="button" className="v3-watch-hud-btn" onClick={toggleFullscreen} title="Fullscreen">
                <Film size={13} />
              </button>
            )}
            <button type="button" className="v3-watch-hud-btn" onClick={onClose} title="Exit Party">
              <X size={13} />
            </button>
          </div>
        </div>

        {/* Transient In-Screen Join / Exit Whispers */}
        {whispers.length > 0 && (
          <div className="v3-watch-whisper-stack">
            {whispers.map((w) => (
              <div key={w.id} className="v3-watch-whisper">{w.text}</div>
            ))}
          </div>
        )}

        {buffering && session.kind === 'video' && (
          <div className="v3-watch-buffering">
            <span>⏳ {streamNote || 'Buffering stream...'}</span>
          </div>
        )}

        {/* Shared Queue Overlay Drawer */}
        {isTheatre && queueOpen && (
          <div className="v3-watch-queue-drawer" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: '0.74rem', fontWeight: 750, color: 'var(--accent-solid)' }}>SHARED QUEUE ({liveQueue.length})</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="v3-chip" style={{ padding: '2px 8px', fontSize: '0.68rem' }} onClick={() => { setQueueOpen(false); onOpenPicker?.(); }}>+ Add</button>
                <button type="button" className="v3-watch-hud-btn" style={{ width: 22, height: 22 }} onClick={() => setQueueOpen(false)}><X size={11} /></button>
              </div>
            </div>
            {liveQueue.length === 0 ? (
              <div style={{ fontSize: '0.76rem', color: '#94a3b8', padding: '10px 0', textAlign: 'center' }}>Queue is empty. Tap + Add to queue next video.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 170, overflowY: 'auto' }}>
                {liveQueue.map((q, idx) => (
                  <div key={q.qId || idx} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px', borderRadius: 9, background: 'rgba(255,255,255,0.08)', color: '#f8fafc' }}>
                    <span style={{ fontSize: '0.72rem', opacity: 0.7 }}>{idx + 1}.</span>
                    <span style={{ flex: 1, fontSize: '0.75rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{q.title}</span>
                    {idx === 0 && (
                      <button type="button" className="v3-watch-hud-btn" style={{ width: 22, height: 22 }} onClick={() => { setQueueOpen(false); sv.emitSocket('n1d:watch:queue', { roomId, action: 'next' }); }} title="Play Now">
                        <Play size={11} />
                      </button>
                    )}
                    <button type="button" className="v3-watch-hud-btn" style={{ width: 22, height: 22 }} onClick={() => sv.emitSocket('n1d:watch:queue', { roomId, action: 'remove', index: idx })} title="Remove">
                      <Trash2 size={11} color="#fca5a5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* End-of-Video: 5s Up Next Countdown OR Replay / Pick Next / Exit Party */}
        {ended && (
          <div className="v3-watch-end-overlay" onClick={(e) => e.stopPropagation()}>
            {upNextSec !== null && liveQueue.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, textAlign: 'center' }}>
                <div style={{ fontSize: '0.74rem', fontWeight: 750, color: 'var(--accent-solid)', letterSpacing: '0.06em' }}>
                  UP NEXT IN {upNextSec}S
                </div>
                <div style={{ fontSize: '0.94rem', fontWeight: 700, color: '#f8fafc', maxWidth: 260 }}>
                  {liveQueue[0]?.title}
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                  <GlassButton variant="primary" style={{ padding: '7px 14px', fontSize: '0.78rem' }} onClick={() => { setUpNextSec(null); sv.emitSocket('n1d:watch:queue', { roomId, action: 'next' }); }}>
                    <Play size={13} /> Play Now
                  </GlassButton>
                  <GlassButton style={{ padding: '7px 12px', fontSize: '0.78rem' }} onClick={() => setUpNextSec(null)}>
                    Cancel
                  </GlassButton>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                <div style={{ fontSize: '0.86rem', fontWeight: 700, color: '#f8fafc' }}>Playback Finished</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <GlassButton variant="primary" style={{ padding: '7px 12px', fontSize: '0.76rem' }} onClick={handleReplay}>
                    <RotateCcw size={13} /> Replay
                  </GlassButton>
                  <GlassButton style={{ padding: '7px 12px', fontSize: '0.76rem' }} onClick={() => { setEnded(false); onOpenPicker?.(); }}>
                    <ListPlus size={13} /> Pick Next
                  </GlassButton>
                  <GlassButton variant="danger" style={{ padding: '7px 12px', fontSize: '0.76rem' }} onClick={onClose}>
                    <X size={13} /> Exit Party
                  </GlassButton>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Media Surface */}
        {session.kind === 'yt' ? (
          <div ref={ytBoxRef} className={`v3-watch-yt-wrap ${cropFill && isTheatre ? 'crop-fill' : ''}`} />
        ) : (
          <video
            ref={videoRef}
            playsInline
            className={`v3-watch-video ${cropFill && isTheatre ? 'crop-fill' : ''}`}
            onClick={togglePlay}
            onLoadedMetadata={(e) => {
              const vw = e.currentTarget.videoWidth, vh = e.currentTarget.videoHeight;
              if (vw > 0 && vh > 0) setVideoAr(vw / vh);
              setBuffering(false);
            }}
            onCanPlay={() => setBuffering(false)}
            onWaiting={() => setBuffering(true)}
            onPlaying={() => { setBuffering(false); setStreamNote(''); setEnded(false); }}
            onPlay={() => { setPlaying(true); setEnded(false); emitWatch({ paused: false }); }}
            onPause={() => { setPlaying(false); emitWatch({ paused: true }); }}
            onEnded={() => { setPlaying(false); setEnded(true); }}
            onSeeked={() => emitWatch()}
            onTimeUpdate={(e) => setCurTime(e.currentTarget.currentTime || 0)}
            onDurationChange={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setDurTime((prev) => Math.max(prev, d, session.durationSec || 0));
            }}
          />
        )}

        {/* Unified Bottom Custom Glass Player HUD (Both Video/ChalChitra & YouTube) */}
        <div className={`v3-watch-bottom-hud ${(!isTheatre || hudVisible || !playing) ? 'show' : ''}`} onClick={(e) => e.stopPropagation()}>
          <input
            type="range"
            className="v3-watch-seek"
            min={0}
            max={totalDur}
            value={Math.min(curTime, totalDur)}
            onChange={(e) => {
              const t = Number(e.target.value);
              setCurTime(t);
              setEnded(false);
              if (session.kind === 'yt') {
                if (ytReadyRef.current && ytPlayerRef.current?.seekTo) {
                  ytPlayerRef.current.seekTo(t, true);
                  emitWatch({ time: t, paused: !playing });
                }
              } else if (videoRef.current) {
                videoRef.current.currentTime = t;
              }
            }}
          />
          <div className="v3-watch-ctrl-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <motion.button whileTap={getSkinMotion().springTap} type="button" className="v3-watch-hud-btn" onClick={togglePlay}>
                {playing ? <Pause size={14} /> : <Play size={14} />}
              </motion.button>
              {isTheatre && (
                <>
                  <button type="button" className="v3-watch-hud-btn" onClick={() => skip(-10)} title="-10s"><RotateCcw size={13} /></button>
                  <button type="button" className="v3-watch-hud-btn" onClick={() => skip(10)} title="+10s"><RotateCw size={13} /></button>
                </>
              )}
              <button type="button" className="v3-watch-hud-btn" onClick={toggleMute} title={muted ? 'Unmute' : 'Mute'}>
                {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
              </button>
              <span style={{ fontSize: '0.72rem', fontVariantNumeric: 'tabular-nums', color: '#e2e8f0' }}>
                {fmtHms(curTime)} / {fmtHms(totalDur)}
              </span>
            </div>
            {isTheatre && (
              <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                {streamNote && <span style={{ fontSize: '0.68rem', color: '#f59e0b' }}>{streamNote}</span>}
                {session.itemId && session.kind !== 'yt' && (
                  <button
                    type="button"
                    className={`v3-watch-hud-btn ${quality === 'native' ? 'active' : ''}`}
                    style={{ width: 'auto', padding: '0 7px', fontSize: '0.68rem', fontWeight: 700, color: quality === 'native' ? '#10b981' : undefined }}
                    onClick={() => setQuality((q) => (q === 'native' ? '720' : q === '720' ? '480' : 'native'))}
                    title="Switch Native (Direct Play) / 720p / 480p"
                  >
                    {quality === 'native' ? '⚡ Native' : `${quality}p`}
                  </button>
                )}
                <button type="button" className={`v3-watch-hud-btn ${cropFill ? 'active' : ''}`} style={{ width: 'auto', padding: '0 7px', fontSize: '0.68rem', fontWeight: 700 }} onClick={() => setCropFill((c) => !c)} title="Zoom / Fit or Fill">
                  {cropFill ? 'Fill' : 'Fit'}
                </button>
                <button type="button" className="v3-watch-hud-btn" style={{ width: 'auto', padding: '0 8px', fontSize: '0.72rem', fontWeight: 700 }} onClick={cycleSpeed} title="Playback Speed">
                  {speed}x
                </button>
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
