import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyRound, Lock, LogOut, RefreshCw, Shield, ShieldAlert, X } from 'lucide-react';
import { api, apiFetch } from "./lib/api";
import {
  getNativeAppInfo,
  isLeanApp,
  isNativeAndroid,
  openDecoyArticleClean,
  runDeviceAttestation,
  verifyNativeBiometric
} from "./lib/nativeBridge";
import { useSamvaad } from './hooks/useSamvaad';
import {
  getBiometricStatus,
  hasPlatformBiometricAvailable,
  isDesktopOS,
  isDesktopPointer,
  registerBiometricKey,
  verifyBiometricKey,
  verifyDesktopLoginKey
} from './lib/biometrics';
import { applyAccentOverrideToRoot, resolveAutopilotSkin, VALID_SKIN_IDS } from './lib/skins';
import { consumeIgnoredPop, consumeTopBackLayer, popHistoryIfState, useBackLayer } from './lib/backStack';
import { AuroraBackdrop, FloatingPortal, GlassButton, GlassCard } from './components/ui/GlassControls';
import { ChatsPane } from './components/ChatsPane';
import { ChatStage, clearAllRamDrafts } from './components/ChatStage';
import { SettingsHub } from './components/SettingsHub';
import { AvTestModal, CallOverlay } from './components/CallOverlay';
import { ArcadeModal } from './components/ArcadeModal';
import { WatchPickerModal, WatchPlayer } from './components/WatchTogetherModal';
import { ChatImporterModal } from './components/ChatImporterModal';
import { GlassSheet } from './components/ui/GlassControls';
import { AliraLogo } from './components/ui/AliraLogo';
import { runThemeWipe } from './styles/motion';
import { syncSoundPrefs, triggerFeedback } from './lib/soundFx';

