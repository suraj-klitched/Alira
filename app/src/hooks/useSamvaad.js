import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, setUnauthorizedHandler } from '../lib/api';
import { playMessageTone } from '../lib/tones';
import { setAcousticHapticsEnabled, triggerHaptic, triggerTactile } from '../lib/haptics';
import { playUiSound } from '../lib/soundFx';

function sortRooms(list) {
  return [...list].sort(
    (a, b) =>
      (Number(!!b.isSaved) - Number(!!a.isSaved)) ||
      (Number(!!b.pinned_chat) - Number(!!a.pinned_chat)) ||
      ((b.sortTs || 0) - (a.sortTs || 0))
  );
}

function mergeMessages(existing, incoming) {
  const byId = new Map();
  for (const m of existing) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  return Array.from(byId.values()).sort((a, b) => {
    if (a.created_at !== b.created_at) return a.created_at - b.created_at;
    return a.id - b.id;
  });
}

function summarizeLiveMsg(msg) {
  if (!msg) return null;
  if (msg.deleted) return { id: msg.id, text: msg.expired ? 'Message expired' : 'Message deleted', created_at: msg.created_at };
  if (msg.view_once) return { id: msg.id, text: msg.viewed ? 'View-once opened' : 'View-once media', created_at: msg.created_at };
  if (msg.is_spoiler || msg.is_scratch || /^%%[\s\S]+%%$/.test(String(msg.content || '').trim())) return { id: msg.id, text: '✨ Hidden message', created_at: msg.created_at };
  if (msg.type === 'poll') { const q = msg.poll?.question || (() => { try { return JSON.parse(msg.content || '{}').question; } catch { return ''; } })(); return { id: msg.id, text: q ? `📊 Poll: ${q}` : '📊 Poll', created_at: msg.created_at }; }
  if (msg.type === 'location') return { id: msg.id, text: '📍 Safe Location Check-In', created_at: msg.created_at };
  const text = msg.content || (msg.type === 'audio' ? 'Voice note' : (msg.file_name || `[${msg.type}]`));
  return { id: msg.id, text, created_at: msg.created_at };
}

