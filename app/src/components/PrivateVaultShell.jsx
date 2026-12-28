import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  KeyRound,
  Lock,
  Plus,
  Shield,
  Users
} from 'lucide-react';
import { api } from '../lib/api';
import { initialsOf } from '../lib/initials';
import { Avatar, GlassButton, GlassSheet, OdometerNumber } from './ui/GlassControls';
import { popHistoryIfState, useBackLayer } from '../lib/backStack';
import { CircleHubView } from './CircleHubView';

function shortTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function isStrongKeyword(kw) {
  return kw.length >= 8 && kw.length <= 128 && /[a-zA-Z]/.test(kw) && /[0-9]/.test(kw) && /[^a-zA-Z0-9\s]/.test(kw);
}

export function PrivateVaultShell({ sv, activeLoungeRoomId, onSelectRoom, onJoinVoiceLounge }) {
  const [newOpen, setNewOpen] = useState(false);
  const [newMode, setNewMode] = useState('dm'); // 'dm' | 'circle'
  const [circleName, setCircleName] = useState('');
  const [circleIcon, setCircleIcon] = useState('🛡️');
  const [selectedIds, setSelectedIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [blankName, setBlankName] = useState('');

  const [moveOpen, setMoveOpen] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const [kw1, setKw1] = useState('');
  const [kw2, setKw2] = useState('');
  const [kwMsg, setKwMsg] = useState('');
  useBackLayer(newOpen, () => setNewOpen(false), 'pv-new');
  useBackLayer(moveOpen, () => setMoveOpen(false), 'pv-move');
  useBackLayer(keyOpen, () => setKeyOpen(false), 'pv-key');

  const standalonePrivateRooms = useMemo(
    () => (sv.privateRooms || []).filter((r) => !r.space_id),
    [sv.privateRooms]
  );

  const enrichedPrivateSpaces = useMemo(() => {
    const bySpace = new Map();
    for (const r of (sv.privateRooms || [])) {
      if (!r.space_id) continue;
      if (!bySpace.has(r.space_id)) bySpace.set(r.space_id, []);
      bySpace.get(r.space_id).push(r);
    }
    return (sv.privateSpaces || []).map((sp) => {
      const chs = bySpace.get(sp.id) || [];
      let unreadTotal = 0;
      let latestSortTs = Number(sp.created_at || 0);
      let latestMsg = sp.lastMsg || null;
      let voiceCount = 0;
      for (const ch of chs) {
        unreadTotal += Number(ch.unread_count || 0);
        if (ch.channel_type === 'voice') voiceCount += (sv.voiceByRoom?.[ch.id] || []).length;
        if (ch.lastMsg && Number(ch.sortTs || 0) >= latestSortTs) {
          latestSortTs = Number(ch.sortTs || 0);
          latestMsg = { ...ch.lastMsg, text: `#${ch.name}: ${ch.lastMsg.text}` };
        }
      }
      return { ...sp, channelCount: chs.length, unread_count: unreadTotal, sortTs: latestSortTs, lastMsg: latestMsg, voiceCount };
    });
  }, [sv.privateSpaces, sv.privateRooms, sv.voiceByRoom]);

  const activePrivateSpace = useMemo(
    () => (sv.activeSpaceId ? enrichedPrivateSpaces.find((s) => s.id === sv.activeSpaceId) || null : null),
    [sv.activeSpaceId, enrichedPrivateSpaces]
  );

  const feedItems = useMemo(() => {
    const out = [];
    for (const r of standalonePrivateRooms) {
      out.push({ kind: 'room', sortTs: Number(r.sortTs || 0), room: r });
    }
    for (const sp of enrichedPrivateSpaces) {
      out.push({ kind: 'space', sortTs: Number(sp.sortTs || 0), space: sp });
    }
    out.sort((a, b) => b.sortTs - a.sortTs);
    return out;
  }, [standalonePrivateRooms, enrichedPrivateSpaces]);

  const movableMainRooms = useMemo(
    () => (sv.rooms || []).filter((r) => !r.isSaved && !r.space_id),
    [sv.rooms]
  );
  const movableMainSpaces = useMemo(() => sv.spaces || [], [sv.spaces]);
  const otherUsers = useMemo(
    () => (sv.users || []).filter((u) => !sv.me || u.id !== sv.me.id),
    [sv.users, sv.me]
  );

  if (activePrivateSpace) {
    const combinedSv = {
      ...sv,
      rooms: [...(sv.rooms || []), ...(sv.privateRooms || [])],
      spaces: [...(sv.spaces || []), ...(sv.privateSpaces || [])]
    };
    return (
      <CircleHubView
        sv={combinedSv}
        space={activePrivateSpace}
        activeLoungeRoomId={activeLoungeRoomId}
        onBack={() => { sv.setActiveSpaceId(null); popHistoryIfState((s) => !!s?.v3Space); }}
        onSelectRoom={onSelectRoom}
        onJoinVoiceLounge={onJoinVoiceLounge}
      />
    );
  }

  async function startPrivateDm(userId) {
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      const res = await api.createDm(userId, true, sv.privateToken);
      await sv.refreshBootstrap({ silent: true });
      await sv.refreshPrivateBootstrap();
      setNewOpen(false);
      if (res?.roomId) onSelectRoom?.(res.roomId);
    } catch (e) {
      setErr(e.message || 'Could not open private DM');
    } finally {
      setBusy(false);
    }
  }

  async function createPrivateCircle(e) {
    e.preventDefault();
    if (!circleName.trim() || busy) return;
    setBusy(true);
    setErr('');
    try {
      const res = await api.createSpace({
        name: circleName.trim(),
        icon: circleIcon,
        memberIds: selectedIds,
        includeAnnouncements: true,
        includeVoice: true,
        isPrivate: true
      }, sv.privateToken);
      await sv.refreshPrivateBootstrap();
      setCircleName('');
      setSelectedIds([]);
      setNewOpen(false);
      if (res?.spaceId) sv.setActiveSpaceId(res.spaceId);
      const firstText = (res?.channels || []).find((c) => c.channel_type !== 'voice');
      if (firstText && window.innerWidth >= 860) onSelectRoom?.(firstText.id);
    } catch (e) {
      setErr(e.message || 'Could not create Private Circle');
    } finally {
      setBusy(false);
    }
  }

  async function moveItem(kind, id, toPrivate) {
    if (busy) return;
    setBusy(true);
    try {
      await api.moveToVault(kind, id, toPrivate, sv.privateToken);
      if (!toPrivate && sv.activeRoomId === id) sv.selectRoom(null);
      await sv.refreshBootstrap({ silent: true });
      await sv.refreshPrivateBootstrap();
    } finally {
      setBusy(false);
    }
  }

  async function handleChangeKeyword(e) {
    e.preventDefault();
    setKwMsg('');
    if (!isStrongKeyword(kw1)) {
      setKwMsg('Must be 8+ chars with a letter, number, and symbol.');
      return;
    }
    if (kw1 !== kw2) {
      setKwMsg('Keywords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api.changeVaultKeyword(kw1, sv.privateToken);
      setKw1('');
      setKw2('');
      setKeyOpen(false);
    } catch (e2) {
      setKwMsg(e2.message || 'Update failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="v3-vault-shell">
      <div className="v3-vault-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: 1 }}>
          <div className="v3-circle-badge-lg" style={{ background: 'rgba(245, 158, 11, 0.16)', borderColor: 'var(--accent-solid)' }}>
            <Shield size={17} color="var(--accent-solid)" />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 750, fontSize: '0.94rem', color: 'var(--accent-solid)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              Private Sanctuary
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
              {feedItems.length} item{feedItems.length === 1 ? '' : 's'} · Ephemeral RAM
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <button type="button" className="v3-icon-btn" onClick={() => { setKw1(''); setKw2(''); setKwMsg(''); setKeyOpen(true); }} title="Change Keyword" aria-label="Change Keyword">
            <KeyRound size={15} />
          </button>
          <button type="button" className="v3-icon-btn" onClick={() => setMoveOpen(true)} title="Move Chats In / Out" aria-label="Move Chats">
            <ArrowLeftRight size={15} />
          </button>
          <button type="button" className="v3-icon-btn" onClick={() => { setErr(''); setNewOpen(true); }} title="New Private Chat / Circle" aria-label="New Private">
            <Plus size={16} />
          </button>
          <button type="button" className="v3-seal-btn" onClick={() => { sv.sealPrivateVault(); popHistoryIfState((s) => !!s?.v3Vault); }} title="Seal Sanctuary">
            <Lock size={13} /> Seal
          </button>
        </div>
      </div>

      <div className="v3-room-list">
        {feedItems.length === 0 && (
          <div style={{ textAlign: 'center', padding: '32px 18px', color: 'var(--text-secondary)', fontSize: '0.84rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            <span>Sanctuary is empty.</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
              <GlassButton variant="primary" onClick={() => setNewOpen(true)}>
                <Plus size={14} /> New Private
              </GlassButton>
              <GlassButton onClick={() => setMoveOpen(true)}>
                <ArrowLeftRight size={14} /> Move Existing In
              </GlassButton>
            </div>
          </div>
        )}

        {feedItems.map((item) => {
          if (item.kind === 'space') {
            const sp = item.space;
            return (
              <button key={`psp_${sp.id}`} type="button" className="v3-room-item v3-no-select" onClick={() => {
                try { window.history.pushState({ v3Scope: 'samvaad', v3Space: sp.id }, ''); } catch {}
                sv.setActiveSpaceId(sp.id);
              }}>
                <div className="v3-avatar-wrap">
                  <div className="v3-avatar" style={{ background: 'linear-gradient(135deg, rgba(245,158,11,0.28), rgba(99,102,241,0.34))', border: '1px solid var(--border-glass-strong)', fontSize: '1.2rem' }}>
                    {sp.icon || '🛡️'}
                  </div>
                </div>
                <div className="v3-room-main">
                  <div className="v3-room-top">
                    <span className="v3-room-title">{sp.name}</span>
                    <span className="v3-room-time">{shortTime(sp.sortTs)}</span>
                  </div>
                  <div className="v3-room-sub">
                    <span className="v3-room-preview">
                      {sp.lastMsg?.text || `Private Circle · ${sp.channelCount} channels`}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      {sp.voiceCount > 0 && <span className="v3-lounge-pill joined" style={{ padding: '1px 7px', fontSize: '0.67rem' }}>🔊 {sp.voiceCount}</span>}
                      {sp.unread_count > 0 && <span className="v3-unread-badge"><OdometerNumber value={sp.unread_count} /></span>}
                    </div>
                  </div>
                </div>
              </button>
            );
          }

          const r = item.room;
          const active = r.id === sv.activeRoomId;
          const peerOnline = r.type === 'dm' && r.peerId && sv.onlineUserIds.has(r.peerId);
          return (
            <button key={r.id} type="button" className={`v3-room-item v3-no-select ${active ? 'active' : ''}`} onClick={() => onSelectRoom?.(r.id)}>
              <div className="v3-avatar-wrap">
                <Avatar
                  src={r.peerAvatar}
                  name={r.title}
                  icon={r.type === 'group' ? <Users size={18} /> : null}
                  style={r.type === 'group' ? { background: 'linear-gradient(135deg, #38bdf8, #6366f1)' } : undefined}
                />
                {peerOnline && <span className="v3-online-dot" />}
              </div>
              <div className="v3-room-main">
                <div className="v3-room-top">
                  <span className="v3-room-title">{r.title || r.name}</span>
                  <span className="v3-room-time">{shortTime(r.sortTs)}</span>
                </div>
                <div className="v3-room-sub">
                  <span className="v3-room-preview">{r.lastMsg?.text || 'No messages yet'}</span>
                  {r.unread_count > 0 && <span className="v3-unread-badge"><OdometerNumber value={r.unread_count} /></span>}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* New Private DM / Circle */}
      <GlassSheet open={newOpen} onClose={() => setNewOpen(false)} title={newMode === 'circle' ? 'New Private Circle' : 'New Private DM'}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <GlassButton variant={newMode === 'dm' ? 'primary' : 'default'} onClick={() => setNewMode('dm')} style={{ flex: 1 }}>
            Private DM
          </GlassButton>
          <GlassButton variant={newMode === 'circle' ? 'primary' : 'default'} onClick={() => setNewMode('circle')} style={{ flex: 1 }}>
            🛡️ Private Circle
          </GlassButton>
        </div>
        {err && <div style={{ color: 'var(--danger)', fontSize: '0.8rem', marginBottom: 8 }}>{err}</div>}
        {newMode === 'dm' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 300, overflowY: 'auto' }}>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!blankName.trim() || busy) return;
                setBusy(true);
                setErr('');
                try {
                  const res = await api.createPlaceholderContact(blankName.trim(), true, true, sv.privateToken);
                  setBlankName('');
                  await sv.refreshBootstrap({ silent: true });
                  await sv.refreshPrivateBootstrap();
                  setNewOpen(false);
                  if (res?.roomId) onSelectRoom?.(res.roomId);
                } catch (ex) {
                  setErr(ex?.message || 'Could not create blank private DM');
                } finally {
                  setBusy(false);
                }
              }}
              style={{ display: 'flex', gap: 6 }}
            >
              <input
                type="text"
                className="v3-input"
                style={{ flex: 1, fontSize: '0.82rem' }}
                placeholder="Blank Private DM (attach ID later)..."
                value={blankName}
                onChange={(e) => setBlankName(e.target.value)}
              />
              <GlassButton type="submit" disabled={busy || !blankName.trim()}>Create</GlassButton>
            </form>
            {otherUsers.length === 0 && <div className="v3-muted-hint">Add contacts in main New Chat first.</div>}
            {otherUsers.map((u) => (
              <button key={u.id} type="button" className="v3-room-item" style={{ border: '1px solid var(--border-glass)' }} disabled={busy} onClick={() => startPrivateDm(u.id)}>
                <Avatar src={u.avatar_url} name={u.display_name} size={34} />
                <div className="v3-room-main">
                  <div className="v3-room-title">{u.display_name}</div>
                  <div className="v3-room-preview">@{u.username}</div>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <form onSubmit={createPrivateCircle} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {['🛡️', '🔒', '🌙', '💫', '🖤', '🔑'].map((ic) => (
                <button key={ic} type="button" className={`v3-chip ${circleIcon === ic ? 'active' : ''}`} style={{ fontSize: '1rem', padding: '4px 9px' }} onClick={() => setCircleIcon(ic)}>
                  {ic}
                </button>
              ))}
            </div>
            <input type="text" className="v3-input" placeholder="Private Circle name..." value={circleName} onChange={(e) => setCircleName(e.target.value)} maxLength={40} autoFocus />
            <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Invite members (auto-routed privately):</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 160, overflowY: 'auto' }}>
              {otherUsers.map((u) => {
                const picked = selectedIds.includes(u.id);
                return (
                  <button
                    key={u.id}
                    type="button"
                    className={`v3-room-item ${picked ? 'active' : ''}`}
                    style={{ border: '1px solid var(--border-glass)', padding: '7px 10px' }}
                    onClick={() => setSelectedIds((p) => (p.includes(u.id) ? p.filter((x) => x !== u.id) : [...p, u.id]))}
                  >
                    <div className="v3-room-main">
                      <div className="v3-room-title" style={{ fontSize: '0.84rem' }}>{u.display_name}</div>
                    </div>
                    <span style={{ fontSize: '0.76rem', color: picked ? 'var(--accent-solid)' : 'var(--text-muted)' }}>{picked ? 'Selected' : 'Add'}</span>
                  </button>
                );
              })}
            </div>
            <GlassButton type="submit" variant="primary" disabled={busy || !circleName.trim()}>
              {busy ? 'Creating...' : 'Create Private Circle'}
            </GlassButton>
          </form>
        )}
      </GlassSheet>

      {/* Move In / Out Sheet */}
      <GlassSheet open={moveOpen} onClose={() => setMoveOpen(false)} title="Move Rooms & Circles">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: '65dvh', overflowY: 'auto' }}>
          <div>
            <div className="v3-micro-label">INSIDE PRIVATE SANCTUARY (TAP TO MOVE TO MAIN)</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {standalonePrivateRooms.length === 0 && enrichedPrivateSpaces.length === 0 && (
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>None</div>
              )}
              {enrichedPrivateSpaces.map((sp) => (
                <div key={sp.id} className="v3-house-row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '0.85rem', fontWeight: 650 }}>{sp.icon} {sp.name}</span>
                  <GlassButton disabled={busy} style={{ padding: '4px 10px', fontSize: '0.74rem' }} onClick={() => moveItem('space', sp.id, false)}>
                    Move to Main
                  </GlassButton>
                </div>
              ))}
              {standalonePrivateRooms.map((r) => (
                <div key={r.id} className="v3-house-row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '0.85rem', fontWeight: 650 }}>{r.title || r.name}</span>
                  <GlassButton disabled={busy} style={{ padding: '4px 10px', fontSize: '0.74rem' }} onClick={() => moveItem('room', r.id, false)}>
                    Move to Main
                  </GlassButton>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="v3-micro-label">FROM MAIN CHATS (TAP TO MOVE INTO PRIVATE)</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {movableMainSpaces.length === 0 && movableMainRooms.length === 0 && (
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>No chats available to move</div>
              )}
              {movableMainSpaces.map((sp) => (
                <div key={sp.id} className="v3-house-row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '0.85rem', fontWeight: 650 }}>{sp.icon} {sp.name}</span>
                  <GlassButton variant="primary" disabled={busy} style={{ padding: '4px 10px', fontSize: '0.74rem' }} onClick={() => moveItem('space', sp.id, true)}>
                    Move In
                  </GlassButton>
                </div>
              ))}
              {movableMainRooms.map((r) => (
                <div key={r.id} className="v3-house-row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '0.85rem', fontWeight: 650 }}>{r.title || r.name}</span>
                  <GlassButton variant="primary" disabled={busy} style={{ padding: '4px 10px', fontSize: '0.74rem' }} onClick={() => moveItem('room', r.id, true)}>
                    Move In
                  </GlassButton>
                </div>
              ))}
            </div>
          </div>
        </div>
      </GlassSheet>

      {/* Change Keyword Sheet */}
      <GlassSheet open={keyOpen} onClose={() => setKeyOpen(false)} title="Change Sanctuary Keyword">
        <form onSubmit={handleChangeKeyword} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
            Must be at least 8 characters and include a letter, number, and symbol.
          </div>
          <input type="password" autoComplete="off" className="v3-input" placeholder="New keyword..." value={kw1} onChange={(e) => setKw1(e.target.value)} autoFocus />
          <input type="password" autoComplete="off" className="v3-input" placeholder="Confirm keyword..." value={kw2} onChange={(e) => setKw2(e.target.value)} />
          {kwMsg && <div style={{ color: 'var(--danger)', fontSize: '0.8rem' }}>{kwMsg}</div>}
          <GlassButton type="submit" variant="primary" disabled={busy}>Save Keyword</GlassButton>
        </form>
      </GlassSheet>
    </div>
  );
}
