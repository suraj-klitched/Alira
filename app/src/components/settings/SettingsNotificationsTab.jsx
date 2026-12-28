import React, { useEffect, useRef, useState } from 'react';
import { Bell, Play, RotateCcw, Square, Upload } from 'lucide-react';
import { api, apiFetch } from '../../lib/api';
import { isLeanApp, isNativeAndroid } from '../../lib/nativeBridge';
import { setAcousticHapticsEnabled, triggerHaptic } from '../../lib/haptics';
import { getSkinSoundDescription, syncSoundPrefs, triggerFeedback } from '../../lib/soundFx';
import { RINGTONE_PRESETS, TONE_PRESETS, playMessageTone, playRingtone } from '../../lib/tones';
import { GlassButton, GlassSelect, PillSwitch, usePulse } from '../ui/GlassControls';
import { CAMERA_OPTIONS } from './settingsUtils';

export function SettingsNotificationsTab({ sv, saving, setSaving, setNotice, updatePrefs, platform }) {
  const prefs = sv.me?.prefs || {};
  const validRings = ['pulse', 'sonar', 'aurora', 'classic', ...(prefs.customRingtoneUrl ? ['custom'] : [])];
  const validTones = ['glass', 'chime', 'tap', 'silent', ...(prefs.customToneUrl ? ['custom'] : [])];
  const rInit = prefs.ringtone || (prefs.customRingtoneUrl ? 'custom' : 'pulse');
  const tInit = prefs.tone || (prefs.customToneUrl ? 'custom' : 'glass');

  const [soundEnabled, setSoundEnabled] = useState(prefs.sound !== false);
  const [uiSoundsEnabled, setUiSoundsEnabled] = useState(prefs.uiSounds !== false);
  const [uiHapticsEnabled, setUiHapticsEnabled] = useState(prefs.uiHaptics !== false);
  const [uiSoundLevel, setUiSoundLevel] = useState(['subtle', 'balanced', 'rich'].includes(prefs.uiSoundLevel) ? prefs.uiSoundLevel : 'balanced');
  const [vibrateEnabled, setVibrateEnabled] = useState(prefs.vibrate !== false);
  const [iosAcousticHaptics, setIosAcousticHaptics] = useState(prefs.iosAcousticHaptics !== false);
  const [defaultCamera, setDefaultCamera] = useState(prefs.defaultCamera === 'environment' ? 'environment' : 'user');
  const [ringtoneVal, setRingtoneVal] = useState(validRings.includes(rInit) ? rInit : 'pulse');
  const [toneVal, setToneVal] = useState(validTones.includes(tInit) ? tInit : 'glass');
  const [playingKey, setPlayingKey] = useState('');
  const [pushStatus, setPushStatus] = useState('Notification' in window ? Notification.permission : 'default');
  const [pushDiag, setPushDiag] = useState({ checked: false, isPwa: platform.isPwa, swReady: false, endpointSynced: false, subCount: 0, panicActive: false, testResult: '' });
  const [pushBusy, setPushBusy] = useState(false);
  const [soundPulseSeq, fireSoundPulse] = usePulse();
  const previewAudioRef = useRef(null);
  const toneInputRef = useRef(null);

  useEffect(() => {
    if (!isNativeAndroid()) runPushDiagnostic();
    return () => {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current = null;
      }
    };
  }, []);

  async function runPushDiagnostic() {
    let swReady = false;
    let endpoint = '';
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        swReady = !!(reg && (reg.active || navigator.serviceWorker.controller));
        const sub = await reg?.pushManager?.getSubscription();
        endpoint = sub?.endpoint || '';
      }
    } catch {}
    try {
      const d = await api.getPushDiagnostics(endpoint);
      setPushDiag((prev) => ({
        ...prev,
        checked: true,
        isPwa: platform.isPwa,
        swReady,
        endpointSynced: !!d.endpointSynced,
        subCount: Number(d.subCount || 0),
        panicActive: !!d.panicActive
      }));
    } catch {
      setPushDiag((prev) => ({ ...prev, checked: true, isPwa: platform.isPwa, swReady }));
    }
  }

  async function enablePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setNotice('Notifications are not supported on this browser.');
      return;
    }
    setSaving(true);
    try {
      const perm = await Notification.requestPermission();
      setPushStatus(perm);
      if (perm !== 'granted') throw new Error('Notification permission denied.');
      await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      const reg = await navigator.serviceWorker.ready;
      const bData = await apiFetch('/api/bootstrap');
      const vapidKey = bData.vapidPublicKey;
      if (!vapidKey) throw new Error('Push key missing on server.');
      const pad = vapidKey.padEnd(vapidKey.length + (4 - (vapidKey.length % 4)) % 4, '=');
      const bin = atob(pad.replace(/-/g, '+').replace(/_/g, '/'));
      const keyBuf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) keyBuf[i] = bin.charCodeAt(i);
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBuf });
      await apiFetch('/api/push/subscribe', { method: 'POST', body: sub });
      await runPushDiagnostic();
      setNotice('Background notifications active.');
    } catch (err) {
      const m = String(err?.message || '');
      if (/push service error|registration failed/i.test(m)) {
        setNotice('Browser blocked push service (in Brave: enable "Use Google services for push messaging").');
      } else {
        setNotice(m || 'Notification setup failed');
      }
    } finally {
      setSaving(false);
    }
  }

  async function resetAndResyncPush() {
    setPushBusy(true);
    setNotice('');
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager?.getSubscription();
        if (sub) await sub.unsubscribe().catch(() => {});
      }
      await api.resetPushSubs('');
      await enablePush();
      await runPushDiagnostic();
      setNotice('Notification sync reset cleanly.');
    } catch (err) {
      setNotice(err?.message || 'Reset failed');
    } finally {
      setPushBusy(false);
    }
  }

  async function runSelfTestPush(discreet = false) {
    setPushBusy(true);
    setNotice('');
    try {
      const r = await api.selfTestPush(discreet);
      const summary = !r.subCount
        ? 'No synced devices. Tap Enable first.'
        : `Delivered ${r.sent}/${r.subCount}${r.results?.[0]?.code ? ` (HTTP ${r.results[0].code})` : ''}${r.results?.[0]?.error ? `: ${r.results[0].error}` : ''}`;
      setPushDiag((p) => ({ ...p, testResult: summary }));
      await runPushDiagnostic();
      setNotice(summary);
    } catch (err) {
      setNotice(err?.message || 'Self-test failed');
    } finally {
      setPushBusy(false);
    }
  }

  async function handleToneUpload(e) {
    const file = e.target.files?.[0];
    const target = e.target.dataset.target === 'ringtone' ? 'ringtone' : 'message';
    e.target.value = '';
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    fd.append('target', target);
    setSaving(true);
    setNotice('');
    try {
      await apiFetch('/api/profile/tone', { method: 'POST', body: fd, isForm: true });
      await sv.refreshBootstrap({ silent: true });
      setNotice(`Custom ${target === 'ringtone' ? 'ringtone' : 'message chime'} saved.`);
    } catch (err) {
      setNotice(err.message || 'Upload failed');
    } finally {
      setSaving(false);
    }
  }

  async function resetTone(target) {
    setSaving(true);
    try {
      await apiFetch(`/api/profile/tone/${encodeURIComponent(target)}`, { method: 'DELETE' });
      await sv.refreshBootstrap({ silent: true });
      setNotice(`${target === 'ringtone' ? 'Ringtone' : 'Chime'} reset to default.`);
    } catch (err) {
      setNotice(err.message || 'Reset failed');
    } finally {
      setSaving(false);
    }
  }

  function testSound(kind) {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
      if (playingKey === kind) { setPlayingKey(''); return; }
    }
    const audioObj = kind === 'ringtone'
      ? playRingtone({ ...prefs, ringtone: ringtoneVal })
      : playMessageTone({ ...prefs, sound: true, tone: toneVal });
    if (audioObj && typeof audioObj.pause === 'function') {
      previewAudioRef.current = audioObj;
      setPlayingKey(kind);
      audioObj.onended = () => { setPlayingKey(''); previewAudioRef.current = null; };
    } else {
      setPlayingKey(kind);
      setTimeout(() => setPlayingKey((k) => (k === kind ? '' : k)), 900);
    }
  }

  const ringtoneOptions = [...RINGTONE_PRESETS, ...(prefs.customRingtoneUrl ? [{ value: 'custom', label: `Custom: ${prefs.customRingtoneName || 'MP3'}` }] : [])];
  const toneOptions = [...TONE_PRESETS, ...(prefs.customToneUrl ? [{ value: 'custom', label: `Custom: ${prefs.customToneName || 'MP3'}` }] : [])];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <input ref={toneInputRef} type="file" accept="audio/*" hidden onChange={handleToneUpload} />

      {isNativeAndroid() ? (
        !isLeanApp() && <>
          <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>APP PERMISSIONS</div>
          <div className="v3-settings-group">
            <div className="v3-settings-field-row">
              <div>
                <div style={{ fontWeight: 600, fontSize: "0.86rem" }}>Notifications &amp; Device Access</div>
                <div style={{ fontSize: "0.72rem", color: "var(--text-secondary)" }}>
                  Alerts, camera, microphone, and location for calls and chats
                </div>
              </div>
              <GlassButton
                type="button"
                onClick={() => {
                  try { window.AliraNative?.requestAllCorePermissions?.(); } catch {}
                  setNotice("Check Android permission prompts.");
                }}
                style={{ padding: "6px 12px", fontSize: "0.76rem" }}
              >
                <Bell size={13} /> Review
              </GlassButton>
            </div>
          </div>
        </>
      ) : (
        <>
      <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>PERMISSIONS &amp; ALERTS</div>
      <div className="v3-settings-group">
        <div className="v3-settings-field-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Notification Health &amp; Self-Test</div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                Permission: {pushStatus} · {pushDiag.subCount} linked device{pushDiag.subCount === 1 ? '' : 's'}
              </div>
            </div>
            <GlassButton type="button" onClick={enablePush} disabled={saving || pushBusy} style={{ padding: '6px 12px', fontSize: '0.76rem' }}>
              <Bell size={13} /> {pushStatus === 'granted' ? 'Sync' : 'Enable'}
            </GlassButton>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: '0.72rem' }}>
            <div className="v3-glass-tile" style={{ padding: '7px 9px' }}>
              <div style={{ color: 'var(--text-muted)' }}>App Mode</div>
              <div style={{ fontWeight: 700, color: pushDiag.isPwa ? 'var(--success)' : 'var(--accent-solid)' }}>
                {pushDiag.isPwa ? 'Installed App ✓' : 'Browser Tab'}
              </div>
            </div>
            <div className="v3-glass-tile" style={{ padding: '7px 9px' }}>
              <div style={{ color: 'var(--text-muted)' }}>Sync Status</div>
              <div style={{ fontWeight: 700, color: pushDiag.endpointSynced ? 'var(--success)' : 'var(--danger)' }}>
                {pushDiag.endpointSynced ? 'Ready ✓' : 'Not Linked'}
              </div>
            </div>
          </div>

          {pushDiag.panicActive && (
            <div style={{ fontSize: '0.73rem', padding: '7px 9px', borderRadius: 10, background: 'rgba(239,68,68,0.14)', color: 'var(--danger)', fontWeight: 650 }}>
              Quick-Hide Cloak is currently pausing notifications (~20m window).
            </div>
          )}

          {pushDiag.testResult && (
            <div style={{ fontSize: '0.73rem', padding: '7px 9px', borderRadius: 10, background: 'var(--bg-glass-subtle)', color: 'var(--text-primary)' }}>
              <strong>Last Test:</strong> {pushDiag.testResult}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 6 }}>
            <GlassButton type="button" variant="primary" disabled={pushBusy} onClick={() => runSelfTestPush(false)} style={{ padding: '7px 8px', fontSize: '0.74rem' }}>
              Test Alert
            </GlassButton>
            <GlassButton type="button" disabled={pushBusy} onClick={() => runSelfTestPush(true)} style={{ padding: '7px 8px', fontSize: '0.74rem' }}>
              News Cloak
            </GlassButton>
            <GlassButton type="button" disabled={pushBusy} onClick={resetAndResyncPush} style={{ padding: '7px 10px', fontSize: '0.74rem' }}>
              <RotateCcw size={12} /> Reset
            </GlassButton>
          </div>

          <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', lineHeight: 1.4, paddingTop: 2 }}>
            {platform.isIos
              ? <>On iPhone, use Safari <em>Add to Home Screen</em> for background alerts and icon badges.</>
              : platform.isBrave
                ? <>In Brave, enable <em>Use Google services for push messaging</em> in Privacy settings.</>
                : platform.isDesktop
                  ? <>Allow browser notifications when prompted to receive alerts while Alira is minimized.</>
                  : <>Install via Chrome/Edge and set App Battery to <em>Unrestricted</em> for reliable alerts.</>}
          </div>
        </div>
      </div>
        </>
      )}

      <div className="v3-settings-group-label">SOUNDS &amp; VIBRATION</div>
      <div className="v3-settings-group">
        <div className="v3-settings-field-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>In-App Sounds</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Play ringtones &amp; message chimes</div>
          </div>
          <PillSwitch checked={soundEnabled} onChange={(v) => { setSoundEnabled(v); fireSoundPulse(); syncSoundPrefs({ ...prefs, sound: v, uiSounds: uiSoundsEnabled, uiHaptics: uiHapticsEnabled, uiSoundLevel }); updatePrefs({ sound: v }); }} label="In-App Sounds" pulseSeq={soundPulseSeq} />
        </div>

        <div className="v3-settings-field-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 9 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Theme-Sensitive UI Sounds</div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                Soothing feedback for taps, back, send, delete &amp; saves · {getSkinSoundDescription(typeof document !== 'undefined' ? document.documentElement.getAttribute('data-skin') : 'spatial')}
              </div>
            </div>
            <PillSwitch
              checked={uiSoundsEnabled}
              onChange={(v) => {
                setUiSoundsEnabled(v);
                syncSoundPrefs({ ...prefs, sound: soundEnabled, uiSounds: v, uiHaptics: uiHapticsEnabled, uiSoundLevel });
                updatePrefs({ uiSounds: v }, v ? 'Theme UI sounds enabled.' : 'Theme UI sounds muted.');
                if (v) triggerFeedback('themeShift', { force: true });
              }}
              label="Theme-Sensitive UI Sounds"
            />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {[['subtle', 'Subtle'], ['balanced', 'Balanced'], ['rich', 'Rich']].map(([id, lbl]) => (
              <GlassButton
                key={id}
                type="button"
                variant={uiSoundLevel === id ? 'primary' : 'default'}
                silent
                style={{ padding: '4px 11px', fontSize: '0.72rem' }}
                onClick={() => {
                  setUiSoundLevel(id);
                  syncSoundPrefs({ ...prefs, sound: soundEnabled, uiSounds: uiSoundsEnabled, uiHaptics: uiHapticsEnabled, uiSoundLevel: id });
                  updatePrefs({ uiSoundLevel: id }, `UI sound feel: ${lbl}.`);
                  triggerFeedback('saved', { force: true });
                }}
              >
                {lbl}
              </GlassButton>
            ))}
            <GlassButton
              type="button"
              silent
              style={{ marginLeft: 'auto', padding: '4px 11px', fontSize: '0.72rem' }}
              onClick={() => triggerFeedback('themeShift', { force: true, forceHaptic: true })}
            >
              <Play size={11} /> Preview
            </GlassButton>
          </div>
        </div>

        <div className="v3-settings-field-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Touch &amp; Navigation Haptics</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Crisp tactile ticks on buttons, switches, back &amp; deletes</div>
          </div>
          <PillSwitch
            checked={uiHapticsEnabled}
            onChange={(v) => {
              setUiHapticsEnabled(v);
              syncSoundPrefs({ ...prefs, sound: soundEnabled, uiSounds: uiSoundsEnabled, uiHaptics: v, uiSoundLevel });
              updatePrefs({ uiHaptics: v }, v ? 'Touch haptics enabled.' : 'Touch haptics off.');
            }}
            label="Touch and Navigation Haptics"
          />
        </div>

        <div className="v3-settings-field-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Vibrate on New Message</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Vibration pulse on incoming messages</div>
          </div>
          <PillSwitch checked={vibrateEnabled} onChange={(v) => { setVibrateEnabled(v); updatePrefs({ vibrate: v }); }} label="Vibrate on New Message" />
        </div>

        <div className="v3-settings-field-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>{platform.isIos ? 'iPhone Taptic & Acoustic Pulse' : 'Tactile Click & Acoustic Pulse'}</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Soft tap feedback and low-frequency thump for partner pings</div>
          </div>
          <PillSwitch
            checked={iosAcousticHaptics}
            onChange={(v) => {
              setIosAcousticHaptics(v);
              setAcousticHapticsEnabled(v);
              updatePrefs({ iosAcousticHaptics: v }, v ? 'Acoustic pulse enabled.' : 'Acoustic pulse disabled.');
              if (v) triggerHaptic([60, 40, 80], { gesture: true, acoustic: true });
            }}
            label="Tactile Acoustic Pulse"
          />
        </div>

        <div className="v3-settings-field-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>Incoming Call Ringtone</div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <div style={{ flex: 1 }}>
              <GlassSelect options={ringtoneOptions} value={ringtoneVal} onChange={(v) => { setRingtoneVal(v); updatePrefs({ ringtone: v }, 'Call ringtone updated.'); }} />
            </div>
            <GlassButton type="button" onClick={() => testSound('ringtone')} style={{ padding: '7px 10px' }} title="Test Ringtone">
              {playingKey === 'ringtone' ? <Square size={13} /> : <Play size={13} />}
            </GlassButton>
            {!isLeanApp() && <GlassButton type="button" onClick={() => { if (toneInputRef.current) { toneInputRef.current.dataset.target = 'ringtone'; toneInputRef.current.click(); } }} style={{ padding: '7px 10px', fontSize: '0.74rem' }}>
              <Upload size={13} /> Upload
            </GlassButton>}
            {prefs.customRingtoneUrl && (
              <GlassButton type="button" onClick={() => resetTone('ringtone')} style={{ padding: '7px 9px' }} title="Reset custom">
                <RotateCcw size={13} />
              </GlassButton>
            )}
          </div>
        </div>

        <div className="v3-settings-field-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>Message Alert Chime</div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <div style={{ flex: 1 }}>
              <GlassSelect options={toneOptions} value={toneVal} onChange={(v) => { setToneVal(v); updatePrefs({ tone: v }, 'Message chime updated.'); }} />
            </div>
            <GlassButton type="button" onClick={() => testSound('message')} style={{ padding: '7px 10px' }} title="Test Chime">
              {playingKey === 'message' ? <Square size={13} /> : <Play size={13} />}
            </GlassButton>
            {!isLeanApp() && <GlassButton type="button" onClick={() => { if (toneInputRef.current) { toneInputRef.current.dataset.target = 'message'; toneInputRef.current.click(); } }} style={{ padding: '7px 10px', fontSize: '0.74rem' }}>
              <Upload size={13} /> Upload
            </GlassButton>}
            {prefs.customToneUrl && (
              <GlassButton type="button" onClick={() => resetTone('message')} style={{ padding: '7px 9px' }} title="Reset custom">
                <RotateCcw size={13} />
              </GlassButton>
            )}
          </div>
        </div>
      </div>

      <div className="v3-settings-group-label">CALL DEFAULTS</div>
      <div className="v3-settings-group">
        <div className="v3-settings-field-row" style={{ gap: 12 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Default Call Camera</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Initial lens for video calls</div>
          </div>
          <div style={{ width: 'min(46%, 162px)', flexShrink: 0 }}>
            <GlassSelect
              options={CAMERA_OPTIONS}
              value={defaultCamera}
              onChange={(v) => {
                setDefaultCamera(v);
                updatePrefs({ defaultCamera: v }, `Default call camera: ${CAMERA_OPTIONS.find((o) => o.value === v)?.label}.`);
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