export function useSamvaad() {
  // Auth & Core Bootstrap State (100% RAM — Zero localStorage/IndexedDB)
  const [authState, setAuthState] = useState('loading'); // loading | authenticated | unauthenticated
  const [bootError, setBootError] = useState(null);
  const [me, setMe] = useState(null);
  const panicCloakRef = useRef(false);
  const [users, setUsers] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [spaces, setSpaces] = useState([]);
  const [voiceByRoom, setVoiceByRoom] = useState({});
  const [activeSpaceId, setActiveSpaceId] = useState(null);
  const [privateToken, setPrivateToken] = useState('');
  const [privateRooms, setPrivateRooms] = useState([]);
  const [privateSpaces, setPrivateSpaces] = useState([]);
  const [onlineUserIds, setOnlineUserIds] = useState(() => new Set());
  const [vapidPublicKey, setVapidPublicKey] = useState('');
  const [iceServers, setIceServers] = useState([]);

  // Active Room & 0ms Client RAM Room Pool
  const [activeRoomId, setActiveRoomId] = useState(null);
  const [poolVersion, setPoolVersion] = useState(0);
  const [loadingRoomId, setLoadingRoomId] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [unreadAnchorByRoom, setUnreadAnchorByRoom] = useState({});

  // Realtime Indicators & Ephemeral State
  const [socketStatus, setSocketStatus] = useState('disconnected'); // connecting | connected | disconnected
  const [typingByRoom, setTypingByRoom] = useState({}); // { [roomId]: { [userId]: name } }
  const [copresenceByRoom, setCopresenceByRoom] = useState({}); // { [roomId]: { active, count, names } }
  const [watchByRoom, setWatchByRoom] = useState({}); // { [roomId]: { active, count, watchers, session, queue } }
  const [incomingCall, setIncomingCall] = useState(null);
  const [activeGame, setActiveGame] = useState(null);
  const [activeTod, setActiveTod] = useState(null);
  const [activeTrivia, setActiveTrivia] = useState(null);
  const [importJobs, setImportJobs] = useState([]);
  const [panicBanner, setPanicBanner] = useState(null);
  const eventLogRef = useRef([]);

  const socketRef = useRef(null);
  const roomPoolRef = useRef(new Map()); // roomId -> { messages, hasMore, hasNewer, readStates, loaded }
  const activeRoomRef = useRef(null);
  const meRef = useRef(null);
  const roomsRef = useRef([]);
  const privateTokenRef = useRef('');
  const privateRoomsRef = useRef([]);
  const privateSpacesRef = useRef([]);
  const typingTimersRef = useRef(new Map());
  const eventBusRef = useRef(new Map());

  activeRoomRef.current = activeRoomId;
  meRef.current = me;
  roomsRef.current = rooms;
  privateTokenRef.current = privateToken;
  privateRoomsRef.current = privateRooms;
  privateSpacesRef.current = privateSpaces;

  const bumpPool = useCallback(() => setPoolVersion((v) => v + 1), []);

  const pushLog = useCallback((event, detail = '') => {
    const arr = eventLogRef.current;
    arr.unshift({ ts: Date.now(), event, detail });
    if (arr.length > 25) arr.length = 25;
  }, []);

  const dispatchBus = useCallback((event, payload) => {
    const set = eventBusRef.current.get(event);
    if (!set) return;
    for (const fn of set) {
      try { fn(payload); } catch {}
    }
  }, []);

  const subscribeEvent = useCallback((event, handler) => {
    if (!eventBusRef.current.has(event)) eventBusRef.current.set(event, new Set());
    eventBusRef.current.get(event).add(handler);
    return () => {
      const set = eventBusRef.current.get(event);
      if (set) set.delete(handler);
    };
  }, []);

  const clearAllRamState = useCallback(() => {
    roomPoolRef.current.clear();
    bumpPool();
    setMe(null);
    setUsers([]);
    setRooms([]);
    setSpaces([]);
    setPrivateToken('');
    privateTokenRef.current = '';
    setPrivateRooms([]);
    setPrivateSpaces([]);
    setVoiceByRoom({});
    setActiveSpaceId(null);
    setActiveRoomId(null);
    setUnreadAnchorByRoom({});
    setOnlineUserIds(new Set());
    setTypingByRoom({});
    setCopresenceByRoom({});
    setWatchByRoom({});
    setIncomingCall(null);
    setActiveGame(null);
    setActiveTod(null);
    setActiveTrivia(null);
    setImportJobs([]);
    setPanicBanner(null);
  }, [bumpPool]);

  const refreshBootstrap = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setBootError(null);
    try {
      const data = await api.bootstrap();
      setMe(data.me || null);
      setAcousticHapticsEnabled(data.me?.prefs?.iosAcousticHaptics !== false);
      const nextSpaces = Array.isArray(data.spaces) ? data.spaces : [];
      setUsers(Array.isArray(data.users) ? data.users : []);
      setRooms(sortRooms(Array.isArray(data.rooms) ? data.rooms : []));
      setSpaces(nextSpaces);
      setVoiceByRoom(data.voiceByRoom && typeof data.voiceByRoom === 'object' ? data.voiceByRoom : {});
      setActiveSpaceId((cur) => {
        if (!cur) return null;
        if (nextSpaces.some((s) => s.id === cur)) return cur;
        if (privateTokenRef.current && privateSpacesRef.current.some((s) => s.id === cur)) return cur;
        return null;
      });
      if (privateTokenRef.current) {
        api.getVaultBootstrap(privateTokenRef.current).then((vd) => {
          setPrivateRooms(sortRooms(Array.isArray(vd?.rooms) ? vd.rooms : []));
          setPrivateSpaces(Array.isArray(vd?.spaces) ? vd.spaces : []);
        }).catch(() => {});
      }
      setOnlineUserIds(new Set(Array.isArray(data.onlineUserIds) ? data.onlineUserIds : []));
      setVapidPublicKey(data.vapidPublicKey || '');
      setIceServers(Array.isArray(data.iceServers) ? data.iceServers : []);
      setAuthState('authenticated');
      return data;
    } catch (err) {
      if (err.status === 401) {
        clearAllRamState();
        setAuthState('unauthenticated');
      } else if (!silent) {
        setBootError(err.message || 'Bootstrap failed');
      }
      return null;
    }
  }, [clearAllRamState]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      clearAllRamState();
      setAuthState('unauthenticated');
    });
    return () => setUnauthorizedHandler(null);
  }, [clearAllRamState]);

  useEffect(() => {
    refreshBootstrap();
  }, [refreshBootstrap]);

  const hydrateRoom = useCallback(async (roomId, { force = false } = {}) => {
    if (!roomId) return null;
    const existing = roomPoolRef.current.get(roomId);
    if (existing?.loaded && !force) return existing;

    setLoadingRoomId(roomId);
    try {
      const data = await api.getMessages(roomId, { limit: 60 });
      const prevMsgs = existing?.messages || [];
      const merged = force ? (data.messages || []) : mergeMessages(prevMsgs, data.messages || []);
      const entry = {
        messages: merged,
        hasMore: !!data.hasMore,
        hasNewer: !!data.hasNewer,
        readStates: Array.isArray(data.readStates) ? data.readStates : [],
        loaded: true
      };
      roomPoolRef.current.set(roomId, entry);
      bumpPool();

      const newest = merged[merged.length - 1];
      if (newest && activeRoomRef.current === roomId) {
        if (socketRef.current?.connected) {
          socketRef.current.emit('room:read', { roomId, lastMessageId: newest.id });
        }
        setRooms((prev) => prev.map((r) => (r.id === roomId ? { ...r, unread_count: 0 } : r)));
        setPrivateRooms((prev) => prev.map((r) => (r.id === roomId ? { ...r, unread_count: 0 } : r)));
      }
      return entry;
    } finally {
      setLoadingRoomId((cur) => (cur === roomId ? null : cur));
    }
  }, [bumpPool]);

  const clearUnreadAnchor = useCallback((roomId) => {
    if (!roomId) return;
    setUnreadAnchorByRoom((prev) => {
      if (!prev[roomId]) return prev;
      const next = { ...prev };
      delete next[roomId];
      return next;
    });
  }, []);

  const selectRoom = useCallback(async (roomId) => {
    const prevRid = activeRoomRef.current;
    if (prevRid && prevRid !== roomId) {
      setUnreadAnchorByRoom((prev) => {
        if (!prev[prevRid]) return prev;
        const next = { ...prev };
        delete next[prevRid];
        return next;
      });
    }
    if (roomId && prevRid !== roomId) {
      const target = roomsRef.current.find((r) => r.id === roomId) || privateRoomsRef.current.find((r) => r.id === roomId);
      if (target && Number(target.unread_count || 0) > 0) {
        setUnreadAnchorByRoom((prev) => ({
          ...prev,
          [roomId]: {
            count: Number(target.unread_count),
            lastReadId: Number(target.last_read_id || 0),
            lastReadTs: Number(target.last_read_ts || 0)
          }
        }));
      }
    }
    setActiveRoomId(roomId);
    if (!roomId) return;

    if (socketRef.current?.connected) {
      socketRef.current.emit('room:join', roomId);
      socketRef.current.emit('n1c:viewing', { roomId });
      socketRef.current.emit('game:sync', { roomId });
    }

    const cached = roomPoolRef.current.get(roomId);
    if (cached?.loaded) {
      const newest = cached.messages[cached.messages.length - 1];
      if (newest && socketRef.current?.connected) {
        socketRef.current.emit('room:read', { roomId, lastMessageId: newest.id });
      }
      setRooms((prev) => prev.map((r) => (r.id === roomId ? { ...r, unread_count: 0 } : r)));
        setPrivateRooms((prev) => prev.map((r) => (r.id === roomId ? { ...r, unread_count: 0 } : r)));
      return;
    }

    await hydrateRoom(roomId);
  }, [hydrateRoom]);

  const loadOlderMessages = useCallback(async (roomId) => {
    const rid = roomId || activeRoomRef.current;
    if (!rid || loadingOlder) return false;
    const entry = roomPoolRef.current.get(rid);
    if (!entry || !entry.hasMore || !entry.messages.length) return false;

    const oldest = entry.messages[0];
    setLoadingOlder(true);
    try {
      const data = await api.getMessages(rid, {
        limit: 60,
        beforeTs: oldest.created_at,
        beforeId: oldest.id
      });
      const merged = mergeMessages(data.messages || [], entry.messages);
      roomPoolRef.current.set(rid, {
        ...entry,
        messages: merged,
        hasMore: !!data.hasMore
      });
      bumpPool();
      return (data.messages || []).length > 0;
    } finally {
      setLoadingOlder(false);
    }
  }, [bumpPool, loadingOlder]);

  const loadNewerMessages = useCallback(async (roomId) => {
    const rid = roomId || activeRoomRef.current;
    if (!rid || loadingOlder) return false;
    const entry = roomPoolRef.current.get(rid);
    if (!entry || !entry.hasNewer || !entry.messages.length) return false;

    const newest = entry.messages[entry.messages.length - 1];
    setLoadingOlder(true);
    try {
      const data = await api.getMessages(rid, {
        limit: 60,
        afterTs: newest.created_at,
        afterId: newest.id
      });
      const merged = mergeMessages(entry.messages, data.messages || []);
      roomPoolRef.current.set(rid, {
        ...entry,
        messages: merged,
        hasNewer: !!data.hasNewer
      });
      bumpPool();
      return (data.messages || []).length > 0;
    } finally {
      setLoadingOlder(false);
    }
  }, [bumpPool, loadingOlder]);

  const jumpToDate = useCallback(async (roomId, dateStr) => {
    const rid = roomId || activeRoomRef.current;
    if (!rid || !dateStr) return { count: 0, firstId: null };
    setLoadingRoomId(rid);
    try {
      const data = await api.getMessages(rid, { limit: 60, date: dateStr });
      const msgs = data.messages || [];
      if (!msgs.length) return { count: 0, firstId: null };
      const existing = roomPoolRef.current.get(rid);
      roomPoolRef.current.set(rid, {
        messages: msgs,
        hasMore: !!data.hasMore,
        hasNewer: !!data.hasNewer,
        readStates: Array.isArray(data.readStates) ? data.readStates : (existing?.readStates || []),
        loaded: true
      });
      bumpPool();
      return { count: msgs.length, firstId: msgs[0].id };
    } finally {
      setLoadingRoomId((cur) => (cur === rid ? null : cur));
    }
  }, [bumpPool]);

  const jumpToMessage = useCallback(async (roomId, aroundId) => {
    const rid = roomId || activeRoomRef.current;
    if (!rid || !aroundId) return false;
    setLoadingRoomId(rid);
    try {
      const data = await api.getMessages(rid, { limit: 60, aroundId });
      const msgs = data.messages || [];
      if (!msgs.length) return false;
      const existing = roomPoolRef.current.get(rid);
      roomPoolRef.current.set(rid, {
        messages: msgs,
        hasMore: !!data.hasMore,
        hasNewer: !!data.hasNewer,
        readStates: Array.isArray(data.readStates) ? data.readStates : (existing?.readStates || []),
        loaded: true
      });
      bumpPool();
      return true;
    } finally {
      setLoadingRoomId((cur) => (cur === rid ? null : cur));
    }
  }, [bumpPool]);

  const jumpToLatest = useCallback(async (roomId) => {
    const rid = roomId || activeRoomRef.current;
    if (!rid) return null;
    return hydrateRoom(rid, { force: true });
  }, [hydrateRoom]);

  useEffect(() => {
    if (authState !== 'authenticated') {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setSocketStatus('disconnected');
      return;
    }

    setSocketStatus('connecting');
    const socket = io({
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 6000
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketStatus('connected');
      pushLog('connect', socket.id);
      socket.emit('app:visibility', { visible: typeof document === 'undefined' ? true : !document.hidden });
      if (privateTokenRef.current) {
        socket.emit('vault:unlock', { token: privateTokenRef.current });
      }
      if (activeRoomRef.current) {
        socket.emit('room:join', activeRoomRef.current);
        socket.emit('n1c:viewing', { roomId: activeRoomRef.current });
      }
    });

    socket.on('disconnect', (reason) => {
      setSocketStatus('disconnected');
      pushLog('disconnect', reason);
    });

    socket.on('connect_error', (err) => {
      setSocketStatus('disconnected');
      pushLog('connect_error', err.message);
      if (err.message === 'Unauthorized') {
        clearAllRamState();
        setAuthState('unauthenticated');
      }
    });

    socket.on('session:revoked', () => {
      pushLog('session:revoked', 'Signed out remotely');
      clearAllRamState();
      setAuthState('unauthenticated');
    });

    socket.on('presence:update', (ids) => {
      const arr = Array.isArray(ids) ? ids : [];
      setOnlineUserIds(new Set(arr));
      pushLog('presence:update', `${arr.length} online`);
    });

    socket.on('presence:lastseen', ({ userId, last_seen }) => {
      if (!userId) return;
      const ls = Number(last_seen || 0);
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, last_seen: ls } : u)));
      const updLs = (prev) => prev.map((r) => (r.peerId === userId ? { ...r, peerLastSeen: ls } : r));
      setRooms(updLs);
      setPrivateRooms(updLs);
    });

    socket.on('room:panic:active', ({ roomId, triggeredBy, triggeredByName, alertPeer, expiresAt }) => {
      if (!alertPeer) return;
      if (meRef.current && triggeredBy === meRef.current.id) return;
      const exp = Number(expiresAt || (Date.now() + 20 * 60 * 1000));
      const name = triggeredByName || 'Peer';
      const updPanic = (prev) => prev.map((r) => (
        r.id === roomId
          ? { ...r, panicActive: true, panicTriggeredByName: name, panicExpiresAt: exp }
          : r
      ));
      setRooms(updPanic);
      setPrivateRooms(updPanic);
      setPanicBanner({ roomId, name, expiresAt: exp });
      if (!panicCloakRef.current) {
        triggerHaptic([160, 80, 160], { gesture: false, acoustic: true });
      }
    });
    socket.on('room:panic:cleared', ({ roomId }) => {
      const clrPanic = (prev) => prev.map((r) => (
        r.id === roomId ? { ...r, panicActive: false, panicTriggeredByName: '', panicExpiresAt: 0 } : r
      ));
      setRooms(clrPanic);
      setPrivateRooms(clrPanic);
      setPanicBanner((cur) => (cur && cur.roomId === roomId ? null : cur));
    });

    socket.on('theme:updated', ({ theme }) => {
      if (theme && typeof theme === 'object') setMe((prev) => (prev ? { ...prev, theme } : prev));
    });

    socket.on('rooms:refresh', () => {
      pushLog('rooms:refresh', 'Syncing rooms');
      refreshBootstrap({ silent: true });
    });

    socket.on('import:progress', (job) => {
      if (!job || !job.id) return;
      setImportJobs((prev) => {
        const exists = prev.some((j) => j.id === job.id);
        return exists ? prev.map((j) => (j.id === job.id ? job : j)) : [job, ...prev].slice(0, 8);
      });
      if (job.status === 'done') {
        refreshBootstrap({ silent: true });
        if (job.roomId) hydrateRoom(job.roomId, { force: true }).catch(() => {});
      }
    });

    api.getImportJobs().then((d) => {
      if (Array.isArray(d?.jobs) && d.jobs.length) setImportJobs(d.jobs);
    }).catch(() => {});

    socket.on('message:new', (msg) => {
      if (!msg || !msg.room_id) return;
      const rid = msg.room_id;
      const isViewing = activeRoomRef.current === rid;
      const isMine = meRef.current && msg.sender_id === meRef.current.id;

      const entry = roomPoolRef.current.get(rid);
      if (entry && !entry.hasNewer) {
        roomPoolRef.current.set(rid, {
          ...entry,
          messages: mergeMessages(entry.messages, [msg])
        });
        bumpPool();
      }

      const applyMsgSummary = (list) => sortRooms(list.map((r) => (
        r.id !== rid ? r : {
          ...r,
          lastMsg: summarizeLiveMsg(msg),
          sortTs: msg.created_at || Date.now(),
          unread_count: isViewing || isMine ? 0 : (r.unread_count || 0) + 1
        }
      )));
      if (roomsRef.current.some((r) => r.id === rid)) {
        setRooms(applyMsgSummary);
      } else if (privateRoomsRef.current.some((r) => r.id === rid)) {
        setPrivateRooms(applyMsgSummary);
      } else {
        refreshBootstrap({ silent: true });
      }

      if (isViewing && !isMine && msg.id) {
        socket.emit('room:read', { roomId: rid, lastMessageId: msg.id });
      }
      if (!isMine && !msg.silent && !panicCloakRef.current) {
        const p = meRef.current?.prefs || {};
        if (p.sound !== false && p.tone !== 'silent') {
          if (p.customToneUrl && p.tone === 'custom') playMessageTone(p);
          else if (p.uiSounds !== false) playUiSound('receive');
          else playMessageTone(p);
        }
        if (p.vibrate !== false && p.tone !== 'silent') {
          triggerTactile('double');
        }
      }
      pushLog('message:new', `${rid} #${msg.id}`);
      dispatchBus('message:new', msg);
    });

    socket.on('message:updated', (msg) => {
      if (!msg || !msg.room_id) return;
      const rid = msg.room_id;
      const entry = roomPoolRef.current.get(rid);
      if (entry && entry.messages.some((m) => m.id === msg.id)) {
        roomPoolRef.current.set(rid, {
          ...entry,
          messages: entry.messages.map((m) => (m.id === msg.id ? msg : m))
        });
        bumpPool();
      }
      const updSummary = (prev) => prev.map((r) => (r.id === rid && r.lastMsg?.id === msg.id ? { ...r, lastMsg: summarizeLiveMsg(msg) } : r));
      setRooms(updSummary);
      setPrivateRooms(updSummary);
      pushLog('message:updated', `${rid} #${msg.id}`);
      dispatchBus('message:updated', msg);
    });

    // Exact server broadcast event: room:read:update
    socket.on('room:read:update', ({ roomId, userId, displayName, lastReadId }) => {
      if (!roomId || !userId) return;
      const entry = roomPoolRef.current.get(roomId);
      if (entry) {
        const found = entry.readStates.some((rs) => rs.user_id === userId);
        const nextRead = found
          ? entry.readStates.map((rs) =>
              rs.user_id === userId
                ? { ...rs, last_read_id: Math.max(rs.last_read_id || 0, lastReadId || 0) }
                : rs
            )
          : [...entry.readStates, { user_id: userId, display_name: displayName || '', last_read_id: lastReadId || 0 }];
        roomPoolRef.current.set(roomId, { ...entry, readStates: nextRead });
        bumpPool();
      }
      pushLog('room:read:update', `${roomId} -> #${lastReadId}`);
    });

    socket.on('typing', ({ roomId, userId, name, isTyping }) => {
      if (!roomId || !userId || (meRef.current && userId === meRef.current.id)) return;
      const timerKey = `${roomId}:${userId}`;
      if (typingTimersRef.current.has(timerKey)) {
        clearTimeout(typingTimersRef.current.get(timerKey));
        typingTimersRef.current.delete(timerKey);
      }

      setTypingByRoom((prev) => {
        const cur = { ...(prev[roomId] || {}) };
        if (isTyping) cur[userId] = name || 'Someone';
        else delete cur[userId];
        return { ...prev, [roomId]: cur };
      });

      if (isTyping) {
        const t = setTimeout(() => {
          typingTimersRef.current.delete(timerKey);
          setTypingByRoom((prev) => {
            const cur = { ...(prev[roomId] || {}) };
            delete cur[userId];
            return { ...prev, [roomId]: cur };
          });
        }, 5000);
        typingTimersRef.current.set(timerKey, t);
      }
    });

    socket.on('n1c:copresence', (data) => {
      if (!data?.roomId) return;
      setCopresenceByRoom((prev) => ({ ...prev, [data.roomId]: data }));
    });

    socket.on('n1d:watch:presence:all', (snap) => {
      if (snap && typeof snap === 'object') setWatchByRoom(snap);
    });

    socket.on('n1d:watch:presence', (data) => {
      if (!data?.roomId) return;
      setWatchByRoom((prev) => ({ ...prev, [data.roomId]: data }));
      dispatchBus('n1d:watch:presence', data);
    });

    socket.on('space:voice:state', ({ roomId, participants }) => {
      if (!roomId) return;
      setVoiceByRoom((prev) => {
        const next = { ...prev };
        if (Array.isArray(participants) && participants.length > 0) next[roomId] = participants;
        else delete next[roomId];
        return next;
      });
    });

    socket.on('room:wallpaper', ({ roomId, wallpaper, wallpaperType, wallpaperPrefs }) => {
      if (!roomId) return;
      const updWp = (prev) =>
        prev.map((r) =>
          r.id === roomId
            ? {
                ...r,
                wallpaper: wallpaper || '',
                wallpaperType: wallpaperType || 'none',
                wallpaperPrefs: wallpaperPrefs || r.wallpaperPrefs
              }
            : r
        );
      setRooms(updWp);
      setPrivateRooms(updWp);
      dispatchBus('room:wallpaper', { roomId, wallpaper, wallpaperType, wallpaperPrefs });
    });

    socket.on('game:state', (g) => { setActiveGame(g); dispatchBus('game:state', g); });
    socket.on('n1d:tod:state', (st) => { setActiveTod(st); dispatchBus('n1d:tod:state', st); });
    socket.on('n1d:trivia:state', (st) => { setActiveTrivia(st); dispatchBus('n1d:trivia:state', st); });

    socket.on('call:incoming', (payload) => {
      setIncomingCall(payload);
      pushLog('call:incoming', payload?.fromName || '');
      dispatchBus('call:incoming', payload);
    });
    socket.on('call:ended', (p) => { setIncomingCall(null); dispatchBus('call:ended', p); });
    socket.on('call:rejected', (p) => { setIncomingCall(null); dispatchBus('call:rejected', p); });

    const busEvents = [
      'call:accepted', 'call:signal', 'calls:refresh', 'lounge:signal', 'lounge:peer-left',
      'n1c:codeemoji', 'n1c:codeemoji:state', 'n1c:trace', 'n1c:synctap:waiting', 'n1c:synctap:unlocked', 'n1c:synctap:type', 'n1c:callfx',
      'n1d:watch', 'n1d:watch:whisper', 'n1d:bucket:refresh', 'n1d:sticker-sounds:refresh',
      'expenses:refresh', 'milestones:refresh', 'houseinfo:refresh', 'scheduled:refresh',
      'n1b:splitkey:prompt', 'n1b:splitkey:unlocked', 'n1b:burner:msg', 'n1b:burner:sys'
    ];
    socket.on('n1c:haptic', (payload) => {
      if (!payload || panicCloakRef.current) return;
      if (meRef.current && payload.fromId === meRef.current.id) return;
      triggerHaptic(Array.isArray(payload.pattern) ? payload.pattern : [120, 80, 120], { gesture: false, acoustic: true });
      pushLog('n1c:haptic', payload.roomId || '');
      dispatchBus('n1c:haptic', payload);
    });

    for (const ev of busEvents) {
      socket.on(ev, (payload) => {
        pushLog(ev, '');
        dispatchBus(ev, payload);
      });
    }

    return () => {
      for (const t of typingTimersRef.current.values()) clearTimeout(t);
      typingTimersRef.current.clear();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [authState, bumpPool, clearAllRamState, dispatchBus, pushLog, refreshBootstrap]);

  const emitSocket = useCallback((event, payload, cb) => {
    if (!socketRef.current?.connected) return false;
    if (cb) socketRef.current.emit(event, payload, cb);
    else socketRef.current.emit(event, payload);
    return true;
  }, []);

  const sendMessage = useCallback(({ roomId, content, replyTo, ttlSeconds, isSpoiler, msgType, viewOnce, silent, mentions }) => {
    return new Promise((resolve, reject) => {
      if (!socketRef.current?.connected) return reject(new Error('Socket disconnected'));
      socketRef.current.emit(
        'message:send',
        { roomId, content, replyTo, ttlSeconds, isSpoiler, msgType, viewOnce, silent: !!silent, mentions },
        (ack) => {
          if (ack?.error) return reject(new Error(ack.error));
          resolve(ack);
        }
      );
    });
  }, []);

  const editMessage = useCallback((messageId, content) => {
    emitSocket('message:edit', { messageId, content });
  }, [emitSocket]);

  const deleteMessage = useCallback((messageId) => {
    emitSocket('message:delete', { messageId });
  }, [emitSocket]);

  const pinMessage = useCallback((messageId) => {
    emitSocket('message:pin', { messageId });
  }, [emitSocket]);

  const reactMessage = useCallback((messageId, emoji) => {
    emitSocket('message:react', { messageId, emoji });
  }, [emitSocket]);

  const sendTyping = useCallback((roomId, isTyping) => {
    if (!roomId) return;
    emitSocket('typing', { roomId, isTyping: !!isTyping });
  }, [emitSocket]);

  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    if (authState !== 'authenticated') { navigator.clearAppBadge?.().catch(() => {}); return; }
    const total = rooms.reduce((a, r) => a + Number(r.unread_count || 0), 0);
    if (total > 0) navigator.setAppBadge?.(total).catch(() => {}); else navigator.clearAppBadge?.().catch(() => {});
  }, [authState, rooms]);

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) || privateRooms.find((r) => r.id === activeRoomId) || null,
    [rooms, privateRooms, activeRoomId]
  );

  const sealPrivateVault = useCallback(() => {
    const tok = privateTokenRef.current;
    const pRooms = privateRoomsRef.current;
    const pSpaces = privateSpacesRef.current;
    privateTokenRef.current = '';
    setPrivateToken('');
    if (pRooms.length) {
      for (const r of pRooms) roomPoolRef.current.delete(r.id);
      bumpPool();
    }
    if (activeRoomRef.current && pRooms.some((r) => r.id === activeRoomRef.current)) {
      setActiveRoomId(null);
    }
    setActiveSpaceId((cur) => (cur && pSpaces.some((s) => s.id === cur) ? null : cur));
    setPrivateRooms([]);
    setPrivateSpaces([]);
    if (socketRef.current?.connected) {
      socketRef.current.emit('vault:seal');
    }
    if (tok) {
      fetch('/api/vault/seal', {
        method: 'POST',
        credentials: 'include',
        keepalive: true,
        headers: { 'x-private-token': tok }
      }).catch(() => {});
    }
  }, [bumpPool]);

  const refreshPrivateBootstrap = useCallback(async (tokOverride) => {
    const tok = tokOverride || privateTokenRef.current;
    if (!tok) return null;
    try {
      const vd = await api.getVaultBootstrap(tok);
      setPrivateRooms(sortRooms(Array.isArray(vd?.rooms) ? vd.rooms : []));
      setPrivateSpaces(Array.isArray(vd?.spaces) ? vd.spaces : []);
      return vd;
    } catch (err) {
      if (err?.status === 401) sealPrivateVault();
      return null;
    }
  }, [sealPrivateVault]);

  const unlockPrivateVault = useCallback(async (token) => {
    if (!token) return;
    privateTokenRef.current = token;
    setPrivateToken(token);
    if (socketRef.current?.connected) {
      socketRef.current.emit('vault:unlock', { token });
    }
    await refreshPrivateBootstrap(token);
  }, [refreshPrivateBootstrap]);

  const activePool = useMemo(() => {
    void poolVersion;
    return activeRoomId
      ? roomPoolRef.current.get(activeRoomId) || { messages: [], hasMore: false, hasNewer: false, readStates: [], loaded: false }
      : { messages: [], hasMore: false, hasNewer: false, readStates: [], loaded: false };
  }, [activeRoomId, poolVersion]);

  const activeUnreadAnchor = useMemo(
    () => (activeRoomId ? (unreadAnchorByRoom[activeRoomId] || null) : null),
    [activeRoomId, unreadAnchorByRoom]
  );

  const activeTypingUsers = useMemo(() => {
    if (!activeRoomId || !typingByRoom[activeRoomId]) return [];
    return Object.values(typingByRoom[activeRoomId]);
  }, [activeRoomId, typingByRoom]);

  const pooledRoomCount = useMemo(() => {
    void poolVersion;
    return roomPoolRef.current.size;
  }, [poolVersion]);

  return useMemo(() => ({
    authState,
    bootError,
    me,
    users,
    rooms,
    spaces,
    voiceByRoom,
    activeSpaceId,
    setActiveSpaceId,
    privateToken,
    privateUnlocked: !!privateToken,
    privateRooms,
    privateSpaces,
    unlockPrivateVault,
    sealPrivateVault,
    refreshPrivateBootstrap,
    onlineUserIds,
    vapidPublicKey,
    iceServers,

    activeRoomId,
    activeRoom,
    messages: activePool.messages,
    hasMore: activePool.hasMore,
    hasNewer: activePool.hasNewer,
    readStates: activePool.readStates,
    roomLoaded: activePool.loaded,
    loadingRoomId,
    loadingOlder,
    pooledRoomCount,
    activeUnreadAnchor,
    clearUnreadAnchor,

    socketStatus,
    typingByRoom,
    activeTypingUsers,
    copresenceByRoom,
    watchByRoom,
    incomingCall,
    setIncomingCall,
    activeGame,
    activeTod,
    activeTrivia,
    importJobs,
    panicBanner,
    dismissPanicBanner: () => setPanicBanner(null),
    upsertImportJob: (job) => {
      if (!job?.id) return;
      setImportJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)].slice(0, 8));
    },
    dismissImportJob: (jobId) => {
      setImportJobs((prev) => prev.filter((j) => j.id !== jobId));
    },
    eventLog: eventLogRef.current,

    refreshBootstrap,
    selectRoom,
    hydrateRoom,
    loadOlderMessages,
    loadNewerMessages,
    jumpToDate,
    jumpToMessage,
    jumpToLatest,
    sendMessage,
    editMessage,
    deleteMessage,
    pinMessage,
    reactMessage,
    sendTyping,
    emitSocket,
    subscribeEvent,
    clearAllRamState,
    clearRoomPanic: async (roomId) => {
      if (!roomId) return;
      const clr = (prev) => prev.map((r) => (
        r.id === roomId ? { ...r, panicActive: false, panicTriggeredByName: '', panicExpiresAt: 0 } : r
      ));
      setRooms(clr);
      setPrivateRooms(clr);
      fetch(`/api/rooms/${encodeURIComponent(roomId)}/panic`, { method: 'DELETE', credentials: 'include' }).catch(() => {});
    },
    executePanic: async (panicRoomId = null) => {
      panicCloakRef.current = true;
      try { window.dispatchEvent(new CustomEvent('alira:panic')); } catch {}
      const rawUrl = (meRef.current?.prefs?.panicRedirectUrl || 'https://instagram.com').trim();
      const targetUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl.replace(/^\/+/, '') || 'instagram.com'}`;
      const hardLogout = !!meRef.current?.prefs?.panicHardLogout;
      const globalAlert = !!meRef.current?.prefs?.panicAlertPeer;
      const targetRoom = panicRoomId
        ? (roomsRef.current.find((r) => r.id === panicRoomId) || privateRoomsRef.current.find((r) => r.id === panicRoomId))
        : null;
      const alertPeer = !!(targetRoom?.alert_peer_panic || globalAlert);
      navigator.clearAppBadge?.().catch(() => {});
      try {
        if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
          navigator.serviceWorker.controller.postMessage({ action: 'wipe-notifications' });
        }
      } catch {}
      try {
        document.body.style.background = '#000';
        document.body.replaceChildren();
      } catch {}
      try {
        const reqs = [
          fetch('/api/security/panic', {
            method: 'POST',
            credentials: 'include',
            keepalive: true,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ panicRoomId: panicRoomId || '', alertPeerGlobal: globalAlert })
          }).catch(() => {})
        ];
        if (panicRoomId) {
          reqs.push(
            fetch(`/api/rooms/${encodeURIComponent(panicRoomId)}/panic`, {
              method: 'POST',
              credentials: 'include',
              keepalive: true,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ alertPeer })
            }).catch(() => {})
          );
        }
        await Promise.race([Promise.allSettled(reqs), new Promise((r) => setTimeout(r, 360))]);
        if (hardLogout) {
          await Promise.race([
            fetch('/auth/logout', { method: 'POST', credentials: 'include', keepalive: true }).catch(() => {}),
            new Promise((r) => setTimeout(r, 150))
          ]);
        }
      } catch {}
      clearAllRamState();
      if (window.AliraNative?.openPanicTarget) {
        window.AliraNative.openPanicTarget(targetUrl);
      } else {
        window.location.replace(targetUrl);
      }
    }
  }), [
    authState, bootError, me, users, rooms, spaces, voiceByRoom, activeSpaceId, privateToken, privateRooms, privateSpaces, unlockPrivateVault, sealPrivateVault, refreshPrivateBootstrap, onlineUserIds, vapidPublicKey, iceServers,
    activeRoomId, activeRoom, activePool, loadingRoomId, loadingOlder, pooledRoomCount, activeUnreadAnchor, clearUnreadAnchor,
    socketStatus, typingByRoom, activeTypingUsers, copresenceByRoom, watchByRoom,
    incomingCall, activeGame, activeTod, activeTrivia, importJobs, panicBanner,
    refreshBootstrap, selectRoom, hydrateRoom, loadOlderMessages, loadNewerMessages,
    jumpToDate, jumpToMessage, jumpToLatest, sendMessage, editMessage, deleteMessage,
    pinMessage, reactMessage, sendTyping, emitSocket, subscribeEvent, clearAllRamState
  ]);
}
