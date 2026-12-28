import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, Send, Users, X, Zap } from 'lucide-react';
import { api } from '../lib/api';
import { GlassButton } from './ui/GlassControls';

function fmtTimer(s) {
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function InstantSnapModal({ open, onClose, onSendSnap, me, onPrefsUpdated }) {
  const [facing, setFacing] = useState(me?.prefs?.defaultCamera || 'environment');
  const [mode, setMode] = useState('photo'); // photo | video | dual
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [rearLenses, setRearLenses] = useState([]);
  const [lensIdx, setLensIdx] = useState(0);
  const [bootNonce, setBootNonce] = useState(0);
  const [resLabel, setResLabel] = useState('');
  const [dualBusyText, setDualBusyText] = useState('');
  const [flashFx, setFlashFx] = useState(false);

  const [captured, setCaptured] = useState(null); // { blob, url, mime, isVideo, customBadge }
  const [viewOnce, setViewOnce] = useState(true);
  const [caption, setCaption] = useState('');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
  const camSwipeRef = useRef(0);

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const mrRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const nativeInputRef = useRef(null);
  const lensIdxRef = useRef(0);
  const rearLensesRef = useRef([]);
  const nativeWaitingRef = useRef(false);

  lensIdxRef.current = lensIdx;
  rearLensesRef.current = rearLenses;

  function stopStream() {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    if (mrRef.current && mrRef.current.state !== 'inactive') {
      try { mrRef.current.stop(); } catch {}
    }
    mrRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      try { videoRef.current.srcObject = null; } catch {}
    }
    setRecording(false);
    setTorchOn(false);
  }

  async function refreshRearLenses() {
    try {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      const rear = devs.filter((d) => /(back|rear|environment)/i.test(d.label || ''));
      rearLensesRef.current = rear;
      setRearLenses(rear);
      if (me?.prefs?.rearCamId && rear.length) {
        const savedIdx = rear.findIndex((d) => d.deviceId === me.prefs.rearCamId);
        if (savedIdx >= 0) {
          lensIdxRef.current = savedIdx;
          setLensIdx(savedIdx);
        }
      }
      return rear;
    } catch {
      rearLensesRef.current = [];
      setRearLenses([]);
      return [];
    }
  }

  async function buildBestVideoConstraints(targetFacing, isHighResPhoto = false) {
    const base = {
      width: isHighResPhoto ? { ideal: 3840, min: 1280 } : { ideal: 1920, min: 720 },
      height: isHighResPhoto ? { ideal: 2160, min: 720 } : { ideal: 1080, min: 480 },
      frameRate: { ideal: 30 },
      resizeMode: 'none'
    };
    if (targetFacing === 'environment') {
      const list = rearLensesRef.current.length ? rearLensesRef.current : await refreshRearLenses();
      if (list.length > 0) {
        const chosen = list[lensIdxRef.current % list.length];
        if (chosen?.deviceId) return { ...base, deviceId: { exact: chosen.deviceId } };
      }
    }
    return { ...base, facingMode: { ideal: targetFacing } };
  }

  async function openCameraStreamSmart(targetFacing, wantAudio, isHighResPhoto = false) {
    const audioConstraint = wantAudio ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : false;
    try {
      const vc = await buildBestVideoConstraints(targetFacing, isHighResPhoto);
      return await navigator.mediaDevices.getUserMedia({ video: vc, audio: audioConstraint });
    } catch {
      return await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: targetFacing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: audioConstraint
      });
    }
  }

  // Reset on open
  useEffect(() => {
    if (open) {
      setFacing(me?.prefs?.defaultCamera || 'environment');
      setMode('photo');
      setViewOnce(true);
      setCaption('');
      setDualBusyText('');
      setErr('');
    }
  }, [open]);

  // Start / restart viewfinder whenever open, facing, mode, lensIdx, or captured changes
  useEffect(() => {
    if (!open || captured) {
      stopStream();
      return;
    }

    let cancelled = false;
    setErr('');

    async function boot() {
      stopStream();
      try {
        const activeFacing = mode === 'dual' ? 'environment' : facing;
        const stream = await openCameraStreamSmart(activeFacing, mode === 'video', mode === 'photo');
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
        const vTrack = stream.getVideoTracks()[0];
        if (vTrack?.getCapabilities) {
          const caps = vTrack.getCapabilities();
          if (caps.focusMode && caps.focusMode.includes('continuous')) {
            vTrack.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
          }
          setTorchSupported(!!caps.torch);
        } else {
          setTorchSupported(false);
        }
        const st = vTrack?.getSettings ? vTrack.getSettings() : {};
        if (st.width && st.height) setResLabel(`${st.width}×${st.height}`);
        else setResLabel('');
        await refreshRearLenses();
      } catch (e) {
        setErr(e.message || 'Camera permission required — or tap Native HD');
      }
    }

    boot();
    return () => {
      cancelled = true;
      stopStream();
    };
  }, [open, facing, mode, captured, bootNonce]);

  useEffect(() => {
    return () => {
      if (captured?.url) URL.revokeObjectURL(captured.url);
    };
  }, [captured]);

  if (!open) return null;

  async function cycleRearLens() {
    const list = rearLensesRef.current;
    if (list.length < 2 || recording) return;
    const nextIdx = (lensIdx + 1) % list.length;
    lensIdxRef.current = nextIdx;
    setLensIdx(nextIdx);
    setBootNonce((n) => n + 1);
    const picked = list[nextIdx];
    if (picked && me) {
      api.updateProfile({ prefs: { ...(me.prefs || {}), rearCamId: picked.deviceId } })
        .then(() => onPrefsUpdated?.())
        .catch(() => {});
    }
  }

  async function toggleTorch() {
    const vt = streamRef.current?.getVideoTracks?.()[0];
    if (!vt) return;
    try {
      const next = !torchOn;
      await vt.applyConstraints({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch {}
  }

  function triggerFlashFx() {
    setFlashFx(true);
    setTimeout(() => setFlashFx(false), 200);
  }

  async function capturePhoto() {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    navigator.vibrate?.(15);
    triggerFlashFx();

    // Hardware ImageCapture.takePhoto() first for full-sensor ISP sharpness & HDR on rear camera
    const vt = streamRef.current?.getVideoTracks?.()[0];
    if (facing === 'environment' && vt && typeof window.ImageCapture === 'function') {
      try {
        const ic = new window.ImageCapture(vt);
        const hwBlob = await ic.takePhoto();
        if (hwBlob && hwBlob.size > 10000) {
          stopStream();
          setCaptured({ blob: hwBlob, url: URL.createObjectURL(hwBlob), mime: hwBlob.type || 'image/jpeg', isVideo: false });
          return;
        }
      } catch {}
    }

    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext('2d');
    if (facing === 'user') {
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(v, 0, 0, c.width, c.height);
    c.toBlob((blob) => {
      if (!blob) return;
      stopStream();
      setCaptured({ blob, url: URL.createObjectURL(blob), mime: 'image/jpeg', isVideo: false });
    }, 'image/jpeg', 0.95);
  }

  async function captureDualSnap() {
    const v = videoRef.current;
    if (!v || !v.videoWidth) {
      setErr('Wait a second for the rear camera to focus.');
      return;
    }
    try {
      navigator.vibrate?.(15);
      triggerFlashFx();

      // 1. Capture crisp rear shot from active viewfinder
      const c = document.createElement('canvas');
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(v, 0, 0, c.width, c.height);

      // 2. Stop rear camera cleanly BEFORE opening front camera (Android-safe!)
      stopStream();
      setDualBusyText('📸 Smile! Switching to front...');

      const sFront = await openCameraStreamSmart('user', false, false);
      streamRef.current = sFront;
      if (videoRef.current) {
        videoRef.current.srcObject = sFront;
        videoRef.current.style.transform = 'scaleX(-1)';
        await videoRef.current.play().catch(() => {});
      }

      // Wait for real non-black front frame + 750ms auto-exposure settle
      await new Promise((resolve) => {
        let done = false;
        const finish = () => { if (!done) { done = true; setTimeout(resolve, 750); } };
        if (videoRef.current && videoRef.current.readyState >= 2 && videoRef.current.videoWidth > 0) finish();
        else if (videoRef.current) {
          videoRef.current.onloadeddata = finish;
          setTimeout(finish, 1800);
        } else finish();
      });

      const fv = videoRef.current;
      const fw = fv?.videoWidth || 640;
      const fh = fv?.videoHeight || 480;
      const pw = Math.round(c.width * 0.30);
      const ph = Math.round(pw * (fh / fw));
      const pad = Math.round(c.width * 0.03);

      ctx.save();
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(pad, pad, pw, ph, 18);
      else ctx.rect(pad, pad, pw, ph);
      ctx.clip();
      ctx.translate(pad + pw, pad);
      ctx.scale(-1, 1);
      if (fv) ctx.drawImage(fv, 0, 0, pw, ph);
      ctx.restore();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(3, Math.round(c.width * 0.005));
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(pad, pad, pw, ph, 18);
      else ctx.rect(pad, pad, pw, ph);
      ctx.stroke();

      stopStream();
      setDualBusyText('');

      c.toBlob((blob) => {
        if (!blob) return;
        setCaptured({
          blob,
          url: URL.createObjectURL(blob),
          mime: 'image/jpeg',
          isVideo: false,
          customBadge: '👥 Dual Snap Ready'
        });
      }, 'image/jpeg', 0.94);
    } catch (e) {
      setDualBusyText('');
      setBootNonce((n) => n + 1);
      setErr('Dual Snap error: ' + (e?.message || 'Camera busy'));
    }
  }

  function toggleVideoRec() {
    if (recording) {
      if (mrRef.current && mrRef.current.state !== 'inactive') mrRef.current.stop();
      if (timerRef.current) clearInterval(timerRef.current);
      setRecording(false);
      return;
    }
    const stream = streamRef.current;
    if (!stream) return;
    const cands = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
    const vMime = MediaRecorder.isTypeSupported ? (cands.find((m) => MediaRecorder.isTypeSupported(m)) || '') : '';
    let mr;
    try {
      mr = vMime
        ? new MediaRecorder(stream, { mimeType: vMime, videoBitsPerSecond: 4000000 })
        : new MediaRecorder(stream, { videoBitsPerSecond: 4000000 });
    } catch {
      mr = new MediaRecorder(stream);
    }
    mrRef.current = mr;
    chunksRef.current = [];
    mr.ondataavailable = (e) => { if (e.data?.size) chunksRef.current.push(e.data); };
    mr.onstop = () => {
      const t = mr.mimeType || vMime || 'video/webm';
      const blob = new Blob(chunksRef.current, { type: t });
      chunksRef.current = [];
      stopStream();
      if (blob.size > 0) {
        setCaptured({ blob, url: URL.createObjectURL(blob), mime: t, isVideo: true });
      }
    };
    mr.start(200);
    setRecSec(0);
    setRecording(true);
    navigator.vibrate?.(18);
    timerRef.current = setInterval(() => setRecSec((s) => s + 1), 1000);
  }

  function handleShutter() {
    if (mode === 'dual') captureDualSnap();
    else if (mode === 'video') toggleVideoRec();
    else capturePhoto();
  }

  function launchNativeHd() {
    stopStream();
    nativeWaitingRef.current = true;
    const onFocusBack = () => {
      window.removeEventListener('focus', onFocusBack);
      setTimeout(() => {
        if (nativeWaitingRef.current) {
          nativeWaitingRef.current = false;
          setBootNonce((n) => n + 1);
        }
      }, 450);
    };
    window.addEventListener('focus', onFocusBack, { once: true });
    if (nativeInputRef.current) {
      nativeInputRef.current.value = '';
      nativeInputRef.current.click();
    }
  }

  function onNativePick(e) {
    nativeWaitingRef.current = false;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) {
      setBootNonce((n) => n + 1);
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setCaptured({
        blob: file,
        url,
        mime: file.type || 'image/jpeg',
        isVideo: false,
        customBadge: `✨ ${viewOnce ? '1x ' : ''}${img.naturalWidth}×${img.naturalHeight}`
      });
    };
    img.onerror = () => {
      setCaptured({ blob: file, url, mime: file.type || 'image/jpeg', isVideo: false });
    };
    img.src = url;
  }

  async function send() {
    if (!captured || sending) return;
    setSending(true);
    try {
      await onSendSnap({ blob: captured.blob, mime: captured.mime, viewOnce, caption: caption.trim() });
      if (captured.url) URL.revokeObjectURL(captured.url);
      setCaptured(null);
      setCaption('');
      onClose();
    } catch (e) {
      setErr(e.message || 'Send failed');
    } finally {
      setSending(false);
    }
  }

  function closeAll() {
    stopStream();
    if (captured?.url) URL.revokeObjectURL(captured.url);
    setCaptured(null);
    setCaption('');
    onClose();
  }

  const activeFacing = mode === 'dual' ? 'environment' : facing;
  const badgeText = dualBusyText
    || captured?.customBadge
    || (mode === 'dual'
      ? '👥 Dual Snap — Aim & Tap Shutter'
      : `📸 ${viewOnce ? '1x ' : ''}${resLabel || (mode === 'video' ? 'Video Snap' : 'Instant Snap')}`);

  return (
    <div
      className="v3-no-select"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 'var(--z-modal, 500)',
        background: '#000000',
        display: 'flex',
        flexDirection: 'column',
        padding: '0 0 var(--safe-bottom)'
      }}
    >
      {/* Floating Glass Top Controls (Exact Legacy V2 Aesthetic) */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          zIndex: 20,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: 'max(14px, var(--safe-top)) 14px 12px',
          background: 'linear-gradient(180deg, rgba(0,0,0,0.72), transparent)'
        }}
      >
        <span
          style={{
            color: '#fff',
            background: 'rgba(15,23,42,0.72)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            border: '1px solid rgba(255,255,255,0.18)',
            padding: '5px 12px',
            borderRadius: 999,
            fontSize: '0.8rem',
            fontWeight: 600
          }}
        >
          {badgeText}
        </span>

        <div style={{ display: 'flex', gap: 8 }}>
          {!captured && activeFacing === 'environment' && rearLenses.length >= 2 && (
            <button
              type="button"
              onClick={cycleRearLens}
              style={{
                width: 38,
                height: 38,
                borderRadius: '50%',
                background: 'rgba(15,23,42,0.58)',
                backdropFilter: 'blur(12px)',
                border: '1px solid rgba(255,255,255,0.18)',
                color: '#fff',
                fontWeight: 700,
                fontSize: '0.78rem',
                cursor: 'pointer'
              }}
              title="Switch Rear Lens"
            >
              L{(lensIdx % rearLenses.length) + 1}
            </button>
          )}
          {!captured && torchSupported && (
            <button
              type="button"
              onClick={toggleTorch}
              style={{
                width: 38,
                height: 38,
                borderRadius: '50%',
                background: torchOn ? 'rgba(245,158,11,0.35)' : 'rgba(15,23,42,0.58)',
                backdropFilter: 'blur(12px)',
                border: '1px solid rgba(255,255,255,0.18)',
                color: torchOn ? '#fbbf24' : '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer'
              }}
              title="Toggle Flash/Torch"
            >
              <Zap size={16} />
            </button>
          )}
          {!captured && mode !== 'dual' && (
            <button
              type="button"
              onClick={() => !recording && setFacing((f) => (f === 'user' ? 'environment' : 'user'))}
              style={{
                width: 38,
                height: 38,
                borderRadius: '50%',
                background: 'rgba(15,23,42,0.58)',
                backdropFilter: 'blur(12px)',
                border: '1px solid rgba(255,255,255,0.18)',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer'
              }}
              title="Flip Camera"
            >
              <RefreshCw size={16} />
            </button>
          )}
          <button
            type="button"
            onClick={closeAll}
            style={{
              width: 38,
              height: 38,
              borderRadius: '50%',
              background: 'rgba(15,23,42,0.58)',
              backdropFilter: 'blur(12px)',
              border: '1px solid rgba(255,255,255,0.18)',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer'
            }}
            title="Close"
          >
            <X size={17} />
          </button>
        </div>
      </div>

      {/* Viewfinder / Review */}
      <div
        onTouchStart={(e) => { camSwipeRef.current = e.touches?.[0]?.clientX || 0; }}
        onTouchEnd={(e) => {
          if (recording || captured || !camSwipeRef.current) return;
          const dx = (e.changedTouches?.[0]?.clientX || 0) - camSwipeRef.current;
          camSwipeRef.current = 0;
          if (Math.abs(dx) < 48) return;
          const modes = ["photo", "video", "dual"];
          const idx = modes.indexOf(mode);
          const next = dx < 0 ? Math.min(modes.length - 1, idx + 1) : Math.max(0, idx - 1);
          if (next !== idx) setMode(modes[next]);
        }}
        style={{ flex: 1, position: "relative", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", background: "#000", touchAction: "pan-y" }}
      >
        {!captured ? (
          <>
            <div className="v3-cam-loader" aria-hidden="true"><div className="v3-cam-ring" /><span>Starting camera...</span></div>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
              onLoadedData={(e) => { e.currentTarget.classList.add('is-ready'); }}
              onPlaying={(e) => { e.currentTarget.classList.add('is-ready'); }}
              className="v3-cam-video"
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                transform: activeFacing === 'user' ? 'scaleX(-1)' : 'none'
              }}
            />
            {flashFx && (
              <div style={{ position: 'absolute', inset: 0, background: '#fff', opacity: 0.85, pointerEvents: 'none' }} />
            )}
            {recording && (
              <div style={{ position: 'absolute', top: 68, left: '50%', transform: 'translateX(-50%)', padding: '4px 12px', borderRadius: 999, background: 'rgba(220,38,38,0.9)', color: '#fff', fontWeight: 700, fontSize: '0.84rem' }}>
                ● {fmtTimer(recSec)}
              </div>
            )}
            {err && (
              <div style={{ position: 'absolute', bottom: 130, padding: '8px 14px', borderRadius: 12, background: 'rgba(0,0,0,0.78)', color: '#fbbf24', fontSize: '0.84rem' }}>
                {err}
              </div>
            )}
          </>
        ) : captured.isVideo ? (
          <video src={captured.url} controls autoPlay loop playsInline style={{ maxWidth: '100%', maxHeight: '100%' }} />
        ) : (
          <img src={captured.url} alt="Snap preview" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
        )}
      </div>

      {/* Exact Legacy V2 Native HD Photo-Only Camera Input */}
      <input
        ref={nativeInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        style={{ position: 'fixed', left: -9999, opacity: 0, width: 1, height: 1 }}
        onChange={onNativePick}
      />

      {/* Footer Controls */}
      {!captured ? (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 10,
            padding: '14px 18px calc(22px + var(--safe-bottom))',
            background: 'linear-gradient(0deg, rgba(0,0,0,0.82), transparent)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 14
          }}
        >
          {/* Exact Photo | Video | Dual Pill Switch */}
          <div style={{ display: 'inline-flex', background: 'rgba(255,255,255,0.14)', backdropFilter: 'blur(12px)', borderRadius: 999, padding: 3, gap: 4 }}>
            <button
              type="button"
              onClick={() => !recording && setMode('photo')}
              style={{
                border: 'none',
                borderRadius: 999,
                padding: '6px 15px',
                fontSize: '0.8rem',
                fontWeight: 700,
                cursor: 'pointer',
                background: mode === 'photo' ? '#f59e0b' : 'transparent',
                color: mode === 'photo' ? '#0b0f17' : '#e2e8f0'
              }}
            >
              Photo
            </button>
            <button
              type="button"
              onClick={() => !recording && setMode('video')}
              style={{
                border: 'none',
                borderRadius: 999,
                padding: '6px 15px',
                fontSize: '0.8rem',
                fontWeight: 700,
                cursor: 'pointer',
                background: mode === 'video' ? '#f59e0b' : 'transparent',
                color: mode === 'video' ? '#0b0f17' : '#e2e8f0'
              }}
            >
              Video
            </button>
            <button
              type="button"
              onClick={() => !recording && setMode('dual')}
              style={{
                border: 'none',
                borderRadius: 999,
                padding: '6px 15px',
                fontSize: '0.8rem',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                background: mode === 'dual' ? '#f59e0b' : 'transparent',
                color: mode === 'dual' ? '#0b0f17' : '#e2e8f0'
              }}
            >
              <Users size={13} /> Dual
            </button>
          </div>

          {/* Shutter Row with Native HD Pill to the left */}
          <div style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center' }}>
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={launchNativeHd}
                style={{
                  padding: '7px 14px',
                  borderRadius: 999,
                  background: 'rgba(15,23,42,0.65)',
                  border: '1px solid rgba(245,158,11,0.65)',
                  color: '#fbbf24',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                ✨ Native HD
              </button>
            </div>

            <button
              type="button"
              onClick={handleShutter}
              aria-label="Shutter"
              style={{
                width: 72,
                height: 72,
                borderRadius: '50%',
                border: '4px solid #f59e0b',
                background: mode === 'video' ? '#ef4444' : '#ffffff',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transform: recording ? 'scale(0.86)' : 'scale(1)',
                transition: 'transform 140ms ease'
              }}
            >
              {recording && <span style={{ width: 24, height: 24, borderRadius: 6, background: '#ffffff' }} />}
            </button>

            <div />
          </div>
        </div>
      ) : (
        <div style={{ padding: '12px 14px 20px', display: 'flex', flexDirection: 'column', gap: 10, background: 'rgba(15,23,42,0.95)', borderTop: '1px solid rgba(255,255,255,0.12)' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className={`v3-chip ${viewOnce ? 'active' : ''}`}
              onClick={() => setViewOnce((v) => !v)}
              style={{ padding: '8px 12px' }}
            >
              1x {viewOnce ? 'On' : 'Off'}
            </button>
            <input
              type="text"
              className="v3-input"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Add a caption..."
              maxLength={400}
            />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <GlassButton onClick={() => { URL.revokeObjectURL(captured.url); setCaptured(null); }} style={{ flex: 1 }}>
              Retake
            </GlassButton>
            <GlassButton variant="primary" onClick={send} disabled={sending} style={{ flex: 1 }}>
              <Send size={15} /> {sending ? 'Sending...' : 'Send Snap'}
            </GlassButton>
          </div>
        </div>
      )}
    </div>
  );
}
