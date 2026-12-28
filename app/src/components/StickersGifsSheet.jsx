import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Mic, Search, Smile, Square, Sticker, Upload, Volume2, X } from 'lucide-react';
import { api } from '../lib/api';
import { AnimatePresence, motion } from 'framer-motion';
import { GlassButton, SegmentedDock, useHorizontalSwipe } from './ui/GlassControls';
import { useSkinMotion } from '../styles/motion';
import { EmojiPickerGrid } from './EmojiPickerGrid';

let cachedStickersRam = null;

export function invalidateStickersRamCache() {
  cachedStickersRam = null;
}

export const StickersGifsSheet = React.memo(function StickersGifsSheet({
  open,
  onClose,
  roomId,
  replyTo,
  ttlSeconds,
  onSent,
  onPickEmoji,
  onBackspace,
  onError,
  defaultTab = 'emoji'
}) {
  const { tab: tabMotion } = useSkinMotion();
  const [tab, setTab] = useState(defaultTab || 'emoji'); // emoji | stickers | gifs
  const traySwipe = useHorizontalSwipe({ items: ['emoji', 'stickers', 'gifs'], active: tab, onChange: setTab });
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setTab(defaultTab || 'emoji');
    }
    wasOpenRef.current = open;
  }, [open, defaultTab]);

  const [activePack, setActivePack] = useState('');
  const [stickers, setStickers] = useState({ packs: [], saved: [], recent: [] });
  const [stickerSounds, setStickerSounds] = useState({});
  const [brokenKeys, setBrokenKeys] = useState(() => new Set());
  const [gifQ, setGifQ] = useState('');
  const [gifData, setGifData] = useState({ configured: false, results: [], localGifs: [] });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const uploadRef = useRef(null);

  // 2-Second Voice Sticker Recorder State
  const [soundMode, setSoundMode] = useState(false);
  const [recTarget, setRecTarget] = useState(null);
  const [recCountdown, setRecCountdown] = useState(0);
  const recTimerRef = useRef(null);
  const mrRef = useRef(null);
  const streamRef = useRef(null);

  async function loadStickers(force = false) {
    if (!force && cachedStickersRam) {
      setStickers(cachedStickersRam);
    } else {
      setLoading(true);
      try {
        const d = await api.getStickers();
        const next = {
          packs: Array.isArray(d.packs) ? d.packs : [],
          saved: Array.isArray(d.saved) ? d.saved : [],
          recent: Array.isArray(d.recent) ? d.recent : []
        };
        cachedStickersRam = next;
        setStickers(next);
      } catch {} finally { setLoading(false); }
    }
    api.getStickerSounds().then((d) => { if (d?.sounds) setStickerSounds(d.sounds); }).catch(() => {});
  }

  useEffect(() => {
    if (!open) {
      stopVoiceStickerRec(true);
      return;
    }
    if (tab === 'stickers') loadStickers(false);
    else if (tab === 'gifs') fetchGifs(gifQ);
  }, [open, tab]);

  const packTabs = useMemo(() => {
    const list = [];
    for (const pk of stickers.packs) {
      const items = pk.stickers || pk.items || [];
      if (items.length) list.push({ key: `pack:${pk.name}`, label: pk.name, kind: 'pack', items });
    }
    if (stickers.saved.length) list.push({ key: 'saved', label: 'Saved', kind: 'saved', items: stickers.saved });
    if (stickers.recent.length) list.push({ key: 'recent', label: 'Recent', kind: 'recent', items: stickers.recent });
    return list;
  }, [stickers]);

  useEffect(() => {
    if (packTabs.length && !packTabs.some((t) => t.key === activePack)) {
      setActivePack(packTabs[0].key);
    }
  }, [packTabs, activePack]);

  async function fetchGifs(q) {
    setLoading(true);
    try {
      const d = await api.searchGifs(q);
      setGifData({ configured: !!d.configured, results: d.results || [], localGifs: d.localGifs || [] });
    } catch {} finally { setLoading(false); }
  }

  function stopVoiceStickerRec(discard = false) {
    if (recTimerRef.current) { clearInterval(recTimerRef.current); recTimerRef.current = null; }
    if (mrRef.current && mrRef.current.state !== 'inactive') {
      mrRef.current._discard = discard;
      try { mrRef.current.stop(); } catch {}
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (discard) {
      setRecTarget(null);
      setRecCountdown(0);
    }
  }

  async function start2SecVoiceSticker(stickerKey, stickerUrl) {
    if (!stickerKey || recTarget) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const cands = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const chosen = MediaRecorder.isTypeSupported ? (cands.find((m) => MediaRecorder.isTypeSupported(m)) || '') : '';
      const mr = chosen ? new MediaRecorder(stream, { mimeType: chosen }) : new MediaRecorder(stream);
      mrRef.current = mr;
      mr._discard = false;
      const chunks = [];
      mr.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const shouldSend = !mr._discard && chunks.length > 0;
        setRecTarget(null);
        setRecCountdown(0);
        if (!shouldSend) return;
        const mime = mr.mimeType || chosen || 'audio/webm';
        const ext = mime.includes('mp4') ? 'm4a' : 'webm';
        const blob = new Blob(chunks, { type: mime });
        const fd = new FormData();
        fd.append('file', blob, `stksnd_${Date.now()}.${ext}`);
        fd.append('stickerKey', stickerKey);
        try {
          const r = await api.attachStickerSound(fd);
          if (r?.url) setStickerSounds((prev) => ({ ...prev, [stickerKey]: r.url }));
          setSoundMode(false);
          onError?.('🔊 2s sound bite attached to sticker!');
        } catch (err) {
          onError?.(err?.message || 'Sound upload failed');
        }
      };

      setRecTarget({ key: stickerKey, url: stickerUrl });
      const endAt = Date.now() + 2000;
      setRecCountdown(2.0);
      mr.start();
      recTimerRef.current = setInterval(() => {
        const rem = Math.max(0, (endAt - Date.now()) / 1000);
        setRecCountdown(Math.round(rem * 10) / 10);
        if (rem <= 0) {
          clearInterval(recTimerRef.current);
          recTimerRef.current = null;
          if (mr.state !== 'inactive') { try { mr.stop(); } catch {} }
        }
      }, 100);
    } catch (err) {
      onError?.(err?.message || 'Microphone permission denied');
      stopVoiceStickerRec(true);
    }
  }

  async function sendSticker(item, kind) {
    const key = (item.filename || String(item.msgId || '')).trim();
    if (soundMode) {
      start2SecVoiceSticker(key, item.url);
      return;
    }
    if (busy || !roomId) return;
    setBusy(true);
    try {
      const payload = kind === 'recent'
        ? { roomId, source: 'media', msgId: item.msgId, replyTo: replyTo?.id || null, ttlSeconds: Number(ttlSeconds || 0) }
        : { roomId, source: 'vault', pack: item.pack || '', filename: item.filename, replyTo: replyTo?.id || null, ttlSeconds: Number(ttlSeconds || 0) };
      await api.sendSticker(payload);
      onSent?.();
      onClose();
    } catch (e) {
      onError?.(e.message || 'Sticker send failed');
    } finally {
      setBusy(false);
    }
  }

  async function deleteSaved(e, filename) {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      await api.deleteSticker(filename);
      cachedStickersRam = null;
      await loadStickers(true);
    } catch (err) {
      onError?.(err.message || 'Delete failed');
    } finally {
      setBusy(false);
    }
  }

  async function sendGif(g) {
    if (busy || !roomId) return;
    setBusy(true);
    try {
      await api.sendGif({
        roomId,
        url: g.fullUrl || undefined,
        title: g.title || 'GIF',
        source: g.source,
        msgId: g.msgId || undefined,
        replyTo: replyTo?.id || null,
        ttlSeconds: Number(ttlSeconds || 0)
      });
      onSent?.();
      onClose();
    } catch (e) {
      onError?.(e.message || 'GIF send failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleStickerUpload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    setBusy(true);
    try {
      await api.uploadSticker(fd);
      cachedStickersRam = null;
      await loadStickers(true);
      setActivePack('saved');
    } catch (err) {
      onError?.(err.message || 'Upload failed');
    } finally {
      setBusy(false);
    }
  }

  const currentPack = packTabs.find((t) => t.key === activePack) || packTabs[0] || null;
  const visibleStickers = useMemo(() => {
    if (!currentPack) return [];
    return currentPack.items
      .map((s) => ({ ...s, _key: `${currentPack.key}:${s.msgId || s.filename}` }))
      .filter((s) => s.url && !brokenKeys.has(s._key));
  }, [currentPack, brokenKeys]);

  if (!open) return null;

  const allGifs = [...gifData.results, ...gifData.localGifs];

  return (
    <div className="v3-kbd-tray v3-no-select" role="region" aria-label="Emoji, Stickers & GIFs Keyboard">
      <div className="v3-kbd-tray-bar">
        <div style={{ flex: 1 }}>
          <SegmentedDock
            compact
            value={tab}
            onChange={setTab}
            options={[
              { value: 'emoji', label: 'Emoji', icon: <Smile size={14} /> },
              { value: 'stickers', label: 'Stickers', icon: <Sticker size={14} /> },
              { value: 'gifs', label: 'GIFs' }
            ]}
          />
        </div>
      </div>

      <div className="v3-kbd-tray-body" {...traySwipe}>
        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} {...tabMotion}>
        {tab === 'emoji' && <EmojiPickerGrid onSelect={(em) => onPickEmoji?.(em)} onBackspace={onBackspace} />}

        {tab === 'stickers' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {packTabs.length > 0 && (
              <SegmentedDock
                scrollable
                compact
                variant="underline"
                layoutId="sticker-packs-pill"
                value={currentPack?.key || activePack}
                onChange={setActivePack}
                options={packTabs.map((tb) => ({ value: tb.key, label: `${tb.label} (${tb.items.length})` }))}
              />
            )}

            <div style={{ display: 'flex', gap: 6 }}>
              <input ref={uploadRef} type="file" accept="image/webp,image/png,image/jpeg" hidden onChange={handleStickerUpload} />
              <GlassButton onClick={() => uploadRef.current?.click()} disabled={busy} style={{ flex: 1, padding: '6px 10px', fontSize: '0.78rem' }}>
                <Upload size={13} /> + Upload
              </GlassButton>
              <GlassButton
                variant={soundMode ? 'primary' : 'default'}
                onClick={() => { setSoundMode((v) => !v); if (recTarget) stopVoiceStickerRec(true); }}
                style={{ flex: 1, padding: '6px 10px', fontSize: '0.78rem' }}
              >
                <Mic size={13} /> {soundMode ? 'Tap Sticker to Record' : '2s Sound Bite'}
              </GlassButton>
            </div>

            {recTarget && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 12px',
                  borderRadius: 14,
                  background: 'rgba(239, 68, 68, 0.16)',
                  border: '1px solid var(--danger)'
                }}
              >
                <img src={recTarget.url} alt="" style={{ width: 32, height: 32, objectFit: 'contain' }} />
                <div style={{ flex: 1, fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  ● Recording 2s sound bite… {recCountdown.toFixed(1)}s
                </div>
                <GlassButton type="button" onClick={() => stopVoiceStickerRec(false)} style={{ padding: '4px 10px', fontSize: '0.74rem' }}>
                  <Square size={12} /> Stop
                </GlassButton>
              </div>
            )}

            {loading && <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-secondary)' }}>Loading stickers...</div>}
            {!loading && visibleStickers.length === 0 && (
              <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-secondary)', fontSize: '0.86rem' }}>
                No stickers yet. Drop packs into vault/stickers/ or upload above.
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
              {visibleStickers.map((s) => {
                const sKey = (s.filename || String(s.msgId || '')).trim();
                const sndUrl = stickerSounds[sKey] || '';
                return (
                  <div key={s._key} style={{ position: 'relative' }}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => sendSticker(s, currentPack.kind)}
                      style={{
                        width: '100%',
                        border: soundMode ? '1.5px dashed var(--accent-solid)' : '1px solid var(--border-glass)',
                        borderRadius: 14,
                        padding: 6,
                        background: 'var(--bg-glass-subtle)',
                        cursor: 'pointer',
                        aspectRatio: '1 / 1',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <img
                        src={s.url}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        onError={() => setBrokenKeys((prev) => new Set(prev).add(s._key))}
                        style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                      />
                    </button>
                    {sndUrl && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); try { new Audio(sndUrl).play().catch(() => {}); } catch {} }}
                        title="Play sticker sound bite"
                        style={{
                          position: 'absolute',
                          bottom: 3,
                          left: 3,
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          border: 'none',
                          background: 'var(--accent-solid)',
                          color: '#0b0f17',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer'
                        }}
                      >
                        <Volume2 size={11} />
                      </button>
                    )}
                    {currentPack.kind === 'saved' && !soundMode && (
                      <button
                        type="button"
                        onClick={(e) => deleteSaved(e, s.filename)}
                        aria-label="Delete saved sticker"
                        style={{
                          position: 'absolute',
                          top: 3,
                          right: 3,
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          border: 'none',
                          background: 'rgba(15,23,42,0.82)',
                          color: '#fff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer'
                        }}
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'gifs' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <form onSubmit={(e) => { e.preventDefault(); fetchGifs(gifQ); }} style={{ display: 'flex', gap: 8 }}>
              <input className="v3-input" value={gifQ} onChange={(e) => setGifQ(e.target.value)} placeholder="Search privacy-proxied GIFs..." />
              <GlassButton type="submit" variant="primary"><Search size={15} /></GlassButton>
            </form>

            {loading && <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-secondary)' }}>Searching...</div>}
            {!loading && allGifs.length === 0 && (
              <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-secondary)', fontSize: '0.86rem' }}>
                {gifData.configured ? 'No GIFs found.' : 'Local GIF vault is empty.'}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              {allGifs.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  disabled={busy}
                  onClick={() => sendGif(g)}
                  style={{
                    border: '1px solid var(--border-glass)',
                    borderRadius: 12,
                    padding: 0,
                    overflow: 'hidden',
                    background: 'var(--bg-glass-subtle)',
                    cursor: 'pointer',
                    aspectRatio: '4 / 3'
                  }}
                >
                  <img src={g.previewUrl} alt={g.title || 'GIF'} loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                </button>
              ))}
            </div>
          </div>
        )}
        </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
});
