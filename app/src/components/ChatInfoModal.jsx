import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft, ArrowUpRight, Bell, BellOff, BookOpen, CalendarHeart, Check, Copy, Edit3, Eye, FileText, Heart, Image,
  Link2, LogOut, Mic, Pin, Search, Shield, Sparkles, Trash2, UserMinus, UserPlus, Users, Video, X
} from 'lucide-react';
import { api } from '../lib/api';
import { initialsOf } from '../lib/initials';
import { Avatar, FloatingPortal, GlassButton, GlassCard, GlassSelect, OdometerNumber, PillSwitch, PulseWave, SegmentedDock, useHorizontalSwipe, usePulse } from './ui/GlassControls';
import { useSkinMotion } from '../styles/motion';
import { LIVE_WALLPAPER_PRESETS, LiveWallpaperLayer, isVideoWallpaperUrl } from './LiveWallpaperLayer';
import { VoiceNotePlayer } from './VoiceNotePlayer';
import { MutualOnlineOverlay } from './MutualOnlineOverlay';
import { MemberProfileCard, captureOriginRect } from './MemberProfileCard';
import { useBackLayer } from '../lib/backStack';

const HOUSE_CATS = [
  { value: 'Wi-Fi', label: 'Wi-Fi' },
  { value: 'Door', label: 'Door / Gate' },
  { value: 'Maid', label: 'Staff / Schedule' },
  { value: 'Safe', label: 'Safe / PIN' },
  { value: 'Misc', label: 'Misc' }
];

const TTL_OPTIONS = [
  { value: 0, label: 'Off' },
  { value: 30, label: '30 seconds after seen' },
  { value: 300, label: '5 minutes after seen' },
  { value: 3600, label: '1 hour after seen' },
  { value: 86400, label: '24 hours after seen' }
];

function fmtLastSeen(ts) {
  const n = Number(ts || 0);
  if (!n) return '';
  const diff = Date.now() - n;
  if (diff < 60000) return 'Last seen just now';
  const d = new Date(n);
  const now = new Date();
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `Last seen today at ${t}`;
  if (d.toDateString() === y.toDateString()) return `Last seen yesterday at ${t}`;
  return `Last seen ${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${t}`;
}

function fmtDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec || 0)));
  if (!s) return '';
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function VideoPosterThumb({ posterUrl, durationSec, compact = false }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [posterUrl]);
  const dur = fmtDuration(durationSec);
  if (posterUrl && !failed) {
    return (
      <div style={{ position: 'relative', width: '100%', height: '100%' }}>
        <img
          src={posterUrl}
          loading="lazy"
          alt=""
          onError={() => setFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
        <span className="v3-info-vid-badge">
          <Video size={compact ? 10 : 11} />
          {dur || 'Video'}
        </span>
      </div>
    );
  }
  return <div className="v3-info-video-mock"><Video size={compact ? 16 : 18} /><span>{dur || 'Play'}</span></div>;
}

function mapInitialTabs(raw) {
  if (raw === 'timeline' || raw === 'shared') return { tab: 'memories', memSub: 'media', shSub: 'house' };
  if (raw === 'house') return { tab: 'shared', memSub: 'media', shSub: 'house' };
  if (raw === 'expenses') return { tab: 'shared', memSub: 'media', shSub: 'bills' };
  if (raw === 'milestones') return { tab: 'shared', memSub: 'media', shSub: 'events' };
  if (raw === 'bucket') return { tab: 'shared', memSub: 'media', shSub: 'bucket' };
  if (raw === 'settings') return { tab: 'settings', memSub: 'media', shSub: 'house' };
  return { tab: 'overview', memSub: 'media', shSub: 'house' };
}

