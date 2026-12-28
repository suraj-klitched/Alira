import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  ExternalLink,
  Mail,
  Bookmark,
  Lock,
  Moon,
  Pin,
  Plus,
  Search,
  Settings,
  Sun,
  MessageSquare,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Users,
  Video,
  Wifi,
  WifiOff
} from 'lucide-react';
import { api } from '../lib/api';
import { triggerHaptic } from '../lib/haptics';
import { hasPlatformBiometricAvailable, isDesktopOS, isDesktopPointer, verifyBiometricKey, verifyDesktopLoginKey } from '../lib/biometrics';
import { initialsOf } from '../lib/initials';
import { AnimatePresence, motion } from 'framer-motion';
import { Avatar, GlassButton, GlassSheet, OdometerNumber, SegmentedDock, useHorizontalSwipe } from './ui/GlassControls';
import { AliraLogo } from './ui/AliraLogo';
import { popHistoryIfState, useBackLayer } from '../lib/backStack';
import { CircleHubView } from './CircleHubView';
import { PrivateVaultShell } from './PrivateVaultShell';
import { useSkinMotion } from '../styles/motion';

function shortTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function fmtDur(sec) {
  const s = Number(sec || 0);
  if (!s) return '';
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

export function ChatsPane({ sv, theme, onToggleTheme, onOpenSettings, onSelectRoom, onStartCall, onJoinVoiceLounge, activeLoungeRoomId, onOpenAvTest, settingsNode, paneTab: controlledTab, settingsView = 'root', onChangePaneTab, onLockVault }) {
  const { tab: tabMotion, springUi } = useSkinMotion();
  const [internalTab, setInternalTab] = useState('chats');
  const paneTab = controlledTab ?? internalTab;
  const paneSwipe = useHorizontalSwipe({ items: ['chats', 'calls', 'settings'], active: paneTab, onChange: (t) => { if (onChangePaneTab) onChangePaneTab(t); else setInternalTab(t); }, disabled: !!(sv.privateUnlocked || (paneTab === 'chats' && sv.activeSpaceId) || (paneTab === 'settings' && settingsView === 'detail')) });
  const setPaneTab = (next) => {
    if (onChangePaneTab) onChangePaneTab(next);
    else setInternalTab(next);
  };
  const [calls, setCalls] = useState([]);
  const [callsLoading, setCallsLoading] = useState(false);
  const [peekRoom, setPeekRoom] = useState(null);
  const [peekMsgs, setPeekMsgs] = useState([]);
  const [peekLoading, setPeekLoading] = useState(false);
  const peekTimerRef = useRef(null);
  const peekFiredRef = useRef(false);
  const peekPosRef = useRef({ x: 0, y: 0 });

  const openPeek = useCallback(async (room) => {
    window.getSelection?.()?.removeAllRanges?.();
    triggerHaptic(16);
    setPeekRoom(room);
    setPeekMsgs([]);
    setPeekLoading(true);
    try {
      // Read-only fetch: NEVER emits room:read so unread status stays untouched!
      const d = await api.getMessages(room.id, { limit: 10 });
      setPeekMsgs((d.messages || []).slice(-8));
    } catch {} finally {
      setPeekLoading(false);
    }
  }, []);

  const clearPeekTimer = () => {
    if (peekTimerRef.current) { clearTimeout(peekTimerRef.current); peekTimerRef.current = null; }
  };
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [createMode, setCreateMode] = useState('dm');
  const [groupName, setGroupName] = useState('');
  const [circleIcon, setCircleIcon] = useState('🌀');
  const [circleIncAnn, setCircleIncAnn] = useState(true);
  const [circleIncVoice, setCircleIncVoice] = useState(true);
  const [selectedIds, setSelectedIds] = useState([]);
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState('');
  const [contactInput, setContactInput] = useState('');
  const [contactBusy, setContactBusy] = useState(false);
  const [blankDmInput, setBlankDmInput] = useState('');

  // [5B] Hidden 2-step setup/reset gesture & Search-to-Unlock state
  const [vaultGateMode, setVaultGateMode] = useState(''); // '' | 'setup' | 'reset-auth' | 'reset-kw'
  const [vaultMeta, setVaultMeta] = useState({ configured: false, biometricCount: 0, desktopKeyConfigured: false });
  const [vaultKw1, setVaultKw1] = useState('');
  const [vaultKw2, setVaultKw2] = useState('');
  const [vaultDesktopKey, setVaultDesktopKey] = useState('');
  const [vaultGateErr, setVaultGateErr] = useState('');
  const [vaultGateBusy, setVaultGateBusy] = useState(false);
  useBackLayer(newChatOpen, () => setNewChatOpen(false), 'cp-new-chat');
  useBackLayer(!!peekRoom, () => setPeekRoom(null), 'cp-peek');
  useBackLayer(!!vaultGateMode, () => setVaultGateMode(''), 'cp-vault-gate');
  const logoHoldTimerRef = useRef(null);
  const gestureArmedUntilRef = useRef(0);
  const subTapCountRef = useRef(0);
  const subTapLastRef = useRef(0);
  const unlockCheckSeqRef = useRef(0);

  const isStrongKw = (kw) => kw.length >= 8 && kw.length <= 128 && /[a-zA-Z]/.test(kw) && /[0-9]/.test(kw) && /[^a-zA-Z0-9\s]/.test(kw);

  const triggerHiddenVaultSetup = useCallback(async () => {
    try {
      const st = await api.getVaultStatus();
      setVaultMeta(st || { configured: false, biometricCount: 0, desktopKeyConfigured: false });
      setVaultKw1('');
      setVaultKw2('');
      setVaultDesktopKey('');
      setVaultGateErr('');
      setVaultGateMode(st?.configured ? 'reset-auth' : 'setup');
    } catch {}
  }, []);

  const tryVaultUnlock = useCallback(async (rawVal) => {
    const val = String(rawVal || '');
    if (!isStrongKw(val)) return false;
    const seq = ++unlockCheckSeqRef.current;
    try {
      const res = await api.unlockVault(val);
      if (seq !== unlockCheckSeqRef.current) return false;
      if (res?.ok && res?.token) {
        setQuery('');
        try { window.history.pushState({ v3Scope: 'samvaad', v3Vault: true }, ''); } catch {}
        await sv.unlockPrivateVault(res.token);
        return true;
      }
    } catch {}
    return false;
  }, [sv]);

  useEffect(() => {
    if (sv.privateUnlocked || !isStrongKw(query)) return undefined;
    const t = setTimeout(() => { tryVaultUnlock(query); }, 420);
    return () => clearTimeout(t);
  }, [query, sv.privateUnlocked, tryVaultUnlock]);

  const folders = useMemo(() => {
    const set = new Set();
    for (const r of sv.rooms) {
      if (r.folder) set.add(r.folder);
    }
    return Array.from(set);
  }, [sv.rooms]);

  const standaloneRooms = useMemo(() => sv.rooms.filter((r) => !r.space_id), [sv.rooms]);

  const enrichedSpaces = useMemo(() => {
    const bySpace = new Map();
    for (const r of sv.rooms) {
      if (!r.space_id) continue;
      if (!bySpace.has(r.space_id)) bySpace.set(r.space_id, []);
      bySpace.get(r.space_id).push(r);
    }
    return (sv.spaces || []).map((sp) => {
      const chs = bySpace.get(sp.id) || [];
      let unreadTotal = 0;
      let latestSortTs = Number(sp.created_at || 0);
      let latestMsg = sp.lastMsg || null;
      let voiceCount = 0;
      for (const ch of chs) {
        unreadTotal += Number(ch.unread_count || 0);
        if (ch.channel_type === 'voice') {
          voiceCount += (sv.voiceByRoom?.[ch.id] || []).length;
        }
        if (ch.lastMsg && Number(ch.sortTs || 0) >= latestSortTs) {
          latestSortTs = Number(ch.sortTs || 0);
          latestMsg = { ...ch.lastMsg, text: `#${ch.name}: ${ch.lastMsg.text}` };
        }
      }
      return {
        ...sp,
        channelCount: chs.length,
        unread_count: unreadTotal,
        sortTs: latestSortTs,
        lastMsg: latestMsg,
        voiceCount
      };
    });
  }, [sv.spaces, sv.rooms, sv.voiceByRoom]);

  const activeSpace = useMemo(
    () => (sv.activeSpaceId ? enrichedSpaces.find((s) => s.id === sv.activeSpaceId) || null : null),
    [sv.activeSpaceId, enrichedSpaces]
  );

  const feedItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = [];

    if (filter !== 'circles') {
      for (const r of standaloneRooms) {
        if (filter === 'dms' && r.type !== 'dm' && !r.isSaved) continue;
        if (filter === 'unread' && !(r.unread_count > 0)) continue;
        if (filter === 'pinned' && !r.pinned_chat) continue;
        if (filter.startsWith('folder:') && r.folder !== filter.slice(7)) continue;
        if (q) {
          const hay = `${r.title || ''} ${r.originalTitle || ''} ${r.lastMsg?.text || ''}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        out.push({ kind: 'room', sortTs: Number(r.sortTs || 0), isSaved: !!r.isSaved, pinned: !!r.pinned_chat, room: r });
      }
    }

    if (filter === 'all' || filter === 'circles' || filter === 'unread') {
      for (const sp of enrichedSpaces) {
        if (filter === 'unread' && !(sp.unread_count > 0)) continue;
        if (q) {
          const hay = `${sp.name || ''} ${sp.lastMsg?.text || ''}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        out.push({ kind: 'space', sortTs: Number(sp.sortTs || 0), isSaved: false, pinned: false, space: sp });
      }
    }

    out.sort((a, b) => (Number(b.isSaved) - Number(a.isSaved)) || (Number(b.pinned) - Number(a.pinned)) || (b.sortTs - a.sortTs));
    return out;
  }, [standaloneRooms, enrichedSpaces, query, filter]);

  const otherUsers = useMemo(
    () => sv.users.filter((u) => !sv.me || u.id !== sv.me.id),
    [sv.users, sv.me]
  );

  const loadCalls = useCallback(async () => {
    setCallsLoading(true);
    try {
      const d = await api.getCalls(sv.privateToken);
      setCalls(Array.isArray(d?.calls) ? d.calls : []);
    } catch {} finally {
      setCallsLoading(false);
    }
  }, [sv.privateToken]);

  useEffect(() => {
    if (paneTab === 'calls') loadCalls();
  }, [paneTab, loadCalls, sv.privateUnlocked]);

  useEffect(() => {
    return sv.subscribeEvent('calls:refresh', () => {
      if (paneTab === 'calls') loadCalls();
    });
  }, [sv.subscribeEvent, paneTab, loadCalls]);

  async function handleAddContact(e) {
    e.preventDefault();
    const idf = contactInput.trim();
    if (!idf || contactBusy) return;
    setContactBusy(true);
    setErr('');
    try {
      const r = await fetch('/api/contacts/add', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: idf })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'User not found');
      setContactInput('');
      await sv.refreshBootstrap({ silent: true });
    } catch (ex) {
      setErr(ex.message || 'Could not add contact');
    } finally {
      setContactBusy(false);
    }
  }

  async function startDm(userId) {
    if (creating) return;
    setCreating(true);
    setErr('');
    try {
      const res = await api.createDm(userId);
      await sv.refreshBootstrap({ silent: true });
      const rid = res.roomId || res.room?.id || res.id;
      setNewChatOpen(false);
      if (rid) onSelectRoom(rid);
    } catch (e) {
      setErr(e.message || 'Could not start DM');
    } finally {
      setCreating(false);
    }
  }

  async function createGroup(e) {
    e.preventDefault();
    if (!groupName.trim() || selectedIds.length === 0 || creating) return;
    setCreating(true);
    setErr('');
    try {
      const res = await api.createGroup(groupName.trim(), selectedIds);
      await sv.refreshBootstrap({ silent: true });
      const rid = res.roomId || res.room?.id || res.id;
      setGroupName('');
      setSelectedIds([]);
      setCreateMode('dm');
      setNewChatOpen(false);
      if (rid) onSelectRoom(rid);
    } catch (e2) {
      setErr(e2.message || 'Could not create group');
    } finally {
      setCreating(false);
    }
  }

  async function createCircle(e) {
    e.preventDefault();
    if (!groupName.trim() || creating) return;
    setCreating(true);
    setErr('');
    try {
      const res = await api.createSpace({
        name: groupName.trim(),
        icon: circleIcon,
        memberIds: selectedIds,
        includeAnnouncements: circleIncAnn,
        includeVoice: circleIncVoice
      });
      await sv.refreshBootstrap({ silent: true });
      setGroupName('');
      setSelectedIds([]);
      setCreateMode('dm');
      setNewChatOpen(false);
      if (res?.spaceId) sv.setActiveSpaceId(res.spaceId);
      const firstText = (res?.channels || []).find((c) => c.channel_type !== 'voice');
      if (firstText && window.innerWidth >= 860) onSelectRoom(firstText.id);
    } catch (e2) {
      setErr(e2.message || 'Could not create Circle');
    } finally {
      setCreating(false);
    }
  }

  return (
    <aside className="v3-pane-left" {...paneSwipe}>
      {paneTab !== 'settings' && (
        <div className="v3-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <div
              className="v3-no-select"
              style={{ width: 34, height: 34, borderRadius: 10, flexShrink: 0, overflow: 'hidden', touchAction: 'none', WebkitTouchCallout: 'none', userSelect: 'none' }}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                if (e.pointerType !== 'mouse') e.preventDefault();
                if (logoHoldTimerRef.current) clearTimeout(logoHoldTimerRef.current);
                logoHoldTimerRef.current = setTimeout(() => {
                  logoHoldTimerRef.current = null;
                  gestureArmedUntilRef.current = Date.now() + 12000;
                  subTapCountRef.current = 0;
                  triggerHaptic(18);
                }, 1500);
              }}
              onPointerUp={() => { if (logoHoldTimerRef.current) { clearTimeout(logoHoldTimerRef.current); logoHoldTimerRef.current = null; } }}
              onPointerCancel={() => { if (logoHoldTimerRef.current) { clearTimeout(logoHoldTimerRef.current); logoHoldTimerRef.current = null; } }}
              onPointerLeave={() => { if (logoHoldTimerRef.current) { clearTimeout(logoHoldTimerRef.current); logoHoldTimerRef.current = null; } }}
            >
              <AliraLogo size={34} radius={10} style={{ width: '100%', height: '100%' }} />
            </div>
            <div className="v3-no-select" style={{ minWidth: 0, WebkitTouchCallout: 'none', userSelect: 'none' }} onContextMenu={(e) => e.preventDefault()}>
              <div style={{ fontWeight: 750, fontSize: '1.02rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                Alira
                {sv.socketStatus === 'connected' ? (
                  <Wifi size={13} color="var(--success)" />
                ) : (
                  <WifiOff size={13} color="var(--danger)" />
                )}
              </div>
              <div
                className="v3-no-select"
                style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', WebkitTouchCallout: 'none', userSelect: 'none' }}
                onClick={() => {
                  const now = Date.now();
                  if (now > gestureArmedUntilRef.current) {
                    subTapCountRef.current = 0;
                    return;
                  }
                  if (now - subTapLastRef.current > 2500) subTapCountRef.current = 0;
                  subTapLastRef.current = now;
                  subTapCountRef.current += 1;
                  if (subTapCountRef.current >= 5) {
                    subTapCountRef.current = 0;
                    gestureArmedUntilRef.current = 0;
                    triggerHiddenVaultSetup();
                  }
                }}
              >
                {sv.me?.display_name || 'Connecting...'} · {sv.onlineUserIds.size} online
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            {onLockVault && (sv.me?.privacy?.biometricLock || isDesktopPointer()) && (
              <button type="button" className="v3-icon-btn" onClick={onLockVault} aria-label="Lock Vault" title="Lock Vault">
                <Lock size={15} />
              </button>
            )}
            <button type="button" className="v3-icon-btn" onClick={onToggleTheme} aria-label="Toggle Theme">
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button type="button" className="v3-icon-btn" onClick={() => { setErr(''); setNewChatOpen(true); }} aria-label="New Chat">
              <Plus size={17} />
            </button>
          </div>
        </div>
      )}

      <div className="v3-pane-tab-host">
      <AnimatePresence initial={false}>
        {paneTab === 'settings' ? (
          <motion.div key="settings" className="v3-pane-tab-stage" {...tabMotion}>
            <div className="v3-settings-pane-host">
              {settingsNode}
            </div>
          </motion.div>
        ) : paneTab === 'calls' ? (
          <motion.div key="calls" className="v3-pane-tab-stage" {...tabMotion}>
            <div className="v3-calls-view">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 4px 8px' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', letterSpacing: '0.04em' }}>
              QUICK CALL
            </span>
            {onOpenAvTest && (
              <GlassButton onClick={onOpenAvTest} style={{ padding: '6px 10px', fontSize: '0.76rem' }}>
                <Video size={13} /> Test Mic &amp; Cam
              </GlassButton>
            )}
          </div>

          <div className="v3-calls-contacts">
            {otherUsers.length === 0 ? (
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', padding: '6px 4px' }}>
                Add a contact in New Chat to quick-call them.
              </div>
            ) : otherUsers.map((u) => {
              const online = sv.onlineUserIds.has(u.id);
              return (
                <div key={u.id} className="v3-call-chip">
                  <div className="v3-avatar-wrap">
                    <Avatar src={u.avatar_url} name={u.display_name} size={40} />
                    {online && <span className="v3-online-dot" />}
                  </div>
                  <div style={{ fontSize: '0.76rem', fontWeight: 650, maxWidth: 88, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {u.display_name}
                  </div>
                  <div className="v3-call-chip-actions">
                    <button
                      type="button"
                      className="v3-icon-btn"
                      style={{ width: 30, height: 30 }}
                      onClick={() => onStartCall?.({ peerId: u.id, peerName: u.display_name, peerAvatar: u.avatar_url || null, roomId: null, callType: 'audio' })}
                      title="Voice Call"
                    >
                      <Phone size={13} />
                    </button>
                    <button
                      type="button"
                      className="v3-icon-btn"
                      style={{ width: 30, height: 30 }}
                      onClick={() => onStartCall?.({ peerId: u.id, peerName: u.display_name, peerAvatar: u.avatar_url || null, roomId: null, callType: 'video' })}
                      title="Video Call"
                    >
                      <Video size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', letterSpacing: '0.04em', padding: '12px 4px 6px' }}>
            RECENT CALLS
          </div>
          <div className="v3-room-list" style={{ padding: 0 }}>
            {callsLoading && calls.length === 0 && (
              <div style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)', fontSize: '0.84rem' }}>Loading call history...</div>
            )}
            {!callsLoading && calls.length === 0 && (
              <div style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                No recent calls yet. Audio and video streams are peer-to-peer and never stored.
              </div>
            )}
            {calls.map((c) => {
              const missed = c.status === 'missed' || c.status === 'declined';
              const dur = fmtDur(c.duration_sec);
              const sub = `${c.direction === 'outgoing' ? 'Outgoing' : 'Incoming'} ${c.call_type} · ${c.status}${dur ? ` (${dur})` : ''}`;
              return (
                <div key={c.id} className="v3-room-item" style={{ cursor: 'default' }}>
                  <div className="v3-avatar-wrap">
                    <Avatar src={c.peer_avatar} name={c.peer_name} />
                  </div>
                  <div className="v3-room-main">
                    <div className="v3-room-top">
                      <span className="v3-room-title">{c.peer_name}</span>
                      <span className="v3-room-time">{shortTime(c.started_at)}</span>
                    </div>
                    <div className="v3-room-sub">
                      <span className="v3-room-preview" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: missed ? 'var(--danger)' : undefined }}>
                        {missed ? <PhoneMissed size={12} /> : c.direction === 'outgoing' ? <PhoneOutgoing size={12} /> : <PhoneIncoming size={12} />}
                        {sub}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="v3-icon-btn"
                    onClick={() => onStartCall?.({ peerId: c.peer_id, peerName: c.peer_name, peerAvatar: c.peer_avatar || null, roomId: c.room_id || null, callType: c.call_type === 'video' ? 'video' : 'audio' })}
                    title="Call Back"
                  >
                    {c.call_type === 'video' ? <Video size={15} /> : <Phone size={15} />}
                  </button>
                </div>
              );
            })}
            </div>
          </div>
          </motion.div>
        ) : sv.privateUnlocked ? (
          <motion.div key="private-vault" className="v3-pane-tab-stage" {...tabMotion}>
            <PrivateVaultShell
              sv={sv}
              activeLoungeRoomId={activeLoungeRoomId}
              onSelectRoom={onSelectRoom}
              onJoinVoiceLounge={onJoinVoiceLounge}
            />
          </motion.div>
        ) : activeSpace ? (
          <motion.div key={`space-${activeSpace.id}`} className="v3-pane-tab-stage" {...tabMotion}>
            <CircleHubView
              sv={sv}
              space={activeSpace}
              activeLoungeRoomId={activeLoungeRoomId}
              onBack={() => { sv.setActiveSpaceId(null); popHistoryIfState((s) => !!s?.v3Space); }}
              onSelectRoom={onSelectRoom}
              onJoinVoiceLounge={onJoinVoiceLounge}
            />
          </motion.div>
        ) : (
          <motion.div key="chats" className="v3-pane-tab-stage" {...tabMotion}>
      {/* Search Bar */}
      <form
        style={{ padding: '10px 12px 2px', flexShrink: 0 }}
        onSubmit={(e) => { e.preventDefault(); tryVaultUnlock(query); }}
      >
        <div className="v3-search-box">
          <Search size={15} color="var(--text-muted)" />
          <input
            type="text"
            name="chat-filter-q"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats..."
          />
        </div>
      </form>

      {/* Folder & Filter Segmented Dock */}
      <div style={{ padding: '4px 10px 0', flexShrink: 0 }}>
        <SegmentedDock
          scrollable
          compact
          variant="underline"
          layoutId="chats-filter-pill"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: `All (${standaloneRooms.length + enrichedSpaces.length})` },
            { value: 'dms', label: 'DMs' },
            { value: 'circles', label: `Circles (${enrichedSpaces.length})` },
            { value: 'unread', label: 'Unread' },
            { value: 'pinned', label: 'Pinned' },
            ...folders.map((f) => ({ value: `folder:${f}`, label: f }))
          ]}
        />
      </div>

      {/* Room & Circle List */}
      <div className="v3-room-list">
        {feedItems.length === 0 && (
          <div style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)', fontSize: '0.86rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            <span>{filter === 'circles' ? 'No Circles yet' : 'No matching conversations'}</span>
            {filter === 'circles' && (
              <GlassButton variant="primary" onClick={() => { setErr(''); setCreateMode('circle'); setNewChatOpen(true); }}>
                <Plus size={14} /> New Circle
              </GlassButton>
            )}
          </div>
        )}

        {feedItems.map((item) => {
          if (item.kind === 'space') {
            const sp = item.space;
            return (
              <button
                key={`sp_${sp.id}`}
                type="button"
                className="v3-room-item v3-no-select"
                onClick={() => {
                  try { window.history.pushState({ v3Scope: 'samvaad', v3Space: sp.id }, ''); } catch {}
                  sv.setActiveSpaceId(sp.id);
                }}
              >
                <div className="v3-avatar-wrap">
                  <div className="v3-avatar" style={{ background: 'linear-gradient(135deg, rgba(99,102,241,0.35), rgba(56,189,248,0.32))', border: '1px solid var(--border-glass-strong)', fontSize: '1.22rem' }}>
                    {sp.icon || '🌀'}
                  </div>
                </div>
                <div className="v3-room-main">
                  <div className="v3-room-top">
                    <span className="v3-room-title">{sp.name}</span>
                    <span className="v3-room-time">{shortTime(sp.sortTs)}</span>
                  </div>
                  <div className="v3-room-sub">
                    <span className="v3-room-preview">
                      {sp.lastMsg?.text || `Circle · ${sp.channelCount} channel${sp.channelCount === 1 ? '' : 's'}`}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                      {sp.voiceCount > 0 && (
                        <span className="v3-lounge-pill joined" style={{ padding: '1px 7px', fontSize: '0.67rem' }}>
                          🔊 {sp.voiceCount}
                        </span>
                      )}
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
          const typingMap = sv.typingByRoom[r.id];
          const typingNames = typingMap ? Object.values(typingMap) : [];

          return (
            <button
              key={r.id}
              type="button"
              className={`v3-room-item v3-no-select ${active ? 'active' : ''}`}
              onPointerDown={(e) => {
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                clearPeekTimer();
                peekFiredRef.current = false;
                peekPosRef.current = { x: e.clientX, y: e.clientY };
                peekTimerRef.current = setTimeout(() => {
                  peekTimerRef.current = null;
                  peekFiredRef.current = true;
                  openPeek(r);
                }, 280);
              }}
              onPointerMove={(e) => {
                if (!peekTimerRef.current) return;
                if (Math.hypot(e.clientX - peekPosRef.current.x, e.clientY - peekPosRef.current.y) > 10) clearPeekTimer();
              }}
              onPointerUp={clearPeekTimer}
              onPointerCancel={clearPeekTimer}
              onContextMenu={(e) => { e.preventDefault(); clearPeekTimer(); if (!peekFiredRef.current) { peekFiredRef.current = true; openPeek(r); } }}
              onClick={(e) => {
                if (peekFiredRef.current) { e.preventDefault(); peekFiredRef.current = false; return; }
                onSelectRoom(r.id);
              }}
            >
              <div className="v3-avatar-wrap">
                <Avatar
                  src={r.peerAvatar}
                  name={r.title}
                  icon={r.isSaved ? <Bookmark size={18} /> : r.type === 'group' ? <Users size={18} /> : null}
                  style={
                    r.isSaved
                      ? { background: 'linear-gradient(135deg, var(--accent-start), var(--accent-end))' }
                      : r.type === 'group'
                      ? { background: 'linear-gradient(135deg, #38bdf8, #6366f1)' }
                      : undefined
                  }
                />
                {peerOnline && <span className="v3-online-dot" />}
              </div>

              <div className="v3-room-main">
                <div className="v3-room-top">
                  <span className="v3-room-title">{r.title || r.name}</span>
                  <span className="v3-room-time">{shortTime(r.sortTs)}</span>
                </div>
                <div className="v3-room-sub">
                  <span
                    className="v3-room-preview"
                    style={typingNames.length ? { color: 'var(--accent-solid)', fontWeight: 600 } : undefined}
                  >
                    {typingNames.length
                      ? `${typingNames[0]} is typing...`
                      : (/^%%[\s\S]+%%$/.test(String(r.lastMsg?.text || '').trim()) ? '✨ Hidden message' : (r.lastMsg?.text || (r.isSaved ? 'Personal sovereign vault' : 'No messages yet')))}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                    {sv.watchByRoom?.[r.id]?.active && (
                      <span className="v3-watch-live-badge" title="Watch Party Live">🎬</span>
                    )}
                    {r.muted && <BellOff size={12} color="var(--text-muted)" />}
                    {r.pinned_chat && !r.isSaved && <Pin size={12} color="var(--text-muted)" />}
                    {r.unread_count > 0 && <span className="v3-unread-badge"><OdometerNumber value={r.unread_count} /></span>}
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>
          </motion.div>
        )}
      </AnimatePresence>
      </div>

      {/* Spatial 3-Tab Bottom Bar */}
      <nav className="v3-bottom-dock" aria-label="Main Navigation">
        <div className="v3-bottom-nav" style={{ '--dock-idx': paneTab === 'calls' ? 1 : paneTab === 'settings' ? 2 : 0 }}>
          <div className="v3-bottom-dock-slider" aria-hidden="true" />
          <button
            type="button"
            className={`v3-bottom-tab ${paneTab === 'chats' ? 'active' : ''}`}
            onClick={() => setPaneTab('chats')}
          >
            <MessageSquare size={18} />
            <span>Chats</span>
          </button>
          <button
            type="button"
            className={`v3-bottom-tab ${paneTab === 'calls' ? 'active' : ''}`}
            onClick={() => setPaneTab('calls')}
          >
            <Phone size={18} />
            <span>Calls</span>
          </button>
          <button
            type="button"
            className={`v3-bottom-tab ${paneTab === 'settings' ? 'active' : ''}`}
            onClick={() => (settingsNode ? setPaneTab('settings') : onOpenSettings?.())}
          >
            <Settings size={18} />
            <span>Settings</span>
          </button>
        </div>
      </nav>

      {/* New Chat / Group / Circle Sheet */}
      <GlassSheet
        open={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        title={createMode === 'circle' ? 'Create Circle' : createMode === 'group' ? 'Create Group' : 'Start Conversation'}
      >
        <div style={{ marginBottom: 14 }}>
          <SegmentedDock
            compact
            value={createMode}
            onChange={setCreateMode}
            options={[
              { value: 'dm', label: 'Direct' },
              { value: 'group', label: 'Group' },
              { value: 'circle', label: '🌀 Circle' }
            ]}
          />
        </div>

        <form onSubmit={handleAddContact} style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input
            type="text"
            className="v3-input"
            style={{ flex: 1 }}
            value={contactInput}
            onChange={(e) => setContactInput(e.target.value)}
            placeholder="Add contact by @username or User ID..."
          />
          <GlassButton type="submit" disabled={contactBusy || !contactInput.trim()}>
            {contactBusy ? '...' : 'Add'}
          </GlassButton>
        </form>

        {createMode === 'dm' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!blankDmInput.trim() || contactBusy) return;
              setContactBusy(true);
              setErr('');
              try {
                const res = await api.createPlaceholderContact(blankDmInput.trim(), true, false, '');
                setBlankDmInput('');
                await sv.refreshBootstrap({ silent: true });
                setNewChatOpen(false);
                if (res?.roomId) onSelectRoom(res.roomId);
              } catch (ex) {
                setErr(ex?.message || 'Could not create blank contact');
              } finally {
                setContactBusy(false);
              }
            }}
            style={{ display: 'flex', gap: 8, marginBottom: 12 }}
          >
            <input
              type="text"
              className="v3-input"
              style={{ flex: 1, fontSize: '0.84rem' }}
              value={blankDmInput}
              onChange={(e) => setBlankDmInput(e.target.value)}
              placeholder="Or create Blank DM (attach User ID later)..."
            />
            <GlassButton type="submit" disabled={contactBusy || !blankDmInput.trim()}>
              Blank DM
            </GlassButton>
          </form>
        )}

        {err && <div style={{ color: 'var(--danger)', fontSize: '0.82rem', marginBottom: 10 }}>{err}</div>}

        {createMode === 'dm' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {otherUsers.length === 0 && (
              <div style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', padding: 12 }}>
                {sv.me?.is_admin ? 'No other users found yet.' : 'No contacts yet. Enter an exact username or User ID above to add a contact.'}
              </div>
            )}
            {otherUsers.map((u) => (
              <button
                key={u.id}
                type="button"
                className="v3-room-item"
                style={{ border: '1px solid var(--border-glass)' }}
                disabled={creating}
                onClick={() => startDm(u.id)}
              >
                <div className="v3-avatar-wrap">
                  <Avatar src={u.avatar_url} name={u.display_name} />
                  {sv.onlineUserIds.has(u.id) && <span className="v3-online-dot" />}
                </div>
                <div className="v3-room-main">
                  <div className="v3-room-title">{u.display_name}</div>
                  <div className="v3-room-preview">{u.is_placeholder ? 'Blank Profile · Attach ID later' : `@${u.username} · ${u.bio || 'Available'}`}</div>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <form onSubmit={createMode === 'circle' ? createCircle : createGroup} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            {createMode === 'circle' && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {['🌀', '🏠', '🔥', '🎮', '🎬', '💼', '🎧', '✨'].map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    className={`v3-chip ${circleIcon === ic ? 'active' : ''}`}
                    style={{ fontSize: '1rem', padding: '4px 9px' }}
                    onClick={() => setCircleIcon(ic)}
                  >
                    {ic}
                  </button>
                ))}
              </div>
            )}
            <input
              type="text"
              className="v3-input"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder={createMode === 'circle' ? 'Circle name (e.g. Home Base)' : 'Group name (e.g. Family Vault)'}
              maxLength={40}
            />
            {createMode === 'circle' && (
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className={`v3-fx-pill ${circleIncAnn ? 'active' : ''}`}
                  style={{ flex: 1, padding: '8px 10px', fontSize: '0.76rem' }}
                  onClick={() => setCircleIncAnn((v) => !v)}
                >
                  <span>📢 #announcements</span>
                  <strong>{circleIncAnn ? 'ON' : 'OFF'}</strong>
                </button>
                <button
                  type="button"
                  className={`v3-fx-pill ${circleIncVoice ? 'active' : ''}`}
                  style={{ flex: 1, padding: '8px 10px', fontSize: '0.76rem' }}
                  onClick={() => setCircleIncVoice((v) => !v)}
                >
                  <span>🔊 Voice Lounge</span>
                  <strong>{circleIncVoice ? 'ON' : 'OFF'}</strong>
                </button>
              </div>
            )}
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              {createMode === 'circle' ? 'Invite contacts (optional):' : 'Select members:'}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 190, overflowY: 'auto' }}>
              {otherUsers.map((u) => {
                const checked = selectedIds.includes(u.id);
                return (
                  <button
                    key={u.id}
                    type="button"
                    className={`v3-room-item ${checked ? 'active' : ''}`}
                    style={{ border: '1px solid var(--border-glass)' }}
                    onClick={() =>
                      setSelectedIds((prev) =>
                        prev.includes(u.id) ? prev.filter((id) => id !== u.id) : [...prev, u.id]
                      )
                    }
                  >
                    <div className="v3-room-main">
                      <div className="v3-room-title">{u.display_name}</div>
                      <div className="v3-room-preview">@{u.username}</div>
                    </div>
                    <span style={{ fontSize: '0.8rem', color: checked ? 'var(--accent-solid)' : 'var(--text-muted)' }}>
                      {checked ? 'Selected' : 'Add'}
                    </span>
                  </button>
                );
              })}
            </div>
            <GlassButton
              type="submit"
              variant="primary"
              disabled={creating || !groupName.trim() || (createMode === 'group' && selectedIds.length === 0)}
            >
              {creating
                ? 'Creating...'
                : createMode === 'circle'
                ? `Create Circle (${selectedIds.length + 1})`
                : `Create Group (${selectedIds.length})`}
            </GlassButton>
          </form>
        )}
      </GlassSheet>
    
      {/* iOS-Style Long-Press Conversation Peek (Zero Read Receipt) */}
      {peekRoom && (
        <div className="v3-peek-backdrop v3-no-select" onClick={() => setPeekRoom(null)} onContextMenu={(e) => e.preventDefault()}>
          <div className="v3-peek-stack" onClick={(e) => e.stopPropagation()}>
            <div className="v3-peek-card">
              <div className="v3-peek-head">
                <Avatar
                  src={peekRoom.peerAvatar}
                  name={peekRoom.title || peekRoom.name}
                  size={34}
                  style={{ fontSize: '0.8rem' }}
                  icon={peekRoom.isSaved ? <Bookmark size={15} /> : peekRoom.type === 'group' ? <Users size={15} /> : null}
                />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 750, fontSize: '0.94rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {peekRoom.title || peekRoom.name}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                    Peek Preview · Read receipt not sent
                  </div>
                </div>
              </div>

              <div className="v3-peek-body">
                {peekLoading && <div style={{ textAlign: 'center', padding: 24, fontSize: '0.8rem', color: 'var(--text-muted)' }}>Peeking...</div>}
                {!peekLoading && peekMsgs.length === 0 && <div style={{ textAlign: 'center', padding: 24, fontSize: '0.8rem', color: 'var(--text-muted)' }}>No messages yet</div>}
                {!peekLoading && peekMsgs.map((m) => {
                  const mine = sv.me && m.sender_id === sv.me.id;
                  const hidden = m.is_spoiler || m.is_scratch || /^%%[\s\S]+%%$/.test(String(m.content || '').trim());
                  const txt = m.deleted
                    ? 'Message deleted'
                    : m.view_once
                    ? (m.viewed ? 'View-once opened' : '🔥 1x View-Once')
                    : hidden
                    ? '✨ Hidden message'
                    : (m.content || (m.type === 'audio' ? '🎤 Voice message' : m.type === 'sticker' ? 'Sticker' : (m.file_name || 'Media')));
                  return (
                    <div key={m.id} className={`v3-peek-msg ${mine ? 'me' : 'other'}`}>
                      <span>{txt}</span>
                      <span className="v3-peek-ts">{shortTime(m.created_at)}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="v3-ctx-menu">
              <button type="button" className="v3-ctx-item" onClick={() => { const id = peekRoom.id; setPeekRoom(null); onSelectRoom(id); }}>
                <ExternalLink size={15} /> <span>Open Chat</span>
              </button>
              <button type="button" className="v3-ctx-item" onClick={async () => {
                await api.updateRoomSettings(peekRoom.id, { pinned_chat: !peekRoom.pinned_chat });
                await sv.refreshBootstrap({ silent: true });
                setPeekRoom(null);
              }}>
                <Pin size={15} /> <span>{peekRoom.pinned_chat ? 'Unpin Chat' : 'Pin Chat'}</span>
              </button>
              <button type="button" className="v3-ctx-item" onClick={async () => {
                await api.updateRoomSettings(peekRoom.id, { muted: !peekRoom.muted });
                await sv.refreshBootstrap({ silent: true });
                setPeekRoom(null);
              }}>
                {peekRoom.muted ? <Bell size={15} /> : <BellOff size={15} />}
                <span>{peekRoom.muted ? 'Unmute Notifications' : 'Mute Notifications'}</span>
              </button>
              <button type="button" className="v3-ctx-item" onClick={async () => {
                await api.markRoomUnread(peekRoom.id);
                await sv.refreshBootstrap({ silent: true });
                setPeekRoom(null);
              }}>
                <Mail size={15} /> <span>Mark as Unread</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Hidden Setup & Biometric Reset Sheet */}
      <GlassSheet
        open={!!vaultGateMode}
        onClose={() => setVaultGateMode('')}
        title={vaultGateMode === 'setup' ? 'Configure Sanctuary Keyword' : vaultGateMode === 'reset-auth' ? 'Verify Identity to Reset' : 'Set New Sanctuary Keyword'}
      >
        {vaultGateMode === 'setup' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setVaultGateErr('');
              if (!isStrongKw(vaultKw1)) return setVaultGateErr('Keyword must be 8+ chars with a letter, number, and symbol.');
              if (vaultKw1 !== vaultKw2) return setVaultGateErr('Keywords do not match.');
              setVaultGateBusy(true);
              try {
                const res = await api.setupVault(vaultKw1);
                setVaultGateMode('');
                if (res?.token) await sv.unlockPrivateVault(res.token);
              } catch (err) {
                setVaultGateErr(err.message || 'Setup failed');
              } finally { setVaultGateBusy(false); }
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
              Choose a keyword (8+ chars, including a letter, number &amp; symbol). Typing it in Chats Search unlocks your Private Sanctuary.
            </div>
            <input type="password" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" className="v3-input" placeholder="Enter keyword..." value={vaultKw1} onChange={(e) => setVaultKw1(e.target.value)} autoFocus />
            <input type="password" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" className="v3-input" placeholder="Confirm keyword..." value={vaultKw2} onChange={(e) => setVaultKw2(e.target.value)} />
            {vaultGateErr && <div style={{ color: 'var(--danger)', fontSize: '0.78rem' }}>{vaultGateErr}</div>}
            <GlassButton type="submit" variant="primary" disabled={vaultGateBusy}>
              {vaultGateBusy ? 'Saving...' : 'Save & Enter Sanctuary'}
            </GlassButton>
          </form>
        )}

        {vaultGateMode === 'reset-auth' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
              Verify your registered Passkey or Desktop Login Key to reset your Private Keyword.
            </div>
            {vaultMeta.biometricCount > 0 && (
              <GlassButton
                type="button"
                variant="primary"
                disabled={vaultGateBusy}
                onClick={async () => {
                  setVaultGateErr('');
                  const plat = await hasPlatformBiometricAvailable();
                  if (!plat) return setVaultGateErr('Platform biometrics unavailable on this device.');
                  setVaultGateBusy(true);
                  try {
                    await verifyBiometricKey();
                    setVaultGateMode('reset-kw');
                  } catch (err) {
                    setVaultGateErr(err.message || 'Passkey verification failed');
                  } finally { setVaultGateBusy(false); }
                }}
              >
                Verify Passkey / Biometrics
              </GlassButton>
            )}
            {(isDesktopPointer() || isDesktopOS()) && vaultMeta.desktopKeyConfigured && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setVaultGateErr('');
                  setVaultGateBusy(true);
                  try {
                    await verifyDesktopLoginKey(vaultDesktopKey.trim());
                    setVaultDesktopKey('');
                    setVaultGateMode('reset-kw');
                  } catch (err) {
                    setVaultGateErr(err.message || 'Invalid Desktop Login Key');
                  } finally { setVaultGateBusy(false); }
                }}
                style={{ display: 'flex', gap: 8 }}
              >
                <input type="password" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" className="v3-input" style={{ flex: 1 }} placeholder="Desktop Login Key..." value={vaultDesktopKey} onChange={(e) => setVaultDesktopKey(e.target.value)} />
                <GlassButton type="submit" disabled={vaultGateBusy || !vaultDesktopKey.trim()}>Verify</GlassButton>
              </form>
            )}
            {vaultMeta.biometricCount === 0 && !vaultMeta.desktopKeyConfigured && (
              <div style={{ fontSize: '0.78rem', color: 'var(--danger)' }}>
                Register a Passkey or Desktop Login Key in Privacy &amp; Security Settings first to reset your keyword.
              </div>
            )}
            {vaultGateErr && <div style={{ color: 'var(--danger)', fontSize: '0.78rem' }}>{vaultGateErr}</div>}
          </div>
        )}

        {vaultGateMode === 'reset-kw' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setVaultGateErr('');
              if (!isStrongKw(vaultKw1)) return setVaultGateErr('Keyword must be 8+ chars with a letter, number, and symbol.');
              if (vaultKw1 !== vaultKw2) return setVaultGateErr('Keywords do not match.');
              setVaultGateBusy(true);
              try {
                const res = await api.resetVault(vaultKw1);
                setVaultGateMode('');
                if (res?.token) await sv.unlockPrivateVault(res.token);
              } catch (err) {
                setVaultGateErr(err.message || 'Reset failed');
              } finally { setVaultGateBusy(false); }
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <input type="password" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" className="v3-input" placeholder="New keyword (8+ chars, letter+num+symbol)..." value={vaultKw1} onChange={(e) => setVaultKw1(e.target.value)} autoFocus />
            <input type="password" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" className="v3-input" placeholder="Confirm new keyword..." value={vaultKw2} onChange={(e) => setVaultKw2(e.target.value)} />
            {vaultGateErr && <div style={{ color: 'var(--danger)', fontSize: '0.78rem' }}>{vaultGateErr}</div>}
            <GlassButton type="submit" variant="primary" disabled={vaultGateBusy}>
              {vaultGateBusy ? 'Resetting...' : 'Reset & Unlock Sanctuary'}
            </GlassButton>
          </form>
        )}
      </GlassSheet>
    </aside>
  );
}
