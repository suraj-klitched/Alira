import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MemberProfileCard, captureOriginRect } from './MemberProfileCard';
import { TerminalDecodeText } from './ui/TerminalDecode';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useActiveSkin, useSkinMotion } from '../styles/motion';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
  BellOff,
  Bookmark,
  Calendar,
  Camera,
  Clock,
  Copy,
  Download,
  Edit3,
  Eye,
  FileText,
  Film,
  Forward,
  Gamepad2,
  Image as ImageIcon,
  Info,
  Keyboard,
  MapPin,
  MoreVertical,
  Mic,
  Paperclip,
  Phone,
  Pin,
  Plus,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Smile,
  Sparkles,
  Sticker,
  Ticket,
  Trash2,
  Users,
  Vibrate,
  Video,
  Volume2,
  Wallet,
  X,
  Zap
} from 'lucide-react';
import { api } from '../lib/api';
import { checkImageSensitiveBlob, hasAutoBlurSupport } from '../lib/nativeBridge';
import { applyInlineFormat, computeNextListLine, indentActiveLines, renderComposerMirror } from '../lib/richText';
import { triggerHaptic } from '../lib/haptics';
import { triggerFeedback } from '../lib/soundFx';
import { isDesktopPointer } from '../lib/biometrics';
import { useBackLayer } from '../lib/backStack';
import { initialsOf } from '../lib/initials';
import { Avatar, FloatingPopover, FloatingPortal, GlassButton, GlassSelect, GlassSheet } from './ui/GlassControls';
import { MessageRow } from './MessageRow';
import { VoiceRecorderBar } from './VoiceRecorderBar';
import { InstantSnapModal } from './InstantSnapModal';
import { MediaEditorModal } from './MediaEditorModal';
import { StickersGifsSheet, invalidateStickersRamCache } from './StickersGifsSheet';
import { ChatInfoModal } from './ChatInfoModal';
import { LiveWallpaperLayer } from './LiveWallpaperLayer';
import { EmojiPickerGrid } from './EmojiPickerGrid';
import { NeonTraceCanvas } from './NeonTraceCanvas';
import { MutualOnlineOverlay } from './MutualOnlineOverlay';
import { CodeEmojiModal } from './CodeEmojiModal';
import { HapticPingsModal } from './HapticPingsModal';
import { normalizeCodeEmojis, normalizeHapticPings } from '../lib/n1cPrefs';

const QUICK_EMOJIS = ['❤️', '🔥', '😂', '👍', '😮', '🙏'];

const DEFAULT_PINGS = [
  'Reached safely ✅',
  'On my way 🚗',
  'Call me when free 📞',
  'Thinking of you 💛'
];

const TTL_OPTIONS = [
  { value: 0, label: 'Off (Keep in Vault)' },
  { value: 30, label: '30 seconds after seen' },
  { value: 300, label: '5 minutes after seen' },
  { value: 3600, label: '1 hour after seen' },
  { value: 86400, label: '24 hours after seen' }
];

function fmtTime(ts) {
  return ts ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
}

function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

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

const _ramDrafts = new Map();
export function clearAllRamDrafts() {
  _ramDrafts.clear();
  try { window.dispatchEvent(new CustomEvent('alira:drafts-cleared')); } catch {}
}