export function ChatInfoModal({ open, onClose, sv, initialTab = 'overview', onSearch, onOpenPinned, onOpenLightbox, onJumpToMessage }) {
  const room = sv.activeRoom;
  const roomId = room?.id;
  const members = useMemo(() => room?.members || [], [room]);

  const { tab: tabMotion } = useSkinMotion();
  const [tab, setTab] = useState('overview'); // overview | memories | shared | settings
  const [memoriesSub, setMemoriesSub] = useState('media');
  const [cardMember, setCardMember] = useState(null);
  const [cardOrigin, setCardOrigin] = useState(null);
  useBackLayer(!!cardMember, () => setCardMember(null), 'ci-card');
  const parentSpace = room?.space_id ? (sv.spaces || []).find((s) => s.id === room.space_id) : null;
  const liveCardMember = cardMember ? ((parentSpace?.members || []).find((x) => x.id === cardMember.id) || cardMember) : null; // timeline | media | files | links
  const [sharedSub, setSharedSub] = useState('house'); // house | bills | events | bucket

  const [sharedMsgs, setSharedMsgs] = useState([]);
  const [loadingList, setLoadingList] = useState(false);

  const [houseNotes, setHouseNotes] = useState([]);
  const [houseCat, setHouseCat] = useState('Wi-Fi');
  const [houseLbl, setHouseLbl] = useState('');
  const [houseVal, setHouseVal] = useState('');
  const [houseSec, setHouseSec] = useState(false);
  const [revealed, setRevealed] = useState({});
  const [copiedId, setCopiedId] = useState(null);

  const [expData, setExpData] = useState({ expenses: [], settlements: [] });
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expPaidBy, setExpPaidBy] = useState('');
  const [expSplitIds, setExpSplitIds] = useState([]);
  const [editingExpId, setEditingExpId] = useState(null);
  const [editExpTitle, setEditExpTitle] = useState('');
  const [editExpAmount, setEditExpAmount] = useState('');
  const [editExpPaidBy, setEditExpPaidBy] = useState('');
  const [editExpSplitIds, setEditExpSplitIds] = useState([]);
  const [confirmDelExpId, setConfirmDelExpId] = useState(null);
  const [removingExpIds, setRemovingExpIds] = useState(() => new Set());
  const [removingMsIds, setRemovingMsIds] = useState(() => new Set());
  const removingExpRef = useRef(new Set());
  const removingMsRef = useRef(new Set());
  const delTimersRef = useRef(new Set());
  const ciMountedRef = useRef(true);
  useEffect(() => {
    ciMountedRef.current = true;
    const timers = delTimersRef.current;
    return () => {
      ciMountedRef.current = false;
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  const [milestones, setMilestones] = useState([]);
  const [msIcon, setMsIcon] = useState('🎂');
  const [msTitle, setMsTitle] = useState('');
  const [msDate, setMsDate] = useState('');

  const [bucket, setBucket] = useState([]);
  const [bucketInput, setBucketInput] = useState('');

  const [rNick, setRNick] = useState('');
  const [rFolder, setRFolder] = useState('');
  const [rPinned, setRPinned] = useState(false);
  const [rMuted, setRMuted] = useState(false);
  const [savePulseSeq, fireSavePulse] = usePulse();
  const [mutePulseSeq, fireMutePulse] = usePulse();
  const [wpClearPulseSeq, fireWpClearPulse] = usePulse();
  const [rAlertPanic, setRAlertPanic] = useState(false);
  const [rTtl, setRTtl] = useState(0);
  const [attachInput, setAttachInput] = useState('');
  const [attachBusy, setAttachBusy] = useState(false);
  const [attachErr, setAttachErr] = useState('');
  const [savedMsg, setSavedMsg] = useState('');
  const [grpNameDraft, setGrpNameDraft] = useState('');
  const [addMemberIds, setAddMemberIds] = useState([]);
  const [grpBusy, setGrpBusy] = useState(false);
  const [confirmLeaveGrp, setConfirmLeaveGrp] = useState(false);
  const [wpBusy, setWpBusy] = useState(false);
  const [wpPrefs, setWpPrefs] = useState({ posX: 50, posY: 50, zoom: 1, dim: 35, speed: 1 });

  // Per-chat Mutual Online Surprise (moved here from Global Settings)
  const [burstArmed, setBurstArmed] = useState(false);
  const [burstEmoji, setBurstEmoji] = useState('✨');
  const [burstCaption, setBurstCaption] = useState('Both online ✨');
  const [burstCooldownMin, setBurstCooldownMin] = useState('15');
  const [burstLastAt, setBurstLastAt] = useState(0);
  const [burstPreview, setBurstPreview] = useState(null);

  const wpFileRef = useRef(null);
  const wpDragRef = useRef(null);
  const lastOpenKeyRef = useRef('');
  const sharedCacheRef = useRef(new Map());
  const sharedReqSeqRef = useRef(0);

  useEffect(() => {
    if (!open || !room) {
      lastOpenKeyRef.current = '';
      return;
    }
    const key = `${room.id}:${initialTab}`;
    if (lastOpenKeyRef.current !== key) {
      lastOpenKeyRef.current = key;
      const mapped = mapInitialTabs(initialTab);
      const nextTab = room.space_id ? (mapped.tab === 'settings' ? 'settings' : 'memories') : mapped.tab;
      setTab(nextTab);
      setConfirmLeaveGrp(false);
      setMemoriesSub(mapped.memSub);
      setSharedSub(mapped.shSub);
      setSavedMsg('');
      setEditingExpId(null);
      setConfirmDelExpId(null);
      const p = room.wallpaperPrefs || {};
      setWpPrefs({
        posX: Number.isFinite(Number(p.posX)) ? Number(p.posX) : 50,
        posY: Number.isFinite(Number(p.posY)) ? Number(p.posY) : 50,
        zoom: Number.isFinite(Number(p.zoom)) ? Number(p.zoom) : 1,
        dim: Number.isFinite(Number(p.dim)) ? Number(p.dim) : 35,
        speed: Number.isFinite(Number(p.speed)) ? Number(p.speed) : 1
      });
      setExpPaidBy(sv.me?.id || members[0]?.id || '');
      setExpSplitIds(members.map((m) => m.id));
      setRNick(room.nickname || '');
      setRFolder(room.folder || '');
      setRPinned(!!room.pinned_chat);
      setRMuted(!!room.muted);
      setRAlertPanic(!!room.alert_peer_panic);
      setRTtl(Number(room.default_ttl || 0));
      setGrpNameDraft(room.originalTitle || room.name || '');
      setAddMemberIds([]);
    }
  }, [open, room, initialTab, sv.me?.id, members]);

  useEffect(() => {
    if (!open || !roomId || !sv.me) return;
    const cfg = sv.me.prefs?.mutualBurstByRoom?.[roomId] || {};
    setBurstArmed(!!cfg.armed);
    setBurstEmoji(cfg.emoji || '✨');
    setBurstCaption(cfg.caption !== undefined ? cfg.caption : 'Both online ✨');
    setBurstCooldownMin(String(cfg.cooldownMinutes ?? 15));
    setBurstLastAt(Number(cfg.lastTriggeredAt || 0));
  }, [open, roomId, sv.me]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const loadShared = useCallback(async (kind) => {
    if (!roomId) return;
    const seq = ++sharedReqSeqRef.current;
    const cacheKey = `${roomId}:${kind}`;
    const cached = sharedCacheRef.current.get(cacheKey);
    if (cached) {
      setSharedMsgs(cached);
      setLoadingList(false);
    } else {
      setSharedMsgs([]);
      setLoadingList(true);
    }
    try {
      const r = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/shared?filter=${encodeURIComponent(kind)}&limit=80`, { cache: 'no-store' });
      const d = r.ok ? await r.json() : { messages: [] };
      const list = Array.isArray(d.messages) ? d.messages : [];
      sharedCacheRef.current.set(cacheKey, list);
      if (seq === sharedReqSeqRef.current) setSharedMsgs(list);
    } catch {} finally {
      if (seq === sharedReqSeqRef.current) setLoadingList(false);
    }
  }, [roomId]);

  const loadHouse = useCallback(async () => {
    if (!roomId) return;
    try { const d = await api.getHouseInfo(roomId); setHouseNotes(d.notes || []); } catch {}
  }, [roomId]);

  const loadExpenses = useCallback(async () => {
    if (!roomId || removingExpRef.current.size > 0) return;
    try {
      const d = await api.getExpenses(roomId);
      if (!ciMountedRef.current || removingExpRef.current.size > 0) return;
      setExpData({ expenses: d.expenses || [], settlements: d.settlements || [] });
    } catch {}
  }, [roomId]);

  const loadMilestones = useCallback(async () => {
    if (!roomId || removingMsRef.current.size > 0) return;
    try {
      const d = await api.getMilestones(roomId);
      if (!ciMountedRef.current || removingMsRef.current.size > 0) return;
      setMilestones(d.milestones || []);
    } catch {}
  }, [roomId]);

  const loadBucket = useCallback(async () => {
    if (!roomId) return;
    try { const d = await api.getBucket(roomId); setBucket(d.items || []); } catch {}
  }, [roomId]);

  useEffect(() => {
    if (!open || !roomId) return;
    loadMilestones();
    if (tab === 'overview') {
      loadExpenses();
    } else if (tab === 'memories') {
      loadShared(memoriesSub);
    } else if (tab === 'shared') {
      if (sharedSub === 'house') loadHouse();
      else if (sharedSub === 'bills') loadExpenses();
      else if (sharedSub === 'bucket') loadBucket();
    }
  }, [open, roomId, tab, memoriesSub, sharedSub, loadShared, loadHouse, loadExpenses, loadMilestones, loadBucket]);

  useEffect(() => {
    if (!open || !roomId) return;
    const u1 = sv.subscribeEvent('expenses:refresh', ({ roomId: rid }) => { if (rid === roomId) loadExpenses(); });
    const u2 = sv.subscribeEvent('houseinfo:refresh', ({ roomId: rid }) => { if (rid === roomId) loadHouse(); });
    const u3 = sv.subscribeEvent('milestones:refresh', ({ roomId: rid }) => { if (rid === roomId) loadMilestones(); });
    const u4 = sv.subscribeEvent('n1d:bucket:refresh', ({ roomId: rid }) => { if (rid === roomId) loadBucket(); });
    return () => { u1(); u2(); u3(); u4(); };
  }, [open, roomId, sv.subscribeEvent, loadExpenses, loadHouse, loadMilestones, loadBucket]);

  if (!room) return null;
  const isGroup = room.type === 'group';
  const isChannel = !!room.space_id;
  const online = room.peerId && sv.onlineUserIds.has(room.peerId);
  const copresence = sv.copresenceByRoom?.[room.id];
  const memberOpts = members.map((m) => ({ value: m.id, label: m.display_name }));

  let subtitle = room.isSaved ? 'Personal Sovereign Vault' : `${members.length} ${members.length === 1 ? 'member' : 'members'}`;
  if (sv.activeTypingUsers?.length > 0) subtitle = `${sv.activeTypingUsers.join(', ')} typing...`;
  else if (copresence?.active) subtitle = `Both viewing live (${copresence.count})`;
  else if (room.type === 'dm') subtitle = online ? 'Online now' : (fmtLastSeen(room.peerLastSeen) || (room.peerBio && room.peerBio !== 'Available' ? room.peerBio : 'Offline'));

  async function saveRoomSettings(e) {
    e.preventDefault();
    await api.updateRoomSettings(
      roomId,
      isChannel
        ? { muted: rMuted, default_ttl: Number(rTtl || 0) }
        : {
            nickname: rNick,
            folder: rFolder,
            pinned_chat: rPinned,
            muted: rMuted,
            alert_peer_panic: rAlertPanic,
            default_ttl: Number(rTtl || 0),
            ...(room.wallpaper ? { wallpaper_prefs: wpPrefs } : {})
          }
    );
    await sv.refreshBootstrap({ silent: true });
    fireSavePulse();
    setSavedMsg('Room settings saved!');
    setTimeout(() => setSavedMsg(''), 2000);
  }

  async function savePerChatBurst(patch = {}, msg = '') {
    if (!roomId) return;
    const prevMap = sv.me?.prefs?.mutualBurstByRoom || {};
    const nextCfg = {
      armed: patch.armed !== undefined ? patch.armed : burstArmed,
      emoji: ((patch.emoji !== undefined ? patch.emoji : burstEmoji) || '✨').trim().slice(0, 8),
      caption: String(patch.caption !== undefined ? patch.caption : burstCaption).trim().slice(0, 40),
      cooldownMinutes: Math.max(0, Number((patch.cooldownMinutes !== undefined ? patch.cooldownMinutes : burstCooldownMin) || 0)),
      lastTriggeredAt: burstLastAt || 0
    };
    try {
      await api.updateProfile({ prefs: { ...(sv.me?.prefs || {}), mutualBurstByRoom: { ...prevMap, [roomId]: nextCfg } } });
      await sv.refreshBootstrap({ silent: true });
      if (msg) {
        setSavedMsg(msg);
        setTimeout(() => setSavedMsg(''), 2200);
      }
    } catch {}
  }

  async function addExpense(e) {
    e.preventDefault();
    const amt = Number(expAmount);
    if (!expTitle.trim() || !(amt > 0) || expSplitIds.length === 0) return;
    const d = await api.addExpense(roomId, { title: expTitle.trim(), amount: amt, paidBy: expPaidBy || sv.me?.id, splitBetween: expSplitIds });
    setExpData({ expenses: d.expenses || [], settlements: d.settlements || [] });
    setExpTitle(''); setExpAmount('');
  }

  function startEditExp(ex) {
    setConfirmDelExpId(null);
    setEditingExpId(ex.id);
    setEditExpTitle(ex.title || '');
    setEditExpAmount(String(ex.amount || ''));
    setEditExpPaidBy(ex.paid_by || sv.me?.id || '');
    setEditExpSplitIds(Array.isArray(ex.split_between) && ex.split_between.length ? ex.split_between : members.map((m) => m.id));
  }

  async function saveEditExp(e, expId) {
    e.preventDefault();
    const amt = Number(editExpAmount);
    if (!editExpTitle.trim() || !(amt > 0) || editExpSplitIds.length === 0) return;
    const d = await api.updateExpense(roomId, expId, {
      title: editExpTitle.trim(),
      amount: amt,
      paidBy: editExpPaidBy,
      splitBetween: editExpSplitIds
    });
    setExpData({ expenses: d.expenses || [], settlements: d.settlements || [] });
    setEditingExpId(null);
  }

  async function waitRowCollapse() {
    const ms = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 0 : 240;
    if (!ms) return;
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        delTimersRef.current.delete(t);
        resolve();
      }, ms);
      delTimersRef.current.add(t);
    });
  }

  async function removeExp(expId) {
    if (removingExpRef.current.has(expId)) return;
    setConfirmDelExpId(null);
    removingExpRef.current.add(expId);
    setRemovingExpIds(new Set(removingExpRef.current));
    try {
      const [d] = await Promise.all([api.deleteExpense(roomId, expId), waitRowCollapse()]);
      removingExpRef.current.delete(expId);
      if (!ciMountedRef.current) return;
      setRemovingExpIds(new Set(removingExpRef.current));
      setExpData((prev) => ({
        ...prev,
        expenses: (prev.expenses || []).filter((x) => x.id !== expId),
        ...(removingExpRef.current.size === 0 ? { settlements: d.settlements || prev.settlements } : {})
      }));
      if (removingExpRef.current.size === 0) loadExpenses();
    } catch (err) {
      removingExpRef.current.delete(expId);
      if (ciMountedRef.current) setRemovingExpIds(new Set(removingExpRef.current));
      throw err;
    }
  }

  async function removeMilestone(msId) {
    if (removingMsRef.current.has(msId)) return;
    removingMsRef.current.add(msId);
    setRemovingMsIds(new Set(removingMsRef.current));
    try {
      await Promise.all([api.deleteMilestone(roomId, msId), waitRowCollapse()]);
      removingMsRef.current.delete(msId);
      if (!ciMountedRef.current) return;
      setRemovingMsIds(new Set(removingMsRef.current));
      setMilestones((prev) => prev.filter((x) => x.id !== msId));
      if (removingMsRef.current.size === 0) {
        loadMilestones();
      }
    } catch {
      removingMsRef.current.delete(msId);
      if (ciMountedRef.current) setRemovingMsIds(new Set(removingMsRef.current));
    }
  }

  const infoTabs = isChannel ? ['memories', 'settings'] : ['overview', 'memories', 'shared', 'settings'];
  const infoSwipe = useHorizontalSwipe({ items: infoTabs, active: tab, onChange: setTab });
  async function quickSaveSetting(patchBody, msg = '') {
    if (!roomId) return;
    await api.updateRoomSettings(roomId, patchBody);
    await sv.refreshBootstrap({ silent: true });
    if (msg) {
      setSavedMsg(msg);
      setTimeout(() => setSavedMsg(''), 2000);
    }
  }
  const nextMilestone = milestones[0] || null;
  const cdMin = Math.max(0, Number(burstCooldownMin || 0));
  const remMs = Math.max(0, cdMin * 60000 - (Date.now() - burstLastAt));
  const remMin = Math.ceil(remMs / 60000);
  const burstStatusTxt = burstArmed ? (remMs > 0 ? `Cooldown: ${remMin}m` : 'Armed') : 'Off';

  return (
    <FloatingPortal>
      <AnimatePresence>
        {open && (
          <motion.div
            className="v3-info-fullscreen"
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 18 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            {/* Pinned Top Bar (Back · Title · Close) */}
            <header className="v3-info-topbar">
              <button type="button" className="v3-settings-back-btn" onClick={onClose}>
                <ArrowLeft size={17} />
                <span>Back</span>
              </button>
              <div style={{ fontWeight: 720, fontSize: '0.96rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textAlign: 'center', flex: 1 }}>
                {isChannel ? `#${room.name}` : (room.title || room.name)}
              </div>
              <button type="button" className="v3-icon-btn" onClick={onClose} aria-label="Close">
                <X size={16} />
              </button>
            </header>

            <div className="v3-info-scroll" {...infoSwipe}>
              <div className="v3-info-inner">
                {/* Hero Card */}
                <div className="v3-settings-group" style={{ padding: '20px 16px', alignItems: 'center', textAlign: 'center' }}>
                  <div className="v3-info-avatar-wrap">
                    <Avatar
                      src={room.peerAvatar}
                      name={room.title || room.name}
                      size={74}
                      radius={22}
                      style={{ fontSize: '1.4rem', cursor: (!isChannel && !isGroup) || room.peerAvatar ? 'pointer' : 'default' }}
                      icon={room.isSaved ? <Pin size={26} /> : !room.peerAvatar && isGroup ? <Users size={26} /> : null}
                      onClick={(e) => {
                        if (room.isSaved && sv.me) {
                          setCardOrigin(captureOriginRect(e.currentTarget));
                          setCardMember({ ...sv.me, bio: sv.me.bio || 'Available' });
                        } else if (!isChannel && !isGroup && room.peerId) {
                          const peerUser = (sv.users || []).find((u) => u.id === room.peerId);
                          setCardOrigin(captureOriginRect(e.currentTarget));
                          setCardMember(peerUser || { id: room.peerId, display_name: room.title || room.name, username: room.peerUsername || '', avatar_url: room.peerAvatar, banner_url: room.peerBanner || null, bio: room.peerBio || 'Available' });
                        } else if (room.peerAvatar) {
                          onOpenLightbox?.({ url: room.peerAvatar, isVid: false });
                        }
                      }}
                      title={!isChannel && !isGroup ? 'View Profile Card' : (room.peerAvatar ? 'View full size' : undefined)}
                    />
                    {online && <span className="v3-online-dot" style={{ width: 14, height: 14 }} />}
                  </div>
                  <h2 style={{ margin: '10px 0 3px', fontSize: '1.18rem' }}>{isChannel ? `#${room.name}` : (room.title || room.name)}</h2>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{subtitle}</div>

                  <div style={{ display: 'flex', gap: 24, marginTop: 14, justifyContent: 'center' }}>
                    <button type="button" className="v3-info-hero-act" onClick={() => { onClose(); onSearch?.(); }}>
                      <Search size={17} /><span>Search / Date</span>
                    </button>
                    <button type="button" className="v3-info-hero-act" onClick={() => { onClose(); onOpenPinned?.(); }}>
                      <Pin size={17} /><span>Pinned</span>
                    </button>
                    <button
                      type="button"
                      className={`v3-info-hero-act ${room.muted ? 'active' : ''}`}
                      onClick={async () => {
                        await api.updateRoomSettings(roomId, { muted: !room.muted });
                        sv.refreshBootstrap({ silent: true });
                      }}
                    >
                      {room.muted ? <BellOff size={17} /> : <Bell size={17} />}
                      <span>{room.muted ? 'Unmute' : 'Mute'}</span>
                    </button>
                  </div>
                </div>

                {/* Unified Segmented Dock Tabs (Circle Channels get Media & Files + Channel Settings only) */}
                <div style={{ padding: '4px 0 12px' }}>
                  <SegmentedDock
                    compact
                    value={tab}
                    onChange={setTab}
                    options={isChannel
                      ? [
                          { value: 'memories', label: 'Media & Files' },
                          { value: 'settings', label: 'Channel Settings' }
                        ]
                      : [
                          { value: 'overview', label: 'Overview' },
                          { value: 'memories', label: 'Memories' },
                          { value: 'shared', label: 'Shared' },
                          { value: 'settings', label: 'Settings' }
                        ]}
                  />
                </div>

                <AnimatePresence mode="wait" initial={false}>
                <motion.div key={tab} {...tabMotion}>
                {!isChannel && tab === 'overview' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {room.type === 'dm' && room.peerIsPlaceholder && room.peerId && (
                      <div className="v3-settings-group">
                        <form
                          className="v3-settings-card-inner"
                          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (!attachInput.trim() || attachBusy) return;
                            setAttachBusy(true);
                            setAttachErr('');
                            try {
                              const res = await api.attachPlaceholderContact(room.peerId, attachInput.trim());
                              setAttachInput('');
                              await sv.refreshBootstrap({ silent: true });
                              if (sv.privateUnlocked) await sv.refreshPrivateBootstrap();
                              if (res?.roomId) sv.selectRoom(res.roomId);
                              setSavedMsg('Real User ID attached & history merged!');
                              setTimeout(() => setSavedMsg(''), 2500);
                            } catch (ex) {
                              setAttachErr(ex?.message || 'Could not attach user ID');
                            } finally {
                              setAttachBusy(false);
                            }
                          }}
                        >
                          <div style={{ fontWeight: 700, fontSize: '0.86rem', color: 'var(--accent-solid)' }}>
                            🔗 Blank Profile — Attach Real User ID
                          </div>
                          <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                            Link this blank contact to a real Kavach @username or User ID. All messages, media &amp; Private Sanctuary status will migrate automatically.
                          </div>
                          {(sv.users || []).filter((u) => !u.is_placeholder && u.id !== sv.me?.id).length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              {(sv.users || []).filter((u) => !u.is_placeholder && u.id !== sv.me?.id).map((u) => (
                                <button key={u.id} type="button" onClick={() => setAttachInput(u.id)} style={{ padding: '4px 9px', borderRadius: 999, border: attachInput === u.id ? '1px solid var(--accent-solid)' : '1px solid var(--border-glass)', background: attachInput === u.id ? 'rgba(128,128,128,0.22)' : 'transparent', color: 'var(--text-primary)', fontSize: '0.74rem', cursor: 'pointer', minHeight: 34, display: 'inline-flex', alignItems: 'center' }}>
                                  {u.display_name} (@{u.username})
                                </button>
                              ))}
                            </div>
                          )}
                          <div style={{ display: 'flex', gap: 8 }}>
                            <input
                              className="v3-input"
                              style={{ flex: 1 }}
                              placeholder="Enter @username or User ID..."
                              value={attachInput}
                              onChange={(e) => setAttachInput(e.target.value)}
                            />
                            <GlassButton type="submit" variant="primary" disabled={attachBusy || !attachInput.trim()}>
                              {attachBusy ? 'Linking...' : 'Attach'}
                            </GlassButton>
                          </div>
                          {attachErr && <div style={{ color: 'var(--danger)', fontSize: '0.76rem' }}>{attachErr}</div>}
                        </form>
                      </div>
                    )}
                    {/* Upcoming Event Preview Card */}
                    <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>UPCOMING EVENT</div>
                    <div className="v3-settings-group">
                      <div className="v3-settings-field-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                          <span className="v3-settings-icon" style={{ background: 'var(--accent-glow)', color: 'var(--accent-solid)' }}>
                            <CalendarHeart size={16} />
                          </span>
                          {nextMilestone ? (
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>{nextMilestone.icon} {nextMilestone.title}</div>
                              <div style={{ fontSize: '0.73rem', color: 'var(--accent-solid)' }}>
                                {nextMilestone.daysLeft === 0 ? '🎉 TODAY!' : nextMilestone.daysLeft === 1 ? '✨ Tomorrow!' : `In ${nextMilestone.daysLeft} days`} · {nextMilestone.event_date}
                              </div>
                            </div>
                          ) : (
                            <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>No upcoming events or birthdays added</div>
                          )}
                        </div>
                        <GlassButton
                          type="button"
                          style={{ padding: '5px 10px', fontSize: '0.74rem' }}
                          onClick={() => { setTab('shared'); setSharedSub('events'); }}
                        >
                          {nextMilestone ? 'All Events' : 'Add Event'}
                        </GlassButton>
                      </div>
                    </div>

                    {/* Quick Room Stats & Pinned Shortcut */}
                    {!room.isSaved && (
                      <>
                        <div className="v3-settings-group-label">ROOM SUMMARY</div>
                        <div className="v3-settings-group">
                          <div className="v3-settings-field-row">
                            <div>
                              <div style={{ fontWeight: 650, fontSize: '0.85rem' }}>Shared Bills Balance</div>
                              <div style={{ fontSize: '0.73rem', color: expData.settlements.length ? 'var(--accent-solid)' : 'var(--success)' }}>
                                {expData.settlements.length === 0
                                  ? 'All settled up'
                                  : `${expData.settlements[0].fromName} owes ${expData.settlements[0].toName} ₹${expData.settlements[0].amount}`}
                              </div>
                            </div>
                            <GlassButton type="button" style={{ padding: '5px 10px', fontSize: '0.74rem' }} onClick={() => { setTab('shared'); setSharedSub('bills'); }}>
                              Open Bills
                            </GlassButton>
                          </div>
                        </div>
                      </>
                    )}

                    {/* Per-Chat Mutual Online Surprise */}
                    {!room.isSaved && (
                      <>
                        <div className="v3-settings-group-label">MUTUAL ONLINE SURPRISE</div>
                        <div className="v3-settings-group">
                          <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                              <div>
                                <div style={{ fontWeight: 650, fontSize: '0.85rem' }}>Arm for This Chat</div>
                                <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                                  Subtle 15% burst when both come online; disarms once fired
                                </div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span className="v3-chip" style={{ fontSize: '0.68rem', padding: '2px 7px' }}>{burstStatusTxt}</span>
                                <PillSwitch
                                  checked={burstArmed}
                                  onChange={(val) => {
                                    setBurstArmed(val);
                                    savePerChatBurst({ armed: val }, val ? 'Mutual Surprise armed for this chat.' : 'Mutual Surprise turned off.');
                                  }}
                                  label="Arm Mutual Online Surprise"
                                />
                              </div>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr 82px', gap: 8 }}>
                              <div>
                                <div className="v3-micro-label">Emoji</div>
                                <input
                                  className="v3-input"
                                  style={{ textAlign: 'center', fontSize: '1.05rem', padding: '7px 6px' }}
                                  value={burstEmoji}
                                  maxLength={8}
                                  onChange={(e) => setBurstEmoji(e.target.value)}
                                  onBlur={() => savePerChatBurst()}
                                  placeholder="✨"
                                />
                              </div>
                              <div>
                                <div className="v3-micro-label">Banner Text</div>
                                <input
                                  className="v3-input"
                                  value={burstCaption}
                                  maxLength={40}
                                  onChange={(e) => setBurstCaption(e.target.value)}
                                  onBlur={() => savePerChatBurst()}
                                  placeholder="Both online ✨"
                                />
                              </div>
                              <div>
                                <div className="v3-micro-label">Cooldown (m)</div>
                                <input
                                  className="v3-input"
                                  type="number"
                                  min="0"
                                  max="10080"
                                  value={burstCooldownMin}
                                  onChange={(e) => setBurstCooldownMin(e.target.value)}
                                  onBlur={() => savePerChatBurst()}
                                  placeholder="15"
                                />
                              </div>
                            </div>

                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                              <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Auto-saves for this chat only</span>
                              <GlassButton
                                type="button"
                                style={{ padding: '5px 12px', fontSize: '0.74rem' }}
                                onClick={() => {
                                  setBurstPreview({ id: Date.now(), emoji: burstEmoji || '✨', caption: burstCaption });
                                  setTimeout(() => setBurstPreview(null), 2600);
                                }}
                              >
                                Preview
                              </GlassButton>
                            </div>
                          </div>
                        </div>
                      </>
                    )}

                    {/* Group / Channel Members inside Overview */}
                    {isGroup && (() => {
                      const myRole = members.find((m) => m.id === sv.me?.id)?.role;
                      const iAmAdmin = !isChannel && !!(sv.me?.is_admin || room.created_by === sv.me?.id || myRole === 'admin');
                      const memberIdSet = new Set(members.map((m) => m.id));
                      const addableContacts = (sv.users || []).filter((u) => !memberIdSet.has(u.id));
                      return (
                        <>
                          {iAmAdmin && (
                            <>
                              <div className="v3-settings-group-label">GROUP NAME</div>
                              <div className="v3-settings-group">
                                <form
                                  className="v3-settings-card-inner"
                                  style={{ display: 'flex', gap: 8 }}
                                  onSubmit={async (e) => {
                                    e.preventDefault();
                                    if (!grpNameDraft.trim() || grpBusy) return;
                                    setGrpBusy(true);
                                    try {
                                      await api.updateGroupName(roomId, grpNameDraft.trim());
                                      await sv.refreshBootstrap({ silent: true });
                                      setSavedMsg('Group name updated!');
                                      setTimeout(() => setSavedMsg(''), 2000);
                                    } finally { setGrpBusy(false); }
                                  }}
                                >
                                  <input className="v3-input" style={{ flex: 1 }} value={grpNameDraft} maxLength={40} onChange={(e) => setGrpNameDraft(e.target.value)} placeholder="Group name..." />
                                  <GlassButton type="submit" variant="primary" disabled={grpBusy || !grpNameDraft.trim()}>Rename</GlassButton>
                                </form>
                              </div>
                            </>
                          )}

                          <div className="v3-settings-group-label">MEMBERS (<OdometerNumber value={members.length} />)</div>
                          <div className="v3-settings-group">
                            {members.map((m) => {
                              const mAdmin = m.role === 'admin' || room.created_by === m.id;
                              const mOnline = sv.onlineUserIds.has(m.id);
                              const isMe = m.id === sv.me?.id;
                              return (
                                <div key={m.id} className="v3-settings-field-row">
                                  <div role="button" tabIndex={0} onClick={(e) => { setCardOrigin(captureOriginRect(e.currentTarget)); setCardMember(m); }} style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1, cursor: 'pointer' }}>
                                    <div className="v3-avatar-wrap">
                                      <Avatar src={m.avatar_url} name={m.display_name} size={36} radius={12} style={{ fontSize: '0.8rem' }} />
                                      {mOnline && <span className="v3-online-dot" />}
                                    </div>
                                    <div style={{ minWidth: 0 }}>
                                      <div style={{ fontWeight: 650, fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                          {m.display_name} {isMe ? '(You)' : ''}
                                        </span>
                                        {mAdmin && <span className="v3-chip active" style={{ fontSize: '0.64rem', padding: '1px 6px' }}>Admin</span>}
                                      </div>
                                      <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>@{m.username}</div>
                                    </div>
                                  </div>
                                  {iAmAdmin && !isMe && (
                                    <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                                      <button
                                        type="button"
                                        className="v3-icon-btn"
                                        style={{ width: 30, height: 30 }}
                                        title={mAdmin ? 'Demote to Member' : 'Make Admin'}
                                        onClick={async () => {
                                          await api.setGroupMemberRole(roomId, m.id, mAdmin ? 'member' : 'admin');
                                          await sv.refreshBootstrap({ silent: true });
                                        }}
                                      >
                                        <Shield size={13} color={mAdmin ? 'var(--accent-solid)' : 'currentColor'} />
                                      </button>
                                      <button
                                        type="button"
                                        className="v3-icon-btn"
                                        style={{ width: 30, height: 30 }}
                                        title="Remove from Group"
                                        onClick={async () => {
                                          await api.removeGroupMember(roomId, m.id);
                                          await sv.refreshBootstrap({ silent: true });
                                        }}
                                      >
                                        <UserMinus size={13} color="var(--danger)" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {iAmAdmin && addableContacts.length > 0 && (
                            <div className="v3-settings-group">
                              <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                <div className="v3-micro-label" style={{ marginBottom: 0 }}>ADD CONTACTS TO GROUP</div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                  {addableContacts.map((u) => {
                                    const sel = addMemberIds.includes(u.id);
                                    return (
                                      <button
                                        key={u.id}
                                        type="button"
                                        className={`v3-chip ${sel ? 'active' : ''}`}
                                        onClick={() => setAddMemberIds((p) => (p.includes(u.id) ? p.filter((x) => x !== u.id) : [...p, u.id]))}
                                      >
                                        {u.display_name} {sel ? '✓' : '+'}
                                      </button>
                                    );
                                  })}
                                </div>
                                <GlassButton
                                  type="button"
                                  variant="primary"
                                  disabled={grpBusy || addMemberIds.length === 0}
                                  onClick={async () => {
                                    setGrpBusy(true);
                                    try {
                                      await api.addGroupMembers(roomId, addMemberIds);
                                      setAddMemberIds([]);
                                      await sv.refreshBootstrap({ silent: true });
                                      setSavedMsg('Members added!');
                                      setTimeout(() => setSavedMsg(''), 2000);
                                    } finally { setGrpBusy(false); }
                                  }}
                                >
                                  <UserPlus size={14} /> Add Selected ({addMemberIds.length})
                                </GlassButton>
                              </div>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}

                {tab === 'memories' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <SegmentedDock
                      compact
                      variant="underline"
                      layoutId="ci-memories-sub"
                      value={memoriesSub}
                      onChange={setMemoriesSub}
                      options={[
                        { value: 'media', label: 'Media' },
                        { value: 'files', label: 'Files' },
                        { value: 'links', label: 'Links' }
                      ]}
                    />

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {loadingList && <div className="v3-muted-hint">Loading...</div>}
                        {!loadingList && sharedMsgs.length === 0 && <div className="v3-muted-hint">Nothing shared under {memoriesSub} yet.</div>}
                        {memoriesSub === 'media' ? (
                          <div className="v3-info-media-grid">
                            {sharedMsgs.map((m) => {
                              const isVid = (m.file_mime || '').startsWith('video/');
                              return (
                                <button key={m.id} type="button" className="v3-info-media-tile" onClick={() => onOpenLightbox?.({ url: m.media_url, isVid })}>
                                  {isVid ? <VideoPosterThumb posterUrl={m.poster_url} durationSec={m.duration_sec} /> : <img src={m.media_url} loading="lazy" alt="" />}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="v3-settings-group">
                            {sharedMsgs.map((m) => {
                              const u = String(m.content || '').match(/https?:\/\/[^\s]+/i);
                              return (
                                <a key={m.id} href={m.media_url || (u ? u[0] : '#')} target="_blank" rel="noreferrer" className="v3-settings-row" style={{ textDecoration: 'none', color: 'inherit' }}>
                                  <span className="v3-settings-icon" style={{ background: 'var(--bg-glass-subtle)', color: 'var(--accent-solid)' }}>
                                    {memoriesSub === 'links' ? <Link2 size={15} /> : <FileText size={15} />}
                                  </span>
                                  <span className="v3-settings-row-main">
                                    <span className="v3-settings-row-title" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                      {m.file_name || m.content}
                                    </span>
                                    <span className="v3-settings-row-sub">{m.sender_name}</span>
                                  </span>
                                </a>
                              );
                            })}
                          </div>
                        )}
                      </div>
                  </div>
                )}

                {!isChannel && tab === 'shared' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <SegmentedDock
                      compact
                      variant="underline"
                      layoutId="ci-shared-sub"
                      value={room.isSaved && sharedSub === 'bills' ? 'house' : sharedSub}
                      onChange={setSharedSub}
                      options={room.isSaved
                        ? [
                            { value: 'house', label: 'Vault' },
                            { value: 'events', label: 'Events' },
                            { value: 'bucket', label: 'Bucket' }
                          ]
                        : [
                            { value: 'house', label: 'Vault' },
                            { value: 'bills', label: 'Bills' },
                            { value: 'events', label: 'Events' },
                            { value: 'bucket', label: 'Bucket' }
                          ]}
                    />

                    {sharedSub === 'house' && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>ADD VAULT ENTRY</div>
                        <div className="v3-settings-group">
                          <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <div style={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: 8 }}>
                              <GlassSelect options={HOUSE_CATS} value={houseCat} onChange={setHouseCat} />
                              <input className="v3-input" placeholder="Label (e.g. Wi-Fi)..." value={houseLbl} onChange={(e) => setHouseLbl(e.target.value)} />
                            </div>
                            <input type={houseSec ? 'password' : 'text'} className="v3-input" placeholder="Value / Password..." value={houseVal} onChange={(e) => setHouseVal(e.target.value)} />
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <PillSwitch checked={houseSec} onChange={setHouseSec} label="Secret" />
                                <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>Hide as secret</span>
                              </div>
                              <GlassButton variant="primary" onClick={async () => {
                                if (!houseLbl.trim() || !houseVal.trim()) return;
                                await api.addHouseInfo(roomId, { category: houseCat, label: houseLbl.trim(), value: houseVal.trim(), isSecret: houseSec });
                                setHouseLbl(''); setHouseVal(''); setHouseSec(false); loadHouse();
                              }}>Add Entry</GlassButton>
                            </div>
                          </div>
                        </div>

                        <div className="v3-settings-group-label">SAVED HOUSE INFO</div>
                        <div className="v3-settings-group">
                          {houseNotes.length === 0 ? (
                            <div className="v3-muted-hint">Save Wi-Fi passwords, gate codes &amp; shared info here.</div>
                          ) : houseNotes.map((n) => (
                            <div key={n.id} className="v3-settings-field-row">
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--accent-solid)' }}>{n.category} • {n.label}</div>
                                <div style={{ fontSize: '0.86rem', marginTop: 2, wordBreak: 'break-word' }}>{n.is_secret && !revealed[n.id] ? '••••••••' : n.value}</div>
                              </div>
                              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                                {n.is_secret && <button type="button" className="v3-icon-btn" style={{ width: 30, height: 30 }} onClick={() => setRevealed((p) => ({ ...p, [n.id]: !p[n.id] }))}><Eye size={13} /></button>}
                                <button type="button" className="v3-icon-btn" style={{ width: 30, height: 30 }} onClick={() => { navigator.clipboard?.writeText(n.value); setCopiedId(n.id); setTimeout(() => setCopiedId(null), 1500); }}>
                                  {copiedId === n.id ? <Check size={13} color="var(--success)" className="v3-check-draw" /> : <Copy size={13} />}
                                </button>
                                <button type="button" className="v3-icon-btn" style={{ width: 30, height: 30 }} onClick={async () => { await api.deleteHouseInfo(roomId, n.id); loadHouse(); }}>
                                  <Trash2 size={13} color="var(--danger)" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {sharedSub === 'bills' && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>LOG NEW BILL</div>
                        <div className="v3-settings-group">
                          <form onSubmit={addExpense} className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <input className="v3-input" style={{ flex: 1 }} placeholder="Bill title (e.g. Dinner)..." value={expTitle} onChange={(e) => setExpTitle(e.target.value)} />
                              <input type="number" min="1" step="0.01" className="v3-input" style={{ width: 96 }} placeholder="₹ Amt" value={expAmount} onChange={(e) => setExpAmount(e.target.value)} />
                            </div>
                            {memberOpts.length > 0 && (
                              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>Paid by:</span>
                                <div style={{ flex: 1, minWidth: 130 }}><GlassSelect options={memberOpts} value={expPaidBy} onChange={setExpPaidBy} /></div>
                                <GlassButton type="submit" variant="primary">+ Log Bill</GlassButton>
                              </div>
                            )}
                            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                              {members.map((m) => (
                                <label key={m.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.76rem', cursor: 'pointer' }}>
                                  <input type="checkbox" checked={expSplitIds.includes(m.id)} onChange={(e) => setExpSplitIds((prev) => e.target.checked ? [...prev, m.id] : prev.filter((x) => x !== m.id))} />
                                  {m.display_name}
                                </label>
                              ))}
                            </div>
                          </form>
                        </div>

                        <GlassCard style={{ padding: 12 }}>
                          {expData.settlements.length === 0 ? (
                            <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--success)' }}>All settled up! 🎉</div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                              <div style={{ fontSize: '0.72rem', fontWeight: 750, color: 'var(--accent-solid)' }}>SETTLE UP SUMMARY</div>
                              {expData.settlements.map((s, idx) => (
                                <div key={idx} style={{ fontSize: '0.82rem' }}><strong>{s.fromName}</strong> owes <strong>{s.toName}</strong> <strong style={{ color: 'var(--accent-solid)' }}>₹{s.amount}</strong></div>
                              ))}
                              <GlassButton style={{ alignSelf: 'flex-start', marginTop: 4, padding: '5px 10px', fontSize: '0.75rem' }} onClick={async () => {
                                const d = await api.settleAllExpenses(roomId); setExpData({ expenses: d.expenses || [], settlements: d.settlements || [] });
                              }}>✓ Mark All Settled</GlassButton>
                            </div>
                          )}
                        </GlassCard>

                        <div className="v3-settings-group-label">BILL HISTORY</div>
                        <div className="v3-settings-group">
                          {expData.expenses.length === 0 ? (
                            <div className="v3-muted-hint">No bills logged yet.</div>
                          ) : expData.expenses.map((ex) => {
                            const isEditing = editingExpId === ex.id;
                            const isConfirmDel = confirmDelExpId === ex.id;
                            return (
                              <div key={ex.id} className={`v3-row-collapse v3-row-collapse-div${removingExpIds.has(ex.id) ? ' is-collapsing' : ''}`}>
                                <div className="v3-row-collapse-inner">
                                  <div className="v3-settings-field-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8, opacity: ex.settled && !isEditing ? 0.68 : 1 }}>
                                {isEditing ? (
                                  <form onSubmit={(e) => saveEditExp(e, ex.id)} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    <div style={{ display: 'flex', gap: 6 }}>
                                      <input className="v3-input" style={{ flex: 1 }} value={editExpTitle} onChange={(e) => setEditExpTitle(e.target.value)} placeholder="Bill title" />
                                      <input type="number" min="1" step="0.01" className="v3-input" style={{ width: 92 }} value={editExpAmount} onChange={(e) => setEditExpAmount(e.target.value)} placeholder="₹" />
                                    </div>
                                    {memberOpts.length > 0 && (
                                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                        <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>Paid by:</span>
                                        <div style={{ flex: 1 }}><GlassSelect options={memberOpts} value={editExpPaidBy} onChange={setEditExpPaidBy} /></div>
                                      </div>
                                    )}
                                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                                      {members.map((m) => (
                                        <label key={m.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.76rem', cursor: 'pointer' }}>
                                          <input type="checkbox" checked={editExpSplitIds.includes(m.id)} onChange={(e) => setEditExpSplitIds((prev) => e.target.checked ? [...prev, m.id] : prev.filter((x) => x !== m.id))} />
                                          {m.display_name}
                                        </label>
                                      ))}
                                    </div>
                                    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                                      <GlassButton type="button" onClick={() => setEditingExpId(null)} style={{ padding: '5px 10px', fontSize: '0.75rem' }}>Cancel</GlassButton>
                                      <GlassButton type="submit" variant="primary" style={{ padding: '5px 12px', fontSize: '0.75rem' }}>Save Bill</GlassButton>
                                    </div>
                                  </form>
                                ) : (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <div style={{ fontSize: '0.86rem', fontWeight: 700 }}>{ex.title} • <span style={{ color: 'var(--accent-solid)' }}>₹{ex.amount}</span></div>
                                      <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                                        Paid by {ex.paid_by_name} • Split: {(ex.split_names || []).join(', ')}
                                      </div>
                                      <div style={{ fontSize: '0.69rem', color: 'var(--text-muted)', marginTop: 1 }}>
                                        Logged by {ex.logged_by_name || ex.paid_by_name}
                                      </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                                      <button type="button" className="v3-icon-btn" style={{ width: 30, height: 30 }} onClick={() => startEditExp(ex)} title="Edit Bill" aria-label="Edit Bill">
                                        <Edit3 size={13} />
                                      </button>
                                      {isConfirmDel ? (
                                        <GlassButton type="button" variant="danger" style={{ padding: '4px 8px', fontSize: '0.72rem' }} onClick={() => removeExp(ex.id)}>
                                          Confirm
                                        </GlassButton>
                                      ) : (
                                        <button type="button" className="v3-icon-btn" style={{ width: 30, height: 30 }} onClick={() => setConfirmDelExpId(ex.id)} title="Delete Bill" aria-label="Delete Bill">
                                          <Trash2 size={13} color="var(--danger)" />
                                        </button>
                                      )}
                                      <GlassButton variant={ex.settled ? 'default' : 'primary'} style={{ fontSize: '0.73rem', padding: '5px 9px' }} onClick={async () => {
                                        const d = await api.settleExpense(roomId, ex.id); setExpData({ expenses: d.expenses || [], settlements: d.settlements || [] });
                                      }}>
                                        {ex.settled ? 'Settled ✓' : 'Settle'}
                                      </GlassButton>
                                    </div>
                                  </div>
                                )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {sharedSub === 'events' && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>ADD EVENT OR COUNTDOWN</div>
                        <div className="v3-settings-group">
                          <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <input className="v3-input" style={{ width: 52, textAlign: 'center' }} value={msIcon} onChange={(e) => setMsIcon(e.target.value)} />
                              <input className="v3-input" style={{ flex: 1 }} placeholder="Birthday, Anniversary..." value={msTitle} onChange={(e) => setMsTitle(e.target.value)} />
                            </div>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <input type="date" className="v3-input" style={{ flex: 1 }} value={msDate} onChange={(e) => setMsDate(e.target.value)} />
                              <GlassButton variant="primary" onClick={async () => {
                                if (!msTitle.trim() || !msDate) return;
                                await api.addMilestone(roomId, { title: msTitle.trim(), eventDate: msDate, icon: msIcon || '🎂' });
                                setMsTitle(''); setMsDate(''); loadMilestones();
                              }}>Add</GlassButton>
                            </div>
                          </div>
                        </div>

                        <div className="v3-settings-group-label">UPCOMING MILESTONES</div>
                        <div className="v3-settings-group">
                          {milestones.length === 0 ? (
                            <div className="v3-muted-hint">Add dates for a live countdown banner in chat.</div>
                          ) : milestones.map((m) => (
                            <div key={m.id} className={`v3-row-collapse v3-row-collapse-div${removingMsIds.has(m.id) ? ' is-collapsing' : ''}`}>
                              <div className="v3-row-collapse-inner">
                                <div className="v3-settings-field-row">
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: '0.86rem', fontWeight: 700 }}>{m.icon} {m.title}</div>
                                <div style={{ fontSize: '0.73rem', color: 'var(--accent-solid)' }}>
                                  {m.daysLeft === 0 ? '🎉 TODAY!' : m.daysLeft === 1 ? '✨ Tomorrow!' : `In ${m.daysLeft} days`} <span style={{ color: 'var(--text-muted)' }}>({m.event_date})</span>
                                </div>
                              </div>
                              <button type="button" className="v3-icon-btn" style={{ width: 30, height: 30 }} onClick={() => removeMilestone(m.id)}>
                                <Trash2 size={13} color="var(--danger)" />
                              </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {sharedSub === 'bucket' && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>ADD SHARED IDEA</div>
                        <div className="v3-settings-group">
                          <form
                            className="v3-settings-card-inner"
                            style={{ display: 'flex', gap: 6 }}
                            onSubmit={async (e) => {
                              e.preventDefault();
                              if (!bucketInput.trim()) return;
                              await api.addBucket(roomId, bucketInput.trim());
                              setBucketInput(''); loadBucket();
                            }}
                          >
                            <input className="v3-input" style={{ flex: 1 }} placeholder="Add shared wish / trip / idea..." value={bucketInput} onChange={(e) => setBucketInput(e.target.value)} />
                            <GlassButton type="submit" variant="primary">+ Add</GlassButton>
                          </form>
                        </div>

                        <div className="v3-settings-group-label">BUCKET LIST</div>
                        <div className="v3-settings-group">
                          {bucket.length === 0 ? (
                            <div className="v3-muted-hint">🚪 Add your shared bucket list ideas above.</div>
                          ) : bucket.map((it) => (
                            <div key={it.id} className="v3-settings-field-row">
                              <label style={{ display: 'flex', gap: 8, alignItems: 'center', flex: 1, cursor: 'pointer' }}>
                                <input type="checkbox" checked={!!it.done} onChange={async () => { await api.toggleBucket(roomId, it.id); loadBucket(); }} />
                                <span style={{ fontSize: '0.86rem', textDecoration: it.done ? 'line-through' : 'none', opacity: it.done ? 0.6 : 1 }}>{it.item}</span>
                              </label>
                              <button type="button" className="v3-icon-btn" style={{ width: 30, height: 30 }} onClick={async () => { await api.deleteBucket(roomId, it.id); loadBucket(); }}>
                                <Trash2 size={13} color="var(--danger)" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {tab === 'settings' && (
                  <form onSubmit={saveRoomSettings} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {!isChannel && (
                      <>
                        <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>CONVERSATION IDENTITY</div>
                        <div className="v3-settings-group">
                          <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                            <div>
                              <div className="v3-micro-label">Custom Nickname</div>
                              <input className="v3-input" value={rNick} onChange={(e) => setRNick(e.target.value)} maxLength={40} placeholder={room.originalTitle || room.name} />
                            </div>
                            <div>
                              <div className="v3-micro-label">Folder Label</div>
                              <input className="v3-input" value={rFolder} onChange={(e) => setRFolder(e.target.value)} maxLength={24} placeholder="e.g. Family, Work" />
                            </div>
                          </div>
                        </div>
                      </>
                    )}

                    <div className="v3-settings-group-label" style={isChannel ? { paddingTop: 0 } : undefined}>
                      {isChannel ? 'CHANNEL MUTE & TIMER' : 'VISIBILITY & SAFETY'}
                    </div>
                    <div className="v3-settings-group">
                      <div className="v3-settings-field-row" style={{ gap: 12 }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Default Disappearing Timer</div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Auto-expire messages after seen</div>
                        </div>
                        <div style={{ width: 'min(48%, 175px)', flexShrink: 0 }}><GlassSelect options={TTL_OPTIONS} value={rTtl} onChange={(v) => { const n = Number(v); setRTtl(n); quickSaveSetting({ default_ttl: n }, 'Disappearing timer updated'); }} /></div>
                      </div>
                      {!isChannel && (
                        <div className="v3-settings-field-row">
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Pin Conversation</div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Keep at top of Chats list</div>
                          </div>
                          <PillSwitch checked={rPinned} onChange={(v) => { setRPinned(v); quickSaveSetting({ pinned_chat: v }, v ? 'Pinned conversation' : 'Unpinned conversation'); }} label="Pin Conversation" />
                        </div>
                      )}
                      <div className="v3-settings-field-row">
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Mute Notifications</div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                            {isChannel ? 'Silence push alerts for this channel' : 'Silence push alerts for this chat'}
                          </div>
                        </div>
                        <PillSwitch checked={rMuted} onChange={(v) => { setRMuted(v); fireMutePulse(); quickSaveSetting({ muted: v }, v ? 'Notifications muted' : 'Notifications unmuted'); }} label="Mute Notifications" pulseSeq={mutePulseSeq} />
                      </div>
                      {!room.isSaved && !isChannel && (
                        <div className="v3-settings-field-row">
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Override Global Flip-to-Panic Alert</div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                              Always alert peer in this chat when you flip face-down (overrides Global Default)
                            </div>
                          </div>
                          <PillSwitch checked={rAlertPanic} onChange={(v) => { setRAlertPanic(v); quickSaveSetting({ alert_peer_panic: v }, v ? 'Peer panic override enabled' : 'Peer panic override disabled'); }} label="Override Global Flip-to-Panic Alert" />
                        </div>
                      )}
                      {sv.privateUnlocked && !room.isSaved && !isChannel && (
                        <div className="v3-settings-field-row">
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>{room.is_private ? 'In Private Sanctuary' : 'Move to Private Sanctuary'}</div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Hide from main Chats, Search, Badges &amp; Call history</div>
                          </div>
                          <PillSwitch
                            checked={!!room.is_private}
                            onChange={async (next) => {
                              await api.moveToVault('room', room.id, next, sv.privateToken);
                              await sv.refreshBootstrap({ silent: true });
                              await sv.refreshPrivateBootstrap();
                              onClose?.();
                            }}
                            label="Move to Private Sanctuary"
                          />
                        </div>
                      )}
                    </div>

                    {!isChannel && (<>
                    <div className="v3-settings-group-label">SHARED CHAT WALLPAPER</div>
                    <div className="v3-settings-group">
                      <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                          <div>
                            <div style={{ fontWeight: 650, fontSize: '0.86rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                              <Image size={15} color="var(--accent-solid)" /> Custom Wallpaper
                            </div>
                            <div style={{ fontSize: '0.71rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                              Visible to everyone in this chat.
                            </div>
                          </div>
                          <div className="v3-pulse-host" style={{ display: 'flex', gap: 6, borderRadius: 'var(--radius-md)' }}>
                            <PulseWave seq={wpClearPulseSeq} />
                            <input
                              ref={wpFileRef}
                              type="file"
                              accept="image/*,video/mp4,video/webm,video/quicktime"
                              style={{ display: 'none' }}
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                setWpBusy(true);
                                try {
                                  await api.uploadRoomWallpaper(roomId, file);
                                  if (sv.me?.theme?.wallpaperOverrideMode === 'theme_default') {
                                    await api.updateTheme({ ...sv.me.theme, wallpaperOverrideMode: 'keep_chat' }).catch(() => {});
                                  }
                                  setWpPrefs({ posX: 50, posY: 50, zoom: 1, dim: 35, speed: 1 });
                                  await sv.refreshBootstrap({ silent: true });
                                  setSavedMsg('Shared wallpaper updated for everyone!');
                                  setTimeout(() => setSavedMsg(''), 2200);
                                } finally {
                                  setWpBusy(false);
                                }
                              }}
                            />
                            <GlassButton type="button" disabled={wpBusy} onClick={() => wpFileRef.current?.click()} style={{ padding: '6px 10px', fontSize: '0.76rem' }}>
                              {wpBusy ? 'Uploading...' : (room.wallpaper ? 'Upload New' : 'Photo / GIF / Video')}
                            </GlassButton>
                            {room.wallpaper && (
                              <GlassButton
                                type="button"
                                disabled={wpBusy}
                                onClick={async () => {
                                  setWpBusy(true);
                                  try {
                                    await api.updateRoomSettings(roomId, { clearWallpaper: true });
                                    setWpPrefs({ posX: 50, posY: 50, zoom: 1, dim: 35, speed: 1 });
                                    await sv.refreshBootstrap({ silent: true });
                                    fireWpClearPulse();
                                      setSavedMsg('Shared wallpaper cleared.');
                                    setTimeout(() => setSavedMsg(''), 2200);
                                  } finally {
                                    setWpBusy(false);
                                  }
                                }}
                                style={{ padding: '6px 10px', fontSize: '0.76rem', color: 'var(--danger)' }}
                              >
                                Clear
                              </GlassButton>
                            )}
                          </div>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div style={{ fontSize: '0.73rem', fontWeight: 650, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 5 }}>
                            <Sparkles size={13} color="var(--accent-solid)" /> Live Glass Wallpapers
                          </div>
                          <div className="v3-wp-preset-grid">
                            {LIVE_WALLPAPER_PRESETS.map((p) => {
                              const key = `live:${p.id}`;
                              const active = room.wallpaper === key;
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  disabled={wpBusy}
                                  className={`v3-wp-preset-card ${active ? 'active' : ''}`}
                                  onClick={async () => {
                                    setWpBusy(true);
                                    try {
                                      await api.updateRoomSettings(roomId, { liveWallpaper: p.id, wallpaper_prefs: wpPrefs });
                                      await sv.refreshBootstrap({ silent: true });
                                      setSavedMsg(`${p.name} live wallpaper active!`);
                                      setTimeout(() => setSavedMsg(''), 2000);
                                    } finally {
                                      setWpBusy(false);
                                    }
                                  }}
                                >
                                  <div className={`v3-live-wp v3-live-wp--${p.id}`}>
                                    <div className="v3-live-orb a" />
                                    <div className="v3-live-orb b" />
                                  </div>
                                  <span className="v3-wp-preset-label">{p.name}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {room.wallpaper && String(room.wallpaper).startsWith('live:') && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <div style={{ position: 'relative', width: '100%', height: 110, borderRadius: 12, overflow: 'hidden', border: '1px solid var(--border-glass-strong)' }}>
                              <LiveWallpaperLayer wallpaper={room.wallpaper} wallpaperType="live" wallpaperPrefs={wpPrefs} />
                              <div style={{ position: 'absolute', left: 8, bottom: 8, zIndex: 2, padding: '3px 8px', borderRadius: 99, background: 'rgba(15,23,42,0.72)', color: '#fff', fontSize: '0.7rem' }}>
                                Live Preview ({wpPrefs.speed.toFixed(1)}x • {wpPrefs.dim}% dim)
                              </div>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                              <label style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                                Motion ({wpPrefs.speed.toFixed(1)}x)
                                <input type="range" min="0.5" max="2" step="0.1" value={wpPrefs.speed} onChange={(e) => setWpPrefs((c) => ({ ...c, speed: Number(e.target.value) }))} />
                              </label>
                              <label style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                                Dim ({wpPrefs.dim}%)
                                <input type="range" min="0" max="75" step="5" value={wpPrefs.dim} onChange={(e) => setWpPrefs((c) => ({ ...c, dim: Number(e.target.value) }))} />
                              </label>
                            </div>
                            <GlassButton
                              type="button"
                              disabled={wpBusy}
                              onClick={async () => {
                                setWpBusy(true);
                                try {
                                  await api.updateRoomSettings(roomId, { wallpaper_prefs: wpPrefs });
                                  await sv.refreshBootstrap({ silent: true });
                                  setSavedMsg('Live wallpaper tuning saved for all!');
                                  setTimeout(() => setSavedMsg(''), 2200);
                                } finally {
                                  setWpBusy(false);
                                }
                              }}
                              style={{ padding: '6px 12px', fontSize: '0.76rem' }}
                            >
                              Apply Live Tuning
                            </GlassButton>
                          </div>
                        )}

                        {room.wallpaper && !String(room.wallpaper).startsWith('live:') && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <div
                              style={{
                                position: 'relative',
                                width: '100%',
                                height: 150,
                                borderRadius: 12,
                                overflow: 'hidden',
                                border: '1px solid var(--border-glass-strong)',
                                touchAction: 'none',
                                cursor: 'grab',
                                userSelect: 'none'
                              }}
                              onPointerDown={(e) => {
                                e.currentTarget.setPointerCapture(e.pointerId);
                                wpDragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, px: wpPrefs.posX, py: wpPrefs.posY };
                              }}
                              onPointerMove={(e) => {
                                const d = wpDragRef.current;
                                if (!d || d.id !== e.pointerId) return;
                                const dx = e.clientX - d.x;
                                const dy = e.clientY - d.y;
                                setWpPrefs((cur) => ({
                                  ...cur,
                                  posX: Math.round(Math.min(100, Math.max(0, d.px - dx * 0.45)) * 10) / 10,
                                  posY: Math.round(Math.min(100, Math.max(0, d.py - dy * 0.45)) * 10) / 10
                                }));
                              }}
                              onPointerUp={(e) => {
                                if (wpDragRef.current?.id === e.pointerId) wpDragRef.current = null;
                              }}
                              onPointerCancel={() => { wpDragRef.current = null; }}
                            >
                              {isVideoWallpaperUrl(room.wallpaper, room.wallpaperType) ? (
                                <video
                                  src={room.wallpaper}
                                  autoPlay
                                  loop
                                  muted
                                  playsInline
                                  style={{
                                    width: '100%',
                                    height: '100%',
                                    objectFit: 'cover',
                                    objectPosition: `${wpPrefs.posX}% ${wpPrefs.posY}%`,
                                    transform: `scale(${wpPrefs.zoom})`,
                                    transformOrigin: `${wpPrefs.posX}% ${wpPrefs.posY}%`,
                                    pointerEvents: 'none',
                                    display: 'block'
                                  }}
                                />
                              ) : (
                                <img
                                  src={room.wallpaper}
                                  alt="Tailor wallpaper"
                                  draggable={false}
                                  style={{
                                    width: '100%',
                                    height: '100%',
                                    objectFit: 'cover',
                                    objectPosition: `${wpPrefs.posX}% ${wpPrefs.posY}%`,
                                    transform: `scale(${wpPrefs.zoom})`,
                                    transformOrigin: `${wpPrefs.posX}% ${wpPrefs.posY}%`,
                                    pointerEvents: 'none',
                                    display: 'block'
                                  }}
                                />
                              )}
                              <div style={{ position: 'absolute', inset: 0, background: '#07090e', opacity: wpPrefs.dim / 100, pointerEvents: 'none' }} />
                              <div style={{ position: 'absolute', left: 8, bottom: 8, padding: '3px 8px', borderRadius: 99, background: 'rgba(15,23,42,0.72)', color: '#fff', fontSize: '0.7rem', pointerEvents: 'none' }}>
                                Drag to frame ({Math.round(wpPrefs.posX)}%, {Math.round(wpPrefs.posY)}%)
                              </div>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                              <label style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                                Zoom ({wpPrefs.zoom.toFixed(2)}x)
                                <input type="range" min="1" max="2.2" step="0.05" value={wpPrefs.zoom} onChange={(e) => setWpPrefs((c) => ({ ...c, zoom: Number(e.target.value) }))} />
                              </label>
                              <label style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                                Dim ({wpPrefs.dim}%)
                                <input type="range" min="0" max="75" step="5" value={wpPrefs.dim} onChange={(e) => setWpPrefs((c) => ({ ...c, dim: Number(e.target.value) }))} />
                              </label>
                            </div>
                            <div style={{ display: 'flex', gap: 8 }}>
                              <GlassButton type="button" onClick={() => setWpPrefs({ posX: 50, posY: 50, zoom: 1, dim: 35, speed: 1 })} style={{ padding: '6px 10px', fontSize: '0.76rem' }}>
                                Reset
                              </GlassButton>
                              <GlassButton
                                type="button"
                                disabled={wpBusy}
                                onClick={async () => {
                                  setWpBusy(true);
                                  try {
                                    await api.updateRoomSettings(roomId, { wallpaper_prefs: wpPrefs });
                                    await sv.refreshBootstrap({ silent: true });
                                    setSavedMsg('Wallpaper framing locked for everyone!');
                                    setTimeout(() => setSavedMsg(''), 2200);
                                  } finally {
                                    setWpBusy(false);
                                  }
                                }}
                                style={{ padding: '6px 12px', fontSize: '0.76rem', flex: 1 }}
                              >
                                Save Framing
                              </GlassButton>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    </>)}

                    <GlassButton type="submit" variant="primary" pulseSeq={savePulseSeq}>
                      {isChannel ? 'Save Channel Settings' : 'Save Room Settings'}
                    </GlassButton>
                    {savedMsg && <div style={{ textAlign: 'center', fontSize: '0.82rem', color: 'var(--success)', fontWeight: 700 }}>{savedMsg}</div>}

                    {isGroup && !isChannel && (
                      !confirmLeaveGrp ? (
                        <GlassButton type="button" variant="danger" onClick={() => setConfirmLeaveGrp(true)}>
                          <LogOut size={15} /> Leave Group
                        </GlassButton>
                      ) : (
                        <GlassButton
                          type="button"
                          variant="danger"
                          onClick={async () => {
                            await api.leaveGroup(roomId);
                            await sv.refreshBootstrap({ silent: true });
                            sv.selectRoom(null);
                            onClose?.();
                          }}
                        >
                          <LogOut size={15} /> Confirm Leave Group
                        </GlassButton>
                      )
                    )}
                  </form>
                )}
                </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {burstPreview && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 560, pointerEvents: 'none', background: 'transparent' }}>
          <MutualOnlineOverlay burst={burstPreview} />
        </div>
      )}
      <MemberProfileCard member={liveCardMember} origin={cardOrigin} onClose={() => setCardMember(null)} onViewAvatar={(url) => onOpenLightbox?.({ url, isVid: false })} />
    </FloatingPortal>
  );
}