export default function App() {
  const sv = useSamvaad();
  const [theme, setTheme] = useState('dark');
  const [skin, setSkin] = useState('spatial');
  const [envelopeMode, setEnvelopeMode] = useState('balanced');
  const [themeSynced, setThemeSynced] = useState(false);
  const [mobileView, setMobileView] = useState('list');
  const [paneTab, setPaneTab] = useState('chats');
  const [settingsView, setSettingsView] = useState('root');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [callRequest, setCallRequest] = useState(null);
  const [loungeRequest, setLoungeRequest] = useState(null);
  const [activeLounge, setActiveLounge] = useState(null);
  const [avTestOpen, setAvTestOpen] = useState(false);
  const [devToken, setDevToken] = useState('');
  const [callHint, setCallHint] = useState('');
  const [arcadeOpen, setArcadeOpen] = useState(false);
  const [watchPickerOpen, setWatchPickerOpen] = useState(false);
  const [watchSession, setWatchSession] = useState(null);
  const [watchMode, setWatchMode] = useState('theatre');
  const [watchPlaying, setWatchPlaying] = useState(false);
  const [liveCall, setLiveCall] = useState(null);
  const [pendingShare, setPendingShare] = useState(null);
  const [shareExportChoice, setShareExportChoice] = useState(null); // { room, file }
  const [shareImporter, setShareImporter] = useState(null); // { room, file }
  const [sharedIntent, setSharedIntent] = useState(null);
  const tabHistoryRef = useRef([]);
  const liveCallRef = useRef(null);
  const watchSessionRef = useRef(null);
  const dismissedWatchKeyRef = useRef('');
  liveCallRef.current = liveCall;
  watchSessionRef.current = watchSession;

  const [curtainLocked, setCurtainLocked] = useState(false);
  const [mandatoryUpdate, setMandatoryUpdate] = useState(null);
  const [passphraseGate, setPassphraseGate] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("passphrase") === "1");
  const [ppInput, setPpInput] = useState("");
  const [ppErr, setPpErr] = useState("");
  const [ppBusy, setPpBusy] = useState(false);
  const nativeInitUserRef = useRef("");
  const authStateRef = useRef(sv.authState);
  authStateRef.current = sv.authState;
  const [captureShield, setCaptureShield] = useState(false);
  const captureTimerRef = useRef(null);
  const devModeActiveRef = useRef(false);
  devModeActiveRef.current = !!(sv.me?.is_admin && devToken);
  useBackLayer(settingsOpen, () => setSettingsOpen(false), 'app-settings');
  useBackLayer(arcadeOpen, () => setArcadeOpen(false), 'app-arcade');
  useBackLayer(watchPickerOpen, () => setWatchPickerOpen(false), 'app-watch-picker');
  useBackLayer(avTestOpen, () => setAvTestOpen(false), 'app-av-test');
  useBackLayer(!!pendingShare && !curtainLocked, () => setPendingShare(null), 'app-share');
  useBackLayer(!!shareExportChoice && !curtainLocked, () => setShareExportChoice(null), 'app-share-choice');
  useBackLayer(!!shareImporter && !curtainLocked, () => setShareImporter(null), 'app-share-import');
  const pendingArticleRef = useRef(new URLSearchParams(window.location.search).get('discreet_article') || '');

  // Keep pendingArticleRef + incoming PWA share_id in sync
  const pullShareFromSw = useCallback(async (shareId) => {
    if (!shareId || !('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const target = navigator.serviceWorker.controller || reg.active;
      if (!target) return;
      const data = await new Promise((resolve) => {
        const mc = new MessageChannel();
        const timer = setTimeout(() => resolve(null), 3500);
        mc.port1.onmessage = (ev) => { clearTimeout(timer); resolve(ev.data?.payload || null); };
        target.postMessage({ type: 'SAMVAAD_GET_SHARE', shareId }, [mc.port2]);
      });
      if (!data) return;
      const reconstructedFiles = (data.files || []).map(
        (f) => new File([f.buffer], f.name || 'shared_file', { type: f.type || 'application/octet-stream', lastModified: f.lastModified || Date.now() })
      );
      setPendingShare({
        title: data.title || '',
        text: data.text || '',
        url: data.url || '',
        files: reconstructedFiles
      });
    } catch {}
  }, []);

  useEffect(() => {
    const onCtx = (e) => {
      const t = e.target;
      const tag = t?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'A' || t?.closest?.('a') || t?.isContentEditable) return;
      e.preventDefault();
    };
    document.addEventListener('contextmenu', onCtx);
    return () => document.removeEventListener('contextmenu', onCtx);
  }, []);

  useEffect(() => {
    const syncUrlParams = () => {
      const qs = new URLSearchParams(window.location.search);
      const art = qs.get('discreet_article');
      if (art) pendingArticleRef.current = art;
      const sid = qs.get('share_id');
      if (sid) {
        window.history.replaceState({}, '', '/');
        pullShareFromSw(sid);
      }
    };
    syncUrlParams();
    window.addEventListener('popstate', syncUrlParams);
    window.addEventListener('focus', syncUrlParams);
    return () => {
      window.removeEventListener('popstate', syncUrlParams);
      window.removeEventListener('focus', syncUrlParams);
    };
  }, [pullShareFromSw]);
  const [bioVerifying, setBioVerifying] = useState(false);
  const [bioError, setBioError] = useState('');
  const [bioNotEnrolled, setBioNotEnrolled] = useState(false);
  const [desktopKeyOpen, setDesktopKeyOpen] = useState(false);
  const [desktopKeyInput, setDesktopKeyInput] = useState('');
  const [desktopKeyErr, setDesktopKeyErr] = useState('');
  const [desktopKeyConfigured, setDesktopKeyConfigured] = useState(false);
  const [bioCredCount, setBioCredCount] = useState(0);
  const bioBootDoneRef = useRef(false);
  const autoPromptedRef = useRef(false);
  const suppressCurtainUntilRef = useRef(0);
  const lastActivityRef = useRef(Date.now());
  const hiddenAtRef = useRef(0);
  const hiddenTimerRef = useRef(null);

  const openWatchForCall = useCallback(async (callInfo) => {
    const c = callInfo || liveCallRef.current;
    let targetRid = c?.roomId || sv.activeRoomId || '';
    if (!targetRid && c?.peerId) {
      const dm = sv.rooms.find((r) => r.type === 'dm' && r.peerId === c.peerId);
      if (dm) targetRid = dm.id;
      else {
        try {
          const res = await api.createDm(c.peerId);
          await sv.refreshBootstrap({ silent: true });
          targetRid = res.roomId || res.room?.id || res.id || '';
        } catch {}
      }
    }
    if (targetRid && targetRid !== sv.activeRoomId) {
      await sv.selectRoom(targetRid);
    }
    setWatchPickerOpen(true);
  }, [sv]);

  const startWatchMedia = (kind, source, title, broadcast = true, meta = {}) => {
    dismissedWatchKeyRef.current = '';
    setWatchSession({
      key: `${kind}:${source}:${Date.now()}`,
      kind, source, title: title || 'Watch Together',
      itemId: meta.itemId || '', hlsUrl: meta.hlsUrl || '',
      durationSec: Number(meta.durationSec || 0), startSec: Number(meta.startSec || 0),
      autoplay: meta.autoplay !== false, remoteSync: null
    });
    setWatchPlaying(meta.autoplay !== false);
    setWatchMode('theatre');
    if (broadcast && sv.activeRoomId) {
      sv.emitSocket('n1d:watch', {
        roomId: sv.activeRoomId,
        payload: {
          kind, source, hlsUrl: meta.hlsUrl || '', title,
          time: Number(meta.startSec || 0), paused: meta.autoplay === false,
          itemId: meta.itemId || '', durationSec: Number(meta.durationSec || 0)
        }
      });
    }
  };

  const routeShareToRoom = async (targetRoom, shareObj) => {
    if (!targetRoom || !shareObj) return;
    const files = shareObj.files || [];
    const isChatExportFile = files.length === 1 && /\.(zip|txt|json)$/i.test(files[0].name || '');
    if (isChatExportFile && !shareObj.forceAsFile) {
      setShareExportChoice({ room: targetRoom, file: files[0] });
      setPendingShare(null);
      return;
    }

    setPendingShare(null);
    setShareExportChoice(null);
    await sv.selectRoom(targetRoom.id);
    setMobileView('chat');

    const isAllVisualMedia = files.length > 0 && files.every((f) => {
      const m = String(f.type || '').toLowerCase();
      return m.startsWith('image/') || m.startsWith('video/') || /\.(jpg|jpeg|png|webp|gif|mp4|webm|mov|m4v)$/i.test(f.name || '');
    });

    const parts = [shareObj.title, shareObj.text, shareObj.url].filter(Boolean);
    const deduped = [];
    for (const part of parts) {
      if (!deduped.some((existing) => existing.includes(part))) deduped.push(part);
    }
    const combinedText = deduped.join('\n').trim();
    const ytMatch = combinedText.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);

    setSharedIntent({
      id: Date.now(),
      roomId: targetRoom.id,
      kind: isAllVisualMedia ? 'media' : (files.length > 0 ? 'docs' : 'text'),
      files,
      text: combinedText,
      youtubeId: ytMatch ? ytMatch[1] : ''
    });
  };

  const joinLiveWatch = (liveSess) => {
    if (!liveSess) return;
    dismissedWatchKeyRef.current = '';
    setWatchSession({
      key: `${liveSess.kind}:${liveSess.source}:${Date.now()}`,
      kind: liveSess.kind,
      source: liveSess.source,
      title: liveSess.title || 'Watch Together',
      itemId: liveSess.itemId || '',
      hlsUrl: liveSess.hlsUrl || '',
      durationSec: Number(liveSess.durationSec || 0),
      startSec: Math.max(0, Math.floor(Number(liveSess.liveTime ?? liveSess.time ?? 0))),
      autoplay: !liveSess.paused,
      remoteSync: null
    });
    setWatchPlaying(!liveSess.paused);
    setWatchMode('theatre');
  };

  useEffect(() => {
    if (sv.authState !== 'authenticated') return undefined;
    const sendVis = () => sv.emitSocket?.('app:visibility', { visible: !document.hidden });
    sendVis();
    document.addEventListener('visibilitychange', sendVis);
    return () => document.removeEventListener('visibilitychange', sendVis);
  }, [sv.authState, sv.emitSocket]);

  useEffect(() => {
    if (sv.authState !== 'authenticated') return undefined;
    return sv.subscribeEvent('n1d:watch', ({ roomId, payload, forceSwitch }) => {
      if (!payload || !roomId) return;
      const c = liveCallRef.current;
      const callRoomMatch = !!(c && (c.roomId === roomId || sv.rooms.some((r) => r.id === roomId && r.type === 'dm' && r.peerId === c.peerId)));
      if (roomId !== sv.activeRoomId && !callRoomMatch) return;

      const streamKey = `${payload.kind}:${payload.source}`;
      if (roomId !== sv.activeRoomId && callRoomMatch) {
        sv.selectRoom(roomId);
      }
      const cur = watchSessionRef.current;
      if (!cur && !forceSwitch && dismissedWatchKeyRef.current === streamKey) return;
      const same = cur && cur.kind === payload.kind && ((payload.itemId && cur.itemId === payload.itemId) || cur.source === payload.source);
      if (same && !forceSwitch) {
        setWatchSession((prev) => (prev ? { ...prev, remoteSync: { ts: Date.now(), time: payload.time, paused: !!payload.paused } } : prev));
        return;
      }
      if (!cur) setWatchMode(callRoomMatch ? 'theatre' : 'pip');
      setWatchSession({
        key: `${payload.kind}:${payload.source}:${Date.now()}`,
        kind: payload.kind, source: payload.source, title: payload.title || 'Watch Together',
        itemId: payload.itemId || '', hlsUrl: payload.hlsUrl || '',
        durationSec: Number(payload.durationSec || 0), startSec: Number(payload.time || 0),
        autoplay: !payload.paused, remoteSync: null
      });
    });
  }, [sv.authState, sv.activeRoomId, sv.rooms, sv.selectRoom, sv.subscribeEvent]);

  // Silent auto-sync WebPush subscription when Notification permission is already granted
  useEffect(() => {
    if (sv.authState !== 'authenticated' || !sv.vapidPublicKey) return undefined;
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return undefined;
    if (Notification.permission !== 'granted') return undefined;
    let dead = false;
    (async () => {
      try {
        await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        const reg = await navigator.serviceWorker.ready;
        if (dead) return;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          const pad = sv.vapidPublicKey.padEnd(sv.vapidPublicKey.length + (4 - (sv.vapidPublicKey.length % 4)) % 4, '=');
          const bin = atob(pad.replace(/-/g, '+').replace(/_/g, '/'));
          const keyBuf = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) keyBuf[i] = bin.charCodeAt(i);
          sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBuf });
        }
        if (sub && !dead) await api.subscribePush(sub).catch(() => {});
      } catch {}
    })();
    return () => { dead = true; };
  }, [sv.authState, sv.vapidPublicKey]);

  useEffect(() => {
    const t = sv.me?.theme;
    if (!t) return;
    if (t.v3Mode === 'light' || t.v3Mode === 'dark') {
      setTheme(t.v3Mode);
      if (!themeSynced) setThemeSynced(true);
    }
    const resolved = resolveAutopilotSkin(t).skinId;
    setSkin(resolved);
    setEnvelopeMode(t.envelopeMode === 'living' ? 'living' : 'balanced');
    applyAccentOverrideToRoot(document.documentElement, t);
  }, [sv.me?.theme, themeSynced]);

  useEffect(() => {
    syncSoundPrefs(sv.me?.prefs || {}, skin);
  }, [sv.me?.prefs, skin]);

  const applyOsTheme = useCallback((payload) => {
    if (!payload || typeof payload !== 'object') return;
    if (payload.mode === 'light' || payload.mode === 'dark') {
      setTheme(payload.mode);
      setThemeSynced(true);
    }
    if (payload.skin && VALID_SKIN_IDS.has(payload.skin)) {
      setSkin(payload.skin);
    }
    applyAccentOverrideToRoot(document.documentElement, {
      accentDot: payload.accentDot || '',
      customAccentHex: payload.customAccentHex || ''
    });
  }, []);

  // Optional same-origin embedded postMessage theme sync (enabled only if localStorage alira_embed_sync === '1')
  useEffect(() => {
    const isEmbedded = typeof window !== 'undefined' && window.self !== window.top;
    if (!isEmbedded) return undefined;
    const onMessage = (e) => {
      if (e.origin !== window.location.origin) return;
      try { if (localStorage.getItem('alira_embed_sync') !== '1') return; } catch { return; }
      if (e.data?.type === 'ALIRA_THEME_SYNC') applyOsTheme(e.data.theme);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [applyOsTheme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-skin', skin);
    document.documentElement.setAttribute('data-envelope', envelopeMode);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas').trim();
      meta.setAttribute('content', bg || (theme === 'dark' ? '#07090e' : '#f1f5f9'));
    }
    try { window.AliraNative?.setSystemUiLight?.(theme === 'light'); } catch {}
  }, [theme, skin, envelopeMode]);

  const syncCurtainMeta = useCallback(async () => {
    try {
      const st = await getBiometricStatus();
      setDesktopKeyConfigured(!!(st?.desktopKeyConfigured || st?.windowsKeyConfigured));
      setBioCredCount(Number(st?.count || 0));
      return st;
    } catch {
      return null;
    }
  }, []);

  const lockVaultManually = useCallback(() => {
    clearAllRamDrafts();
    sv.sealPrivateVault?.();
    if (hiddenTimerRef.current) {
      clearTimeout(hiddenTimerRef.current);
      hiddenTimerRef.current = null;
    }
    hiddenAtRef.current = 0;
    suppressCurtainUntilRef.current = 0;
    setDevToken('');
    setBioError('');
    setDesktopKeyErr('');
    setDesktopKeyOpen(false);
    setCurtainLocked(true);
  }, []);

  const handleEnrollCurrentAppBio = useCallback(async () => {
    if (bioVerifying) return;
    setBioVerifying(true);
    setBioError('');
    suppressCurtainUntilRef.current = Date.now() + 20000;
    try {
      await registerBiometricKey();
      suppressCurtainUntilRef.current = Date.now() + 1500;
      hiddenAtRef.current = 0;
      setBioNotEnrolled(false);
      setCurtainLocked(false);
      setBioError('');
      autoPromptedRef.current = false;
      lastActivityRef.current = Date.now();
      pendingArticleRef.current = '';
      if (!sv.me || !sv.rooms?.length) {
        sv.refreshBootstrap?.({ silent: true });
      }
    } catch (err) {
      suppressCurtainUntilRef.current = 0;
      setBioError(err?.message || 'Could not link fingerprint.');
    } finally {
      setBioVerifying(false);
    }
  }, [bioVerifying, sv]);

  const handleSwitchAccount = useCallback(async () => {
    clearAllRamDrafts();
    try { await apiFetch("/auth/logout", { method: "POST", body: {} }); } catch {}
    if (isNativeAndroid() && typeof window.AliraNative.switchAccount === "function") {
      window.AliraNative.switchAccount();
    } else {
      window.location.href = "/auth/login?next=/&switch=1&reauth=1";
    }
  }, []);

  const handleDesktopUnlockSubmit = useCallback(async (e) => {
    e.preventDefault();
    if (bioVerifying) return;
    const key = desktopKeyInput.trim();
    if (!key) {
      setDesktopKeyErr('Enter your Desktop login key.');
      return;
    }
    setBioVerifying(true);
    setDesktopKeyErr('');
    try {
      await verifyDesktopLoginKey(key);
      suppressCurtainUntilRef.current = Date.now() + 1500;
      hiddenAtRef.current = 0;
      setCurtainLocked(false);
      setDesktopKeyOpen(false);
      setDesktopKeyInput('');
      setDesktopKeyErr('');
      setBioError('');
      autoPromptedRef.current = false;
      lastActivityRef.current = Date.now();
      pendingArticleRef.current = '';
      if (!sv.me || !sv.rooms?.length) {
        sv.refreshBootstrap?.({ silent: true });
      }
    } catch (err) {
      setDesktopKeyErr(err?.message || 'Invalid Desktop login key.');
    } finally {
      setBioVerifying(false);
    }
  }, [bioVerifying, desktopKeyInput, sv]);

  const handleBiometricUnlock = useCallback(async (isAuto = false) => {
    if (bioVerifying) return;
    const desktopClient = isDesktopPointer() || isDesktopOS();
    if (desktopClient) {
      const platOk = await hasPlatformBiometricAvailable();
      if (!platOk) {
        await syncCurtainMeta();
        setDesktopKeyOpen(true);
        if (!isAuto) setBioError('Platform biometrics are unavailable in this desktop browser.');
        return;
      }
    }
    setBioVerifying(true);
    if (!isAuto) setBioError("");
    suppressCurtainUntilRef.current = Date.now() + 20000;
    try {
      await verifyBiometricKey();
      suppressCurtainUntilRef.current = Date.now() + 1500;
      hiddenAtRef.current = 0;
      setCurtainLocked(false);
      setDesktopKeyOpen(false);
      setDesktopKeyInput('');
      setDesktopKeyErr('');
      setBioError('');
      setBioNotEnrolled(false);
      autoPromptedRef.current = false;
      lastActivityRef.current = Date.now();
      pendingArticleRef.current = '';
      if (!sv.me || !sv.rooms?.length) {
        sv.refreshBootstrap?.({ silent: true });
      }
    } catch (err) {
      if (desktopClient) {
        suppressCurtainUntilRef.current = 0;
        const st = await syncCurtainMeta();
        if (st?.desktopKeyConfigured || st?.windowsKeyConfigured) {
          setDesktopKeyOpen(true);
        }
        if (!isAuto) {
          setBioError(err?.message || 'Passkey check canceled or not registered on this device.');
        }
        return;
      }
      if (pendingArticleRef.current) {
        const targetArticle = pendingArticleRef.current;
        pendingArticleRef.current = "";
        openDecoyArticleClean(targetArticle);
        return;
      }
      if (isNativeAndroid()) {
        suppressCurtainUntilRef.current = 0;
        const code = err?.code || err?.data?.code || '';
        if (code === 'BIO_KEY_NOT_ENROLLED') {
          setBioNotEnrolled(true);
          setBioError('Fingerprint not linked to this app yet. Tap "Link Fingerprint" below.');
          return;
        }
        if (!isAuto) setBioError(err?.message || "Fingerprint or face verification required.");
        return;
      }
      if (err?.code === "NO_WEBAUTHN" || err?.code === "NO_CREDS") {
        suppressCurtainUntilRef.current = 0;
        setBioError(err?.message || "Passkey not registered on this device. Re-verify via OIDC.");
        return;
      }
      const msg = String(err?.message || "");
      const gestureBlocked = isAuto && (
        err?.name === "NotAllowedError" ||
        err?.name === "AbortError" ||
        /gesture|not allowed|activation|cancel/i.test(msg)
      );
      if (gestureBlocked || err?.name === "InvalidCharacterError" || /not correctly encoded/i.test(msg)) {
        suppressCurtainUntilRef.current = 0;
        if (!isAuto) setBioError(err?.message || "Verification required.");
        return;
      }
      sv.executePanic?.(sv.activeRoomId);
    } finally {
      setBioVerifying(false);
    }
  }, [bioVerifying, sv, syncCurtainMeta]);

  useEffect(() => {
    if (!curtainLocked) {
      autoPromptedRef.current = false;
      return;
    }
    if (autoPromptedRef.current || bioVerifying) return;
    autoPromptedRef.current = true;
    const desktopClient = isDesktopPointer() || isDesktopOS();
    if (desktopClient) {
      let dead = false;
      (async () => {
        const st = await syncCurtainMeta();
        if (dead) return;
        const platOk = await hasPlatformBiometricAvailable();
        if (platOk && Number(st?.count || 0) > 0) {
          handleBiometricUnlock(true);
        } else if (st?.desktopKeyConfigured || st?.windowsKeyConfigured) {
          setDesktopKeyOpen(true);
        }
      })();
      return () => { dead = true; };
    }
    const t = setTimeout(() => { if (!document.hidden) handleBiometricUnlock(true); }, isNativeAndroid() ? 40 : 60);
    const onFocusBio = () => { if (curtainLocked && !bioVerifying && !document.hidden) handleBiometricUnlock(true); };
    window.addEventListener('focus', onFocusBio);
    return () => { clearTimeout(t); window.removeEventListener('focus', onFocusBio); };
  }, [curtainLocked, bioVerifying, handleBiometricUnlock, syncCurtainMeta]);

  useEffect(() => {
    fetch("/auth/pending-status", { credentials: "include", cache: "no-store" })
      .then((r) => r.json())
      .then((d) => { if (d?.required) setPassphraseGate(true); else setPassphraseGate(false); })
      .catch(() => {});
  }, []);

    // Mandatory Native APK Version Gate & Native Services Sync
  useEffect(() => {
    if (!isNativeAndroid()) return;
    let dead = false;
    const onProg = (ev) => {
      const d = ev?.detail || {};
      setMandatoryUpdate((prev) => prev ? { ...prev, progress: Number(d.progress ?? prev.progress ?? 0), statusText: d.status || prev.statusText, error: "" } : prev);
    };
    const onErr = (ev) => {
      const d = ev?.detail || {};
      setMandatoryUpdate((prev) => prev ? { ...prev, error: d.error || "Update download failed", statusText: "Tap Retry to install update" } : prev);
    };
    window.addEventListener("alira:update-progress", onProg);
    window.addEventListener("alira:update-error", onErr);

    const checkUpdate = async () => {
      try {
        const info = getNativeAppInfo();
        if (!info.versionCode) return;
        const ver = await api.getMobileVersion();
        const latestCode = Number(ver?.latestBuildCode || 0);
        const minCode = Number(ver?.minBuildCode || 0);
        const mustUpdate = latestCode > info.versionCode && (ver?.mandatory !== false || info.versionCode < minCode);
        const flavInfo = ver?.flavors?.[info.flavor];
        if (!dead && mustUpdate && flavInfo?.url) {
          const fullUrl = flavInfo.url.startsWith("http") ? flavInfo.url : (window.location.origin + flavInfo.url);
          setMandatoryUpdate((prev) => prev || {
            latestVersion: ver.latestVersion || "",
            latestBuildCode: latestCode,
            url: fullUrl,
            sha256: flavInfo.sha256 || "",
            progress: 0,
            statusText: "Downloading mandatory security update...",
            error: ""
          });
          if (typeof window.AliraNative.startSelfUpdate === "function") {
            window.AliraNative.startSelfUpdate(fullUrl, flavInfo.sha256 || "");
          }
        }
      } catch {}
    };
    checkUpdate();
    const onVisUpd = () => { if (!document.hidden) checkUpdate(); };
    document.addEventListener("visibilitychange", onVisUpd);
    return () => {
      dead = true;
      window.removeEventListener("alira:update-progress", onProg);
      window.removeEventListener("alira:update-error", onErr);
      document.removeEventListener("visibilitychange", onVisUpd);
    };
  }, []);

  useEffect(() => {
    if (!isNativeAndroid() || sv.authState !== "authenticated" || !sv.me?.id || curtainLocked || mandatoryUpdate) return;
    if (nativeInitUserRef.current === sv.me.id) return;
    nativeInitUserRef.current = sv.me.id;
    if (!isLeanApp()) { try { window.AliraNative?.requestAllCorePermissions?.(); } catch {} }
    runDeviceAttestation().catch(() => {});
  }, [sv.authState, sv.me?.id, curtainLocked, mandatoryUpdate]);

    // Lock on initial load if Hardware Biometric Lock is enabled
  useEffect(() => {
    if (sv.authState === 'authenticated' && sv.me && !bioBootDoneRef.current) {
      bioBootDoneRef.current = true;
      if (sv.me.privacy?.biometricLock && !sv.me.just_logged_in) {
        setDevToken('');
        setCurtainLocked(true);
      }
    }
  }, [sv.authState, sv.me]);

  // App-switch Hardware Biometric Lock (Desktop grace period vs strict mobile)
  useEffect(() => {
    const clearHiddenTimer = () => {
      if (hiddenTimerRef.current) {
        clearTimeout(hiddenTimerRef.current);
        hiddenTimerRef.current = null;
      }
    };
    const onLockDev = () => {
      sv.sealPrivateVault?.();
      setDevToken("");
      setBioVerifying(false);
    };
    const onVis = () => {
      if (document.hidden) {
        sv.sealPrivateVault?.();
        setDevToken("");
        setBioVerifying(false);
        autoPromptedRef.current = false;
      }
      if (sv.authState !== 'authenticated' || !sv.me?.privacy?.biometricLock) {
        clearHiddenTimer();
        hiddenAtRef.current = 0;
        return;
      }
      if (Date.now() < suppressCurtainUntilRef.current) return;
      const desktop = isDesktopPointer() || isDesktopOS();
      const mode = desktop ? (sv.me?.prefs?.desktopCurtainMode || '30s') : 'instant';

      if (document.hidden) {
        if (mode === 'idle') return;
        if (mode === 'instant') {
          clearHiddenTimer();
          hiddenAtRef.current = 0;
          setDevToken('');
          setBioError('');
          setCurtainLocked(true);
          return;
        }
        hiddenAtRef.current = Date.now();
        clearHiddenTimer();
        hiddenTimerRef.current = setTimeout(() => {
          hiddenTimerRef.current = null;
          if (document.hidden && Date.now() >= suppressCurtainUntilRef.current) {
            setDevToken('');
            setBioError('');
            setCurtainLocked(true);
          }
        }, 30000);
      } else {
        clearHiddenTimer();
        const hidAt = hiddenAtRef.current;
        hiddenAtRef.current = 0;
        if (mode === '30s' && hidAt && Date.now() - hidAt >= 30000) {
          setDevToken('');
          setBioError('');
          setCurtainLocked(true);
        }
      }
    };
    let lastFilePickerTs = 0;
    const onFileInputClick = (e) => {
      if (e.target && e.target.tagName === 'INPUT' && e.target.type === 'file') {
        lastFilePickerTs = Date.now();
      }
    };
    document.addEventListener('click', onFileInputClick, true);
    let blurTimer = null;
    const onBlur = () => {
      if (!(isDesktopPointer() || isDesktopOS())) return;
      if (Date.now() < suppressCurtainUntilRef.current) return;
      if (Date.now() - lastFilePickerTs < 30000) return;
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'IFRAME' || (ae.tagName === 'INPUT' && ae.type === 'file'))) return;
      if (blurTimer) clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        const curAe = document.activeElement;
        if (curAe && (curAe.tagName === 'IFRAME' || (curAe.tagName === 'INPUT' && curAe.type === 'file'))) return;
        if (Date.now() - lastFilePickerTs < 30000) return;
        if (!document.hasFocus() && Date.now() >= suppressCurtainUntilRef.current) {
          sv.sealPrivateVault?.();
        }
      }, 220);
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('alira:lock-dev', onLockDev);
    window.addEventListener('blur', onBlur);
    return () => {
      clearHiddenTimer();
      if (blurTimer) clearTimeout(blurTimer);
      document.removeEventListener('click', onFileInputClick, true);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('alira:lock-dev', onLockDev);
      window.removeEventListener('blur', onBlur);
    };
  }, [sv.authState, sv.me?.privacy?.biometricLock, sv.me?.prefs?.desktopCurtainMode]);

  // Customizable Idle Auto-Lock Timer (auto-disengaged while Watch Together media is playing; Flip-to-Panic stays 100% armed)
  useEffect(() => {
    const idleSec = Number(sv.me?.prefs?.idleLockSec || 0);
    if (sv.authState !== 'authenticated' || !idleSec || curtainLocked) return;

    const bump = () => { lastActivityRef.current = Date.now(); };
    const events = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, bump, { passive: true }));

    const timer = setInterval(() => {
      if (watchSession && watchPlaying) {
        lastActivityRef.current = Date.now();
        return;
      }
      if (Date.now() - lastActivityRef.current >= idleSec * 1000) {
        const useBio = !!sv.me?.privacy?.biometricLock;
        const curRid = sv.activeRoomId;
        sv.sealPrivateVault?.();
        sv.clearAllRamState?.();
        if (useBio) {
          setDevToken('');
          setMobileView('list');
          setCurtainLocked(true);
        } else {
          sv.executePanic?.(curRid);
        }
      }
    }, 4000);

    return () => {
      clearInterval(timer);
      events.forEach((ev) => window.removeEventListener(ev, bump));
    };
  }, [sv.authState, sv.me?.prefs?.idleLockSec, sv.me?.privacy?.biometricLock, curtainLocked, watchSession, watchPlaying, sv]);

  // Bed-Safe Dynamic Gyro Flip-to-Panic: Pitch (beta) + Sideways Roll (gravity Z), 25Hz throttled
  useEffect(() => {
    if (sv.authState !== 'authenticated' || curtainLocked) return;
    if (sv.me?.prefs?.panicFlip === false) return;
    let lastPanicTs = 0;
    let lastMotionBurstTs = 0;
    let lastMotionSampleTs = 0;
    let lastOrientSampleTs = 0;
    const samples = [];
    const zSamples = [];

    const triggerPanic = () => {
      clearAllRamDrafts();
      lastPanicTs = Date.now();
      samples.length = 0;
      zSamples.length = 0;
      sv.executePanic?.(sv.activeRoomId);
    };

    const onMotion = (e) => {
      if (document.hidden) return;
      const now = Date.now();
      const rr = e.rotationRate;
      const hasGyro = !!(rr && (rr.alpha !== null || rr.beta !== null || rr.gamma !== null));
      const rotMag = hasGyro ? Math.max(Math.abs(rr.alpha || 0), Math.abs(rr.beta || 0), Math.abs(rr.gamma || 0)) : 0;
      const acc = e.acceleration;
      const accMag = acc ? Math.hypot(acc.x || 0, acc.y || 0, acc.z || 0) : 0;
      if (rotMag > 75 || accMag > 2.2) lastMotionBurstTs = now;
      if (now - lastMotionSampleTs < 38) return;
      lastMotionSampleTs = now;

      const g = e.accelerationIncludingGravity;
      if (g && typeof g.z === 'number') {
        zSamples.push({ ts: now, z: g.z });
        while (zSamples.length > 0 && now - zSamples[0].ts > 950) zSamples.shift();
        if (g.z <= -7.6 && now - lastPanicTs > 5000) {
          const wasFaceUpZ = zSamples.some((s) => now - s.ts <= 900 && s.z >= 4.5);
          if (wasFaceUpZ && (!hasGyro || (now - lastMotionBurstTs <= 950))) triggerPanic();
        }
      }
    };

    const onOrientation = (e) => {
      if (document.hidden || e.beta === null || e.beta === undefined) return;
      const now = Date.now();
      if (now - lastOrientSampleTs < 38) return;
      lastOrientSampleTs = now;
      const absBeta = Math.abs(e.beta);
      samples.push({ ts: now, absBeta });
      while (samples.length > 0 && now - samples[0].ts > 900) samples.shift();

      if (absBeta > 154 && now - lastPanicTs > 5000) {
        const hadFaceUpRecently = samples.some((s) => now - s.ts <= 850 && s.absBeta < 88);
        const fastAngularFlip = samples.some((s) => now - s.ts <= 650 && (absBeta - s.absBeta) > 80);
        const hasMotion = (now - lastMotionBurstTs) <= 950 || fastAngularFlip;
        if (hadFaceUpRecently && hasMotion) triggerPanic();
      }
    };

    window.addEventListener('devicemotion', onMotion, { passive: true });
    window.addEventListener('deviceorientation', onOrientation, { passive: true });
    return () => {
      window.removeEventListener('devicemotion', onMotion);
      window.removeEventListener('deviceorientation', onOrientation);
    };
  }, [sv.authState, sv.me?.prefs?.panicFlip, sv.activeRoomId, curtainLocked, sv]);

  // Multi-Depth 3D Parallax (Mobile Gyro w/ iOS permission hook + Desktop Cursor Tilt)
  useEffect(() => {
    const GYRO_DEPTH = {
      spatial: 1.0,
      liquid: 1.25,
      frutiger: 1.15,
      synthwave: 0.95,
      clay: 0.8,
      bento: 0.55,
      nordic: 0.55,
      wabisabi: 0.5,
      swiss: 0.25,
      brutal: 0.25,
      terminal: 0.2,
      stealth: 0.35
    };
    const mult = GYRO_DEPTH[skin] ?? 1.0;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const root = document.documentElement;
    const resetTargets = () => {
      root.style.setProperty('--tilt-x', '0px');
      root.style.setProperty('--tilt-y', '0px');
      root.style.setProperty('--tilt-rx', '0deg');
      root.style.setProperty('--tilt-ry', '0deg');
    };

    if (sv.authState !== 'authenticated' || curtainLocked || sv.me?.theme?.motionWallpaper === false || mult === 0 || reduced) {
      resetTargets();
      return;
    }

    let tx = 0, ty = 0, lx = 0, ly = 0, raf = 0;
    let baseGamma = null, baseBeta = null;
    let lastStrX = '', lastStrY = '';

    const writeVars = (xVal, yVal) => {
      const xStr = `${xVal.toFixed(1)}px`;
      const yStr = `${yVal.toFixed(1)}px`;
      if (xStr === lastStrX && yStr === lastStrY) return;
      lastStrX = xStr;
      lastStrY = yStr;
      root.style.setProperty('--tilt-x', xStr);
      root.style.setProperty('--tilt-y', yStr);
      root.style.setProperty('--tilt-rx', `${(-yVal * 0.14).toFixed(2)}deg`);
      root.style.setProperty('--tilt-ry', `${(xVal * 0.14).toFixed(2)}deg`);
    };

    const tick = () => {
      raf = 0;
      const dx = tx - lx;
      const dy = ty - ly;
      if (Math.abs(dx) < 0.08 && Math.abs(dy) < 0.08) {
        lx = tx;
        ly = ty;
        writeVars(lx, ly);
        return;
      }
      lx += dx * 0.18;
      ly += dy * 0.18;
      writeVars(lx, ly);
      raf = requestAnimationFrame(tick);
    };

    const onOrient = (e) => {
      if (document.hidden || typeof e.gamma !== 'number' || typeof e.beta !== 'number') return;
      if (baseGamma === null) { baseGamma = e.gamma; baseBeta = e.beta; }
      // Slowly re-center baseline so natural posture changes stay responsive
      baseGamma = baseGamma * 0.992 + e.gamma * 0.008;
      baseBeta = baseBeta * 0.992 + e.beta * 0.008;
      const dg = Math.max(-28, Math.min(28, e.gamma - baseGamma));
      const db = Math.max(-28, Math.min(28, e.beta - baseBeta));
      const nextTx = -(dg / 28) * 28 * mult;
      const nextTy = -(db / 28) * 24 * mult;
      if (Math.abs(nextTx - tx) < 0.15 && Math.abs(nextTy - ty) < 0.15) return;
      tx = nextTx;
      ty = nextTy;
      if (!raf) raf = requestAnimationFrame(tick);
    };

    const onPointerMove = (e) => {
      if (e.pointerType !== 'mouse' || document.hidden) return;
      const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
      const nextTx = -nx * 20 * mult;
      const nextTy = -ny * 16 * mult;
      if (Math.abs(nextTx - tx) < 0.2 && Math.abs(nextTy - ty) < 0.2) return;
      tx = nextTx;
      ty = nextTy;
      if (!raf) raf = requestAnimationFrame(tick);
    };

    let iosAsked = false;
    const requestIosMotion = () => {
      if (iosAsked) return;
      iosAsked = true;
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        DeviceOrientationEvent.requestPermission().catch(() => {});
      }
    };

    window.addEventListener('deviceorientation', onOrient, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', requestIosMotion, { once: true, passive: true });
    return () => {
      window.removeEventListener('deviceorientation', onOrient);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', requestIosMotion);
      if (raf) cancelAnimationFrame(raf);
      resetTargets();
    };
  }, [sv.authState, sv.me?.theme?.motionWallpaper, skin, curtainLocked]);

  // System-Wide Anti-Screenshot / Screen-Capture & Anti-Inspect / Anti-Select Shield (#6 & #7)
  useEffect(() => {
    const isEditable = (el) => {
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || !!el.isContentEditable;
    };

    const flashCaptureShield = (ms = 2200) => {
      setCaptureShield(true);
      if (captureTimerRef.current) clearTimeout(captureTimerRef.current);
      captureTimerRef.current = setTimeout(() => {
        captureTimerRef.current = null;
        if (!document.hidden && document.hasFocus()) setCaptureShield(false);
      }, ms);
    };

    const onVisCapture = () => {
      if (document.hidden) {
        setCaptureShield(true);
      } else if (!captureTimerRef.current) {
        setCaptureShield(false);
      }
    };

    const onWindowBlur = () => {
      if (isDesktopPointer() || isDesktopOS()) return;
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'IFRAME' || (ae.tagName === 'INPUT' && ae.type === 'file'))) return;
      setCaptureShield(true);
    };

    const onWindowFocus = () => {
      if (!captureTimerRef.current && !document.hidden) setCaptureShield(false);
    };

    const onKeyGuard = (e) => {
      const k = String(e.key || '').toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      const isPrintOrSnap =
        k === 'printscreen' ||
        (mod && k === 'p') ||
        (e.ctrlKey && e.shiftKey && k === 's') ||
        (e.metaKey && e.shiftKey && (k === '3' || k === '4' || k === '5'));

      if (isPrintOrSnap) {
        e.preventDefault();
        e.stopPropagation();
        flashCaptureShield(2400);
        try { navigator.clipboard?.writeText?.(''); } catch {}
        return;
      }

      if (devModeActiveRef.current) return;
      const isInspectOrSave =
        k === 'f12' ||
        (mod && e.shiftKey && (k === 'i' || k === 'j' || k === 'c')) ||
        (mod && (k === 'u' || k === 's'));
      if (isInspectOrSave) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onSelectStart = (e) => {
      if (!isEditable(e.target)) e.preventDefault();
    };
    const onDragStart = (e) => {
      if (!isEditable(e.target)) e.preventDefault();
    };
    const onCopyCut = (e) => {
      if (!devModeActiveRef.current && !isEditable(e.target)) {
        e.preventDefault();
      }
    };

    document.addEventListener('visibilitychange', onVisCapture);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('keydown', onKeyGuard, true);
    window.addEventListener('keyup', onKeyGuard, true);
    document.addEventListener('selectstart', onSelectStart, true);
    document.addEventListener('dragstart', onDragStart, true);
    document.addEventListener('copy', onCopyCut, true);
    document.addEventListener('cut', onCopyCut, true);
    return () => {
      if (captureTimerRef.current) clearTimeout(captureTimerRef.current);
      document.removeEventListener('visibilitychange', onVisCapture);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('keydown', onKeyGuard, true);
      window.removeEventListener('keyup', onKeyGuard, true);
      document.removeEventListener('selectstart', onSelectStart, true);
      document.removeEventListener('dragstart', onDragStart, true);
      document.removeEventListener('copy', onCopyCut, true);
      document.removeEventListener('cut', onCopyCut, true);
    };
  }, []);

  useEffect(() => {
    if (sv.authState === 'authenticated' && !sv.activeRoomId && sv.rooms.length > 0 && window.innerWidth >= 860) {
      const firstText = sv.rooms.find((r) => r.channel_type !== 'voice') || sv.rooms[0];
      if (firstText) sv.selectRoom(firstText.id);
    }
  }, [sv.authState, sv.activeRoomId, sv.rooms, sv.selectRoom]);

  useEffect(() => {
    let baseH = Math.round(window.visualViewport?.height || window.innerHeight);
    let hasKb = false;
    document.documentElement.style.setProperty('--kb-h', '300px');
    const syncVv = () => {
      const vv = window.visualViewport;
      const h = Math.round(vv ? vv.height : window.innerHeight);
      const top = vv ? vv.offsetTop : 0;
      const tag = document.activeElement?.tagName;
      const isField = tag === 'INPUT' || tag === 'TEXTAREA';
      if (h > baseH || (!isField && Math.abs(h - baseH) < 110)) {
        baseH = h;
      }
      const delta = baseH - h;
      const curKb = delta > 12 ? Math.max(0, Math.min(440, delta)) : 0;
      document.documentElement.style.setProperty('--kb-cur', `${curKb}px`);
      if (delta > 110) {
        const kb = Math.max(240, Math.min(440, delta));
        hasKb = true;
        document.documentElement.style.setProperty('--kb-h', `${kb}px`);
        document.documentElement.dataset.kbOpen = '1';
      } else {
        if (!hasKb) document.documentElement.style.setProperty('--kb-h', '300px');
        document.documentElement.dataset.kbOpen = '0';
      }
      document.documentElement.style.setProperty('--vvh', `${h}px`);
      document.documentElement.style.setProperty('--vv-top', `${Math.max(0, Math.round(top))}px`);
      if (window.scrollY !== 0) window.scrollTo(0, 0);
    };
    syncVv();
    window.visualViewport?.addEventListener('resize', syncVv);
    window.visualViewport?.addEventListener('scroll', syncVv);
    window.addEventListener('resize', syncVv);
    return () => {
      window.visualViewport?.removeEventListener('resize', syncVv);
      window.visualViewport?.removeEventListener('scroll', syncVv);
      window.removeEventListener('resize', syncVv);
    };
  }, []);

  useEffect(() => {
    if (mobileView === 'chat' && !sv.activeRoomId) {
      setMobileView('list');
    }
  }, [mobileView, sv.activeRoomId]);

  function handleSelectRoom(roomId) {
    sv.selectRoom(roomId);
    setMobileView('chat');
    try {
      window.history.pushState({ v3Scope: 'samvaad', v3View: 'chat', roomId }, '');
    } catch {}
  }

  function handleChangePaneTab(nextTab) {
    if (nextTab === paneTab) return;
    tabHistoryRef.current.push(paneTab);
    if (tabHistoryRef.current.length > 20) tabHistoryRef.current.shift();
    if (nextTab !== 'settings') setSettingsView('root');
    setPaneTab(nextTab);
    try {
      window.history.pushState({ v3Scope: 'samvaad', v3Tab: nextTab }, '');
    } catch {}
  }

  function handleSettingsViewChange(nextView) {
    if (nextView === settingsView) return;
    setSettingsView(nextView);
    if (nextView === 'detail') {
      try {
        window.history.pushState({ v3Scope: 'samvaad', v3SettingsView: 'detail' }, '');
      } catch {}
    }
  }

  // Native Android Back gesture & PWA History Trap across all tabs & sub-menus
  useEffect(() => {
    const handlePopState = () => {
      if (consumeIgnoredPop()) return;
      if (consumeTopBackLayer()) return;
      if (watchSession) { setWatchSession(null); return; }

      if (mobileView === 'chat') {
        triggerFeedback('back');
        setMobileView('list');
        sv.selectRoom(null);
        return;
      }

      if (paneTab === 'settings' && settingsView === 'detail') {
        triggerFeedback('back');
        setSettingsView('root');
        return;
      }

      if (paneTab === 'chats' && sv.activeSpaceId) {
        sv.setActiveSpaceId(null);
        return;
      }

      if (paneTab === 'chats' && sv.privateUnlocked) {
        sv.sealPrivateVault?.();
        return;
      }

      if (tabHistoryRef.current.length > 0) {
        const prevTab = tabHistoryRef.current.pop();
        setSettingsView('root');
        setPaneTab(prevTab || 'chats');
        return;
      }

      if (paneTab !== 'chats') {
        setSettingsView('root');
        setPaneTab('chats');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [mobileView, paneTab, settingsView, watchSession, sv]);

  return (
    <>
      <AuroraBackdrop />
      {passphraseGate && (
        <div style={{ position: "fixed", inset: 0, zIndex: 420, background: "#05070c", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <GlassCard style={{ width: "min(360px, 100%)", padding: 26, display: "flex", flexDirection: "column", gap: 12 }}>
            <AliraLogo size={42} radius={13} style={{ margin: "0 auto 2px" }} />
            <div style={{ fontWeight: 700, fontSize: "1rem", textAlign: "center" }}>Continue</div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (ppBusy || !ppInput.trim()) return;
                setPpBusy(true);
                setPpErr("");
                try {
                  const r = await fetch("/auth/passphrase/verify", {
                    method: "POST",
                    credentials: "include",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ passphrase: ppInput.trim() })
                  });
                  const d = await r.json().catch(() => ({}));
                  if (!r.ok) {
                    setPpErr(d?.error || "Incorrect passphrase.");
                    return;
                  }
                  setPpInput("");
                  setPassphraseGate(false);
                  try { window.history.replaceState({}, "", "/"); } catch {}
                  window.location.replace("/");
                } catch {
                  setPpErr("Could not verify. Try again.");
                } finally {
                  setPpBusy(false);
                }
              }}
              style={{ display: "flex", flexDirection: "column", gap: 10 }}
            >
              <input
                type="password"
                autoComplete="new-password"
                data-lpignore="true"
                data-1p-ignore="true"
                className="v3-input"
                placeholder="Passphrase"
                value={ppInput}
                onChange={(e) => setPpInput(e.target.value)}
                autoFocus
              />
              {ppErr && <div style={{ fontSize: "0.76rem", color: "var(--danger)", textAlign: "center" }}>{ppErr}</div>}
              <GlassButton type="submit" variant="primary" disabled={ppBusy} style={{ minHeight: 42 }}>
                <Lock size={14} /> {ppBusy ? "Checking..." : "Continue"}
              </GlassButton>
            </form>
          </GlassCard>
        </div>
      )}
      {mandatoryUpdate && (
        <div style={{ position: "fixed", inset: 0, zIndex: 450, background: "#05070c", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <GlassCard style={{ width: "min(380px, 100%)", padding: 24, display: "flex", flexDirection: "column", gap: 12, textAlign: "center" }}>
            <AliraLogo size={46} radius={14} style={{ margin: "0 auto" }} />
            <div style={{ fontWeight: 750, fontSize: "1.05rem" }}>Alira Update Required</div>
            <div style={{ fontSize: "0.82rem", color: "var(--text-secondary)" }}>
              Version {mandatoryUpdate.latestVersion} (Build #{mandatoryUpdate.latestBuildCode}) is required to continue.
            </div>
            <div style={{ width: "100%", height: 8, borderRadius: 99, background: "rgba(255,255,255,0.1)", overflow: "hidden" }}>
              <div style={{ width: Math.min(100, Math.max(4, mandatoryUpdate.progress || 0)) + "%", height: "100%", background: "var(--accent-solid)", transition: "width 180ms ease" }} />
            </div>
            <div style={{ fontSize: "0.76rem", color: mandatoryUpdate.error ? "var(--danger)" : "var(--text-secondary)" }}>
              {mandatoryUpdate.error || mandatoryUpdate.statusText || "Preparing update..."}
            </div>
            <GlassButton type="button" variant="primary" onClick={() => {
              setMandatoryUpdate((p) => p ? { ...p, error: "", statusText: "Downloading mandatory security update..." } : p);
              window.AliraNative?.startSelfUpdate?.(mandatoryUpdate.url, mandatoryUpdate.sha256 || "");
            }}>
              <RefreshCw size={14} /> Retry / Install Update
            </GlassButton>
          </GlassCard>
        </div>
      )}
      {captureShield && sv.authState === 'authenticated' && !curtainLocked && (
        <div className="v3-capture-shield" onClick={() => !document.hidden && setCaptureShield(false)}>
          <Shield size={32} color="var(--accent-solid)" />
          <div>Alira Screen Shield Active</div>
          <div style={{ fontSize: '0.75rem', opacity: 0.72 }}>Protected against capture &amp; background preview</div>
        </div>
      )}

      {curtainLocked && (() => {
        const isDesktop = isDesktopPointer() || isDesktopOS();
        return (
          <div
            onClick={() => { if (!isDesktop) handleBiometricUnlock(false); }}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 350,
              background: '#05070c',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 24,
              cursor: isDesktop ? 'default' : 'pointer'
            }}
          >
            {isDesktop ? (
              <GlassCard style={{ width: 'min(400px, 100%)', padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }} onClick={(e) => e.stopPropagation()}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Shield size={24} color="var(--accent-solid)" />
                  <div>
                    <div style={{ fontWeight: 750, fontSize: '1rem' }}>Locked</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                      Verify your identity to resume ({bioCredCount > 0 ? `${bioCredCount} passkey${bioCredCount === 1 ? '' : 's'} linked` : 'Desktop fallback ready'})
                    </div>
                  </div>
                </div>

                {bioError && (
                  <div style={{ fontSize: '0.77rem', color: 'var(--danger)', padding: '8px 10px', borderRadius: 10, background: 'rgba(239,68,68,0.12)' }}>
                    {bioError}
                  </div>
                )}

                {desktopKeyOpen && (
                  desktopKeyConfigured ? (
                    <form onSubmit={handleDesktopUnlockSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <input
                        type="password"
                        className="v3-input"
                        placeholder="Enter Desktop Login Key..."
                        value={desktopKeyInput}
                        onChange={(e) => setDesktopKeyInput(e.target.value)}
                        autoFocus
                      />
                      {desktopKeyErr && <div style={{ fontSize: '0.75rem', color: 'var(--danger)' }}>{desktopKeyErr}</div>}
                      <GlassButton type="submit" variant="primary" disabled={bioVerifying}>
                        <Lock size={14} /> {bioVerifying ? 'Verifying...' : 'Unlock with Desktop Key'}
                      </GlassButton>
                    </form>
                  ) : (
                    <div style={{ fontSize: '0.77rem', color: 'var(--text-secondary)', lineHeight: 1.4, padding: '8px 10px', borderRadius: 10, background: 'var(--bg-glass-subtle)' }}>
                      No Desktop Login Key configured yet. Re-verify via OIDC below, then set one under Settings → OpSec &amp; Lock.
                    </div>
                  )
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <GlassButton type="button" variant="primary" onClick={() => handleBiometricUnlock(false)} disabled={bioVerifying}>
                    <Shield size={14} /> {bioVerifying ? 'Verifying...' : 'Verify Passkey'}
                  </GlassButton>
                  <GlassButton type="button" onClick={() => { setDesktopKeyOpen((v) => !v); setDesktopKeyErr(''); }}>
                    <KeyRound size={14} /> Unlock with Desktop Key
                  </GlassButton>
                  <a href="/auth/login?next=/" style={{ textDecoration: 'none' }}>
                    <GlassButton type="button" style={{ width: '100%' }}>
                      <RefreshCw size={14} /> Re-verify via OIDC
                    </GlassButton>
                  </a>
                  <GlassButton type="button" variant="danger" onClick={handleSwitchAccount}>
                    <LogOut size={14} /> Switch Account / Sign Out
                  </GlassButton>
                </div>
              </GlassCard>
            ) : (
              <div style={{ textAlign: "center", color: "rgba(255,255,255,0.65)", fontSize: "0.86rem", display: "flex", flexDirection: "column", alignItems: "center", gap: 10, maxWidth: 300 }}>
                <Shield size={30} style={{ opacity: 0.6 }} />
                <div>{bioVerifying ? "Verifying..." : "Tap to verify"}</div>
                {bioError && <div style={{ fontSize: "0.76rem", color: "#f87171" }}>{bioError}</div>}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center", marginTop: 10 }} onClick={(e) => e.stopPropagation()}>
                  {bioNotEnrolled && isNativeAndroid() && (
                    <GlassButton type="button" variant="primary" disabled={bioVerifying} onClick={handleEnrollCurrentAppBio} style={{ fontSize: "0.74rem", padding: "6px 12px" }}>
                      <Shield size={13} /> Link Fingerprint
                    </GlassButton>
                  )}
                  <GlassButton type="button" onClick={() => { if (isNativeAndroid() && window.AliraNative?.startKavachAuth) window.AliraNative.startKavachAuth(false); else window.location.href = "/auth/login?next=/&reauth=1"; }} style={{ fontSize: "0.74rem", padding: "6px 12px" }}>
                    Use OIDC Auth
                  </GlassButton>
                  <GlassButton type="button" onClick={handleSwitchAccount} style={{ fontSize: "0.74rem", padding: "6px 12px" }}>
                    Switch Account
                  </GlassButton>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {sv.authState === 'loading' && (
        <main style={{ position: 'relative', zIndex: 1, minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <GlassCard style={{ textAlign: 'center', padding: 26 }}>
            <AliraLogo size={46} radius={14} style={{ margin: '0 auto 10px' }} />
            <div style={{ fontWeight: 700 }}>Loading...</div>
          </GlassCard>
        </main>
      )}

      {sv.authState === 'unauthenticated' && (
        <main style={{ position: 'relative', zIndex: 1, minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <GlassCard style={{ textAlign: 'center', maxWidth: 360, width: '100%', padding: 30 }}>
            <AliraLogo size={54} radius={16} style={{ margin: '0 auto 12px' }} />
            <h1 style={{ margin: '0 0 6px', fontSize: '1.45rem' }}>Alira</h1>
            <p style={{ margin: '0 0 20px', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
              
            </p>
                        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <GlassButton
                type="button"
                variant="primary"
                style={{ width: "100%", minHeight: 44 }}
                onClick={() => {
                  if (isNativeAndroid() && window.AliraNative?.startKavachAuth) {
                    window.AliraNative.startKavachAuth(false);
                  } else {
                    window.location.href = "/auth/login?next=/&reauth=1";
                  }
                }}
              >
                <Lock size={15} /> Sign in with OIDC
              </GlassButton>
              <GlassButton
                type="button"
                style={{ width: "100%", minHeight: 40 }}
                onClick={() => {
                  if (isNativeAndroid() && window.AliraNative?.startKavachAuth) {
                    window.AliraNative.startKavachAuth(true);
                  } else {
                    window.location.href = "/auth/login?next=/&switch=1&reauth=1";
                  }
                }}
              >
                <RefreshCw size={14} /> Switch Account / Pick Profile
              </GlassButton>
              {!isNativeAndroid() && (
                <a
                  href="/home"
                  style={{ marginTop: 6, fontSize: "0.78rem", color: "var(--text-secondary)", textDecoration: "none" }}
                >
                  About Alira &amp; Android Downloads →
                </a>
              )}
            </div>
          </GlassCard>
        </main>
      )}

      {sv.authState === 'authenticated' && (
        <div className="v3-shell" data-mobile-view={mobileView}>
          <ChatsPane
            sv={sv}
            theme={theme}
            onToggleTheme={(ev) => {
              const next = theme === 'dark' ? 'light' : 'dark';
              triggerFeedback('themeShift', { skinId: skin });
              runThemeWipe(() => {
                document.documentElement.setAttribute('data-theme', next);
                setTheme(next);
              }, ev).then(() => {
                api.updateTheme({ ...(sv.me?.theme || {}), v3Mode: next }).then(() => sv.refreshBootstrap({ silent: true })).catch(() => {});
              });
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onSelectRoom={handleSelectRoom}
            onStartCall={(req) => setCallRequest(req)}
            onJoinVoiceLounge={(req) => setLoungeRequest(req)}
            activeLoungeRoomId={activeLounge?.roomId || ''}
            onLockVault={lockVaultManually}
            paneTab={paneTab}
            settingsView={settingsView}
            onChangePaneTab={handleChangePaneTab}
            onOpenAvTest={(sv.me?.is_admin && devToken) ? () => setAvTestOpen(true) : null}
            settingsNode={
              <SettingsHub
                inline
                open
                view={settingsView}
                onViewChange={handleSettingsViewChange}
                onClose={() => {}}
                sv={sv}
                theme={theme}
                onSetTheme={setTheme}
                skin={skin}
                onSetSkin={setSkin}
                devToken={devToken}
                onSetDevToken={setDevToken}
                onLockVault={lockVaultManually}
              />
            }
          />
          <ChatStage
            sv={sv}
            curtainLocked={curtainLocked}
            watchActive={!!watchSession}
            sharedIntent={sharedIntent}
            onConsumeSharedIntent={(id) => setSharedIntent((cur) => (cur && cur.id === id ? null : cur))}
            onStartWatchMedia={startWatchMedia}
            onBack={() => {
              triggerFeedback('back');
              setMobileView('list');
              sv.selectRoom(null);
              popHistoryIfState((s) => s?.v3View === 'chat');
            }}
            onOpenFeature={(type) => {
              if (type === 'game' && !isLeanApp()) setArcadeOpen(true);
              else if (type === 'watch' && !isLeanApp()) setWatchPickerOpen(true);
              else {
                setCallHint(`${String(type).toUpperCase()} is unavailable in this view.`);
                setTimeout(() => setCallHint(''), 2200);
              }
            }}
            onStartCall={(room, callType) => {
              if (!room?.peerId) {
                setCallHint('Open a 1-on-1 DM or use the Calls tab to call a contact.');
                setTimeout(() => setCallHint(''), 2600);
                return;
              }
              setCallRequest({
                peerId: room.peerId,
                peerName: room.title || room.name,
                peerAvatar: room.peerAvatar || null,
                roomId: room.id,
                callType
              });
            }}
          />
          {settingsOpen && (
            <SettingsHub
              open={settingsOpen}
              onClose={() => setSettingsOpen(false)}
              sv={sv}
              theme={theme}
              onSetTheme={setTheme}
              skin={skin}
              onSetSkin={setSkin}
              devToken={devToken}
              onSetDevToken={setDevToken}
              onLockVault={lockVaultManually}
            />
          )}
        </div>
      )}

      {callHint && (
        <FloatingPortal>
          <div className="v3-call-toast">{callHint}</div>
        </FloatingPortal>
      )}
      {/* In-chat panic banner only */}
      {sv.authState === 'authenticated' && !curtainLocked && (sv.importJobs || []).length > 0 && (
        <FloatingPortal>
          <div
            style={{
              position: 'fixed',
              bottom: 'calc(76px + var(--safe-bottom))',
              left: 14,
              zIndex: 'var(--z-toast, 11000)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              maxWidth: 'min(320px, calc(100vw - 28px))'
            }}
          >
            {sv.importJobs.slice(0, 2).map((job) => (
              <div
                key={job.id}
                className="v3-glass-tile"
                style={{ padding: '9px 12px', display: 'flex', flexDirection: 'column', gap: 5, borderRadius: 16 }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: '0.78rem', fontWeight: 700 }}>
                  <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {job.status === 'done' ? '✅' : job.status === 'error' ? '⚠️' : '📥'} {job.title}
                  </span>
                  <span style={{ color: job.status === 'done' ? 'var(--success)' : job.status === 'error' ? 'var(--danger)' : 'var(--accent-solid)', flexShrink: 0 }}>
                    {job.status === 'done' ? 'Done' : job.status === 'error' ? 'Error' : `${job.pct || 0}%`}
                  </span>
                  {job.status !== 'running' && (
                    <button
                      type="button"
                      className="v3-icon-btn"
                      style={{ width: 22, height: 22, borderRadius: 8 }}
                      onClick={() => sv.dismissImportJob?.(job.id)}
                      aria-label="Dismiss"
                    >
                      ✕
                    </button>
                  )}
                </div>
                {job.status === 'running' ? (
                  <>
                    <div style={{ height: 5, borderRadius: 99, background: 'var(--bg-glass-subtle)', overflow: 'hidden' }}>
                      <div style={{ width: `${Math.max(4, job.pct || 0)}%`, height: '100%', background: 'var(--accent-solid)', transition: 'width 180ms ease' }} />
                    </div>
                    <div style={{ fontSize: '0.69rem', color: 'var(--text-secondary)' }}>
                      {job.processedMessages || 0}/{job.totalMessages || 0} msgs · {job.mediaImported || 0} media
                    </div>
                  </>
                ) : job.status === 'done' ? (
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                    {job.importedCount || 0} imported · {job.mediaImported || 0} media · {job.skippedDuplicates || 0} dupes
                  </div>
                ) : (
                  <div style={{ fontSize: '0.7rem', color: 'var(--danger)' }}>{job.error || 'Import failed'}</div>
                )}
              </div>
            ))}
          </div>
        </FloatingPortal>
      )}
      {sv.authState === 'authenticated' && (
        <>
          <CallOverlay
            sv={sv}
            callRequest={callRequest}
            onClearCallRequest={() => setCallRequest(null)}
            loungeRequest={loungeRequest}
            onClearLoungeRequest={() => setLoungeRequest(null)}
            watchActive={!!watchSession}
            onActiveCallChange={setLiveCall}
            onActiveLoungeChange={setActiveLounge}
            onOpenWatch={openWatchForCall}
          />
          <WatchPlayer
            session={watchSession}
            mode={watchMode}
            onSetMode={setWatchMode}
            onOpenPicker={() => setWatchPickerOpen(true)}
            onPlayingChange={setWatchPlaying}
            onClose={() => {
              if (watchSession) dismissedWatchKeyRef.current = `${watchSession.kind}:${watchSession.source}`;
              setWatchSession(null);
              setWatchPlaying(false);
            }}
            sv={sv}
          />
          {!isLeanApp() && <WatchPickerModal
            open={watchPickerOpen}
            onClose={() => setWatchPickerOpen(false)}
            sv={sv}
            onStartMedia={startWatchMedia}
            onJoinLive={joinLiveWatch}
            activeSession={watchSession}
          />}
          {!isLeanApp() && <ArcadeModal open={arcadeOpen} onClose={() => setArcadeOpen(false)} sv={sv} />}
          {sv.me?.is_admin && devToken && <AvTestModal open={avTestOpen} onClose={() => setAvTestOpen(false)} />}

          <GlassSheet
            open={!!pendingShare && !curtainLocked}
            onClose={() => setPendingShare(null)}
            title="Share to Chat"
            zIndex={530}
          >
            {pendingShare && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="v3-glass-tile" style={{ padding: 10, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  {pendingShare.files?.length > 0
                    ? `${pendingShare.files.length} shared file${pendingShare.files.length > 1 ? 's' : ''}: ${pendingShare.files.map((f) => f.name).slice(0, 3).join(', ')}`
                    : (pendingShare.url || pendingShare.text || pendingShare.title || 'Shared Content')}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: '48dvh', overflowY: 'auto' }}>
                  {sv.rooms.filter((r) => r.channel_type !== 'voice').map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className="v3-room-item"
                      style={{ border: '1px solid var(--border-glass)' }}
                      onClick={() => routeShareToRoom(r, pendingShare)}
                    >
                      <div className="v3-room-main">
                        <div className="v3-room-title">{r.title || r.name}</div>
                        <div className="v3-room-preview">{r.isSaved ? 'Personal Sovereign Vault' : (r.type === 'group' ? 'Group' : 'Direct Message')}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </GlassSheet>

          <GlassSheet
            open={!!shareExportChoice && !curtainLocked}
            onClose={() => setShareExportChoice(null)}
            title="Chat Export Detected"
            zIndex={540}
          >
            {shareExportChoice && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                  How would you like to handle <strong>{shareExportChoice.file.name}</strong> in <strong>{shareExportChoice.room.title || shareExportChoice.room.name}</strong>?
                </div>
                {!isLeanApp() && (
                <GlassButton
                  type="button"
                  variant="primary"
                  onClick={async () => {
                    const chosen = shareExportChoice;
                    setShareExportChoice(null);
                    await sv.selectRoom(chosen.room.id);
                    setMobileView('chat');
                    setShareImporter(chosen);
                  }}
                >
                  Import Chat History (Zero-Duplicate)
                </GlassButton>
                )}
                <GlassButton
                  type="button"
                  onClick={() => {
                    const chosen = shareExportChoice;
                    routeShareToRoom(chosen.room, { files: [chosen.file], forceAsFile: true });
                  }}
                >
                  Send as File Attachment
                </GlassButton>
              </div>
            )}
          </GlassSheet>

          {!isLeanApp() && <ChatImporterModal
            open={!!shareImporter && !curtainLocked}
            onClose={() => setShareImporter(null)}
            room={shareImporter?.room}
            initialFile={shareImporter?.file || null}
            sv={sv}
          />}
        </>
      )}
    </>
  );
}