export function ChatStage({ sv, curtainLocked = false, onBack, onOpenFeature, onStartCall, watchActive = false, sharedIntent = null, onConsumeSharedIntent, onStartWatchMedia }) {
  const [infoOpen, setInfoOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [msgInfoData, setMsgInfoData] = useState(null);
  const [pressPos, setPressPos] = useState(null);
  const [reactPickerMsg, setReactPickerMsg] = useState(null);
  const [infoTab, setInfoTab] = useState('shared');
  const [topMilestone, setTopMilestone] = useState(null);
  const [dismissedMs, setDismissedMs] = useState(() => new Set());
  const openInfoHub = useCallback((t = 'shared') => { setInfoTab(t); setInfoOpen(true); }, []);
  const room = sv.activeRoom;
  const myId = sv.me?.id;
  const [profileCardTarget, setProfileCardTarget] = useState(null);
  const activeSkin = useActiveSkin();
  const { springUi, tab: tabMotion } = useSkinMotion();
  const clearClipIfUnused = ('clipPath' in (tabMotion?.animate || {})) ? undefined : 'none';
  const clearFilterIfUnused = ('filter' in (tabMotion?.animate || {})) ? undefined : 'none';
  const reducedMotion = useReducedMotion();
  useBackLayer(!!profileCardTarget, () => setProfileCardTarget(null), 'cs-profile-card');

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [captureMode, setCaptureMode] = useState('voice'); // voice | camera
  const [actionHint, setActionHint] = useState('');
  const [stickerSounds, setStickerSounds] = useState({});
  const [replyTo, setReplyTo] = useState(null);
  const [editingMsg, setEditingMsg] = useState(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [editorFiles, setEditorFiles] = useState(null);
  const [sharedDocConfirm, setSharedDocConfirm] = useState(null);
  const [sharedDocCaption, setSharedDocCaption] = useState('');
  const [sharedDocVo, setSharedDocVo] = useState(false);
  const [sharedDocSpoiler, setSharedDocSpoiler] = useState(false);
  const [sharedYtBanner, setSharedYtBanner] = useState(null);
  const [snapOpen, setSnapOpen] = useState(false);
  const [stickersOpen, setStickersOpen] = useState(false);
  useBackLayer(stickersOpen, () => setStickersOpen(false), 'stickers-tray');
  const [showPings, setShowPings] = useState(false);
  const [editPingsOpen, setEditPingsOpen] = useState(false);
  const [pingsDraft, setPingsDraft] = useState('');

  const [ttlSeconds, setTtlSeconds] = useState(0);
  const [isSpoiler, setIsSpoiler] = useState(false);
  const [viewOnceMode, setViewOnceMode] = useState(false);
  const [silentMode, setSilentMode] = useState(false);

  const [inlineSearchOpen, setInlineSearchOpen] = useState(false);
  const [inlineSearchQ, setInlineSearchQ] = useState('');
  const [inlineSearchHits, setInlineSearchHits] = useState([]);
  const [inlineSearchIdx, setInlineSearchIdx] = useState(0);
  const [inlineSearchBusy, setInlineSearchBusy] = useState(false);
  const [inlineSearchedOnce, setInlineSearchedOnce] = useState(false);
  const [pendingJumpId, setPendingJumpId] = useState(null);

  const [sendMenuOpen, setSendMenuOpen] = useState(false);
  const [scheduleDt, setScheduleDt] = useState('');
  const [scheduledList, setScheduledList] = useState([]);
  const [schedSheetOpen, setSchedSheetOpen] = useState(false);
  const [locBusy, setLocBusy] = useState(false);

  const [pollOpen, setPollOpen] = useState(false);
  const [pollQ, setPollQ] = useState('');
  const [pollOpts, setPollOpts] = useState(['', '']);
  const [pollMulti, setPollMulti] = useState(false);

  const [mentionQuery, setMentionQuery] = useState(null);
  const [mentionIds, setMentionIds] = useState([]);
  const [forwardMsg, setForwardMsg] = useState(null);
  const [lightboxUrl, setLightboxUrl] = useState('');
  const [viewOnceData, setViewOnceData] = useState(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [searchHits, setSearchHits] = useState([]);
  const [jumpDate, setJumpDate] = useState('');
  const [jumping, setJumping] = useState(false);
  const [voHolding, setVoHolding] = useState(false);

  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [pinnedMsgs, setPinnedMsgs] = useState([]);



  const [myCodeEmoji, setMyCodeEmoji] = useState('');
  const [peerCodeEmoji, setPeerCodeEmoji] = useState(null);
  const [meaningPill, setMeaningPill] = useState('');
  const [codeModalOpen, setCodeModalOpen] = useState(false);
  const [hapticPopOpen, setHapticPopOpen] = useState(false);
  const [hapticModalOpen, setHapticModalOpen] = useState(false);
  const [traceActive, setTraceActive] = useState(false);
  const [mutualBurst, setMutualBurst] = useState(null);

  const [toasts, setToasts] = useState([]);
  const toastSeqRef = useRef(0);
  const toastTimersRef = useRef(new Set());
  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [scrolledNewCount, setScrolledNewCount] = useState(0);
  const [pendingMentionIds, setPendingMentionIds] = useState([]);
  const [bgUploads, setBgUploads] = useState([]);
  const streamStageRef = useRef(null);
  const composerWrapRef = useRef(null);
  const streamRef = useRef(null);
  const draftSnapshotRef = useRef({ draft: '', replyTo: null, mentionIds: [], isSpoiler: false, viewOnceMode: false, silentMode: false });
  const listHandledInKeyDownRef = useRef(false);
  const wasAtBottomRef = useRef(true);
  const moreBtnRef = useRef(null);
  const trayCloseTimerRef = useRef(null);
  const meaningTimerRef = useRef(null);
  const hapticPopRef = useRef(null);
  const hapticPortalRef = useRef(null);
  const hapticBtnRef = useRef(null);
  const [hapticCoords, setHapticCoords] = useState({ top: 96, right: 12 });
  const mutualTimerRef = useRef(null);
  const mutualFiredRef = useRef(new Set());
  const bottomRef = useRef(null);
  const fileRef = useRef(null);
  const galleryRef = useRef(null);
  const soundFileRef = useRef(null);
  const pendingSoundKeyRef = useRef('');
  const voVideoRef = useRef(null);
  const suppressAutoScrollRef = useRef(false);
  const initialScrollRoomRef = useRef(null);
  const jumpDateInputRef = useRef(null);
  const scrollLoadLockRef = useRef(false);
  const inputRef = useRef(null);
  const mirrorRef = useRef(null);
  const typingTimerRef = useRef(null);
  const lastRoomIdRef = useRef(null);
  const lastTailIdRef = useRef(null);
  const seenIdsRef = useRef(new Set());
  const primedRoomRef = useRef(null);
  const maxSeenTsRef = useRef(0);
  const suppressSelectTapUntilRef = useRef(0);
  const capHoldRef = useRef(null);
  const capFiredRef = useRef(false);
  const capDownRef = useRef(false);
  const capMouseRef = useRef(false);
  const voPointerTypeRef = useRef('touch');
  const actionHintTimerRef = useRef(null);
  const sendHoldTimerRef = useRef(null);
  const sendHoldFiredRef = useRef(false);

  const quickPings = useMemo(() => {
    const custom = sv.me?.prefs?.quickPings;
    return Array.isArray(custom) && custom.length ? custom : DEFAULT_PINGS;
  }, [sv.me?.prefs?.quickPings]);

  useEffect(() => {
    const loadSounds = () => {
      fetch('/api/n1d/sticker-sounds', { credentials: 'include', cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (d && d.sounds) setStickerSounds(d.sounds); })
        .catch(() => {});
    };
    loadSounds();
    return sv.subscribeEvent('n1d:sticker-sounds:refresh', loadSounds);
  }, [sv.subscribeEvent]);

  useEffect(() => {
    if (!sharedIntent || !room || sharedIntent.roomId !== room.id) return;
    onConsumeSharedIntent?.(sharedIntent.id);
    if (sharedIntent.kind === 'media' && sharedIntent.files?.length) {
      if (sharedIntent.text) setDraft(sharedIntent.text);
      setEditorFiles(sharedIntent.files);
    } else if (sharedIntent.kind === 'docs' && sharedIntent.files?.length) {
      setSharedDocCaption(sharedIntent.text || '');
      setSharedDocVo(false);
      setSharedDocSpoiler(false);
      setSharedDocConfirm(sharedIntent.files);
    } else if (sharedIntent.text) {
      setDraft(sharedIntent.text);
      if (sharedIntent.youtubeId) {
        setSharedYtBanner({ id: sharedIntent.youtubeId, url: sharedIntent.text });
      }
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [sharedIntent, room, onConsumeSharedIntent]);

  useEffect(() => {
    draftSnapshotRef.current = { draft, replyTo, mentionIds, isSpoiler, viewOnceMode, silentMode };
    const rid = lastRoomIdRef.current;
    if (rid && !curtainLocked) {
      if (draft || replyTo || isSpoiler || viewOnceMode || silentMode) {
        _ramDrafts.set(rid, { draft, replyTo, mentionIds, isSpoiler, viewOnceMode, silentMode });
      } else {
        _ramDrafts.delete(rid);
      }
    }
  }, [draft, replyTo, mentionIds, isSpoiler, viewOnceMode, silentMode, curtainLocked]);

  useEffect(() => {
    const wipeAll = () => {
      _ramDrafts.clear();
      setDraft('');
      setReplyTo(null);
      setEditingMsg(null);
      setMentionIds([]);
      setMentionQuery(null);
      setIsSpoiler(false);
      setViewOnceMode(false);
      setSilentMode(false);
      if (inputRef.current) inputRef.current.style.height = '40px';
    };
    const onVis = () => { if (document.hidden) wipeAll(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', wipeAll);
    window.addEventListener('beforeunload', wipeAll);
    window.addEventListener('alira:lock-dev', wipeAll);
    window.addEventListener('alira:panic', wipeAll);
    window.addEventListener('alira:drafts-cleared', wipeAll);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', wipeAll);
      window.removeEventListener('beforeunload', wipeAll);
      window.removeEventListener('alira:lock-dev', wipeAll);
      window.removeEventListener('alira:panic', wipeAll);
      window.removeEventListener('alira:drafts-cleared', wipeAll);
    };
  }, []);

  useEffect(() => {
    if (sv.authState !== 'authenticated') _ramDrafts.clear();
  }, [sv.authState]);

  const syncComposerHeightAndScroll = useCallback((caretPos = null) => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextH = Math.min(120, Math.max(36, el.scrollHeight));
    el.style.height = `${nextH}px`;
    const pos = caretPos !== null && Number.isFinite(caretPos) ? caretPos : (el.selectionStart ?? el.value.length);
    const tailLen = el.value.length;
    if (pos >= tailLen - 2 || el.value.slice(pos).indexOf('\n') === -1) {
      el.scrollTop = el.scrollHeight;
    }
    if (mirrorRef.current) {
      mirrorRef.current.scrollTop = el.scrollTop;
    }
  }, []);

  const wipeComposerDraft = useCallback((prevRid) => {
    if (prevRid) sv.sendTyping(prevRid, false);
    setDraft('');
    setReplyTo(null);
    setEditingMsg(null);
    setEditorFiles(null);
    setSharedDocConfirm(null);
    setSharedYtBanner(null);
    setRecordingVoice(false);
    setIsSpoiler(false);
    setViewOnceMode(false);
    setSilentMode(false);
    setShowPings(false);
    setPlusOpen(false);
    setAttachOpen(false);
    setStickersOpen(false);
    setMentionQuery(null);
    setMentionIds([]);
    if (inputRef.current) inputRef.current.style.height = '40px';
  }, [sv]);

  useEffect(() => {
    if (curtainLocked) {
      _ramDrafts.clear();
      wipeComposerDraft(lastRoomIdRef.current);
      return;
    }
    const nextRid = room?.id || null;
    if (lastRoomIdRef.current !== nextRid) {
      const prevRid = lastRoomIdRef.current;
      if (prevRid) {
        sv.sendTyping(prevRid, false);
        const snap = draftSnapshotRef.current;
        if (snap.draft || snap.replyTo || snap.isSpoiler || snap.viewOnceMode || snap.silentMode) {
          _ramDrafts.set(prevRid, { ...snap });
        } else {
          _ramDrafts.delete(prevRid);
        }
      }
      lastRoomIdRef.current = nextRid;
      const saved = nextRid ? _ramDrafts.get(nextRid) : null;
      setDraft(saved?.draft || '');
      setReplyTo(saved?.replyTo || null);
      setEditingMsg(null);
      setEditorFiles(null);
      setSharedDocConfirm(null);
      setSharedYtBanner(null);
      setRecordingVoice(false);
      setIsSpoiler(!!saved?.isSpoiler);
      setViewOnceMode(!!saved?.viewOnceMode);
      setSilentMode(!!saved?.silentMode);
      setShowPings(false);
      setPlusOpen(false);
      setAttachOpen(false);
      setStickersOpen(false);
      setMentionQuery(null);
      setMentionIds(saved?.mentionIds || []);
      setTtlSeconds(Number(room?.default_ttl || 0));
      setInlineSearchOpen(false);
      setInlineSearchQ('');
      setInlineSearchHits([]);
      setShowJumpBottom(false);
      setScrolledNewCount(0);
      setPendingMentionIds([]);
      requestAnimationFrame(() => syncComposerHeightAndScroll());
    }
  }, [room?.id, room?.default_ttl, curtainLocked, wipeComposerDraft, sv, syncComposerHeightAndScroll]);

  const loadScheduled = useCallback(async () => {
    if (!room?.id) { setScheduledList([]); return; }
    try {
      const d = await api.getScheduledMessages(room.id);
      setScheduledList(Array.isArray(d?.scheduled) ? d.scheduled : []);
    } catch { setScheduledList([]); }
  }, [room?.id]);

  useEffect(() => {
    loadScheduled();
    if (!room?.id) return undefined;
    return sv.subscribeEvent('scheduled:refresh', ({ roomId: r }) => {
      if (r === room.id) loadScheduled();
    });
  }, [room?.id, loadScheduled, sv.subscribeEvent]);

  useEffect(() => {
    const stageEl = streamStageRef.current;
    const wrapEl = composerWrapRef.current;
    if (!stageEl || !wrapEl) return undefined;
    const updateH = () => {
      const h = Math.max(64, Math.ceil(wrapEl.getBoundingClientRect().height));
      stageEl.style.setProperty('--composer-h', `${h}px`);
    };
    updateH();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(updateH);
    ro.observe(wrapEl);
    return () => ro.disconnect();
  }, [room?.id, room?.channel_mode, recordingVoice, bgUploads.length, !!sharedYtBanner, scheduledList.length, showPings, !!replyTo, !!editingMsg]);

  const tailMsg = sv.messages.length ? sv.messages[sv.messages.length - 1] : null;
  const tailId = tailMsg?.id ?? null;

  const firstUnreadId = useMemo(() => {
    const anch = sv.activeUnreadAnchor;
    if (!anch || !anch.count || !sv.messages.length) return null;
    const rTs = Number(anch.lastReadTs || 0);
    const rId = Number(anch.lastReadId || 0);
    const hit = sv.messages.find((m) => {
      if (m.deleted || (myId && m.sender_id === myId)) return false;
      if (rTs > 0) return m.created_at > rTs || (m.created_at === rTs && m.id > rId);
      return m.id > rId;
    });
    return hit ? hit.id : null;
  }, [sv.activeUnreadAnchor, sv.messages, myId]);
  useLayoutEffect(() => {
    lastTailIdRef.current = null;
    initialScrollRoomRef.current = null;
    seenIdsRef.current.clear();
    primedRoomRef.current = null;
    maxSeenTsRef.current = 0;
  }, [room?.id]);

  useLayoutEffect(() => {
    const rid = room?.id;
    const el = streamRef.current;
    if (!rid || !el) return;

    // Initial hydration / empty room priming
    if (primedRoomRef.current !== rid) {
      if (sv.messages.length === 0) {
        if (sv.roomLoaded && sv.loadingRoomId !== rid) primedRoomRef.current = rid;
        return;
      }
      for (const m of sv.messages) {
        seenIdsRef.current.add(m.id);
        const ts = Number(m.created_at || 0);
        if (ts > maxSeenTsRef.current) maxSeenTsRef.current = ts;
      }
      primedRoomRef.current = rid;
      lastTailIdRef.current = tailId;
      if (firstUnreadId && myId) {
        const idxU = sv.messages.findIndex((m) => m.id === firstUnreadId);
        const unreadMentions = idxU >= 0
          ? sv.messages.slice(idxU).filter((m) => !m.deleted && m.sender_id !== myId && Array.isArray(m.mentions) && m.mentions.includes(myId)).map((m) => m.id)
          : [];
        if (unreadMentions.length) setPendingMentionIds(unreadMentions);
      }
      if (!sv.hasNewer && !suppressAutoScrollRef.current && initialScrollRoomRef.current !== rid) {
        initialScrollRoomRef.current = rid;
        const unreadEl = firstUnreadId ? el.querySelector(`[data-msg-id="${firstUnreadId}"]`) : null;
        const unreadIdx = firstUnreadId ? sv.messages.findIndex((m) => m.id === firstUnreadId) : -1;
        if (unreadEl && unreadIdx >= 0 && unreadIdx < sv.messages.length - 3) {
          unreadEl.scrollIntoView({ behavior: 'auto', block: 'center' });
          wasAtBottomRef.current = false;
          setShowJumpBottom(true);
        } else {
          el.scrollTop = el.scrollHeight;
          wasAtBottomRef.current = true;
          requestAnimationFrame(() => {
            if (streamRef.current) streamRef.current.scrollTop = streamRef.current.scrollHeight;
          });
          setTimeout(() => {
            if (streamRef.current && initialScrollRoomRef.current === rid) {
              streamRef.current.scrollTop = streamRef.current.scrollHeight;
            }
          }, 140);
        }
      }
      return;
    }

    const prevTail = lastTailIdRef.current;
    lastTailIdRef.current = tailId;
    const tailIsNew = !!tailId && !seenIdsRef.current.has(tailId);
    for (const m of sv.messages) {
      seenIdsRef.current.add(m.id);
      const ts = Number(m.created_at || 0);
      if (ts > maxSeenTsRef.current) maxSeenTsRef.current = ts;
    }

    if (suppressAutoScrollRef.current) {
      suppressAutoScrollRef.current = false;
      return;
    }
    if (!tailId || sv.hasNewer || prevTail === tailId || !tailIsNew) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (dist < 320 || wasAtBottomRef.current || (tailMsg && tailMsg.sender_id === myId)) {
      el.scrollTop = el.scrollHeight;
      wasAtBottomRef.current = true;
      setShowJumpBottom(false);
      setScrolledNewCount(0);
    } else if (tailMsg && tailMsg.sender_id !== myId) {
      setScrolledNewCount((c) => c + 1);
      setShowJumpBottom(true);
      if (Array.isArray(tailMsg.mentions) && myId && tailMsg.mentions.includes(myId)) {
        setPendingMentionIds((prev) => (prev.includes(tailMsg.id) ? prev : [...prev, tailMsg.id]));
      }
    }
  }, [room?.id, sv.messages, sv.roomLoaded, sv.loadingRoomId, sv.hasNewer, tailId, tailMsg, myId, firstUnreadId]);

  // Keep latest message locked right above soft keyboard when typing
  useEffect(() => {
    const el = streamRef.current;
    if (!el) return;
    const onScrollTrack = () => {
      wasAtBottomRef.current = (el.scrollHeight - el.scrollTop - el.clientHeight) < 160;
    };
    el.addEventListener('scroll', onScrollTrack, { passive: true });
    let prevH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    const onVvResize = () => {
      const curH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      const shrank = curH < prevH - 40;
      prevH = curH;
      if (shrank && wasAtBottomRef.current && !sv.hasNewer) {
        const snap = () => { if (streamRef.current) streamRef.current.scrollTop = streamRef.current.scrollHeight; };
        requestAnimationFrame(snap);
        setTimeout(snap, 90);
        setTimeout(snap, 220);
      }
    };
    window.visualViewport?.addEventListener('resize', onVvResize);
    return () => {
      el.removeEventListener('scroll', onScrollTrack);
      window.visualViewport?.removeEventListener('resize', onVvResize);
    };
  }, [room?.id, sv.hasNewer]);

  const flash = useCallback((msg) => {
    const text = String(msg ?? '').trim();
    if (!text) return;
    const id = ++toastSeqRef.current;
    setToasts((prev) => [{ id, msg: text, leaving: false }, ...prev].slice(0, 3));
    const schedule = (fn, ms) => {
      const t = setTimeout(() => {
        toastTimersRef.current.delete(t);
        fn();
      }, ms);
      toastTimersRef.current.add(t);
    };
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced) {
      schedule(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 2500);
    } else {
      schedule(() => setToasts((prev) => prev.map((x) => (x.id === id ? { ...x, leaving: true } : x))), 2280);
      schedule(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 2540);
    }
  }, []);

  const showModeHint = useCallback((msg) => {
    setActionHint(msg);
    if (actionHintTimerRef.current) clearTimeout(actionHintTimerRef.current);
    actionHintTimerRef.current = setTimeout(() => setActionHint(''), 1800);
  }, []);

  const startReply = useCallback((m) => {
    setEditingMsg(null);
    setReplyTo(m);
    setTimeout(() => inputRef.current?.focus(), 30);
  }, []);

  const startEdit = useCallback((m) => {
    setReplyTo(null);
    setEditingMsg(m);
    setDraft(m?.content || '');
    setTimeout(() => inputRef.current?.focus(), 30);
  }, []);

  const openViewOnce = useCallback(async (m) => {
    if (m.viewed) return flash('Already viewed & sealed.');
    if (myId && m.sender_id === myId && !room?.isSaved) {
      return flash('Sent as 1x View-Once — only the recipient can open it.');
    }
    try {
      const data = await api.openViewOnce(m.id);
      setVoHolding(false);
      setViewOnceData({ msg: m, ...data });
    } catch (err) {
      flash(err.message || 'Cannot open view-once');
    }
  }, [flash, myId, room?.isSaved]);

  const redeemWish = useCallback(async (m) => {
    if (m.wish_redeemed) return;
    try {
      await api.redeemWish(m.id);
      // wish redeemed
    } catch (err) {
      flash(err.message || 'Redeem failed');
    }
  }, [flash]);

  const handleOpenFeature = useCallback((type, msg) => {
    if (type === 'expense') { openInfoHub('expenses'); return; }
    if (onOpenFeature) onOpenFeature(type, msg);
    else flash(`${String(type).toUpperCase()} is unavailable in this view.`);
  }, [onOpenFeature, flash]);

  const handleOpenLightbox = useCallback((url) => setLightboxUrl(url), []);
  const handlePickEmoji = useCallback((em) => setDraft((d) => d + em), []);

  function onDraftChange(val, nativeEv = null, caretHint = null) {
    const prev = draftSnapshotRef.current.draft;
    const handledInKeyDown = listHandledInKeyDownRef.current;
    listHandledInKeyDownRef.current = false;
    if (!handledInKeyDown && nativeEv && typeof val === 'string' && val.length === prev.length + 1) {
      const pos = caretHint !== null && Number.isFinite(caretHint) ? caretHint : val.length;
      const insertedNewline = (nativeEv.inputType === 'insertLineBreak' || (pos > 0 && val[pos - 1] === '\n' && val.slice(0, pos - 1) + val.slice(pos) === prev));
      if (insertedNewline && pos > 0 && val[pos - 1] === '\n') {
        const cont = computeNextListLine(prev, pos - 1);
        if (cont) {
          applyComposerTransform(cont, false);
          return;
        }
      }
    }
    setDraft(val);
    requestAnimationFrame(() => syncComposerHeightAndScroll(caretHint));
    if (!room) return;
    if (room.type === 'group') {
      const m = val.match(/(?:^|\s)@([a-zA-Z0-9._-]{0,24})$/);
      setMentionQuery(m ? m[1].toLowerCase() : null);
    } else if (mentionQuery !== null) {
      setMentionQuery(null);
    }
    sv.sendTyping(room.id, val.trim().length > 0);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => sv.sendTyping(room.id, false), 2500);
  }

  function applyComposerTransform(res, fromKeyDown = false) {
    if (!res) return;
    listHandledInKeyDownRef.current = !!fromKeyDown;
    setDraft(res.value);
    if (room) {
      sv.sendTyping(room.id, res.value.trim().length > 0);
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      typingTimerRef.current = setTimeout(() => sv.sendTyping(room.id, false), 2500);
    }
    const restore = () => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        try { el.setSelectionRange(res.start, res.end); } catch {}
        syncComposerHeightAndScroll(res.end);
      }
    };
    requestAnimationFrame(restore);
    setTimeout(restore, 0);
  }

  function insertMention(member) {
    const uname = member.username || member.display_name.replace(/\s+/g, '');
    setDraft((prev) => prev.replace(/(^|\s)@[a-zA-Z0-9._-]{0,24}$/, `$1@${uname} `) + (/@[a-zA-Z0-9._-]{0,24}$/.test(prev) ? '' : `@${uname} `));
    setMentionIds((prev) => (prev.includes(member.id) ? prev : [...prev, member.id]));
    setMentionQuery(null);
    setTimeout(() => inputRef.current?.focus(), 20);
  }

  async function handleSend(e, forceSilent = null) {
    e?.preventDefault();
    const raw = draft.trim();
    if (!raw || !room || sending) return;

    if (editingMsg) {
      sv.editMessage(editingMsg.id, raw);
      setEditingMsg(null);
      setDraft('');
      return;
    }

    const useSilent = forceSilent !== null ? !!forceSilent : !!silentMode;
    setSending(true);
    try {
      await sv.sendMessage({
        roomId: room.id,
        content: raw,
        replyTo: replyTo?.id || null,
        ttlSeconds: Number(ttlSeconds || 0),
        isSpoiler: !!isSpoiler,
        msgType: 'text',
        viewOnce: !!viewOnceMode,
        silent: useSilent,
        mentions: room.type === 'group' ? mentionIds : []
      });
      if (room?.id) _ramDrafts.delete(room.id);
      setDraft('');
      requestAnimationFrame(() => syncComposerHeightAndScroll(0));
      setReplyTo(null);
      setIsSpoiler(false);
      setViewOnceMode(false);
      setSilentMode(false);
      setMentionQuery(null);
      setMentionIds([]);
      sv.sendTyping(room.id, false);
      triggerFeedback('send', { hapticOnly: useSilent });
      if (useSilent) flash('Sent silently (no sound)');
    } catch (err) {
      triggerFeedback('error');
      flash(err.message || 'Send failed');
    } finally {
      setSending(false);
    }
  }

  function openSendOptions() {
    const d = new Date(Date.now() + 3600000);
    const pad = (n) => String(n).padStart(2, '0');
    setScheduleDt(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`);
    setSendMenuOpen(true);
  }

  async function handleScheduleSubmit(targetMs) {
    const raw = draft.trim();
    if (!raw || !room) return;
    const when = Number(targetMs || (scheduleDt ? new Date(scheduleDt).getTime() : 0));
    if (!Number.isFinite(when) || when < Date.now() + 15000) {
      return flash('Pick a time at least 15s from now.');
    }
    try {
      await api.scheduleMessage(room.id, {
        content: raw,
        replyTo: replyTo?.id || null,
        ttlSeconds: Number(ttlSeconds || 0),
        isSpoiler: !!isSpoiler,
        silent: !!silentMode,
        mentions: room.type === 'group' ? mentionIds : [],
        scheduledFor: when
      });
      if (room?.id) _ramDrafts.delete(room.id);
      setDraft('');
      setReplyTo(null);
      setIsSpoiler(false);
      setSilentMode(false);
      setMentionIds([]);
      setSendMenuOpen(false);
      loadScheduled();
      flash(`Scheduled for ${new Date(when).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`);
    } catch (err) {
      flash(err?.message || 'Schedule failed');
    }
  }

  async function handleSafeLocationCheckIn() {
    if (!room || locBusy) return;
    if (!navigator.geolocation) return flash('Geolocation is unsupported in this browser.');
    setLocBusy(true);
    flash('Fetching single GPS check-in...');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const acc = pos.coords.accuracy || 0;
          const payload = JSON.stringify({
            lat,
            lng,
            acc,
            label: 'Safe Location Check-In',
            url: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`
          });
          await sv.sendMessage({
            roomId: room.id,
            msgType: 'location',
            content: payload,
            silent: !!silentMode
          });
          setSilentMode(false);
          flash('📍 Safe Location Check-In sent');
        } catch (err) {
          flash(err?.message || 'Could not send location');
        } finally {
          setLocBusy(false);
        }
      },
      (err) => {
        setLocBusy(false);
        flash(err?.message || 'Location permission denied');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }

  async function handleCreatePoll(e) {
    e.preventDefault();
    if (!room || room.type !== 'group') return;
    const question = pollQ.trim();
    const options = pollOpts.map((o) => o.trim()).filter(Boolean);
    if (!question || options.length < 2) return flash('Enter a question and at least 2 options.');
    try {
      await api.createPoll(room.id, { question, options, allowMultiple: pollMulti });
      setPollOpen(false);
      setPollQ('');
      setPollOpts(['', '']);
      setPollMulti(false);
    } catch (err) {
      flash(err?.message || 'Poll creation failed');
    }
  }

  async function sendQuickPing(text) {
    if (!room || sending) return;
    setSending(true);
    try {
      await sv.sendMessage({ roomId: room.id, content: text, msgType: 'ping' });
      triggerHaptic(12);
    } catch (err) {
      flash(err.message || 'Ping failed');
    } finally {
      setSending(false);
    }
  }

  async function saveQuickPings(e) {
    e.preventDefault();
    const lines = pingsDraft.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 12);
    if (!lines.length) return;
    try {
      await api.updateProfile({ prefs: { quickPings: lines } });
      await sv.refreshBootstrap({ silent: true });
      setEditPingsOpen(false);
      flash('Quick Pings saved.');
    } catch (err) {
      flash(err.message || 'Save failed');
    }
  }

  async function uploadBlob({ blob, filename, kind, caption = '', spoilerOverride, muteAudio = false, trimStart = null, trimEnd = null, roomIdOverride = null, replyToIdOverride, ttlOverride, onProgress = null }) {
    const targetRoomId = roomIdOverride || room?.id;
    if (!targetRoomId) return;
    const fd = new FormData();
    fd.append('file', blob, filename);
    fd.append('roomId', targetRoomId);
    if (caption) fd.append('caption', caption);
    const rTo = replyToIdOverride !== undefined ? replyToIdOverride : replyTo?.id;
    const ttlVal = ttlOverride !== undefined ? ttlOverride : ttlSeconds;
    if (rTo) fd.append('replyTo', String(rTo));
    if (ttlVal > 0) fd.append('ttlSeconds', String(ttlVal));
    const useSpoiler = spoilerOverride !== undefined ? spoilerOverride : isSpoiler;
    if (useSpoiler) fd.append('isSpoiler', '1');
    if (silentMode) fd.append('silent', '1');
    if (muteAudio) fd.append('muteAudio', '1');
    if (trimStart !== null && trimStart !== undefined) fd.append('trimStart', String(trimStart));
    if (trimEnd !== null && trimEnd !== undefined) fd.append('trimEnd', String(trimEnd));

    if (onProgress) {
      await api.uploadMediaProgress(fd, kind, onProgress);
      setSilentMode(false);
      return;
    }
    setSending(true);
    try {
      await api.uploadMedia(fd, kind);
      setReplyTo(null);
      setViewOnceMode(false);
      setIsSpoiler(false);
      setSilentMode(false);
    } finally {
      setSending(false);
    }
  }

  const handleVoiceSend = useCallback(async (blob, mime) => {
    setRecordingVoice(false);
    const ext = mime.includes('mp4') ? 'm4a' : 'webm';
    try {
      await uploadBlob({ blob, filename: `voice_${Date.now()}.${ext}`, kind: 'audio' });
    } catch (err) {
      flash(err.message || 'Voice upload failed');
    }
  }, [room, replyTo, ttlSeconds, isSpoiler, silentMode, flash]);

  const handleVoiceCancel = useCallback(() => setRecordingVoice(false), []);

  async function handleSnapSend({ blob, mime, viewOnce, caption }) {
    const isVid = mime.includes('video');
    const ext = isVid ? (mime.includes('mp4') ? 'mp4' : 'webm') : 'jpg';
    let autoSpoiler = false;
    if (!isVid && !viewOnce && !isSpoiler && sv.me?.prefs?.autoBlurSensitive && hasAutoBlurSupport()) {
      autoSpoiler = await checkImageSensitiveBlob(blob);
    }
    await uploadBlob({
      blob,
      filename: `snap_${Date.now()}.${ext}`,
      kind: viewOnce ? 'view_once' : 'media',
      caption,
      ...(autoSpoiler ? { spoilerOverride: true } : {})
    });
  }

  function handleGalleryPick(e) {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length || !room) return;
    setEditorFiles(picked);
  }

  useEffect(() => {
    const onNativeImg = (ev) => {
      const d = ev?.detail || {};
      if (!d.dataB64 || !room) return;
      try {
        const bin = atob(d.dataB64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const f = new File([bytes], d.name || ("pasted_" + Date.now() + ".png"), { type: d.mime || "image/png" });
        setEditorFiles([f]);
      } catch {}
    };
    window.addEventListener("alira:native-paste-image", onNativeImg);
    return () => window.removeEventListener("alira:native-paste-image", onNativeImg);
  }, [room]);

  function handleComposerPaste(e) {
    const cd = e.clipboardData;
    if (!cd || !room) return;
    const imgs = [];
    const seen = new Set();
    const pushImg = (f, fallbackMime) => {
      if (!f) return;
      const mime = String(f.type || fallbackMime || "image/png");
      if (!mime.startsWith("image/")) return;
      const key = (f.name || "") + ":" + f.size + ":" + mime;
      if (seen.has(key)) return;
      seen.add(key);
      const ext = mime.includes("jpeg") ? "jpg" : (mime.split("/")[1] || "png").replace(/[^a-z0-9]/gi, "");
      const out = (f.name && f.name !== "image.png") ? f : new File([f], "pasted_" + Date.now() + "_" + imgs.length + "." + ext, { type: mime });
      imgs.push(out);
    };
    if (cd.items && cd.items.length) {
      for (const it of cd.items) {
        if (it.kind === "file" && String(it.type || "").startsWith("image/")) {
          pushImg(it.getAsFile(), it.type);
        }
      }
    }
    if (cd.files && cd.files.length) {
      for (const f of cd.files) {
        if (String(f.type || "").startsWith("image/")) pushImg(f, f.type);
      }
    }
    if (imgs.length > 0) {
      e.preventDefault();
      setEditorFiles(imgs);
    }
  }

  function handleEditorSend({ items, viewOnce, spoiler }) {
    if (!room || !items?.length) return;
    const targetRoomId = room.id;
    const replyToId = replyTo?.id || null;
    const ttlVal = ttlSeconds;
    const kind = viewOnce ? 'view_once' : 'media';

    // Close editor & reset composer immediately so user is never blocked
    setEditorFiles(null);
    setDraft('');
    setReplyTo(null);
    setViewOnceMode(false);
    setIsSpoiler(false);

    const jobId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const total = items.length;
    setBgUploads((prev) => [...prev, { id: jobId, label: total > 1 ? `Sending 1/${total}...` : (items[0].file?.name || 'Sending media...'), pct: 0 }]);

    (async () => {
      try {
        const autoCheck = !spoiler && !viewOnce && !!sv.me?.prefs?.autoBlurSensitive && hasAutoBlurSupport();
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          const isVid = String(it.file?.type || '').startsWith('video/') || it.trimStart !== null || it.muteAudio;
          const autoSpoiler = (autoCheck && !isVid) ? await checkImageSensitiveBlob(it.file) : false;
          await uploadBlob({
            blob: it.file,
            filename: it.file.name || `media_${Date.now()}.jpg`,
            kind,
            caption: it.caption || '',
            spoilerOverride: spoiler || autoSpoiler,
            muteAudio: !!it.muteAudio,
            trimStart: it.trimStart ?? null,
            trimEnd: it.trimEnd ?? null,
            roomIdOverride: targetRoomId,
            replyToIdOverride: i === 0 ? replyToId : null,
            ttlOverride: ttlVal,
            onProgress: (pct) => {
              const stepLabel = pct >= 100
                ? (isVid ? 'Processing video...' : 'Finalizing...')
                : (total > 1 ? `Uploading ${i + 1}/${total} (${pct}%)` : `Uploading ${pct}%`);
              setBgUploads((prev) => prev.map((u) => (u.id === jobId ? { ...u, label: stepLabel, pct } : u)));
            }
          });
        }
      } catch (err) {
        flash(err?.message || 'Media upload failed');
      } finally {
        setBgUploads((prev) => prev.filter((u) => u.id !== jobId));
      }
    })();
  }

  async function handleFilePick(e) {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length || !room) return;
    try {
      for (let i = 0; i < picked.length; i++) {
        const file = picked[i];
        const kind = viewOnceMode ? 'view_once' : (file.type?.startsWith('audio/') ? 'audio' : 'media');
        await uploadBlob({ blob: file, filename: file.name, kind, caption: i === 0 ? draft.trim() : '' });
      }
      setDraft('');
    } catch (err) {
      flash(err.message || 'Upload failed');
    }
  }

  async function onSoundFilePick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    const key = pendingSoundKeyRef.current;
    pendingSoundKeyRef.current = '';
    if (!file || !key) return;
    if (file.size > 2 * 1024 * 1024) return flash('Keep sticker sound bites under 2MB.');
    const fd = new FormData();
    fd.append('file', file);
    fd.append('stickerKey', key);
    try {
      const r = await fetch('/api/n1d/sticker-sound', { method: 'POST', credentials: 'include', body: fd });
      if (r.ok) flash('🔊 Sound bite attached! Tap sticker to play.');
      else flash('Could not attach sound bite.');
    } catch {
      flash('Sound bite upload failed.');
    }
  }

  function closeViewOnce() {
    setVoHolding(false);
    try { voVideoRef.current?.pause(); } catch {}
    const tok = viewOnceData?.token;
    setViewOnceData(null);
    if (tok) api.closeViewOnce(tok).catch(() => {});
  }

  function startVoHold() {
    setVoHolding(true);
    try { voVideoRef.current?.play().catch(() => {}); } catch {}
  }

  function stopVoHold() {
    setVoHolding(false);
    try { voVideoRef.current?.pause(); } catch {}
  }

  function toggleVoHold() {
    setVoHolding((cur) => {
      const next = !cur;
      try {
        if (next) voVideoRef.current?.play().catch(() => {});
        else voVideoRef.current?.pause();
      } catch {}
      return next;
    });
  }

  function scrollToMsgId(msgId) {
    if (!msgId) return;
    setPendingJumpId(Number(msgId));
  }

  useEffect(() => {
    if (!pendingJumpId || !sv.messages.some((m) => m.id === pendingJumpId)) return;
    const targetId = pendingJumpId;
    setPendingJumpId(null);
    requestAnimationFrame(() => {
      const el = streamRef.current?.querySelector(`[data-msg-id="${targetId}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.remove('v3-msg-jump-flash');
        void el.offsetWidth;
        el.classList.add('v3-msg-jump-flash');
        setTimeout(() => el.classList.remove('v3-msg-jump-flash'), 1700);
      }
    });
  }, [pendingJumpId, sv.messages]);

  async function handleJumpDate(e) {
    e.preventDefault();
    if (!room || !jumpDate || jumping) return;
    setJumping(true);
    suppressAutoScrollRef.current = true;
    try {
      const res = await sv.jumpToDate(room.id, jumpDate);
      if (res.count > 0 && res.firstId) {
        setSearchOpen(false);
        scrollToMsgId(res.firstId);
        flash(`Jumped to ${jumpDate}`);
      } else {
        suppressAutoScrollRef.current = false;
        flash(`No messages found on or after ${jumpDate}`);
      }
    } catch (err) {
      suppressAutoScrollRef.current = false;
      flash(err.message || 'Jump failed');
    } finally {
      setJumping(false);
    }
  }

  async function triggerLoadOlder() {
    const el = streamRef.current;
    if (!room || !el || !sv.hasMore || sv.loadingOlder || scrollLoadLockRef.current) return;
    scrollLoadLockRef.current = true;
    const prevHeight = el.scrollHeight;
    const prevTop = el.scrollTop;
    try {
      const loaded = await sv.loadOlderMessages(room.id);
      if (loaded) {
        requestAnimationFrame(() => {
          const cur = streamRef.current;
          if (cur) cur.scrollTop = prevTop + (cur.scrollHeight - prevHeight);
        });
      }
    } finally {
      setTimeout(() => { scrollLoadLockRef.current = false; }, 160);
    }
  }

  function handleStreamScroll(e) {
    const el = e.currentTarget;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distFromBottom < 140 && !sv.hasNewer;
    setShowJumpBottom(distFromBottom > 220 || !!sv.hasNewer);
    if (nearBottom) {
      setScrolledNewCount(0);
      setPendingMentionIds([]);
    }
    if (el.scrollTop < 140 && sv.hasMore && !sv.loadingOlder) {
      triggerLoadOlder();
    } else if (sv.hasNewer && !sv.loadingOlder && (distFromBottom < 140)) {
      suppressAutoScrollRef.current = true;
      sv.loadNewerMessages(room.id);
    }
  }

  async function handleJumpToBottom() {
    if (!room) return;
    setScrolledNewCount(0);
    setPendingMentionIds([]);
    sv.clearUnreadAnchor?.(room.id);
    if (sv.hasNewer) {
      await sv.jumpToLatest(room.id);
    }
    requestAnimationFrame(() => {
      const el = streamRef.current;
      if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      setShowJumpBottom(false);
    });
  }

  async function handleJumpNextMention() {
    if (!pendingMentionIds.length) return;
    const [targetId, ...rest] = pendingMentionIds;
    setPendingMentionIds(rest);
    await handleJumpMsg(targetId);
  }

  async function handleJumpMsg(msgId) {
    if (!room || !msgId || jumping) return;
    setJumping(true);
    suppressAutoScrollRef.current = true;
    try {
      const ok = await sv.jumpToMessage(room.id, msgId);
      if (ok) {
        setSearchOpen(false);
        setPinnedOpen(false);
        scrollToMsgId(msgId);
      } else {
        suppressAutoScrollRef.current = false;
        flash('Message not found');
      }
    } catch {
      suppressAutoScrollRef.current = false;
    } finally {
      setJumping(false);
    }
  }

  async function saveAsSticker(m) {
    try {
      await api.saveStickerFromMessage(m.id);
      invalidateStickersRamCache();
      flash('Saved to Sticker Pack.');
    } catch (err) {
      flash(err.message || 'Save sticker failed');
    }
  }

  async function doForward(targetRoomId) {
    if (!forwardMsg) return;
    try {
      await api.forwardMessage(forwardMsg.id, targetRoomId);
      setForwardMsg(null);
      flash('Forwarded.');
    } catch (err) {
      flash(err.message || 'Forward failed');
    }
  }

  async function runSearch(e) {
    e.preventDefault();
    if (!room || !searchQ.trim()) return;
    try {
      const d = await api.searchMessages(room.id, searchQ.trim());
      setSearchHits(d.messages || []);
    } catch {}
  }

  async function runInlineSearch(e, overrideQ) {
    e?.preventDefault();
    const q = String(overrideQ !== undefined ? overrideQ : inlineSearchQ).trim();
    if (!room || !q) { setInlineSearchHits([]); setInlineSearchedOnce(false); return; }
    setInlineSearchBusy(true);
    try {
      const d = await api.searchMessages(room.id, q);
      const hits = d.messages || [];
      setInlineSearchHits(hits);
      setInlineSearchIdx(0);
      setInlineSearchedOnce(true);
      if (hits.length > 0) await handleJumpMsg(hits[0].id);
    } catch {} finally {
      setInlineSearchBusy(false);
    }
  }

  useEffect(() => {
    if (!inlineSearchOpen || !room?.id) return undefined;
    const q = inlineSearchQ.trim();
    if (q.length < 2) {
      setInlineSearchHits([]);
      setInlineSearchedOnce(false);
      return undefined;
    }
    const t = setTimeout(() => { runInlineSearch(null, q); }, 350);
    return () => clearTimeout(t);
  }, [inlineSearchOpen, inlineSearchQ, room?.id]);

  async function stepInlineSearch(delta) {
    if (!inlineSearchHits.length) return;
    const nextIdx = (inlineSearchIdx + delta + inlineSearchHits.length) % inlineSearchHits.length;
    setInlineSearchIdx(nextIdx);
    await handleJumpMsg(inlineSearchHits[nextIdx].id);
  }

  async function openPinned() {
    if (!room) return;
    setPinnedOpen(true);
    try {
      const d = await api.getPinned(room.id);
      setPinnedMsgs(d.messages || []);
    } catch {}
  }

  const myCodeEmojis = useMemo(() => normalizeCodeEmojis(sv.me?.prefs?.codeEmojis), [sv.me?.prefs?.codeEmojis]);
  const myHapticPings = useMemo(() => normalizeHapticPings(sv.me?.prefs?.hapticPings), [sv.me?.prefs?.hapticPings]);

  const showMeaningPill = useCallback((txt) => {
    if (!txt) return;
    setMeaningPill(txt);
    if (meaningTimerRef.current) clearTimeout(meaningTimerRef.current);
    meaningTimerRef.current = setTimeout(() => setMeaningPill(''), 2000);
  }, []);

  const sendCodeEmoji = useCallback((emoji, meaning) => {
    if (!room?.id) return;
    const isSame = !!emoji && myCodeEmoji === emoji;
    const nextEmoji = isSame ? '' : (emoji || '');
    const nextMeaning = nextEmoji ? (meaning || '') : '';
    setMyCodeEmoji(nextEmoji);
    sv.emitSocket('n1c:codeemoji', { roomId: room.id, emoji: nextEmoji, meaning: nextMeaning });
    triggerHaptic(15);
    flash(nextEmoji ? `Status: ${nextEmoji} ${nextMeaning}` : 'Status cleared');
  }, [myCodeEmoji, room?.id, sv]);

  const triggerHapticPing = useCallback((item) => {
    if (!room?.id || !item) return;
    setHapticPopOpen(false);
    const pat = Array.isArray(item.pattern) ? item.pattern : [120, 80, 120];
    const lbl = `${item.emoji || '📳'} ${item.label || 'Pulse'}`.trim();
    sv.emitSocket('n1c:haptic', { roomId: room.id, pattern: pat, label: lbl });
    triggerHaptic(pat.slice(0, 5), { gesture: true, acoustic: true });
    flash(`Sent ${lbl}`);
  }, [room?.id, sv]);

  const saveCodeEmojis = useCallback(async (list) => {
    const nextPrefs = { ...(sv.me?.prefs || {}), codeEmojis: list };
    await api.updateProfile({ prefs: nextPrefs });
    await sv.refreshBootstrap({ silent: true });
    flash('Code-Emojis updated.');
  }, [sv]);

  const saveHapticPings = useCallback(async (list) => {
    const nextPrefs = { ...(sv.me?.prefs || {}), hapticPings: list };
    await api.updateProfile({ prefs: nextPrefs });
    await sv.refreshBootstrap({ silent: true });
    flash('Haptic Pings saved.');
  }, [sv]);

  useEffect(() => {
    const rid = room?.id;
    setMyCodeEmoji('');
    setPeerCodeEmoji(null);
    setMeaningPill('');
    setTraceActive(false);
    setHapticPopOpen(false);
    setMutualBurst(null);
    if (!rid) { setTopMilestone(null); return; }
    if (room?.type === 'dm' && !room?.isSaved) sv.emitSocket('n1c:codeemoji:get', { roomId: rid });
    const loadMs = () => {
      api.getMilestones(rid).then((d) => setTopMilestone((d.milestones || [])[0] || null)).catch(() => {});
    };
    loadMs();
    return sv.subscribeEvent('milestones:refresh', ({ roomId: r }) => { if (r === rid) loadMs(); });
  }, [room?.id, sv.emitSocket, sv.subscribeEvent]);

  useEffect(() => {
    const rid = room?.id;
    if (!rid) return undefined;
    const unsubState = sv.subscribeEvent('n1c:codeemoji:state', (p) => {
      if (!p || p.roomId !== rid || !Array.isArray(p.items)) return;
      for (const it of p.items) {
        if (it.fromId === myId) setMyCodeEmoji(it.emoji || '');
        else setPeerCodeEmoji(it.emoji ? { emoji: it.emoji, meaning: it.meaning || '', fromName: it.fromName } : null);
      }
    });
    const unsubCode = sv.subscribeEvent('n1c:codeemoji', (p) => {
      if (!p || p.roomId !== rid) return;
      if (p.fromId === myId) {
        setMyCodeEmoji(p.emoji || '');
      } else if (p.emoji) {
        setPeerCodeEmoji({ emoji: p.emoji, meaning: p.meaning || '', fromName: p.fromName });
        triggerHaptic(25, { gesture: false, acoustic: true });
        showMeaningPill(`${p.emoji} ${p.meaning || p.fromName || 'Status'}`);
      } else {
        setPeerCodeEmoji(null);
      }
    });
    const unsubHap = sv.subscribeEvent('n1c:haptic', (p) => {
      if (!p || p.roomId !== rid) return;
      if (myId && p.fromId === myId) return;
      flash(`📳 ${p.fromName || 'Peer'}: ${p.label || 'Pulse'}`);
    });
    return () => {
      unsubState();
      unsubCode();
      unsubHap();
    };
  }, [myId, room?.id, showMeaningPill, sv.subscribeEvent, flash]);

  useEffect(() => {
    if (!hapticPopOpen) return undefined;
    if (hapticBtnRef.current) {
      const r = hapticBtnRef.current.getBoundingClientRect();
      setHapticCoords({ top: Math.round(r.bottom + 6), right: Math.max(12, Math.round(window.innerWidth - r.right)) });
    }
    const onDocDown = (e) => {
      const inTrigger = hapticPopRef.current && hapticPopRef.current.contains(e.target);
      const inPortal = hapticPortalRef.current && hapticPortalRef.current.contains(e.target);
      if (!inTrigger && !inPortal) setHapticPopOpen(false);
    };
    document.addEventListener('pointerdown', onDocDown);
    return () => document.removeEventListener('pointerdown', onDocDown);
  }, [hapticPopOpen]);

  // Auto-grow composer textarea smoothly up to 140px without 1px collapse flicker
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const syncH = () => {
      if (!draft) {
        el.style.height = '36px';
        el.style.overflowY = 'hidden';
        return;
      }
      el.style.height = 'auto';
      const nextH = Math.min(Math.max(el.scrollHeight, 36), 140);
      el.style.height = `${nextH}px`;
      el.style.overflowY = el.scrollHeight > 140 ? 'auto' : 'hidden';
      if (mirrorRef.current) mirrorRef.current.scrollTop = el.scrollTop;
    };
    syncH();
    window.addEventListener('resize', syncH);
    return () => window.removeEventListener('resize', syncH);
  }, [draft, room?.id]);

  useEffect(() => {
    setSelectedIds([]);
    setMoreMenuOpen(false);
  }, [room?.id]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedMsgs = useMemo(() => sv.messages.filter((m) => selectedSet.has(m.id)), [sv.messages, selectedSet]);
  const singleSel = selectedMsgs.length === 1 ? selectedMsgs[0] : null;
  const inSelectMode = selectedIds.length > 0;

  useBackLayer(plusOpen, () => setPlusOpen(false), 'cs-plus');
  useBackLayer(attachOpen, () => setAttachOpen(false), 'cs-attach');
  useBackLayer(infoOpen, () => setInfoOpen(false), 'cs-info');
  useBackLayer(snapOpen, () => setSnapOpen(false), 'cs-snap');
  useBackLayer(!!editorFiles, () => setEditorFiles(null), 'cs-editor');
  useBackLayer(!!sharedDocConfirm, () => setSharedDocConfirm(null), 'cs-shared-doc');
  useBackLayer(editPingsOpen, () => setEditPingsOpen(false), 'cs-edit-pings');
  useBackLayer(sendMenuOpen, () => setSendMenuOpen(false), 'cs-send-menu');
  useBackLayer(schedSheetOpen, () => setSchedSheetOpen(false), 'cs-sched-list');
  useBackLayer(pollOpen, () => setPollOpen(false), 'cs-poll');
  useBackLayer(!!forwardMsg, () => setForwardMsg(null), 'cs-forward');
  useBackLayer(!!lightboxUrl, () => setLightboxUrl(''), 'cs-lightbox');
  useBackLayer(!!viewOnceData, closeViewOnce, 'cs-view-once');
  useBackLayer(searchOpen, () => setSearchOpen(false), 'cs-search');
  useBackLayer(pinnedOpen, () => setPinnedOpen(false), 'cs-pinned');
  useBackLayer(!!msgInfoData, () => setMsgInfoData(null), 'cs-msg-info');
  useBackLayer(!!reactPickerMsg, () => setReactPickerMsg(null), 'cs-react-picker');
  useBackLayer(codeModalOpen, () => setCodeModalOpen(false), 'cs-code-modal');
  useBackLayer(hapticModalOpen, () => setHapticModalOpen(false), 'cs-haptic-modal');
  useBackLayer(hapticPopOpen, () => setHapticPopOpen(false), 'cs-haptic-pop');
  useBackLayer(moreMenuOpen, () => setMoreMenuOpen(false), 'cs-more-menu');
  useBackLayer(inlineSearchOpen, () => { setInlineSearchOpen(false); setInlineSearchHits([]); setInlineSearchedOnce(false); }, 'cs-inline-search');
  useBackLayer(traceActive, () => setTraceActive(false), 'cs-trace');
  useBackLayer(inSelectMode, () => { setSelectedIds([]); setMoreMenuOpen(false); }, 'cs-select-mode');
  const mySelected = useMemo(() => selectedMsgs.filter((m) => m.sender_id === myId && !m.deleted), [selectedMsgs, myId]);

  const handleLongPressSelect = useCallback((m, pos) => {
    window.getSelection?.()?.removeAllRanges?.();
    suppressSelectTapUntilRef.current = Date.now() + 450;
    setMoreMenuOpen(false);
    if (pos && typeof pos.y === 'number') setPressPos(pos);
    setSelectedIds((prev) => (prev.includes(m.id) ? prev : [...prev.slice(0, 99), m.id]));
  }, []);

  const toggleSelectMsg = useCallback((id) => {
    setMoreMenuOpen(false);
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : (prev.length >= 100 ? prev : [...prev, id])));
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIds([]);
    setMoreMenuOpen(false);
  }, []);

  async function deleteSelected() {
    if (!room || mySelected.length === 0) return;
    if (mySelected.length === 1) {
      sv.deleteMessage(mySelected[0].id);
      triggerFeedback('delete');
    } else {
      try {
        await api.bulkDelete(room.id, mySelected.map((m) => m.id));
        await sv.hydrateRoom(room.id, { force: true });
        triggerFeedback('delete');
        flash(`Deleted ${mySelected.length} messages.`);
      } catch (e) {
        triggerFeedback('error');
        flash(e.message || 'Bulk delete failed');
      }
    }
    clearSelection();
  }

  async function openMsgInfo(msg) {
    if (!msg) return;
    clearSelection();
    try {
      const d = await api.getMessageInfo(msg.id);
      setMsgInfoData({ msg, ...d });
    } catch {
      setMsgInfoData({ msg });
    }
  }

  const maxPeerReadId = useMemo(
    () => sv.readStates.reduce((acc, rs) => Math.max(acc, rs.last_read_id || 0), 0),
    [sv.readStates]
  );

  // Precompute date chips + live entrance flag (zero clock-skew dependency)
  const datedRows = useMemo(() => {
    let prev = '';
    const isPrimed = primedRoomRef.current === room?.id;
    const floorTs = maxSeenTsRef.current - 5000;
    return sv.messages.map((m) => {
      const lbl = fmtDate(m.created_at);
      const showDate = !!lbl && lbl !== prev;
      if (showDate) prev = lbl;
      const isNewLive = isPrimed && !sv.hasNewer && !sv.loadingOlder && !jumping && !m.deleted &&
        !seenIdsRef.current.has(m.id) && Number(m.created_at || 0) >= floorTs;
      return { m, showDate, dateLabel: lbl, isNewLive };
    });
  }, [sv.messages, room?.id, sv.hasNewer, sv.loadingOlder, jumping]);

  useEffect(() => {
    if (!room?.id || !room?.panicActive || !room?.panicExpiresAt) return undefined;
    const rem = room.panicExpiresAt - Date.now();
    if (rem <= 0) {
      sv.clearRoomPanic?.(room.id);
      return undefined;
    }
    const t = setTimeout(() => { sv.clearRoomPanic?.(room.id); }, Math.min(rem, 2147483647));
    return () => clearTimeout(t);
  }, [room?.id, room?.panicActive, room?.panicExpiresAt, sv.clearRoomPanic]);

  const liveWatchParty = room?.id ? sv.watchByRoom?.[room.id] : null;
  const watchPartyGlowing = !!(liveWatchParty?.active && !watchActive);
  const peerOnline = room?.type === 'dm' && room?.peerId && sv.onlineUserIds.has(room.peerId);
  const copresence = room?.id ? sv.copresenceByRoom[room.id] : null;
  const isMutualOnline = room?.type === 'dm'
    ? Boolean(peerOnline && sv.socketStatus === 'connected')
    : Boolean(copresence?.active);

  useEffect(() => {
    const rid = room?.id;
    if (!rid) return;
    const allCfg = sv.me?.prefs?.mutualBurstByRoom || {};
    const cfg = allCfg[rid];
    if (!cfg || !cfg.armed) {
      mutualFiredRef.current.delete(rid);
      return;
    }
    if (!isMutualOnline || mutualFiredRef.current.has(rid)) return;
    const cdMs = Math.max(0, Number(cfg.cooldownMinutes || 0)) * 60000;
    const elapsed = Date.now() - Number(cfg.lastTriggeredAt || 0);
    if (elapsed < cdMs) return;

    mutualFiredRef.current.add(rid);
    const now = Date.now();
    setMutualBurst({ id: now, emoji: cfg.emoji || '✨', caption: cfg.caption || '' });
    if (mutualTimerRef.current) clearTimeout(mutualTimerRef.current);
    mutualTimerRef.current = setTimeout(() => setMutualBurst(null), 2900);

    const nextMap = { ...allCfg, [rid]: { ...cfg, armed: false, lastTriggeredAt: now } };
    api.updateProfile({ prefs: { ...(sv.me?.prefs || {}), mutualBurstByRoom: nextMap } })
      .then(() => sv.refreshBootstrap({ silent: true }))
      .catch(() => {});
  }, [isMutualOnline, room?.id, sv.me, sv.refreshBootstrap]);

  if (!room) {
    return (
      <section className="v3-pane-stage" style={{ alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <div className="v3-glass-tile" style={{ textAlign: 'center', maxWidth: 360 }}>
          <img src="/icon-192.png" alt="Alira" width={48} height={48} style={{ borderRadius: 14, marginBottom: 10 }} />
          <h3 style={{ margin: '0 0 6px' }}>Select a conversation</h3>
          <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
            Encrypted vault &amp; live messaging ready.
          </p>
          {onBack && (
            <div className="v3-mobile-only" style={{ marginTop: 14, justifyContent: 'center' }}>
              <GlassButton type="button" onClick={onBack}>
                <ArrowLeft size={15} /> Back to Chats
              </GlassButton>
            </div>
          )}
        </div>
      </section>
    );
  }



  const parentSpace = room.space_id ? (sv.spaces || []).find((s) => s.id === room.space_id) : null;
  const liveProfileCardMember = profileCardTarget ? ((parentSpace?.members || []).find((x) => x.id === profileCardTarget.uid) || (room.members || []).find((x) => x.id === profileCardTarget.uid) || { id: profileCardTarget.uid, display_name: profileCardTarget.msg?.sender_name || 'Unknown', username: profileCardTarget.msg?.sender_username || '', avatar_url: profileCardTarget.msg?.sender_avatar || null, bio: 'Available' }) : null;
  const isAnnouncementLocked = !!(room.space_id && room.channel_mode === 'announcement' && !parentSpace?.is_admin);
  const channelPrefix = room.space_id
    ? (room.channel_mode === 'announcement' ? '📢 #' : room.channel_mode === 'restricted' ? '🔒 #' : '#')
    : '';

  let subtitle = room.isSaved
    ? 'Personal Sovereign Vault'
    : parentSpace
    ? `${parentSpace.icon || '🌀'} ${parentSpace.name} · ${room.members?.length || 1} ${(room.members?.length || 1) === 1 ? 'member' : 'members'}`
    : `${room.members?.length || 1} ${(room.members?.length || 1) === 1 ? 'member' : 'members'}`;
  if (sv.activeTypingUsers.length > 0) subtitle = `${sv.activeTypingUsers.join(', ')} typing...`;
  // [4E-1] Co-presence uses instant composer rim glow instead of header text clutter
  else if (room.type === 'dm') subtitle = peerOnline ? 'Online now' : (fmtLastSeen(room.peerLastSeen) || (room.peerBio && room.peerBio !== 'Available' ? room.peerBio : 'Offline'));

  const activeFlags = [];
  if (ttlSeconds > 0) activeFlags.push(`⏱ ${ttlSeconds}s`);
  if (isSpoiler) activeFlags.push('Spoiler');
  if (viewOnceMode) activeFlags.push('1x View-Once');
  if (silentMode) activeFlags.push('🔕 Silent');

  return (
    <motion.section
      key={room.id}
      className="v3-pane-stage"
      {...(reducedMotion ? { initial: false, animate: { opacity: 1 } } : tabMotion)}
      style={{ clipPath: clearClipIfUnused, filter: clearFilterIfUnused }}
    >
      {inSelectMode ? (() => {
        const canEditSel = !!singleSel && singleSel.sender_id === myId && !singleSel.deleted && !singleSel.view_once && singleSel.type === 'text';
        const canCopySel = !!singleSel && !!singleSel.content && !singleSel.deleted && !singleSel.view_once && !singleSel.is_spoiler && !/^%%[\s\S]+%%$/.test(singleSel.content.trim());
        const hasMediaMore = !!singleSel && !singleSel.deleted && !singleSel.view_once && !!singleSel.media_url;
        return (
        <header className="v3-topbar v3-sel-topbar v3-no-select" onContextMenu={(e) => e.preventDefault()}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button type="button" className="v3-icon-btn" onClick={clearSelection} aria-label="Cancel selection">
              <ArrowLeft size={16} />
            </button>
            <span style={{ fontWeight: 750, fontSize: '1rem' }}>{selectedIds.length}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {singleSel && (
              <>
                <button type="button" className="v3-icon-btn" onClick={() => { startReply(singleSel); clearSelection(); }} aria-label="Reply" title="Reply">
                  <Reply size={15} />
                </button>
                {canEditSel && (
                  <button type="button" className="v3-icon-btn" onClick={() => { startEdit(singleSel); clearSelection(); }} aria-label="Edit" title="Edit">
                    <Edit3 size={15} />
                  </button>
                )}
                {canCopySel && (
                  <button type="button" className="v3-icon-btn" onClick={() => { navigator.clipboard?.writeText(singleSel.content).catch(() => {}); clearSelection(); flash('Copied.'); }} aria-label="Copy" title="Copy">
                    <Copy size={15} />
                  </button>
                )}
                <button type="button" className="v3-icon-btn" onClick={() => { sv.pinMessage(singleSel.id); clearSelection(); }} aria-label="Pin" title="Pin">
                  <Pin size={15} color={singleSel.pinned ? 'var(--accent-solid)' : 'currentColor'} />
                </button>
                <button type="button" className="v3-icon-btn" onClick={() => openMsgInfo(singleSel)} aria-label="Message Info" title="Info">
                  <Info size={15} />
                </button>
                <button type="button" className="v3-icon-btn" onClick={() => { setForwardMsg(singleSel); clearSelection(); }} aria-label="Forward" title="Forward">
                  <Forward size={15} />
                </button>
              </>
            )}
            {mySelected.length > 0 && (
              <button type="button" className="v3-icon-btn" onClick={deleteSelected} aria-label="Delete" title="Delete">
                <Trash2 size={15} color="var(--danger)" />
              </button>
            )}
            {hasMediaMore && (
              <button ref={moreBtnRef} type="button" className="v3-icon-btn" onClick={() => setMoreMenuOpen((v) => !v)} aria-label="More">
                <MoreVertical size={15} />
              </button>
            )}
            <FloatingPopover
              open={moreMenuOpen && hasMediaMore}
              anchorRef={moreBtnRef}
              onClose={() => setMoreMenuOpen(false)}
              width={184}
              className="v3-wa-more-menu v3-no-select"
            >
              {hasMediaMore && (
                <>
                  {(singleSel.type === 'sticker' || singleSel.file_mime?.startsWith('image/')) && (
                    <button type="button" className="v3-ctx-item" onClick={() => { saveAsSticker(singleSel); clearSelection(); }}>
                      <Sticker size={15} /> <span>Save Sticker</span>
                    </button>
                  )}
                  {(singleSel.type === 'sticker' || singleSel.file_mime === 'image/webp') && (
                    <button type="button" className="v3-ctx-item" onClick={() => { pendingSoundKeyRef.current = singleSel.file_name || String(singleSel.id); clearSelection(); soundFileRef.current?.click(); }}>
                      <Volume2 size={15} /> <span>Sound Bite</span>
                    </button>
                  )}
                  {sv.me?.is_admin && (
                    <a href={singleSel.media_url} download={singleSel.file_name || 'download'} className="v3-ctx-item" style={{ textDecoration: 'none' }} onClick={clearSelection}>
                      <Download size={15} /> <span>Download</span>
                    </a>
                  )}
                </>
              )}
            </FloatingPopover>
          </div>
        </header>
        );
      })() : (
      <header className="v3-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
          <button type="button" className="v3-icon-btn v3-mobile-only" onClick={onBack} aria-label="Back">
            <ArrowLeft size={17} />
          </button>

          <div className="v3-avatar-wrap" onClick={() => openInfoHub('overview')} style={{ cursor: 'pointer' }}>
            <Avatar
              src={room.peerAvatar}
              name={room.title || room.name}
              size={38}
              icon={room.isSaved ? <Bookmark size={16} /> : room.type === 'group' ? <Users size={16} /> : null}
              style={room.isSaved ? { background: 'linear-gradient(135deg, var(--accent-start), var(--accent-end))' } : undefined}
            />
            {room.type === 'dm' && peerCodeEmoji?.emoji ? (
              <button
                type="button"
                className="v3-code-dot"
                title={peerCodeEmoji.meaning || 'Active status'}
                onMouseEnter={() => showMeaningPill(`${peerCodeEmoji.emoji} ${peerCodeEmoji.meaning || 'Active status'}`)}
                onClick={(e) => {
                  e.stopPropagation();
                  showMeaningPill(`${peerCodeEmoji.emoji} ${peerCodeEmoji.meaning || 'Active status'}`);
                }}
              >
                {peerCodeEmoji.emoji}
              </button>
            ) : (
              peerOnline && <span className="v3-online-dot" />
            )}
          </div>

          <div style={{ minWidth: 0, flex: 1, cursor: 'pointer' }} onClick={() => openInfoHub('overview')}>
            <div style={{ fontWeight: 700, fontSize: '0.96rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {channelPrefix}<TerminalDecodeText text={room.space_id ? room.name : (room.title || room.name)} skin={activeSkin} triggerKey={room.id} />
            </div>
            <div
              style={{
                fontSize: '0.75rem',
                color: sv.activeTypingUsers.length || copresence?.active ? 'var(--accent-solid)' : 'var(--text-secondary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              {subtitle}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className={`v3-icon-btn ${inlineSearchOpen ? 'accent' : ''}`}
            onClick={() => setInlineSearchOpen((v) => !v)}
            aria-label="Search in Chat"
            title="Search in Chat"
          >
            <Search size={15} />
          </button>
          {room.type === 'dm' && room.peerId && (
            <>
              <button
                type="button"
                className="v3-icon-btn"
                onClick={() => (onStartCall ? onStartCall(room, 'audio') : flash('Voice Calls land in Pack 4B'))}
                aria-label="Voice Call"
              >
                <Phone size={15} />
              </button>
              <button
                type="button"
                className="v3-icon-btn"
                onClick={() => (onStartCall ? onStartCall(room, 'video') : flash('Video Calls land in Pack 4B'))}
                aria-label="Video Call"
              >
                <Video size={15} />
              </button>
            </>
          )}
        </div>
      </header>
      )}
      {inlineSearchOpen && !inSelectMode && (
        <form className="v3-inline-search" onSubmit={runInlineSearch}>
          <input
            type="search"
            className="v3-inline-search-inp"
            value={inlineSearchQ}
            onChange={(e) => setInlineSearchQ(e.target.value)}
            placeholder="Find in chat..."
            autoFocus
          />
          <button
            type="submit"
            className="v3-icon-btn accent"
            style={{ width: 28, height: 28 }}
            disabled={inlineSearchBusy || !inlineSearchQ.trim()}
            title="Search"
            aria-label="Run search"
          >
            <Search size={13} />
          </button>
          {inlineSearchHits.length > 0 ? (
            <span style={{ fontSize: '0.73rem', color: 'var(--accent-solid)', fontWeight: 700, whiteSpace: 'nowrap' }}>
              {inlineSearchIdx + 1}/{inlineSearchHits.length}
            </span>
          ) : inlineSearchedOnce && !inlineSearchBusy && inlineSearchQ.trim() ? (
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>0 hits</span>
          ) : null}
          <button
            type="button"
            className="v3-icon-btn"
            style={{ width: 28, height: 28 }}
            disabled={!inlineSearchHits.length}
            onClick={() => stepInlineSearch(1)}
            title="Older match (↑)"
            aria-label="Older match"
          >
            <ArrowUp size={13} />
          </button>
          <button
            type="button"
            className="v3-icon-btn"
            style={{ width: 28, height: 28 }}
            disabled={!inlineSearchHits.length}
            onClick={() => stepInlineSearch(-1)}
            title="Newer match (↓)"
            aria-label="Newer match"
          >
            <ArrowDown size={13} />
          </button>
          <button
            type="button"
            className="v3-icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={() => { setSearchHits([]); setSearchOpen(true); }}
            title="Jump to Date"
            aria-label="Jump to Date"
          >
            <Calendar size={13} />
          </button>
          <button
            type="button"
            className="v3-icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={() => { setInlineSearchOpen(false); setInlineSearchHits([]); setInlineSearchedOnce(false); }}
            title="Close search"
            aria-label="Close search"
          >
            <X size={13} />
          </button>
        </form>
      )}
      {meaningPill && (
        <FloatingPortal>
          <div className="v3-code-meaning-pill">{meaningPill}</div>
        </FloatingPortal>
      )}

      {room.type === 'dm' && !room.isSaved && (
      <div className="v3-n1c-strip v3-no-select" ref={hapticPopRef}>
        <div className="v3-n1c-codes">
          {myCodeEmojis.map((item, idx) => (
            <button
              key={idx}
              type="button"
              className={`v3-n1c-code-btn ${myCodeEmoji === item.emoji ? 'active' : ''}`}
              title={`${item.meaning} (tap again to turn off)`}
              onClick={() => sendCodeEmoji(item.emoji, item.meaning)}
            >
              {item.emoji}
            </button>
          ))}
          {myCodeEmoji && (
            <button
              type="button"
              className="v3-n1c-off-btn"
              onClick={() => sendCodeEmoji('', '')}
              title="Turn off active status"
            >
              Off
            </button>
          )}

        </div>

        <div className="v3-n1c-tools">
          <button
            type="button"
            className={`v3-n1c-tool-btn ${traceActive ? 'active' : ''}`}
            onClick={() => {
              setTraceActive((v) => {
                const next = !v;
                flash(next ? '✨ Neon Trace ON — Draw over chat' : '✨ Neon Trace OFF');
                return next;
              });
            }}
            title="Live Finger-Trace Neon Canvas"
            aria-label="Toggle Neon Finger-Trace"
          >
            <Sparkles size={14} />
          </button>
          <button
            ref={hapticBtnRef}
            type="button"
            className={`v3-n1c-tool-btn ${hapticPopOpen ? 'active' : ''}`}
            onClick={() => setHapticPopOpen((v) => !v)}
            title="Send Synchronized Haptic Pulse"
            aria-label="Haptic Pings"
          >
            <Vibrate size={14} />
          </button>
        </div>

        {hapticPopOpen && (
          <FloatingPortal>
            <div
              ref={hapticPortalRef}
              className="v3-n1c-haptic-pop"
              style={{ top: hapticCoords.top, right: hapticCoords.right }}
            >
              {myHapticPings.map((hp, idx) => (
                <button key={idx} type="button" className="v3-n1c-hap-item" onClick={() => triggerHapticPing(hp)}>
                  <span>{hp.emoji}</span>
                  <span>{hp.label}</span>
                </button>
              ))}
            </div>
          </FloatingPortal>
        )}
      </div>
      )}

      {topMilestone && !dismissedMs.has(`${room.id}:${topMilestone.id}`) && (
        <div className="v3-milestone-banner" onClick={() => openInfoHub('milestones')} style={{ cursor: 'pointer' }}>
          <span>
            {topMilestone.icon || '🎂'} {topMilestone.title} ·{' '}
            <strong style={{ color: 'var(--accent-solid)' }}>
              {topMilestone.daysLeft === 0 ? '🎉 TODAY!' : topMilestone.daysLeft === 1 ? '✨ Tomorrow!' : `In ${topMilestone.daysLeft} days`}
            </strong>
          </span>
          <button
            type="button"
            className="v3-icon-btn"
            style={{ width: 24, height: 24 }}
            onClick={(e) => {
              e.stopPropagation();
              setDismissedMs((prev) => new Set(prev).add(`${room.id}:${topMilestone.id}`));
            }}
            aria-label="Dismiss milestone"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {room.panicActive && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '9px 14px',
            background: 'rgba(239, 68, 68, 0.16)',
            borderBottom: '1px solid rgba(239, 68, 68, 0.35)',
            color: 'var(--text-primary)',
            fontSize: '0.8rem',
            fontWeight: 650,
            flexShrink: 0
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <ShieldAlert size={16} color="var(--danger)" style={{ flexShrink: 0 }} />
            <span style={{ lineHeight: 1.3 }}>
              <strong>{room.panicTriggeredByName || 'Peer'}</strong> triggered Flip-to-Panic — advised to pause texting.
            </span>
          </div>
          <GlassButton
            type="button"
            onClick={() => sv.clearRoomPanic?.(room.id)}
            style={{ padding: '4px 10px', fontSize: '0.73rem', flexShrink: 0 }}
          >
            Dismiss
          </GlassButton>
        </div>
      )}

      {toasts.length > 0 && (
        <FloatingPortal>
          <div className="v3-toast-stack v3-no-select" role="status" aria-live="polite">
            {toasts.map((t, idx) => (
              <div
                key={t.id}
                className={`v3-toast-stack-item${t.leaving ? ' is-leaving' : ''}`}
                style={{ '--toast-idx': idx, zIndex: 10 - idx }}
              >
                {t.msg}
              </div>
            ))}
          </div>
        </FloatingPortal>
      )}

      {/* Full-Bleed Stage: Shared / Live Wallpaper (z:1) flows behind messages (z:2) AND floating composer (z:3) to bottom edge */}
      <div ref={streamStageRef} className={`v3-stream-stage${sv.me?.theme?.wallpaperOverrideMode !== 'theme_default' && room.wallpaper ? ' has-wallpaper' : ''}`}>
        {sv.me?.theme?.wallpaperOverrideMode !== 'theme_default' && (
          <LiveWallpaperLayer
            wallpaper={room.wallpaper}
            wallpaperType={room.wallpaperType}
            wallpaperPrefs={room.wallpaperPrefs}
          />
        )}
        <div className="v3-stream-inner">
        <NeonTraceCanvas
          roomId={room.id}
          active={room.type === 'dm' && !room.isSaved && traceActive}
          subscribeEvent={sv.subscribeEvent}
          emitSocket={sv.emitSocket}
        />
        <MutualOnlineOverlay burst={mutualBurst} />
        <div
          ref={streamRef}
          className="v3-stream"
          onScroll={handleStreamScroll}
        >
        {sv.hasMore && sv.loadingOlder && (
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}>
            <span className="v3-date-chip" style={{ margin: '4px auto' }}>Loading older messages...</span>
          </div>
        )}

        {sv.loadingRoomId === room.id && sv.messages.length === 0 && (
          <div style={{ textAlign: 'center', padding: 30, color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
            Hydrating from encrypted vault...
          </div>
        )}

        {datedRows.map(({ m, showDate, dateLabel, isNewLive }, rowIdx) => {
          const isMe = !!(myId && m.sender_id === myId);
          const sndUrl = (m.type === 'sticker' || m.file_mime === 'image/webp')
            ? (stickerSounds[(m.file_name || '').trim()] || stickerSounds[String(m.id)] || '')
            : '';
          const isSelected = selectedSet.has(m.id);
          return (
            <React.Fragment key={m.id}>
            {firstUnreadId === m.id && sv.activeUnreadAnchor?.count > 0 && (
              <div className="v3-unread-divider">
                <span className="v3-unread-divider-pill">
                  {sv.activeUnreadAnchor.count} unread {sv.activeUnreadAnchor.count === 1 ? 'message' : 'messages'}
                </span>
              </div>
            )}
            <div
              data-msg-id={m.id}
              className={`v3-row-sel-wrap ${isSelected ? 'selected' : ''}`}
              onClickCapture={inSelectMode ? (e) => { e.stopPropagation(); e.preventDefault(); if (Date.now() < suppressSelectTapUntilRef.current) return; toggleSelectMsg(m.id); } : undefined}
            >
              <MessageRow
                msg={m}
                myId={myId}
                isMe={isMe}
                isGroup={room.type === 'group' || !!room.space_id}
                onOpenProfile={(uid, msg, el) => setProfileCardTarget({ uid, msg, origin: captureOriginRect(el) })}
                showDate={showDate}
                dateLabel={dateLabel}
                readByPeer={isMe && maxPeerReadId >= m.id}
                soundUrl={sndUrl}
                animateEnter={isNewLive}
                highlightQuery={inlineSearchOpen ? inlineSearchQ.trim() : ''}
                onLongPress={handleLongPressSelect}
                onSwipeReply={startReply}
                onSwipeEdit={startEdit}
                onOpenViewOnce={openViewOnce}
                onOpenLightbox={handleOpenLightbox}
                onRedeemWish={redeemWish}
                onOpenFeature={handleOpenFeature}
                onReact={sv.reactMessage}
                onVotePoll={(rid, pid, optIdx) => api.votePoll(rid, pid, optIdx).catch((e) => flash(e.message || 'Vote failed'))}
                onClosePoll={(rid, pid) => api.closePoll(rid, pid).catch((e) => flash(e.message || 'Close failed'))}
              />
            </div>
            </React.Fragment>
          );
        })}
        {sv.hasNewer && (
          <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <GlassButton
              onClick={() => { suppressAutoScrollRef.current = true; sv.loadNewerMessages(room.id); }}
              disabled={sv.loadingOlder}
              style={{ padding: '6px 12px', fontSize: '0.78rem' }}
            >
              <ArrowDown size={13} />
              {sv.loadingOlder ? 'Loading...' : 'Load Newer Messages'}
            </GlassButton>
            <GlassButton
              variant="primary"
              onClick={async () => {
                await sv.jumpToLatest(room.id);
                setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 60);
              }}
              style={{ padding: '6px 12px', fontSize: '0.78rem' }}
            >
              Jump to Latest ↓
            </GlassButton>
          </div>
        )}
        <div ref={bottomRef} />
        </div>

        {(showJumpBottom || sv.hasNewer || scrolledNewCount > 0 || pendingMentionIds.length > 0) && (
          <div className="v3-jump-fab-stack">
            {pendingMentionIds.length > 0 && (
              <button
                type="button"
                className="v3-jump-pill mention"
                onClick={handleJumpNextMention}
                title="Jump to unread @mention"
                aria-label="Jump to unread mention"
              >
                <span>@</span>
                <span className="v3-jump-badge">{pendingMentionIds.length}</span>
              </button>
            )}
            {(showJumpBottom || sv.hasNewer || scrolledNewCount > 0) && (
              <button
                type="button"
                className="v3-jump-pill"
                onClick={handleJumpToBottom}
                title="Jump to latest"
                aria-label="Jump to bottom"
              >
                <ArrowDown size={17} />
                {scrolledNewCount > 0 && (
                  <span className="v3-jump-badge">{scrolledNewCount > 99 ? '99+' : scrolledNewCount}</span>
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Truly Floating Composer (messages + wallpaper scroll visibly behind & beneath pill) */}
      <div ref={composerWrapRef} className={`v3-composer-wrap${copresence?.active ? ' copresence-glow' : ''}`}>
        {bgUploads.length > 0 && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              padding: '6px 12px',
              borderRadius: 14,
              background: 'var(--bg-glass-strong)',
              border: '1px solid var(--border-glass)',
              fontSize: '0.75rem',
              flexShrink: 0
            }}
          >
            {bgUploads.map((u) => (
              <div key={u.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--text-secondary)', fontWeight: 600 }}>
                  ⏳ {u.label}
                </span>
                <div style={{ width: 90, height: 5, borderRadius: 99, background: 'var(--bg-glass-subtle)', overflow: 'hidden' }}>
                  <div style={{ width: `${u.pct}%`, height: '100%', background: 'var(--accent-solid)', transition: 'width 160ms ease' }} />
                </div>
              </div>
            ))}
          </div>
        )}

        {sharedYtBanner && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '7px 12px',
              borderRadius: 14,
              background: 'rgba(244, 63, 94, 0.22)',
              border: '1px solid rgba(244, 63, 94, 0.42)',
              fontSize: '0.78rem',
              flexShrink: 0
            }}
          >
            <span>🎬 YouTube link detected in shared text</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <GlassButton
                type="button"
                variant="primary"
                style={{ padding: '4px 10px', fontSize: '0.73rem' }}
                onClick={() => {
                  onStartWatchMedia?.('yt', sharedYtBanner.id, 'Shared YouTube Video', true);
                  setSharedYtBanner(null);
                }}
              >
                Launch WatchTogether
              </GlassButton>
              <button type="button" className="v3-icon-btn" style={{ width: 24, height: 24 }} onClick={() => setSharedYtBanner(null)}>
                <X size={12} />
              </button>
            </div>
          </div>
        )}
        {scheduledList.length > 0 && (
          <button
            type="button"
            className="v3-sched-pill-bar"
            onClick={() => setSchedSheetOpen(true)}
          >
            <Clock size={13} color="var(--accent-solid)" />
            <span>{scheduledList.length} scheduled message{scheduledList.length > 1 ? 's' : ''}</span>
            <span style={{ color: 'var(--accent-solid)', fontWeight: 700, marginLeft: 'auto' }}>View</span>
          </button>
        )}

        {room.type === 'group' && mentionQuery !== null && (() => {
          const matches = (room.members || []).filter((m) =>
            m.id !== myId &&
            (
              String(m.username || '').toLowerCase().includes(mentionQuery) ||
              String(m.display_name || '').toLowerCase().includes(mentionQuery)
            )
          ).slice(0, 6);
          if (!matches.length) return null;
          return (
            <div className="v3-mention-picker">
              {matches.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="v3-mention-row"
                  onClick={() => insertMention(m)}
                >
                  <Avatar src={m.avatar_url} name={m.display_name} size={26} radius={8} style={{ fontSize: '0.7rem' }} />
                  <div style={{ minWidth: 0, textAlign: 'left' }}>
                    <div style={{ fontWeight: 650, fontSize: '0.82rem' }}>{m.display_name}</div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>@{m.username}</div>
                  </div>
                </button>
              ))}
            </div>
          );
        })()}
        {showPings && (
          <div className="v3-pings-strip">
            {quickPings.map((p, idx) => (
              <button key={idx} type="button" className="v3-chip" onClick={() => sendQuickPing(p)}>
                {p}
              </button>
            ))}
            <button
              type="button"
              className="v3-chip active"
              onClick={() => {
                setPingsDraft(quickPings.join('\n'));
                setEditPingsOpen(true);
              }}
            >
              Edit
            </button>
          </div>
        )}

        {(replyTo || editingMsg) && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '6px 10px', borderRadius: 12, background: 'var(--bg-glass-subtle)', fontSize: '0.8rem' }}>
            <div style={{ minWidth: 0 }}>
              <strong style={{ color: 'var(--accent-solid)' }}>
                {editingMsg ? 'Editing message' : `Replying to ${replyTo.sender_name}`}
              </strong>
              <div style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {(editingMsg || replyTo).content || '[Media]'}
              </div>
            </div>
            <button type="button" className="v3-icon-btn" style={{ width: 26, height: 26 }} onClick={() => { setReplyTo(null); setEditingMsg(null); setDraft(''); }}>
              <X size={13} />
            </button>
          </div>
        )}

        {activeFlags.length > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {activeFlags.map((f) => (
              <span key={f} className="v3-chip active" style={{ fontSize: '0.72rem', padding: '3px 9px' }}>
                {f}
              </span>
            ))}
          </div>
        )}

        <input ref={fileRef} type="file" multiple hidden onChange={handleFilePick} />
        <input ref={galleryRef} type="file" accept="image/*,video/*" multiple hidden onChange={handleGalleryPick} />
        <input ref={soundFileRef} type="file" accept="audio/*" hidden onChange={onSoundFilePick} />

        {actionHint && (
          <FloatingPortal>
            <div
              className="v3-no-select"
              style={{
                position: 'fixed',
                bottom: 'calc(76px + var(--safe-bottom))',
                right: 14,
                zIndex: 'var(--z-pill, 9000)',
                pointerEvents: 'none',
                padding: '6px 13px',
                borderRadius: 999,
                background: 'var(--bg-glass-strong)',
                backdropFilter: 'var(--blur-glass)',
                WebkitBackdropFilter: 'var(--blur-glass)',
                border: '1px solid var(--accent-solid)',
                color: 'var(--accent-solid)',
                fontSize: '0.76rem',
                fontWeight: 700,
                boxShadow: 'var(--shadow-glass)',
                whiteSpace: 'nowrap'
              }}
            >
              {actionHint}
            </div>
          </FloatingPortal>
        )}

        {isAnnouncementLocked ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '10px 12px', borderRadius: 14, background: 'var(--bg-glass-subtle)', border: '1px solid var(--border-glass)', fontSize: '0.8rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
            <span>📢 Announcements channel — only Circle admins can post (you can still react &amp; vote)</span>
          </div>
        ) : recordingVoice ? (
          <VoiceRecorderBar
            onSendBlob={handleVoiceSend}
            onCancel={handleVoiceCancel}
            onError={flash}
          />
        ) : (
          <form className={`v3-composer-row${copresence?.active ? ' copresence-glow' : ''}`} onSubmit={handleSend}>
            <div className="v3-composer-pill">
              <button
                type="button"
                className={`v3-composer-ghost-btn${stickersOpen ? ' active' : ''}`}
                onClick={() => {
                  if (trayCloseTimerRef.current) {
                    clearTimeout(trayCloseTimerRef.current);
                    trayCloseTimerRef.current = null;
                  }
                  if (stickersOpen) {
                    inputRef.current?.focus();
                    const vv = window.visualViewport;
                    const startH = vv ? vv.height : window.innerHeight;
                    let done = false;
                    const finish = () => {
                      if (done) return;
                      done = true;
                      vv?.removeEventListener('resize', onRs);
                      setStickersOpen(false);
                    };
                    const onRs = () => {
                      if (vv && startH - vv.height > 90) finish();
                    };
                    vv?.addEventListener('resize', onRs);
                    trayCloseTimerRef.current = setTimeout(finish, 360);
                  } else {
                    setStickersOpen(true);
                    inputRef.current?.blur();
                  }
                }}
                aria-label={stickersOpen ? 'Switch to Keyboard' : 'Emoji, Stickers and GIFs'}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={stickersOpen ? 'kbd' : 'emo'}
                    initial={{ opacity: 0, scale: 0.80 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.80 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    style={{ display: 'inline-flex' }}
                  >
                    {stickersOpen ? <Keyboard size={19} /> : <Smile size={19} />}
                  </motion.span>
                </AnimatePresence>
              </button>

              <div className="v3-composer-editor">
              <div ref={mirrorRef} className="v3-composer-mirror" aria-hidden="true">
                {draft ? renderComposerMirror(draft) : null}
              </div>
              <textarea
                ref={inputRef}
                rows={1}
                className="v3-composer-input v3-composer-overlay"
                value={draft}
              onFocus={() => {
                if (wasAtBottomRef.current && !sv.hasNewer && streamRef.current) {
                  const snap = () => { if (streamRef.current) streamRef.current.scrollTop = streamRef.current.scrollHeight; };
                  requestAnimationFrame(snap);
                  setTimeout(snap, 120);
                  setTimeout(snap, 280);
                }
                if (stickersOpen) {
                  if (trayCloseTimerRef.current) clearTimeout(trayCloseTimerRef.current);
                  setStickersOpen(false);
                }
              }}
              onChange={(e) => onDraftChange(e.target.value, e.nativeEvent, e.target.selectionStart)}
              onScroll={(e) => { if (mirrorRef.current) mirrorRef.current.scrollTop = e.currentTarget.scrollTop; }}
              onPaste={handleComposerPaste}
              onKeyDown={(e) => {
                const el = e.currentTarget;
                const mod = e.ctrlKey || e.metaKey;
                if (mod) {
                  const k = e.key.toLowerCase();
                  if (k === 'b' && !e.shiftKey) { e.preventDefault(); applyComposerTransform(applyInlineFormat(draft, el.selectionStart, el.selectionEnd, '*')); return; }
                  if (k === 'i' && !e.shiftKey) { e.preventDefault(); applyComposerTransform(applyInlineFormat(draft, el.selectionStart, el.selectionEnd, '_')); return; }
                  if (k === 'x' && e.shiftKey) { e.preventDefault(); applyComposerTransform(applyInlineFormat(draft, el.selectionStart, el.selectionEnd, '~')); return; }
                  if (k === 'e' && !e.shiftKey) { e.preventDefault(); applyComposerTransform(applyInlineFormat(draft, el.selectionStart, el.selectionEnd, '`')); return; }
                }
                if (e.key === 'Tab') {
                  const ind = indentActiveLines(draft, el.selectionStart, el.selectionEnd, e.shiftKey ? -1 : 1);
                  if (ind) { e.preventDefault(); applyComposerTransform(ind); return; }
                }
                const isDesktop = window.innerWidth >= 860 && window.matchMedia?.('(pointer: fine)')?.matches;
                if (e.key === 'Enter') {
                  if (!e.shiftKey && isDesktop) {
                    e.preventDefault();
                    handleSend();
                    return;
                  }
                  const cont = computeNextListLine(draft, el.selectionStart);
                  if (cont) { e.preventDefault(); applyComposerTransform(cont, true); return; }
                  listHandledInKeyDownRef.current = false;
                }
              }}
              placeholder={editingMsg ? 'Edit message...' : `Message ${room.title || room.name}...`}
              />
              </div>

              {isDesktopPointer() && !draft.trim() && !editingMsg && (
                <button
                  type="button"
                  className="v3-composer-ghost-btn"
                  style={{ width: 30 }}
                  title={captureMode === 'voice' ? 'Switch to Instant Snap Camera' : 'Switch to Voice Note'}
                  aria-label="Toggle Voice or Camera mode"
                  onClick={() => {
                    const next = captureMode === 'voice' ? 'camera' : 'voice';
                    setCaptureMode(next);
                    showModeHint(next === 'camera' ? '📸 Instant Snap / Video — Click to shoot' : '🎤 Voice Note — Click to record');
                  }}
                >
                  {captureMode === 'voice' ? <Camera size={16} /> : <Mic size={16} />}
                </button>
              )}

              <button
                type="button"
                className={`v3-composer-ghost-btn${activeFlags.length || watchPartyGlowing ? ' active' : ''}${watchPartyGlowing ? ' v3-watch-pulse' : ''}`}
                onClick={() => setPlusOpen(true)}
                aria-label="Alira Tools"
              >
                <Plus size={20} />
              </button>
            </div>

            {!draft.trim() && !editingMsg ? (
              <button
                  type="button"
                  className="v3-composer-action-btn"
                  style={{ touchAction: 'none' }}
                  title={isDesktopPointer()
                    ? (captureMode === 'voice' ? 'Click to record voice · Right-click for Camera' : 'Click for Instant Snap · Right-click for Voice')
                    : (captureMode === 'voice' ? 'Hold to record voice · Tap for Camera' : 'Hold for Instant Snap · Tap for Voice')}
                  aria-label={captureMode === 'voice' ? 'Voice Note' : 'Instant Snap Camera'}
                  onPointerDown={(e) => {
                    capMouseRef.current = e.pointerType === 'mouse';
                    if (e.pointerType === 'mouse') return;
                    if (e.button && e.button !== 0) return;
                    e.preventDefault();
                    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
                    capDownRef.current = true;
                    capFiredRef.current = false;
                    if (capHoldRef.current) clearTimeout(capHoldRef.current);
                    capHoldRef.current = setTimeout(() => {
                      if (!capDownRef.current) return;
                      capHoldRef.current = null;
                      capFiredRef.current = true;
                      triggerHaptic(18);
                      if (captureMode === 'voice') setRecordingVoice(true);
                      else setSnapOpen(true);
                    }, 200);
                  }}
                  onPointerUp={(e) => {
                    if (e.pointerType === 'mouse') return;
                    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
                    if (!capDownRef.current) return;
                    capDownRef.current = false;
                    if (capHoldRef.current) {
                      clearTimeout(capHoldRef.current);
                      capHoldRef.current = null;
                    }
                    if (!capFiredRef.current) {
                      triggerHaptic(8);
                      const next = captureMode === 'voice' ? 'camera' : 'voice';
                      setCaptureMode(next);
                      showModeHint(next === 'camera' ? '📸 Instant Snap / Video — Hold to shoot' : '🎤 Voice Note — Hold to record');
                    }
                  }}
                  onPointerCancel={(e) => {
                    if (e.pointerType === 'mouse') return;
                    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
                    capDownRef.current = false;
                    if (capHoldRef.current) { clearTimeout(capHoldRef.current); capHoldRef.current = null; }
                  }}
                  onClick={() => {
                    if (!capMouseRef.current && !isDesktopPointer()) return;
                    if (captureMode === 'voice') setRecordingVoice(true);
                    else setSnapOpen(true);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (capMouseRef.current || isDesktopPointer()) {
                      const next = captureMode === 'voice' ? 'camera' : 'voice';
                      setCaptureMode(next);
                      showModeHint(next === 'camera' ? '📸 Instant Snap / Video — Click to shoot' : '🎤 Voice Note — Click to record');
                    }
                  }}
                >
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={`cap-${captureMode}`}
                      initial={{ opacity: 0, scale: 0.80 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.80 }}
                      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                      style={{ display: 'inline-flex' }}
                    >
                      {captureMode === 'voice' ? <Mic size={19} /> : <Camera size={19} />}
                    </motion.span>
                  </AnimatePresence>
                </button>
            ) : (
              <button
                type="submit"
                className="v3-composer-action-btn"
                disabled={sending || !draft.trim()}
                aria-label="Send (Hold or Right-Click to Schedule / Send Silently)"
                title="Click to Send · Hold or Right-Click for Schedule / Silent"
                onPointerDown={(e) => {
                  if (e.pointerType === 'mouse' && e.button !== 0) return;
                  sendHoldFiredRef.current = false;
                  if (sendHoldTimerRef.current) clearTimeout(sendHoldTimerRef.current);
                  if (editingMsg) return;
                  sendHoldTimerRef.current = setTimeout(() => {
                    sendHoldTimerRef.current = null;
                    sendHoldFiredRef.current = true;
                    triggerHaptic(16);
                    openSendOptions();
                  }, 420);
                }}
                onPointerUp={() => {
                  if (sendHoldTimerRef.current) { clearTimeout(sendHoldTimerRef.current); sendHoldTimerRef.current = null; }
                }}
                onPointerCancel={() => {
                  if (sendHoldTimerRef.current) { clearTimeout(sendHoldTimerRef.current); sendHoldTimerRef.current = null; }
                }}
                onClick={(e) => {
                  if (sendHoldFiredRef.current) {
                    e.preventDefault();
                    sendHoldFiredRef.current = false;
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (!editingMsg && draft.trim()) openSendOptions();
                }}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={silentMode ? 'send-silent' : 'send-normal'}
                    initial={{ opacity: 0, scale: 0.80 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.80 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    style={{ display: 'inline-flex' }}
                  >
                    {silentMode ? <BellOff size={17} /> : <Send size={18} />}
                  </motion.span>
                </AnimatePresence>
              </button>
            )}
          </form>
        )}
      </div>
      </div>

      {!isAnnouncementLocked && <StickersGifsSheet
        open={stickersOpen}
        onClose={() => setStickersOpen(false)}
        roomId={room.id}
        replyTo={replyTo}
        ttlSeconds={ttlSeconds}
        defaultTab={sv.me?.prefs?.defaultMediaTab || 'emoji'}
        onSent={() => setReplyTo(null)}
        onPickEmoji={handlePickEmoji}
        onBackspace={() => setDraft((d) => { const chars = Array.from(d); chars.pop(); return chars.join(''); })}
        onError={flash}
      />}

      {/* Composer + Action Hub (Most-Used Tools First) */}
      <GlassSheet open={plusOpen} onClose={() => setPlusOpen(false)} title="Alira Tools">
        <div className="v3-quick-fx-top" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
          <button
            type="button"
            className={`v3-fx-pill ${viewOnceMode ? 'active' : ''}`}
            style={{ padding: '9px 8px', fontSize: '0.74rem' }}
            onClick={() => setViewOnceMode((v) => !v)}
          >
            <span>🔥 1x</span>
            <strong>{viewOnceMode ? 'ON' : 'OFF'}</strong>
          </button>
          <button
            type="button"
            className={`v3-fx-pill ${isSpoiler ? 'active' : ''}`}
            style={{ padding: '9px 8px', fontSize: '0.74rem' }}
            onClick={() => setIsSpoiler((v) => !v)}
          >
            <span>👁️ Blur</span>
            <strong>{isSpoiler ? 'ON' : 'OFF'}</strong>
          </button>
          <button
            type="button"
            className={`v3-fx-pill ${silentMode ? 'active' : ''}`}
            style={{ padding: '9px 8px', fontSize: '0.74rem' }}
            onClick={() => setSilentMode((v) => !v)}
          >
            <span>🔕 Silent</span>
            <strong>{silentMode ? 'ON' : 'OFF'}</strong>
          </button>
        </div>
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 5, letterSpacing: '0.04em' }}>
            AUTO-DELETE VAULT TTL
          </div>
          <GlassSelect options={TTL_OPTIONS} value={ttlSeconds} onChange={(v) => setTtlSeconds(Number(v))} />
        </div>

        <div className="v3-plus-grid">
          <button type="button" className="v3-plus-card" onClick={() => { setPlusOpen(false); setAttachOpen(true); }}>
            <Paperclip size={22} color="#38bdf8" />
            <span>Attach File</span>
          </button>
          <button type="button" className="v3-plus-card" disabled={locBusy} onClick={() => { setPlusOpen(false); handleSafeLocationCheckIn(); }}>
            <MapPin size={22} color="#10b981" />
            <span>Safe Check-In</span>
          </button>
          {room.type === 'group' && (
            <button type="button" className="v3-plus-card" onClick={() => { setPlusOpen(false); setPollOpen(true); }}>
              <BarChart3 size={22} color="#f59e0b" />
              <span>Create Poll</span>
            </button>
          )}
          <button type="button" className="v3-plus-card" onClick={() => { setPlusOpen(false); setShowPings((v) => !v); }}>
            <Zap size={22} color="#ef4444" />
            <span>{showPings ? 'Hide Pings' : 'Quick Pings'}</span>
          </button>
          <button type="button" className="v3-plus-card" onClick={() => { setPlusOpen(false); openInfoHub('expenses'); }}>
            <Wallet size={22} color="#10b981" />
            <span>Split Expense</span>
          </button>
          <button type="button" className={`v3-plus-card${watchPartyGlowing ? ' v3-watch-pulse' : ''}`} onClick={() => { setPlusOpen(false); handleOpenFeature('watch'); }}>
            <Film size={22} color="#f43f5e" />
            <span>{watchPartyGlowing ? `Join Live (${liveWatchParty.count})` : 'ChalChitra'}</span>
          </button>
          <button type="button" className="v3-plus-card" onClick={() => { setPlusOpen(false); handleOpenFeature('game'); }}>
            <Gamepad2 size={22} color="#8b5cf6" />
            <span>Arcade</span>
          </button>
        </div>
      </GlassSheet>

      {/* Send Options: Silent Send & Schedule Message */}
      <GlassSheet open={sendMenuOpen} onClose={() => setSendMenuOpen(false)} title="Send Options">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <GlassButton
            type="button"
            onClick={() => { setSendMenuOpen(false); handleSend(null, true); }}
          >
            <BellOff size={15} /> Send Silently (No Chime / Vibration)
          </GlassButton>

          <div style={{ borderTop: '1px solid var(--border-glass)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
              SCHEDULE MESSAGE FOR LATER
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="v3-chip"
                onClick={() => {
                  const d = new Date();
                  d.setDate(d.getDate() + 1);
                  d.setHours(0, 0, 0, 0);
                  handleScheduleSubmit(d.getTime());
                }}
              >
                🌙 Tonight 12:00 AM
              </button>
              <button
                type="button"
                className="v3-chip"
                onClick={() => {
                  const d = new Date();
                  d.setDate(d.getDate() + 1);
                  d.setHours(8, 0, 0, 0);
                  handleScheduleSubmit(d.getTime());
                }}
              >
                ☀️ Tomorrow 8:00 AM
              </button>
              <button
                type="button"
                className="v3-chip"
                onClick={() => handleScheduleSubmit(Date.now() + 3600000)}
              >
                ⏱️ In 1 Hour
              </button>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="datetime-local"
                className="v3-input"
                style={{ flex: 1 }}
                value={scheduleDt}
                onChange={(e) => setScheduleDt(e.target.value)}
              />
              <GlassButton type="button" variant="primary" onClick={() => handleScheduleSubmit(null)}>
                <Clock size={14} /> Schedule
              </GlassButton>
            </div>
          </div>
        </div>
      </GlassSheet>

      {/* Pending Scheduled Messages Sheet */}
      <GlassSheet open={schedSheetOpen} onClose={() => setSchedSheetOpen(false)} title="Scheduled Messages">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {scheduledList.length === 0 && <div className="v3-muted-hint">No pending scheduled messages.</div>}
          {scheduledList.map((sc) => (
            <div key={sc.id} className="v3-house-row" style={{ justifyContent: 'space-between' }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--accent-solid)' }}>
                  <Clock size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  {new Date(sc.scheduled_for).toLocaleString()} {sc.silent ? '· 🔕 Silent' : ''}
                </div>
                <div style={{ fontSize: '0.86rem', marginTop: 2, wordBreak: 'break-word' }}>{sc.content}</div>
              </div>
              <button
                type="button"
                className="v3-icon-btn"
                style={{ width: 30, height: 30 }}
                onClick={async () => {
                  await api.cancelScheduledMessage(room.id, sc.id);
                  loadScheduled();
                }}
                title="Cancel scheduled message"
              >
                <Trash2 size={13} color="var(--danger)" />
              </button>
            </div>
          ))}
        </div>
      </GlassSheet>

      {/* Group-Only Poll Creator Sheet */}
      {room.type === 'group' && (
        <GlassSheet open={pollOpen} onClose={() => setPollOpen(false)} title="📊 Create Group Poll">
          <form onSubmit={handleCreatePoll} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input
              className="v3-input"
              placeholder="Ask a question..."
              value={pollQ}
              maxLength={180}
              onChange={(e) => setPollQ(e.target.value)}
              autoFocus
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {pollOpts.map((opt, idx) => (
                <div key={idx} style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="v3-input"
                    placeholder={`Option ${idx + 1}`}
                    value={opt}
                    maxLength={80}
                    onChange={(e) => setPollOpts((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))}
                  />
                  {pollOpts.length > 2 && (
                    <button
                      type="button"
                      className="v3-icon-btn"
                      onClick={() => setPollOpts((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {pollOpts.length < 8 && (
              <GlassButton type="button" onClick={() => setPollOpts((prev) => [...prev, ''])} style={{ padding: '6px 10px', fontSize: '0.78rem' }}>
                <Plus size={13} /> Add Option
              </GlassButton>
            )}
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', cursor: 'pointer' }}>
              <input type="checkbox" checked={pollMulti} onChange={(e) => setPollMulti(e.target.checked)} />
              Allow multiple choices
            </label>
            <GlassButton type="submit" variant="primary">Launch Poll in Group</GlassButton>
          </form>
        </GlassSheet>
      )}

      <GlassSheet open={attachOpen} onClose={() => setAttachOpen(false)} title="Attach File">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <button
            type="button"
            className="v3-plus-card"
            style={{ padding: '18px 10px' }}
            onClick={() => { setAttachOpen(false); galleryRef.current?.click(); }}
          >
            <ImageIcon size={24} color="#38bdf8" />
            <span>Photos &amp; Videos</span>
            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 500 }}>Gallery &amp; Editor</span>
          </button>
          <button
            type="button"
            className="v3-plus-card"
            style={{ padding: '18px 10px' }}
            onClick={() => { setAttachOpen(false); fileRef.current?.click(); }}
          >
            <FileText size={24} color="#f59e0b" />
            <span>Documents &amp; Files</span>
            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 500 }}>PDF, Audio, Archive</span>
          </button>
        </div>
      </GlassSheet>


      <GlassSheet
        open={!!sharedDocConfirm}
        onClose={() => setSharedDocConfirm(null)}
        title="Send Shared File"
      >
        {sharedDocConfirm && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const files = sharedDocConfirm;
              setSharedDocConfirm(null);
              try {
                for (let i = 0; i < files.length; i++) {
                  const f = files[i];
                  const kind = sharedDocVo ? 'view_once' : (f.type?.startsWith('audio/') ? 'audio' : 'media');
                  await uploadBlob({
                    blob: f,
                    filename: f.name || `file_${Date.now()}`,
                    kind,
                    caption: i === 0 ? sharedDocCaption.trim() : '',
                    spoilerOverride: sharedDocSpoiler
                  });
                }
                flash('Shared file sent.');
              } catch (err) {
                flash(err?.message || 'Upload failed');
              }
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <div className="v3-glass-tile" style={{ padding: 10, fontSize: '0.82rem' }}>
              {sharedDocConfirm.map((f) => f.name).join(', ')}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className={`v3-chip ${sharedDocVo ? 'active' : ''}`} onClick={() => setSharedDocVo((v) => !v)}>
                🔥 1x View-Once: {sharedDocVo ? 'ON' : 'OFF'}
              </button>
              <button type="button" className={`v3-chip ${sharedDocSpoiler ? 'active' : ''}`} onClick={() => setSharedDocSpoiler((v) => !v)}>
                👁️ Spoiler: {sharedDocSpoiler ? 'ON' : 'OFF'}
              </button>
            </div>
            <input
              className="v3-input"
              placeholder="Optional caption..."
              value={sharedDocCaption}
              onChange={(e) => setSharedDocCaption(e.target.value)}
            />
            <GlassButton type="submit" variant="primary" disabled={sending}>
              <Send size={14} /> {sending ? 'Uploading...' : 'Send to Chat'}
            </GlassButton>
          </form>
        )}
      </GlassSheet>

      <MediaEditorModal
        open={!!editorFiles}
        files={editorFiles}
        initialViewOnce={viewOnceMode}
        initialSpoiler={isSpoiler}
        initialCaption={draft.trim()}
        onCancel={() => setEditorFiles(null)}
        onSend={handleEditorSend}
      />

      <InstantSnapModal
        open={snapOpen}
        onClose={() => setSnapOpen(false)}
        onSendSnap={handleSnapSend}
        me={sv.me}
        onPrefsUpdated={() => sv.refreshBootstrap({ silent: true })}
      />



      <GlassSheet open={editPingsOpen} onClose={() => setEditPingsOpen(false)} title="Customize 1-Tap Quick Pings">
        <form onSubmit={saveQuickPings} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>One ping per line (up to 12):</div>
          <textarea
            rows={5}
            className="v3-input"
            value={pingsDraft}
            onChange={(e) => setPingsDraft(e.target.value)}
            style={{ resize: 'vertical' }}
          />
          <GlassButton type="submit" variant="primary">Save Quick Pings</GlassButton>
        </form>
      </GlassSheet>

      <GlassSheet open={!!msgInfoData} onClose={() => setMsgInfoData(null)} title="Message Info">
        {msgInfoData && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="v3-house-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}>
              <span style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>Sent</span>
              <strong style={{ fontSize: '0.88rem' }}>{new Date(msgInfoData.msg.created_at).toLocaleString()}</strong>
            </div>
            {Array.isArray(msgInfoData.readBy) && msgInfoData.readBy.length > 0 && (
              <div className="v3-house-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                <span style={{ fontSize: '0.73rem', color: 'var(--accent-solid)', fontWeight: 700 }}>Read By</span>
                {msgInfoData.readBy.map((rb, idx) => (
                  <div key={idx} style={{ fontSize: '0.84rem' }}>{rb.display_name || rb.name || 'Member'}</div>
                ))}
              </div>
            )}
            {msgInfoData.msg.edited_at && (
              <div className="v3-house-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}>
                <span style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>Edited</span>
                <strong style={{ fontSize: '0.85rem' }}>{new Date(msgInfoData.msg.edited_at).toLocaleString()}</strong>
              </div>
            )}
          </div>
        )}
      </GlassSheet>

      <GlassSheet open={!!forwardMsg} onClose={() => setForwardMsg(null)} title="Forward To">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: '55dvh', overflowY: 'auto' }}>
          {[...sv.rooms, ...(sv.privateUnlocked ? (sv.privateRooms || []) : [])]
            .filter((r) => r.channel_type !== 'voice')
            .map((r) => (
            <button
              key={r.id}
              type="button"
              className="v3-room-item"
              style={{ border: '1px solid var(--border-glass)' }}
              onClick={() => doForward(r.id)}
            >
              <div className="v3-room-title">{r.space_id ? `#${r.name}` : (r.title || r.name)}</div>
            </button>
          ))}
        </div>
      </GlassSheet>

      <GlassSheet open={searchOpen} onClose={() => setSearchOpen(false)} title="Search & Jump to Date">
        <form onSubmit={handleJumpDate} style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'center' }}>
          <Calendar size={16} color="var(--accent-solid)" style={{ flexShrink: 0 }} />
          <input ref={jumpDateInputRef} type="date" className="v3-input" value={jumpDate} onChange={(e) => setJumpDate(e.target.value)} style={{ flex: 1 }} />
          <GlassButton type="submit" disabled={!jumpDate || jumping}>{jumping ? 'Jumping...' : 'Jump Date'}</GlassButton>
        </form>
        <form onSubmit={runSearch} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <input className="v3-input" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} placeholder="Search messages..." />
          <GlassButton type="submit" variant="primary"><Search size={15} /></GlassButton>
        </form>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {searchHits.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => handleJumpMsg(h.id)}
              className="v3-glass-tile"
              style={{ padding: 10, textAlign: 'left', cursor: 'pointer', width: '100%' }}
            >
              <div style={{ fontSize: '0.75rem', color: 'var(--accent-solid)', fontWeight: 700 }}>
                {h.sender_name} · {fmtDate(h.created_at)} {fmtTime(h.created_at)}
              </div>
              <div style={{ fontSize: '0.88rem', marginTop: 3 }}>{h.content}</div>
            </button>
          ))}
        </div>
      </GlassSheet>

      <GlassSheet open={pinnedOpen} onClose={() => setPinnedOpen(false)} title="Pinned Messages">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {pinnedMsgs.length === 0 && <div style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>No pinned messages yet.</div>}
          {pinnedMsgs.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => handleJumpMsg(p.id)}
              className="v3-glass-tile"
              style={{ padding: 10, textAlign: 'left', cursor: 'pointer', width: '100%' }}
            >
              <div style={{ fontSize: '0.75rem', color: 'var(--accent-solid)', fontWeight: 700 }}>{p.sender_name}</div>
              <div style={{ fontSize: '0.88rem', marginTop: 3 }}>{p.content || '[Attachment]'}</div>
            </button>
          ))}
        </div>
      </GlassSheet>

      

      <GlassSheet open={!!viewOnceData} onClose={closeViewOnce} title="1x View-Once Vault Item">
        {viewOnceData && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {viewOnceData.text ? (
              <div className="v3-glass-tile" style={{ fontSize: '1rem', lineHeight: 1.5 }}>{viewOnceData.text}</div>
            ) : viewOnceData.streamUrl || viewOnceData.token ? (
              <div
                className="v3-vo-stage"
                style={{ cursor: isDesktopPointer() ? 'pointer' : undefined }}
                onPointerDown={(e) => {
                  voPointerTypeRef.current = e.pointerType;
                  if (e.pointerType === 'mouse') {
                    if (e.button === 0) toggleVoHold();
                    return;
                  }
                  startVoHold();
                }}
                onPointerUp={(e) => { if (e.pointerType !== 'mouse') stopVoHold(); }}
                onPointerCancel={(e) => { if (e.pointerType !== 'mouse') stopVoHold(); }}
                onPointerLeave={(e) => { if (e.pointerType !== 'mouse') stopVoHold(); }}
                onContextMenu={(e) => e.preventDefault()}
              >
                {viewOnceData.mime?.startsWith('video/') ? (
                  <video
                    ref={voVideoRef}
                    src={viewOnceData.streamUrl || `/api/view-once/stream/${viewOnceData.token}`}
                    playsInline
                    loop
                    draggable={false}
                    className={`v3-vo-media ${voHolding ? '' : 'blurred'}`}
                  />
                ) : (
                  <img
                    src={viewOnceData.streamUrl || `/api/view-once/stream/${viewOnceData.token}`}
                    alt="View once"
                    draggable={false}
                    className={`v3-vo-media ${voHolding ? '' : 'blurred'}`}
                  />
                )}
                {!voHolding && (
                  <div className="v3-vo-hold-badge">
                    <span className="v3-vo-hold-pill">
                      <Eye size={16} /> {isDesktopPointer() ? 'Click to reveal / hide' : 'Press & hold to view'}
                    </span>
                  </div>
                )}
                {voHolding && voPointerTypeRef.current === 'mouse' && (
                  <div style={{ position: 'absolute', top: 10, right: 10, padding: '4px 10px', borderRadius: 999, background: 'rgba(15,23,42,0.75)', color: '#fff', fontSize: '0.72rem', pointerEvents: 'none' }}>
                    Click to hide
                  </div>
                )}
              </div>
            ) : null}
            <GlassButton variant="primary" onClick={closeViewOnce}>Close &amp; Seal Permanently</GlassButton>
          </div>
        )}
      </GlassSheet>

      <FloatingPortal>
        <GlassSheet open={!!lightboxUrl} onClose={() => setLightboxUrl('')} title="Media Preview" zIndex={540}>
          {lightboxUrl && (() => {
            const url = typeof lightboxUrl === 'object' ? lightboxUrl.url : lightboxUrl;
            const isVid = typeof lightboxUrl === 'object' ? !!lightboxUrl.isVid : /\.(mp4|webm|mov|m4v)(\?|$)/i.test(String(url || ''));
            return isVid ? (
              <video src={url} controls controlsList="nodownload" disablePictureInPicture onContextMenu={(e) => e.preventDefault()} autoPlay playsInline style={{ width: '100%', maxHeight: '72dvh', borderRadius: 14, display: 'block', background: '#05070c' }} />
            ) : (
              <img src={url} alt="Full media" style={{ width: '100%', maxHeight: '74dvh', objectFit: 'contain', borderRadius: 14, display: 'block' }} />
            );
          })()}
        </GlassSheet>
      </FloatingPortal>
    
      {/* Floating Reaction Pill anchored near press point, portaled to body */}
      {singleSel && !reactPickerMsg && !moreMenuOpen && (
        <FloatingPortal>
          <div
            className="v3-wa-emoji-pill fixed-press v3-no-select"
            style={{
              top: (() => {
                const y = pressPos?.y || 220;
                const vh = typeof window !== 'undefined' ? window.innerHeight : 700;
                return y < 175
                  ? Math.min(vh - 132, Math.max(114, y + 36))
                  : Math.max(114, Math.min(y - 64, vh - 132));
              })()
            }}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            {QUICK_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                className="v3-wa-emoji-btn"
                onClick={() => {
                  sv.reactMessage(singleSel.id, em);
                  clearSelection();
                }}
              >
                {em}
              </button>
            ))}
            <button
              type="button"
              className="v3-wa-emoji-btn v3-wa-emoji-plus"
              onClick={() => setReactPickerMsg(singleSel)}
              aria-label="More emojis"
            >
              <Plus size={16} />
            </button>
          </div>
        </FloatingPortal>
      )}

      <GlassSheet open={!!reactPickerMsg} onClose={() => setReactPickerMsg(null)} title="React with Emoji" zIndex={260}>
        {reactPickerMsg && (
          <EmojiPickerGrid
            onSelect={(em) => {
              sv.reactMessage(reactPickerMsg.id, em);
              setReactPickerMsg(null);
              clearSelection();
            }}
          />
        )}
      </GlassSheet>

      <ChatInfoModal
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
        sv={sv}
        initialTab={infoTab}
        onSearch={() => { setSearchHits([]); setSearchOpen(true); }}
        onOpenPinned={openPinned}
        onOpenLightbox={(item) => setLightboxUrl(item)}
        onJumpToMessage={handleJumpMsg}
      />

      <CodeEmojiModal
        open={codeModalOpen}
        onClose={() => setCodeModalOpen(false)}
        initialItems={myCodeEmojis}
        onSave={saveCodeEmojis}
      />

      <HapticPingsModal
        open={hapticModalOpen}
        onClose={() => setHapticModalOpen(false)}
        initialItems={myHapticPings}
        onSave={saveHapticPings}
      />
      <MemberProfileCard member={liveProfileCardMember} origin={profileCardTarget?.origin || null} onClose={() => setProfileCardTarget(null)} />
    </motion.section>
  );
}
