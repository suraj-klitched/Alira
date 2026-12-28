import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle, CheckCircle2, Disc, Maximize2, Mic, MicOff, Minimize2,
  Monitor, MonitorOff, MoreHorizontal, Phone, PhoneOff, SlidersHorizontal,
  SwitchCamera, Tv, Video, VideoOff, Volume2, X
} from 'lucide-react';
import { api } from '../lib/api';
import { initialsOf } from '../lib/initials';
import { playRingtone } from '../lib/tones';
import { Avatar, FloatingPortal, GlassButton, GlassCard, GlassSelect, SheetHandle } from './ui/GlassControls';
import { getSkinMotion } from '../styles/motion';

const NOISE_OPTIONS = [
  { value: 'off', label: 'Off (Natural Mic)' },
  { value: 'office', label: '🏢 Office AC & Keyboard' },
  { value: 'traffic', label: '🚗 Traffic / Uber Cabin' },
  { value: 'gym', label: '🏋️ Gym Floor Ambient' },
  { value: 'airport', label: '✈️ Airport Terminal' }
];

const VOICE_OPTIONS = [
  { value: 'normal', label: 'Normal Voice' },
  { value: 'radio', label: '📻 Late-Night Radio' },
  { value: 'deep', label: '🎙️ Deep Voice' },
  { value: 'lofi', label: '🌧️ Lo-Fi Warm Rain' }
];

const SFX_ITEMS = [
  { id: 'clap', emoji: '👏', label: 'Clap' },
  { id: 'laugh', emoji: '😂', label: 'Laugh' },
  { id: 'drum', emoji: '🥁', label: 'Drum' },
  { id: 'bell', emoji: '🔔', label: 'Bell' },
  { id: 'alert', emoji: '🚨', label: 'Alert' }
];

function LoungeAudioSink({ stream }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && stream) {
      ref.current.srcObject = stream;
      ref.current.play().catch(() => {});
    }
  }, [stream]);
  return <audio ref={ref} autoPlay playsInline className="v3-call-hidden-media" />;
}

function fmtSec(sec) {
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

function playSoundboardTone(kind) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = new AC();
    if (c.state === 'suspended') c.resume().catch(() => {});
    const g = c.createGain();
    g.gain.value = 0.45;
    g.connect(c.destination);
    const beep = (f, t, d, type = 'triangle', endF = null) => {
      const o = c.createOscillator(), eg = c.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f, c.currentTime + t);
      if (endF) o.frequency.exponentialRampToValueAtTime(endF, c.currentTime + t + d);
      eg.gain.setValueAtTime(0.001, c.currentTime + t);
      eg.gain.linearRampToValueAtTime(0.6, c.currentTime + t + 0.015);
      eg.gain.exponentialRampToValueAtTime(0.001, c.currentTime + t + d);
      o.connect(eg); eg.connect(g);
      o.start(c.currentTime + t); o.stop(c.currentTime + t + d + 0.02);
    };
    if (kind === 'clap') { beep(900, 0, 0.06, 'sawtooth', 400); beep(950, 0.12, 0.06, 'sawtooth', 420); beep(920, 0.24, 0.07, 'sawtooth', 380); }
    else if (kind === 'laugh') { beep(520, 0, 0.09, 'sine', 700); beep(560, 0.11, 0.09, 'sine', 760); beep(600, 0.22, 0.12, 'sine', 840); }
    else if (kind === 'drum') { beep(160, 0, 0.14, 'triangle', 55); beep(180, 0.16, 0.16, 'triangle', 50); beep(1200, 0.34, 0.18, 'sawtooth', 600); }
    else if (kind === 'bell') { beep(987.77, 0, 0.35, 'sine'); beep(1318.5, 0.08, 0.4, 'sine'); }
    else { beep(880, 0, 0.14, 'square', 440); beep(880, 0.18, 0.14, 'square', 440); }
    setTimeout(() => { try { c.close(); } catch {} }, 900);
  } catch {}
}

async function pickBestVideoDeviceId(facing) {
  try {
    if (!navigator.mediaDevices?.enumerateDevices) return null;
    const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    if (list.length <= 1) return list[0]?.deviceId || null;
    const wantFront = facing === 'user';
    const bad = /depth|infrared|\bir\b|macro|ultra|0\.5|tele|periscope|virtual|obs|snap|manycam|droidcam|bokeh/i;
    const frontRe = /front|user|selfie|facetime/i;
    const backRe = /back|rear|environment/i;
    const mainRe = /\b(main|wide|primary|camera2 0|camera 0)\b/i;
    let best = null, bestScore = -999;
    for (const d of list) {
      const lbl = String(d.label || '');
      let sc = 0;
      if (bad.test(lbl)) sc -= 100;
      if (wantFront && frontRe.test(lbl)) sc += 30;
      if (!wantFront && backRe.test(lbl)) sc += 30;
      if (wantFront && backRe.test(lbl)) sc -= 40;
      if (!wantFront && frontRe.test(lbl)) sc -= 40;
      if (mainRe.test(lbl)) sc += 12;
      if (d.deviceId && lbl) sc += 2;
      if (sc > bestScore) { bestScore = sc; best = d; }
    }
    return best && bestScore > -50 ? best.deviceId : null;
  } catch { return null; }
}

async function openCameraSmart(facing) {
  const devId = await pickBestVideoDeviceId(facing);
  const high = {
    ...(devId ? { deviceId: { exact: devId } } : { facingMode: { ideal: facing } }),
    width: { ideal: 1280, max: 1920 },
    height: { ideal: 720, max: 1080 },
    frameRate: { ideal: 30, max: 30 }
  };
  try {
    return await navigator.mediaDevices.getUserMedia({ video: high, audio: false });
  } catch {
    return await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing }, audio: false });
  }
}

export function AvTestModal({ open, onClose }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const ctxRef = useRef(null);
  const rafRef = useRef(null);
  const [status, setStatus] = useState('checking');
  const [msg, setMsg] = useState('Requesting microphone and camera...');
  const [micPct, setMicPct] = useState(0);

  const stopTest = useCallback(() => {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
    if (ctxRef.current) { try { ctxRef.current.close(); } catch {} ctxRef.current = null; }
    if (streamRef.current) { streamRef.current.getTracks().forEach((t) => t.stop()); streamRef.current = null; }
    if (videoRef.current) videoRef.current.srcObject = null;
    setMicPct(0);
  }, []);

  useEffect(() => {
    if (!open) { stopTest(); return; }
    let dead = false;
    setStatus('checking');
    setMsg('Requesting microphone and camera...');
    (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: { facingMode: 'user' } });
        if (dead) { s.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = s;
        if (videoRef.current) videoRef.current.srcObject = s;
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          const ctx = new AC();
          if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
          ctxRef.current = ctx;
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          ctx.createMediaStreamSource(s).connect(analyser);
          const bins = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (dead) return;
            analyser.getByteFrequencyData(bins);
            let sum = 0;
            for (let i = 0; i < bins.length; i++) sum += bins[i];
            setMicPct(Math.min(100, Math.round((sum / bins.length) * 1.45)));
            rafRef.current = requestAnimationFrame(tick);
          };
          tick();
        } catch {}
        setStatus('ok');
        setMsg('Camera & microphone ready for voice & video calls!');
      } catch (e) {
        if (!dead) {
          setStatus('error');
          setMsg(`Permission issue: ${e?.message || 'Camera or microphone blocked'}`);
        }
      }
    })();
    return () => { dead = true; stopTest(); };
  }, [open, stopTest]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="v3-sheet-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div className="v3-sheet-panel" {...getSkinMotion().sheet} onClick={(e) => e.stopPropagation()}>
            <SheetHandle onClose={onClose} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Hardware Self-Test</h3>
              <GlassButton onClick={onClose} style={{ padding: '6px 8px', borderRadius: 12 }} aria-label="Close"><X size={16} /></GlassButton>
            </div>
            <video ref={videoRef} autoPlay muted playsInline poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" className="v3-avtest-video" />
            <div style={{ marginTop: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Volume2 size={13} /> Mic Input Level</span>
                <span>{micPct}%</span>
              </div>
              <div className="v3-mic-meter"><div className="v3-mic-meter-fill" style={{ width: `${micPct}%` }} /></div>
            </div>
            <div className="v3-avtest-status" style={{ color: status === 'error' ? 'var(--danger)' : status === 'ok' ? 'var(--success)' : 'var(--text-secondary)' }}>
              {status === 'ok' ? <CheckCircle2 size={15} /> : status === 'error' ? <AlertCircle size={15} /> : null}
              <span>{msg}</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function CallOverlay({ sv, callRequest, onClearCallRequest, loungeRequest, onClearLoungeRequest, watchActive, onOpenWatch, onActiveCallChange, onActiveLoungeChange }) {
  const [callMinimized, setCallMinimized] = useState(false);
  const [activeCall, setActiveCall] = useState(null);
  const [callState, setCallState] = useState('idle'); // idle | calling | connecting | connected
  const [callSec, setCallSec] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [facing, setFacing] = useState('user');
  const [flipping, setFlipping] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [remoteHasVideo, setRemoteHasVideo] = useState(false);
  const [drawerTab, setDrawerTab] = useState(''); // '' | 'more' | 'fx'
  const [noiseMode, setNoiseMode] = useState('off');
  const [voiceMode, setVoiceMode] = useState('normal');
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [notice, setNotice] = useState('');
  const [iceInfo, setIceInfo] = useState({ state: 'new', cands: 0, slowHint: false });
  const [activeLounge, setActiveLounge] = useState(null);
  const [loungeStreams, setLoungeStreams] = useState([]);
  const activeLoungeRef = useRef(null);
  const loungePcsRef = useRef(new Map());
  activeLoungeRef.current = activeLounge;

  const svRef = useRef(sv);
  svRef.current = sv;

  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const pendingIceRef = useRef([]);
  const earlySignalsRef = useRef([]);
  const activeCallRef = useRef(null);
  const callStateRef = useRef('idle');
  const facingRef = useRef('user');
  const timerRef = useRef(null);
  const dcTimeoutRef = useRef(null);
  const slowIceTimerRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);

  const ringIntervalRef = useRef(null);
  const ringAudioRef = useRef(null);

  const fxCtxRef = useRef(null);
  const fxNoiseRef = useRef(null);
  const fxOrigTrackRef = useRef(null);

  const recRef = useRef(null);
  const recChunksRef = useRef([]);
  const recCtxRef = useRef(null);
  const recTimerRef = useRef(null);
  const screenTrackRef = useRef(null);
  const videoSenderRef = useRef(null);

  activeCallRef.current = activeCall;
  callStateRef.current = callState;
  facingRef.current = facing;

  useEffect(() => {
    onActiveCallChange?.(activeCall);
  }, [activeCall, onActiveCallChange]);

  useEffect(() => {
    onActiveLoungeChange?.(activeLounge);
  }, [activeLounge, onActiveLoungeChange]);

  useEffect(() => {
    if (!activeCall) {
      setFacing(sv.me?.prefs?.defaultCamera === 'environment' ? 'environment' : 'user');
    }
  }, [sv.me?.prefs?.defaultCamera, activeCall]);

  const showNotice = useCallback((text) => {
    setNotice(text);
    setTimeout(() => setNotice((cur) => (cur === text ? '' : cur)), 3200);
  }, []);

  const stopRingtone = useCallback(() => {
    clearInterval(ringIntervalRef.current);
    ringIntervalRef.current = null;
    if (ringAudioRef.current) {
      try { ringAudioRef.current.pause(); ringAudioRef.current.currentTime = 0; } catch {}
      ringAudioRef.current = null;
    }
    if (navigator.vibrate) navigator.vibrate(0);
  }, []);

  const resetFX = useCallback(() => {
    if (fxNoiseRef.current) { try { fxNoiseRef.current.stop(); } catch {} fxNoiseRef.current = null; }
    if (fxCtxRef.current) { try { fxCtxRef.current.close(); } catch {} fxCtxRef.current = null; }
    fxOrigTrackRef.current = null;
    setNoiseMode('off');
    setVoiceMode('normal');
    setDrawerTab('');
  }, []);

  const stopRecording = useCallback(() => {
    clearInterval(recTimerRef.current);
    recTimerRef.current = null;
    setRecording(false);
    setRecSec(0);
    if (recRef.current && recRef.current.state !== 'inactive') {
      try { recRef.current.stop(); } catch {}
    }
    if (recCtxRef.current) { try { recCtxRef.current.close(); } catch {} recCtxRef.current = null; }
  }, []);

  const leaveLounge = useCallback((notifyServer = true) => {
    const cur = activeLoungeRef.current;
    if (notifyServer && cur?.roomId) {
      svRef.current.emitSocket('lounge:leave', { roomId: cur.roomId });
    }
    for (const ent of loungePcsRef.current.values()) {
      try { ent.pc.close(); } catch {}
    }
    loungePcsRef.current.clear();
    setLoungeStreams([]);
    clearInterval(timerRef.current);
    stopRecording();
    resetFX();
    if (localStreamRef.current && !activeCallRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    setActiveLounge(null);
    setCallMinimized(false);
    if (!activeCallRef.current) {
      setCallState('idle');
      setCallSec(0);
      setMicMuted(false);
    }
  }, [resetFX, stopRecording]);

  const createLoungePC = useCallback((roomId, peerId) => {
    const prev = loungePcsRef.current.get(peerId);
    if (prev?.pc) { try { prev.pc.close(); } catch {} }
    const iceServers = svRef.current.iceServers?.length
      ? svRef.current.iceServers
      : [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
    const pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 });
    const entry = { pc, pendingIce: [] };
    loungePcsRef.current.set(peerId, entry);

    const ls = localStreamRef.current;
    const audioTracks = ls ? ls.getAudioTracks() : [];
    if (audioTracks.length) audioTracks.forEach((t) => pc.addTrack(t, ls));
    else { try { pc.addTransceiver('audio', { direction: 'recvonly' }); } catch {} }

    pc.ontrack = (e) => {
      const rem = e.streams?.[0] || new MediaStream(e.track ? [e.track] : []);
      setLoungeStreams((cur) => {
        const filtered = cur.filter((s) => s.userId !== peerId);
        return [...filtered, { userId: peerId, stream: rem }];
      });
    };

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        svRef.current.emitSocket('lounge:signal', { roomId, toUserId: peerId, data: { candidate: e.candidate } });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        setLoungeStreams((cur) => cur.filter((s) => s.userId !== peerId));
      }
    };

    return entry;
  }, []);

  const endCall = useCallback((notifyPeer = true) => {
    const cur = activeCallRef.current;
    if (notifyPeer && cur?.peerId) svRef.current.emitSocket('call:end', { toUserId: cur.peerId });
    clearInterval(timerRef.current);
    clearTimeout(dcTimeoutRef.current);
    clearTimeout(slowIceTimerRef.current);
    stopRecording();
    resetFX();
    stopRingtone();
    if (screenTrackRef.current) { try { screenTrackRef.current.stop(); } catch {} screenTrackRef.current = null; }
    videoSenderRef.current = null;
    setScreenSharing(false);
    setRemoteHasVideo(false);
    setIceInfo({ state: 'new', cands: 0, slowHint: false });
    if (pcRef.current) { try { pcRef.current.close(); } catch {} pcRef.current = null; }
    if (localStreamRef.current) { localStreamRef.current.getTracks().forEach((t) => t.stop()); localStreamRef.current = null; }
    remoteStreamRef.current = null;
    pendingIceRef.current = [];
    earlySignalsRef.current = [];
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    setActiveCall(null);
    setCallState('idle');
    setCallSec(0);
    setMicMuted(false);
    setCamOff(false);
    setFacing('user');
  }, [resetFX, stopRecording, stopRingtone]);

  const startCallTimer = useCallback(() => {
    clearTimeout(slowIceTimerRef.current);
    setIceInfo((p) => ({ ...p, slowHint: false }));
    if (callStateRef.current === 'connected') return;
    clearInterval(timerRef.current);
    const t0 = Date.now();
    setCallState('connected');
    setCallSec(0);
    timerRef.current = setInterval(() => {
      setCallSec(Math.floor((Date.now() - t0) / 1000));
    }, 1000);
  }, []);

  const prepareMedia = useCallback(async (type) => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Media devices API unavailable (requires HTTPS)');
    }
    const bestCamId = type === 'video' ? await pickBestVideoDeviceId(facingRef.current) : null;
    const camConstraints = type === 'video'
      ? { ...(bestCamId ? { deviceId: { exact: bestCamId } } : { facingMode: { ideal: facingRef.current } }), width: { ideal: 1280, max: 1920 }, height: { ideal: 720, max: 1080 }, frameRate: { ideal: 30, max: 30 } }
      : false;
    let stream = null;
    let lastErr = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: camConstraints
      });
    } catch (e1) {
      lastErr = e1;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: type === 'video' });
      } catch (e2) {
        lastErr = e2;
        if (type === 'video') {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            showNotice('No camera available — using audio only');
          } catch (e3) {
            lastErr = e3;
          }
        }
      }
    }
    if (!stream) {
      const n = String(lastErr?.name || '');
      if (n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'NotReadableError' || n === 'TrackStartError') {
        stream = new MediaStream();
        showNotice('No mic available/busy — connected in listen-only mode');
      } else {
        throw lastErr || new Error('Microphone or Camera permission denied');
      }
    }
    localStreamRef.current = stream;
    if (localVideoRef.current) localVideoRef.current.srcObject = stream;
    return stream;
  }, [showNotice]);

  const handleIncomingSignal = useCallback(async (pc, peerId, data) => {
    if (!pc || !data) return;
    try {
      if (data.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        for (const c of pendingIceRef.current) {
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        pendingIceRef.current = [];
        if (data.sdp.type === 'offer') {
          const ans = await pc.createAnswer();
          await pc.setLocalDescription(ans);
          svRef.current.emitSocket('call:signal', { toUserId: peerId, data: { sdp: pc.localDescription } });
        }
      } else if (data.candidate) {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
        } else {
          pendingIceRef.current.push(data.candidate);
        }
      }
    } catch {}
  }, []);

  const createPC = useCallback((peerId) => {
    if (pcRef.current) { try { pcRef.current.close(); } catch {} }
    const iceServers = svRef.current.iceServers?.length
      ? svRef.current.iceServers
      : [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];

    const pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 });
    pcRef.current = pc;
    pendingIceRef.current = [];
    setIceInfo({ state: 'checking', cands: 0, slowHint: false });

    clearTimeout(slowIceTimerRef.current);
    slowIceTimerRef.current = setTimeout(() => {
      if (pcRef.current === pc && callStateRef.current !== 'connected') {
        setIceInfo((p) => ({ ...p, slowHint: true }));
      }
    }, 7000);

    const ls = localStreamRef.current;
    const audioTracks = ls ? ls.getAudioTracks() : [];
    const videoTracks = ls ? ls.getVideoTracks() : [];

    if (audioTracks.length) {
      audioTracks.forEach((t) => pc.addTrack(t, ls));
    } else {
      try { pc.addTransceiver('audio', { direction: 'recvonly' }); } catch {}
    }

    if (videoTracks.length) {
      videoTracks.forEach((t) => {
        const sender = pc.addTrack(t, ls);
        videoSenderRef.current = sender;
        if (sender.getParameters && sender.setParameters) {
          try {
            const p = sender.getParameters();
            if (!p.encodings || !p.encodings.length) p.encodings = [{}];
            p.encodings[0].maxBitrate = 2200000;
            p.degradationPreference = 'maintain-resolution';
            sender.setParameters(p).catch(() => {});
          } catch {}
        }
      });
    } else if (activeCallRef.current?.callType === 'video') {
      try { pc.addTransceiver('video', { direction: 'recvonly' }); } catch {}
    }

    pc.ontrack = (e) => {
      const rem = e.streams?.[0] || remoteStreamRef.current || new MediaStream();
      if (!e.streams?.[0] && e.track && !rem.getTracks().some((t) => t.id === e.track.id)) {
        rem.addTrack(e.track);
      }
      remoteStreamRef.current = rem;
      if (e.track?.kind === 'video') {
        setRemoteHasVideo(true);
        e.track.onended = () => setRemoteHasVideo(false);
        e.track.onmute = () => {
          if (!rem.getVideoTracks().some((t) => t.readyState === 'live' && !t.muted)) setRemoteHasVideo(false);
        };
        e.track.onunmute = () => setRemoteHasVideo(true);
      }
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = rem;
        remoteVideoRef.current.play().catch(() => {});
      }
    };

    pc.onicecandidate = (e) => {
      if (e.candidate && peerId) {
        setIceInfo((p) => ({ ...p, cands: p.cands + 1 }));
        svRef.current.emitSocket('call:signal', { toUserId: peerId, data: { candidate: e.candidate } });
      }
    };

    const handleStateCheck = () => {
      if (pcRef.current !== pc) return;
      const cs = pc.connectionState;
      const is = pc.iceConnectionState;
      setIceInfo((p) => ({ ...p, state: is || cs || p.state }));
      clearTimeout(dcTimeoutRef.current);
      if (cs === 'connected' || is === 'connected' || is === 'completed') {
        startCallTimer();
      } else if (cs === 'failed' || is === 'failed' || cs === 'closed') {
        showNotice('Call failed — check Wi-Fi or configure TURN relay for cellular NAT');
        endCall(false);
      } else if (cs === 'disconnected' || is === 'disconnected') {
        dcTimeoutRef.current = setTimeout(() => {
          if (pcRef.current === pc && (pc.connectionState === 'disconnected' || pc.iceConnectionState === 'disconnected')) {
            endCall(false);
          }
        }, 4000);
      }
    };

    pc.onconnectionstatechange = handleStateCheck;
    pc.oniceconnectionstatechange = handleStateCheck;

    // Flush any signals that arrived while media permission prompt was open
    if (earlySignalsRef.current.length) {
      const queued = earlySignalsRef.current.splice(0);
      (async () => {
        for (const sig of queued) {
          if (sig.fromUserId === peerId) await handleIncomingSignal(pc, peerId, sig.data);
        }
      })();
    }

    return pc;
  }, [endCall, handleIncomingSignal, showNotice, startCallTimer]);

  useEffect(() => {
    if (watchActive && activeCall) setCallMinimized(true);
    else if (!watchActive) setCallMinimized(false);
  }, [watchActive, activeCall]);

  useEffect(() => {
    if (activeCall && localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
    if (activeCall && remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
      remoteVideoRef.current.play().catch(() => {});
    }
  }, [activeCall, callState, callMinimized, watchActive, remoteHasVideo, screenSharing]);

  useEffect(() => {
    if (!loungeRequest) return;
    onClearLoungeRequest?.();
    if (activeCallRef.current) { showNotice('End current call before joining Voice Lounge'); return; }
    if (activeLoungeRef.current?.roomId === loungeRequest.roomId) {
      setCallMinimized(false);
      return;
    }
    if (activeLoungeRef.current) leaveLounge(true);

    (async () => {
      const { roomId, spaceId, spaceName, channelName } = loungeRequest;
      try {
        await prepareMedia('audio');
        setActiveLounge({ roomId, spaceId, spaceName: spaceName || 'Circle', channelName: channelName || 'Voice Lounge' });
        setCallMinimized(false);
        setMicMuted(false);
        startCallTimer();
        svRef.current.emitSocket('lounge:join', { roomId, muted: false }, async (ack) => {
          if (ack?.error) {
            showNotice(ack.error);
            leaveLounge(false);
            return;
          }
          const peers = Array.isArray(ack?.peers) ? ack.peers : [];
          for (const p of peers) {
            if (!p.userId || p.userId === svRef.current.me?.id) continue;
            const { pc } = createLoungePC(roomId, p.userId);
            try {
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              svRef.current.emitSocket('lounge:signal', { roomId, toUserId: p.userId, data: { sdp: pc.localDescription } });
            } catch {}
          }
        });
      } catch (err) {
        showNotice(`Lounge mic error: ${err?.message || 'Permission denied'}`);
        leaveLounge(false);
      }
    })();
  }, [loungeRequest, onClearLoungeRequest, createLoungePC, leaveLounge, prepareMedia, showNotice, startCallTimer]);

  useEffect(() => {
    const u1 = sv.subscribeEvent('lounge:signal', async ({ roomId, fromUserId, data }) => {
      const cur = activeLoungeRef.current;
      if (!cur || cur.roomId !== roomId || !fromUserId || !data) return;
      let entry = loungePcsRef.current.get(fromUserId);
      if (!entry) entry = createLoungePC(roomId, fromUserId);
      const pc = entry.pc;
      try {
        if (data.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          for (const c of entry.pendingIce) await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          entry.pendingIce = [];
          if (data.sdp.type === 'offer') {
            const ans = await pc.createAnswer();
            await pc.setLocalDescription(ans);
            svRef.current.emitSocket('lounge:signal', { roomId, toUserId: fromUserId, data: { sdp: pc.localDescription } });
          }
        } else if (data.candidate) {
          if (pc.remoteDescription) await pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
          else entry.pendingIce.push(data.candidate);
        }
      } catch {}
    });
    const u2 = sv.subscribeEvent('lounge:peer-left', ({ roomId, userId }) => {
      const cur = activeLoungeRef.current;
      if (!cur || cur.roomId !== roomId) return;
      const entry = loungePcsRef.current.get(userId);
      if (entry?.pc) { try { entry.pc.close(); } catch {} }
      loungePcsRef.current.delete(userId);
      setLoungeStreams((s) => s.filter((x) => x.userId !== userId));
    });
    return () => { u1(); u2(); };
  }, [createLoungePC, sv.subscribeEvent]);

  useEffect(() => {
    if (!callRequest) return;
    onClearCallRequest?.();
    if (activeLoungeRef.current) leaveLounge(true);
    if (activeCallRef.current) { showNotice('Already in an active call'); return; }
    const { peerId, peerName, peerAvatar, roomId, callType = 'audio' } = callRequest;
    if (!peerId) return;
    (async () => {
      setActiveCall({ peerId, peerName: peerName || 'Contact', peerAvatar: peerAvatar || null, roomId: roomId || null, callType });
      setCallState('calling');
      try {
        await prepareMedia(callType);
        svRef.current.emitSocket('call:invite', { toUserId: peerId, roomId: roomId || null, callType });
      } catch (err) {
        showNotice(`Call media error: ${err?.name || ''} ${err?.message || 'Permission denied'}`.trim());
        endCall(false);
      }
    })();
  }, [callRequest, endCall, onClearCallRequest, prepareMedia, showNotice]);

  const pendingAutoAnswerRef = useRef(false);
  const wakeProcessedRef = useRef(false);

  const handleWakePayload = useCallback((w) => {
    if (!w || !w.callerId || activeCallRef.current) return;
    if (w.action === 'answer') pendingAutoAnswerRef.current = true;
    svRef.current.setIncomingCall((prev) => prev || {
      fromUserId: w.callerId,
      fromName: w.callerName || 'Incoming Call',
      fromAvatar: null,
      roomId: w.roomId || null,
      callType: w.callType === 'video' ? 'video' : 'audio',
      ringtoneOverride: w.ringtone || ''
    });
  }, []);

  useEffect(() => {
    if (wakeProcessedRef.current) return;
    wakeProcessedRef.current = true;
    try {
      const qs = new URLSearchParams(window.location.search);
      const isWake = qs.get('call_wake') === '1' || qs.get('call_action');
      const callerId = qs.get('call_from') || '';
      if (isWake && callerId) {
        handleWakePayload({
          action: qs.get('call_action') || 'wake',
          callerId,
          callerName: qs.get('caller_name') || 'Incoming Call',
          callType: qs.get('call_type') || 'audio',
          roomId: qs.get('room_id') || '',
          ringtone: qs.get('ringtone') || ''
        });
        window.history.replaceState({}, '', '/');
      }
    } catch {}
  }, [handleWakePayload]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const onSwMsg = (e) => {
      if (e.data && e.data.type === 'SAMVAAD_CALL_WAKE') handleWakePayload(e.data);
    };
    navigator.serviceWorker.addEventListener('message', onSwMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMsg);
  }, [handleWakePayload]);

  const acceptIncoming = useCallback(async () => {
    const inc = svRef.current.incomingCall;
    if (!inc) return;
    if (activeLoungeRef.current) leaveLounge(true);
    stopRingtone();
    svRef.current.setIncomingCall(null);
    const cType = inc.callType === 'video' ? 'video' : 'audio';
    setActiveCall({
      peerId: inc.fromUserId,
      peerName: inc.fromName || 'Contact',
      peerAvatar: inc.fromAvatar || null,
      roomId: inc.roomId || null,
      callType: cType
    });
    setCallState('connecting');
    try {
      await prepareMedia(cType);
      createPC(inc.fromUserId);
      svRef.current.emitSocket('call:accept', { toUserId: inc.fromUserId });
    } catch (err) {
      showNotice(`Call media error: ${err?.name || ''} ${err?.message || 'Permission denied'}`.trim());
      svRef.current.emitSocket('call:reject', { toUserId: inc.fromUserId });
      endCall(false);
    }
  }, [createPC, endCall, leaveLounge, prepareMedia, showNotice, stopRingtone]);

  useEffect(() => {
    if (!sv.incomingCall) { stopRingtone(); return undefined; }
    if (activeCallRef.current) {
      sv.emitSocket('call:reject', { toUserId: sv.incomingCall.fromUserId });
      sv.setIncomingCall(null);
      return undefined;
    }
    const basePrefs = sv.me?.prefs || {};
    const prefs = sv.incomingCall.ringtoneOverride ? { ...basePrefs, ringtone: sv.incomingCall.ringtoneOverride } : basePrefs;
    const pulse = () => {
      if (prefs.sound !== false) ringAudioRef.current = playRingtone(prefs);
      if (prefs.vibrate !== false && navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]);
    };
    pulse();
    ringIntervalRef.current = setInterval(pulse, 2500);
    if (pendingAutoAnswerRef.current && sv.socketStatus === 'connected') {
      pendingAutoAnswerRef.current = false;
      setTimeout(() => { acceptIncoming(); }, 80);
    }
    return () => stopRingtone();
  }, [acceptIncoming, stopRingtone, sv.incomingCall, sv.me?.prefs, sv.socketStatus, sv.emitSocket, sv.setIncomingCall]);

  // Stable socket subscriptions: NEVER tear down mid-call when sv updates
  useEffect(() => {
    const u1 = sv.subscribeEvent('call:accepted', async () => {
      const cur = activeCallRef.current;
      if (!cur) return;
      setCallState('connecting');
      const pc = createPC(cur.peerId);
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        svRef.current.emitSocket('call:signal', { toUserId: cur.peerId, data: { sdp: pc.localDescription } });
      } catch {}
    });
    const u2 = sv.subscribeEvent('call:rejected', () => {
      showNotice('Call declined');
      endCall(false);
    });
    const u3 = sv.subscribeEvent('call:ended', () => {
      endCall(false);
    });
    const u4 = sv.subscribeEvent('call:signal', async ({ fromUserId, data }) => {
      const cur = activeCallRef.current;
      const pc = pcRef.current;
      if (!cur || fromUserId !== cur.peerId || !data) return;
      if (!pc) {
        earlySignalsRef.current.push({ fromUserId, data });
        return;
      }
      await handleIncomingSignal(pc, cur.peerId, data);
    });
    const u5 = sv.subscribeEvent('n1c:callfx', ({ fromName, sound }) => {
      playSoundboardTone(sound);
      const ic = SFX_ITEMS.find((x) => x.id === sound)?.emoji || '🔊';
      showNotice(`${fromName || 'Peer'} played ${ic}`);
    });
    return () => { u1(); u2(); u3(); u4(); u5(); };
  }, [createPC, endCall, handleIncomingSignal, showNotice, sv.subscribeEvent]);

  const endCallRef = useRef(endCall);
  const leaveLoungeRef = useRef(leaveLounge);
  endCallRef.current = endCall;
  leaveLoungeRef.current = leaveLounge;
  useEffect(() => () => { endCallRef.current?.(false); leaveLoungeRef.current?.(false); }, []);

  useEffect(() => {
    if (callState !== 'calling') return undefined;
    const playRingback = () => {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const c = new AC();
        if (c.state === 'suspended') c.resume().catch(() => {});
        const o1 = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain();
        o1.frequency.value = 440; o2.frequency.value = 480;
        g.gain.setValueAtTime(0.08, c.currentTime);
        g.gain.setValueAtTime(0.001, c.currentTime + 1.15);
        o1.connect(g); o2.connect(g); g.connect(c.destination);
        o1.start(); o2.start();
        o1.stop(c.currentTime + 1.2); o2.stop(c.currentTime + 1.2);
        setTimeout(() => { try { c.close(); } catch {} }, 1350);
      } catch {}
    };
    playRingback();
    const id = setInterval(playRingback, 2800);
    return () => clearInterval(id);
  }, [callState]);

  function rejectIncoming() {
    const inc = sv.incomingCall;
    if (inc) sv.emitSocket('call:reject', { toUserId: inc.fromUserId });
    stopRingtone();
    sv.setIncomingCall(null);
  }

  function toggleMic() {
    const t = localStreamRef.current?.getAudioTracks()[0];
    if (t) {
      t.enabled = !t.enabled;
      const muted = !t.enabled;
      setMicMuted(muted);
      if (activeLoungeRef.current) {
        svRef.current.emitSocket('lounge:mute', { roomId: activeLoungeRef.current.roomId, muted });
      }
    }
  }

  function toggleCam() {
    const t = localStreamRef.current?.getVideoTracks()[0];
    if (t) { t.enabled = !t.enabled; setCamOff(!t.enabled); }
  }

  async function flipCamera() {
    if (!localStreamRef.current || activeCall?.callType !== 'video' || flipping) return;
    setFlipping(true);
    const nextFacing = facingRef.current === 'user' ? 'environment' : 'user';
    try {
      localStreamRef.current.getVideoTracks().forEach((t) => { t.stop(); localStreamRef.current.removeTrack(t); });
      const ns = await openCameraSmart(nextFacing);
      const nt = ns.getVideoTracks()[0];
      if (!nt) throw new Error('No video track');
      setFacing(nextFacing);
      localStreamRef.current.addTrack(nt);
      if (pcRef.current) {
        const sender = pcRef.current.getSenders().find((s) => !s.track || s.track.kind === 'video');
        if (sender) await sender.replaceTrack(nt);
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = null;
        localVideoRef.current.srcObject = localStreamRef.current;
        localVideoRef.current.play().catch(() => {});
      }
    } catch (e) {
      showNotice(`Camera switch failed: ${e?.message || 'Camera busy'}`);
    } finally {
      setFlipping(false);
    }
  }

  async function applyAudioFX(nextNoise, nextVoice) {
    setNoiseMode(nextNoise);
    setVoiceMode(nextVoice);
    const ls = localStreamRef.current;
    const pc = pcRef.current;
    if (!ls) return;
    if (!fxOrigTrackRef.current) fxOrigTrackRef.current = ls.getAudioTracks()[0] || null;
    if (!fxOrigTrackRef.current) return;

    if (fxNoiseRef.current) { try { fxNoiseRef.current.stop(); } catch {} fxNoiseRef.current = null; }
    if (fxCtxRef.current) { try { fxCtxRef.current.close(); } catch {} fxCtxRef.current = null; }

    if (nextNoise === 'off' && nextVoice === 'normal') {
      if (pc) {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
        if (sender) await sender.replaceTrack(fxOrigTrackRef.current).catch(() => {});
      }
      for (const ent of loungePcsRef.current.values()) {
        const s = ent.pc.getSenders().find((x) => x.track && x.track.kind === 'audio');
        if (s) await s.replaceTrack(fxOrigTrackRef.current).catch(() => {});
      }
      return;
    }

    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
      fxCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(new MediaStream([fxOrigTrackRef.current]));
      const dest = ctx.createMediaStreamDestination();
      let chain = src;

      if (nextVoice === 'radio') {
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1450; bp.Q.value = 1.5;
        chain.connect(bp); chain = bp;
      } else if (nextVoice === 'deep') {
        const lsF = ctx.createBiquadFilter(); lsF.type = 'lowshelf'; lsF.frequency.value = 250; lsF.gain.value = 15;
        const lpF = ctx.createBiquadFilter(); lpF.type = 'lowpass'; lpF.frequency.value = 2600;
        chain.connect(lsF); lsF.connect(lpF); chain = lpF;
      } else if (nextVoice === 'lofi') {
        const lpF = ctx.createBiquadFilter(); lpF.type = 'lowpass'; lpF.frequency.value = 1750;
        chain.connect(lpF); chain = lpF;
      }
      chain.connect(dest);

      if (nextNoise !== 'off' || nextVoice === 'lofi') {
        const len = ctx.sampleRate * 4;
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = buf.getChannelData(0);
        let b0 = 0, b1 = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          b0 = 0.96 * b0 + w * 0.04;
          b1 = 0.85 * b1 + w * 0.15;
          let v = b0 * 2.4;
          if (nextNoise === 'office' && Math.random() < 0.0018) v += w * 0.55;
          if (nextNoise === 'gym' && Math.random() < 0.0008) v += Math.sin(i * 0.02) * 0.35;
          if (nextNoise === 'airport') v = b0 * 2.0 + b1 * 0.5;
          if (nextNoise === 'traffic') v = b0 * 3.2;
          data[i] = Math.max(-1, Math.min(1, v));
        }
        const nSrc = ctx.createBufferSource();
        nSrc.buffer = buf; nSrc.loop = true;
        const flt = ctx.createBiquadFilter();
        flt.type = nextNoise === 'gym' ? 'bandpass' : 'lowpass';
        flt.frequency.value = nextNoise === 'traffic' ? 320 : nextNoise === 'office' ? 950 : nextNoise === 'airport' ? 1100 : 800;
        const ng = ctx.createGain();
        ng.gain.value = nextNoise === 'traffic' ? 0.30 : 0.22;
        nSrc.connect(flt); flt.connect(ng); ng.connect(dest);
        nSrc.start();
        fxNoiseRef.current = nSrc;
      }

      const mixedTrack = dest.stream.getAudioTracks()[0];
      if (pc && mixedTrack) {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
        if (sender) await sender.replaceTrack(mixedTrack).catch(() => {});
      }
      if (mixedTrack) {
        for (const ent of loungePcsRef.current.values()) {
          const s = ent.pc.getSenders().find((x) => x.track && x.track.kind === 'audio');
          if (s) await s.replaceTrack(mixedTrack).catch(() => {});
        }
      }
    } catch {}
  }

  function toggleRecord() {
    if (recording) { stopRecording(); return; }
    if (!localStreamRef.current) { showNotice('Connect call first'); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      recCtxRef.current = ctx;
      const dest = ctx.createMediaStreamDestination();
      if (localStreamRef.current.getAudioTracks().length) {
        ctx.createMediaStreamSource(new MediaStream(localStreamRef.current.getAudioTracks())).connect(dest);
      }
      const rem = remoteStreamRef.current;
      if (rem?.getAudioTracks?.().length) {
        ctx.createMediaStreamSource(new MediaStream(rem.getAudioTracks())).connect(dest);
      }
      const tracks = [...dest.stream.getAudioTracks()];
      const isVid = activeCall?.callType === 'video' && rem?.getVideoTracks?.().length;
      if (isVid) tracks.push(rem.getVideoTracks()[0]);
      const combined = new MediaStream(tracks);
      const cands = isVid
        ? ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
        : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const chosen = (MediaRecorder.isTypeSupported && cands.find((m) => MediaRecorder.isTypeSupported(m))) || '';
      const mr = chosen ? new MediaRecorder(combined, { mimeType: chosen }) : new MediaRecorder(combined);
      const recMime = mr.mimeType || chosen || (isVid ? 'video/webm' : 'audio/webm');
      const peerLabel = (activeCall?.peerName || 'Call').replace(/[^a-zA-Z0-9_-]/g, '_');
      recChunksRef.current = [];
      mr.ondataavailable = (e) => { if (e.data && e.data.size > 0) recChunksRef.current.push(e.data); };
      mr.onstop = async () => {
        const chunks = recChunksRef.current.slice();
        recChunksRef.current = [];
        recRef.current = null;
        if (!chunks.length) return;
        const blob = new Blob(chunks, { type: recMime });
        const ext = recMime.includes('mp4') ? (isVid ? 'mp4' : 'm4a') : 'webm';
        const fname = `call_${peerLabel}_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`;
        const savedRoom = svRef.current.rooms.find((r) => r.isSaved);
        if (savedRoom) {
          try {
            const fd = new FormData();
            fd.append('file', blob, fname);
            fd.append('roomId', savedRoom.id);
            fd.append('caption', `🎙️ Call recording with ${activeCallRef.current?.peerName || peerLabel}`);
            await api.uploadMedia(fd, isVid ? 'media' : 'audio');
            showNotice('Saved recording to Saved Messages vault');
            return;
          } catch {}
        }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fname;
        a.click();
      };
      recRef.current = mr;
      setRecording(true);
      setRecSec(0);
      recTimerRef.current = setInterval(() => setRecSec((s) => s + 1), 1000);
      mr.start(1000);
    } catch (e) {
      stopRecording();
      showNotice(`Recording unsupported: ${e?.message || 'error'}`);
    }
  }

  async function stopScreenShare(restoreCam = true) {
    const st = screenTrackRef.current;
    screenTrackRef.current = null;
    setScreenSharing(false);
    if (st) {
      st.onended = null;
      try { st.stop(); } catch {}
      try { localStreamRef.current?.removeTrack(st); } catch {}
    }
    const pc = pcRef.current;
    const sender = videoSenderRef.current || pc?.getSenders?.().find((s) => s.track?.kind === 'video');
    if (restoreCam && activeCallRef.current?.callType === 'video' && !camOff) {
      try {
        const camStream = await openCameraSmart(facingRef.current);
        const camTrack = camStream.getVideoTracks()[0];
        if (camTrack && localStreamRef.current) {
          localStreamRef.current.addTrack(camTrack);
          if (sender) await sender.replaceTrack(camTrack).catch(() => {});
          if (localVideoRef.current) localVideoRef.current.srcObject = localStreamRef.current;
        }
      } catch {}
    } else if (sender) {
      await sender.replaceTrack(null).catch(() => {});
    }
  }

  async function toggleScreenShare() {
    setDrawerTab('');
    if (screenSharing) {
      await stopScreenShare(true);
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      showNotice('Screen sharing requires a desktop browser.');
      return;
    }
    try {
      const ds = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const st = ds.getVideoTracks()[0];
      if (!st) throw new Error('No screen track');
      screenTrackRef.current = st;
      st.onended = () => { stopScreenShare(true); };

      if (!localStreamRef.current) localStreamRef.current = new MediaStream();
      localStreamRef.current.getVideoTracks().forEach((t) => {
        try { t.stop(); localStreamRef.current.removeTrack(t); } catch {}
      });
      localStreamRef.current.addTrack(st);

      const pc = pcRef.current;
      if (pc) {
        const sender = videoSenderRef.current || pc.getSenders().find((s) => !s.track || s.track.kind === 'video');
        if (sender) {
          videoSenderRef.current = sender;
          await sender.replaceTrack(st);
        } else {
          const added = pc.addTrack(st, localStreamRef.current);
          videoSenderRef.current = added;
          if (activeCallRef.current?.peerId) {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            svRef.current.emitSocket('call:signal', { toUserId: activeCallRef.current.peerId, data: { sdp: pc.localDescription } });
          }
        }
      }
      setScreenSharing(true);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
        localVideoRef.current.play().catch(() => {});
      }
    } catch (e) {
      if (e?.name !== 'NotAllowedError' && e?.name !== 'AbortError') {
        showNotice(`Screen share failed: ${e?.message || 'Error'}`);
      }
    }
  }

  function triggerSfx(id) {
    playSoundboardTone(id);
    if (activeCall?.peerId) sv.emitSocket('n1c:callfx', { toUserId: activeCall.peerId, sound: id });
  }

  const isVideo = activeCall?.callType === 'video';
  const showRemoteVideo = (isVideo || remoteHasVideo) && callState === 'connected';
  const showLocalPreview = isVideo || screenSharing;
  const canScreenShare = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  const fxActive = noiseMode !== 'off' || voiceMode !== 'normal';
  const loungeParticipants = activeLounge
    ? (sv.voiceByRoom?.[activeLounge.roomId] || [{ userId: sv.me?.id, displayName: sv.me?.display_name || 'You', avatarUrl: sv.me?.avatar_url || null, muted: micMuted }])
    : [];

  return (
    <FloatingPortal>
      <AnimatePresence>
        {notice && (
          <motion.div className="v3-call-toast" {...getSkinMotion().popover}>
            {notice}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Incoming Call Floating Glass Banner */}
      <AnimatePresence>
        {sv.incomingCall && !activeCall && (
          <motion.div
            className="v3-incoming-banner"
            initial={{ opacity: 0, y: -24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -24, scale: 0.96 }}
          >
            <Avatar src={sv.incomingCall.fromAvatar} name={sv.incomingCall.fromName} size={46} style={{ flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: '0.96rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {sv.incomingCall.fromName || 'Incoming Call'}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                Incoming {sv.incomingCall.callType === 'video' ? 'Video' : 'Voice'} Call
              </div>
            </div>
            <motion.button whileTap={getSkinMotion().springTap} type="button" className="v3-call-pill decline" onClick={rejectIncoming} aria-label="Decline">
              <PhoneOff size={17} />
            </motion.button>
            <motion.button whileTap={getSkinMotion().springTap} type="button" className="v3-call-pill accept" onClick={acceptIncoming} aria-label="Accept">
              <Phone size={17} />
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Partner VC Bubble (Watch-on-VC Mode) */}
      <AnimatePresence>
        {activeCall && callMinimized && (
          <motion.div className="v3-vc-bubble" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }}>
            <video ref={remoteVideoRef} autoPlay playsInline className={(isVideo || remoteHasVideo) ? 'v3-vc-bubble-vid' : 'v3-call-hidden-media'} />
            {!(isVideo || remoteHasVideo) && (
              <div className="v3-vc-bubble-audio">
                <Avatar src={activeCall.peerAvatar} name={activeCall.peerName} size={42} />
                <span style={{ fontSize: '0.72rem', fontWeight: 700 }}>{activeCall.peerName}</span>
              </div>
            )}
            <div className="v3-vc-bubble-bar">
              <span style={{ fontSize: '0.68rem', fontWeight: 700 }}>{callState === 'connected' ? fmtSec(callSec) : 'VC'}</span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button type="button" className={`v3-vc-mini-btn ${micMuted ? 'off' : ''}`} onClick={toggleMic} title="Mute">
                  {micMuted ? <MicOff size={12} /> : <Mic size={12} />}
                </button>
                {isVideo && (
                  <button type="button" className={`v3-vc-mini-btn ${camOff ? 'off' : ''}`} onClick={toggleCam} title="Camera">
                    {camOff ? <VideoOff size={12} /> : <Video size={12} />}
                  </button>
                )}
                <button type="button" className="v3-vc-mini-btn" onClick={() => setCallMinimized(false)} title="Expand Call">
                  <Maximize2 size={12} />
                </button>
                <button type="button" className="v3-vc-mini-btn off" onClick={() => endCall(true)} title="End Call">
                  <PhoneOff size={12} />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Active Call Fullscreen Glass Overlay */}
      <AnimatePresence>
        {activeCall && !callMinimized && (
          <motion.div className={`v3-call-overlay ${(isVideo || remoteHasVideo || screenSharing) ? 'is-video' : 'is-audio'}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
              className={showRemoteVideo ? 'v3-call-remote-video' : 'v3-call-hidden-media'}
            />

            {showLocalPreview && (
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
                className={callState === 'connected' ? 'v3-call-local-pip' : 'v3-call-remote-video'}
                style={{ transform: !screenSharing && facing === 'user' ? 'scaleX(-1)' : 'none', opacity: camOff && !screenSharing ? 0.25 : 1 }}
              />
            )}

            <div className="v3-call-topbar">
              <div>
                <div style={{ fontWeight: 750, fontSize: '1rem' }}>{activeCall.peerName}</div>
                <div style={{ fontSize: '0.78rem', opacity: 0.84 }}>
                  {callState === 'connected'
                    ? fmtSec(callSec)
                    : callState === 'connecting'
                    ? `Connecting (ICE: ${iceInfo.state} · ${iceInfo.cands} cands)`
                    : 'Calling...'}
                  {isVideo ? ' · Video' : ' · Voice'}
                </div>
                {callState === 'connecting' && iceInfo.slowHint && (
                  <div style={{ fontSize: '0.7rem', color: '#fbbf24', marginTop: 2 }}>
                    Weak network — reconnecting call...
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {recording && <span className="v3-call-rec-badge">● REC {fmtSec(recSec)}</span>}
                <motion.button whileTap={getSkinMotion().springTap} type="button" className="v3-call-ctrl mini" onClick={() => setCallMinimized(true)} title="Minimize Call">
                  <Minimize2 size={17} />
                </motion.button>
              </div>
            </div>

            {!(isVideo || remoteHasVideo || screenSharing) && (
              <div className="v3-call-audio-hero">
                <div className="v3-call-pulse-ring">
                  <Avatar src={activeCall.peerAvatar} name={activeCall.peerName} size={136} radius="50%" style={{ fontSize: '2.4rem' }} />
                </div>
                <div style={{ fontSize: '1.35rem', fontWeight: 750, marginTop: 18 }}>{activeCall.peerName}</div>
                <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                  {callState === 'connected'
                    ? fmtSec(callSec)
                    : callState === 'connecting'
                    ? 'Connecting...'
                    : 'Calling...'}
                </div>
              </div>
            )}

            {/* Compact More Tools / FX Drawer */}
            <AnimatePresence>
              {drawerTab === 'more' && (
                <motion.div className="v3-call-fx-drawer" {...getSkinMotion().popover}>
                  <GlassCard style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 750, color: 'var(--accent-solid)', letterSpacing: '0.06em' }}>
                        CALL TOOLS
                      </span>
                      <button type="button" className="v3-icon-btn" onClick={() => setDrawerTab('')} style={{ width: 26, height: 26 }}>
                        <X size={13} />
                      </button>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <GlassButton type="button" variant={fxActive ? 'primary' : 'default'} onClick={() => setDrawerTab('fx')} style={{ padding: '9px 10px', fontSize: '0.78rem' }}>
                        <SlidersHorizontal size={14} /> Voice &amp; FX
                      </GlassButton>
                      <GlassButton type="button" onClick={() => { setDrawerTab(''); setCallMinimized(true); onOpenWatch?.(activeCall); }} style={{ padding: '9px 10px', fontSize: '0.78rem' }}>
                        <Tv size={14} /> Watch Together
                      </GlassButton>
                      <GlassButton type="button" variant={recording ? 'danger' : 'default'} onClick={() => { setDrawerTab(''); toggleRecord(); }} style={{ padding: '9px 10px', fontSize: '0.78rem' }}>
                        <Disc size={14} /> {recording ? 'Stop Rec' : 'Record Call'}
                      </GlassButton>
                      {canScreenShare && (
                        <GlassButton type="button" variant={screenSharing ? 'primary' : 'default'} onClick={toggleScreenShare} style={{ padding: '9px 10px', fontSize: '0.78rem' }}>
                          {screenSharing ? <MonitorOff size={14} /> : <Monitor size={14} />} {screenSharing ? 'Stop Share' : 'Share Screen'}
                        </GlassButton>
                      )}
                    </div>
                  </GlassCard>
                </motion.div>
              )}

              {drawerTab === 'fx' && (
                <motion.div className="v3-call-fx-drawer" {...getSkinMotion().popover}>
                  <GlassCard style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 750, color: 'var(--accent-solid)', letterSpacing: '0.06em' }}>
                        ACOUSTIC COVER &amp; VOICE FX
                      </span>
                      <button type="button" className="v3-icon-btn" onClick={() => setDrawerTab('')} style={{ width: 28, height: 28 }}>
                        <X size={14} />
                      </button>
                    </div>
                    <GlassSelect options={NOISE_OPTIONS} value={noiseMode} onChange={(v) => applyAudioFX(v, voiceMode)} />
                    <GlassSelect options={VOICE_OPTIONS} value={voiceMode} onChange={(v) => applyAudioFX(noiseMode, v)} />
                    <div style={{ fontSize: '0.72rem', fontWeight: 750, color: 'var(--accent-solid)', letterSpacing: '0.06em', marginTop: 2 }}>
                      SHARED SOUNDBOARD
                    </div>
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between' }}>
                      {SFX_ITEMS.map((s) => (
                        <motion.button key={s.id} whileTap={getSkinMotion().springTap} type="button" className="v3-sfx-btn" onClick={() => triggerSfx(s.id)} title={s.label}>
                          {s.emoji}
                        </motion.button>
                      ))}
                    </div>
                  </GlassCard>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Clean Single-Row Floating Call Pill */}
            <div className="v3-call-dock-wrap">
              <div className="v3-call-pill-bar">
                <motion.button whileTap={getSkinMotion().springTap} type="button" className={`v3-call-ctrl ${micMuted ? 'off' : ''}`} onClick={toggleMic} title={micMuted ? 'Unmute' : 'Mute'}>
                  {micMuted ? <MicOff size={19} /> : <Mic size={19} />}
                </motion.button>

                {isVideo && (
                  <>
                    <motion.button whileTap={getSkinMotion().springTap} type="button" className={`v3-call-ctrl ${camOff ? 'off' : ''}`} onClick={toggleCam} title={camOff ? 'Camera On' : 'Camera Off'}>
                      {camOff ? <VideoOff size={19} /> : <Video size={19} />}
                    </motion.button>
                    <motion.button whileTap={getSkinMotion().springTap} type="button" className="v3-call-ctrl" onClick={flipCamera} disabled={flipping} title="Flip Camera">
                      <SwitchCamera size={19} />
                    </motion.button>
                  </>
                )}

                <motion.button
                  whileTap={getSkinMotion().springTap}
                  type="button"
                  className={`v3-call-ctrl ${drawerTab || fxActive || recording || screenSharing ? 'active' : ''}`}
                  onClick={() => setDrawerTab((cur) => (cur ? '' : 'more'))}
                  title="Call Tools (FX, Watch, Record, Share)"
                >
                  <MoreHorizontal size={19} />
                </motion.button>

                <motion.button whileTap={getSkinMotion().springTap} type="button" className="v3-call-ctrl hangup" onClick={() => endCall(true)} title="End Call">
                  <PhoneOff size={20} />
                </motion.button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {loungeStreams.map((ls) => (
        <LoungeAudioSink key={ls.userId} stream={ls.stream} />
      ))}

      {/* Minimized Voice Lounge Pill */}
      <AnimatePresence>
        {activeLounge && callMinimized && (
          <motion.div className="v3-vc-bubble" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }}>
            <div className="v3-vc-bubble-audio">
              <div className="v3-avatar" style={{ width: 40, height: 40, background: 'linear-gradient(135deg, #10b981, #059669)' }}>
                <Volume2 size={19} />
              </div>
              <span style={{ fontSize: '0.73rem', fontWeight: 700, maxWidth: 130, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                🔊 {activeLounge.channelName}
              </span>
              <span style={{ fontSize: '0.67rem', color: 'rgba(255,255,255,0.72)' }}>
                {loungeParticipants.length} in lounge · {fmtSec(callSec)}
              </span>
            </div>
            <div className="v3-vc-bubble-bar">
              <button type="button" className={`v3-vc-mini-btn ${micMuted ? 'off' : ''}`} onClick={toggleMic} title="Mute">
                {micMuted ? <MicOff size={12} /> : <Mic size={12} />}
              </button>
              <button type="button" className="v3-vc-mini-btn" onClick={() => setCallMinimized(false)} title="Expand Lounge">
                <Maximize2 size={12} />
              </button>
              <button type="button" className="v3-vc-mini-btn off" onClick={() => leaveLounge(true)} title="Leave Lounge">
                <PhoneOff size={12} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Fullscreen Circle Voice Lounge Overlay */}
      <AnimatePresence>
        {activeLounge && !callMinimized && (
          <motion.div className="v3-call-overlay is-audio" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="v3-call-topbar">
              <div>
                <div style={{ fontWeight: 750, fontSize: '1rem' }}>🔊 {activeLounge.channelName}</div>
                <div style={{ fontSize: '0.78rem', opacity: 0.84 }}>
                  {activeLounge.spaceName} · {loungeParticipants.length} connected · {fmtSec(callSec)}
                </div>
              </div>
              <motion.button whileTap={getSkinMotion().springTap} type="button" className="v3-call-ctrl mini" onClick={() => setCallMinimized(true)} title="Minimize to Browse Channels">
                <Minimize2 size={17} />
              </motion.button>
            </div>

            <div className="v3-call-audio-hero">
              <div style={{ fontSize: '0.74rem', fontWeight: 700, letterSpacing: '0.06em', color: 'var(--accent-solid)' }}>
                CIRCLE VOICE LOUNGE
              </div>
              <div className="v3-lounge-grid">
                {loungeParticipants.map((p) => (
                  <div key={p.userId} className="v3-lounge-card">
                    <Avatar src={p.avatarUrl} name={p.displayName} size={54} style={{ fontSize: '1.1rem' }} />
                    <div style={{ fontSize: '0.82rem', fontWeight: 680, maxWidth: 96, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {p.displayName}
                    </div>
                    <div style={{ fontSize: '0.7rem', color: p.muted ? 'var(--danger)' : 'var(--success)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {p.muted ? <><MicOff size={11} /> Muted</> : <><Mic size={11} /> Live</>}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <AnimatePresence>
              {drawerTab === 'fx' && (
                <motion.div className="v3-call-fx-drawer" {...getSkinMotion().popover}>
                  <GlassCard style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 750, color: 'var(--accent-solid)', letterSpacing: '0.06em' }}>
                        ACOUSTIC COVER &amp; VOICE FX
                      </span>
                      <button type="button" className="v3-icon-btn" onClick={() => setDrawerTab('')} style={{ width: 28, height: 28 }}>
                        <X size={14} />
                      </button>
                    </div>
                    <GlassSelect options={NOISE_OPTIONS} value={noiseMode} onChange={(v) => applyAudioFX(v, voiceMode)} />
                    <GlassSelect options={VOICE_OPTIONS} value={voiceMode} onChange={(v) => applyAudioFX(noiseMode, v)} />
                  </GlassCard>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="v3-call-dock-wrap">
              <div className="v3-call-pill-bar">
                <motion.button whileTap={getSkinMotion().springTap} type="button" className={`v3-call-ctrl ${micMuted ? 'off' : ''}`} onClick={toggleMic} title={micMuted ? 'Unmute' : 'Mute'}>
                  {micMuted ? <MicOff size={19} /> : <Mic size={19} />}
                </motion.button>
                <motion.button
                  whileTap={getSkinMotion().springTap}
                  type="button"
                  className={`v3-call-ctrl ${drawerTab === 'fx' || fxActive ? 'active' : ''}`}
                  onClick={() => setDrawerTab((cur) => (cur === 'fx' ? '' : 'fx'))}
                  title="Voice FX"
                >
                  <SlidersHorizontal size={19} />
                </motion.button>
                <motion.button whileTap={getSkinMotion().springTap} type="button" className="v3-call-ctrl" onClick={() => setCallMinimized(true)} title="Minimize & Browse Chats">
                  <Minimize2 size={19} />
                </motion.button>
                <motion.button whileTap={getSkinMotion().springTap} type="button" className="v3-call-ctrl hangup" onClick={() => leaveLounge(true)} title="Leave Voice Lounge">
                  <PhoneOff size={20} />
                </motion.button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </FloatingPortal>
  );
}
