import React, { useEffect, useRef, useState } from 'react';
import { Lock, Plus, Trash2 } from 'lucide-react';
import { api, apiFetch } from '../../lib/api';
import { isWindowsDesktop, registerBiometricKey } from '../../lib/biometrics';
import { hasAutoBlurSupport } from '../../lib/nativeBridge';
import { GlassButton, GlassSelect, PillSwitch, usePulse } from '../ui/GlassControls';
import { DESKTOP_CURTAIN_OPTIONS, DISCREET_SCHEDULE_OPTIONS, DISCREET_TOPIC_OPTIONS, IDLE_OPTIONS } from './settingsUtils';

export function SettingsPrivacyTab({ sv, setSaving, setNotice, updatePrefs, onLockVault, platform }) {
  const prefs = sv.me?.prefs || {};
  const schedRaw = prefs.discreetSchedule;
  const initSched = schedRaw === 'scheduled'
    ? (Number(prefs.discreetStartMin ?? 480) === 480 && Number(prefs.discreetEndMin ?? 1140) === 1140 ? 'office' : 'custom')
    : 'always';

  const [privacy, setPrivacy] = useState({
    discreetPush: sv.me?.privacy?.discreetPush !== false,
    readReceipts: sv.me?.privacy?.readReceipts !== false,
    showLastSeen: sv.me?.privacy?.showLastSeen !== false,
    biometricLock: !!sv.me?.privacy?.biometricLock
  });
  const [winKeyConfigured, setWinKeyConfigured] = useState(false);
  const [winKeyDraft, setWinKeyDraft] = useState('');
  const [desktopCurtainMode, setDesktopCurtainMode] = useState(prefs.desktopCurtainMode || '30s');
  const [idleLockSec, setIdleLockSec] = useState(String(prefs.idleLockSec || 0));
  const [discreetTopic, setDiscreetTopic] = useState(prefs.discreetTopic || 'all');
  const [discreetSchedule, setDiscreetSchedule] = useState(initSched);
  const [customStartTime, setCustomStartTime] = useState(prefs.discreetStartTime || '08:00');
  const [customEndTime, setCustomEndTime] = useState(prefs.discreetEndTime || '19:00');
  const [panicUrl, setPanicUrl] = useState(prefs.panicRedirectUrl || 'https://instagram.com');
  const [panicFlip, setPanicFlip] = useState(prefs.panicFlip !== false);
  const [panicAlertPeer, setPanicAlertPeer] = useState(!!prefs.panicAlertPeer);
  const [panicHardLogout, setPanicHardLogout] = useState(!!prefs.panicHardLogout);
  const [bioDevices, setBioDevices] = useState([]);
  const [bioBusy, setBioBusy] = useState(false);
  const [hasLoginPass, setHasLoginPass] = useState(false);
  const [hasDuressPass, setHasDuressPass] = useState(false);
  const [loginPassDraft, setLoginPassDraft] = useState("");
  const [duressPassDraft, setDuressPassDraft] = useState("");
  const [bioPulseSeq, fireBioPulse] = usePulse();
  const [removingBioIds, setRemovingBioIds] = useState(() => new Set());
  const removingBioRef = useRef(new Set());
  const bioDelTimersRef = useRef(new Set());
  const bioMountedRef = useRef(true);

  useEffect(() => {
    bioMountedRef.current = true;
    api.getPassphraseStatus().then((p) => { if (!bioMountedRef.current) return; setHasLoginPass(!!p?.hasLoginPassphrase); setHasDuressPass(!!p?.hasDuressPassphrase); }).catch(() => {});
    apiFetch('/api/biometric/status').then((d) => {
      if (!bioMountedRef.current) return;
      setWinKeyConfigured(!!(d?.desktopKeyConfigured || d?.windowsKeyConfigured));
      const devs = Array.isArray(d?.devices) ? d.devices : [];
      setBioDevices(devs);
      setPrivacy((p) => ({ ...p, biometricLock: Boolean(d?.enabled && devs.length > 0) }));
    }).catch(() => {});
    const timers = bioDelTimersRef.current;
    return () => {
      bioMountedRef.current = false;
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  async function togglePrivacy(key, val) {
    if (key === 'biometricLock') {
      setSaving(true);
      setNotice('');
      try {
        if (val) {
          await registerBiometricKey();
          setPrivacy((p) => ({ ...p, biometricLock: true }));
          const st = await apiFetch('/api/biometric/status').catch(() => null);
          if (st?.devices) setBioDevices(st.devices);
          await sv.refreshBootstrap({ silent: true });
          fireBioPulse();
          setNotice(isWindowsDesktop() ? 'Windows Hello lock enabled.' : 'App lock enabled.');
        } else {
          await apiFetch('/api/biometric', { method: 'DELETE' });
          setPrivacy((p) => ({ ...p, biometricLock: false }));
          setBioDevices([]);
          await sv.refreshBootstrap({ silent: true });
          fireBioPulse();
          setNotice('App lock disabled.');
        }
      } catch (err) {
        setNotice(err.message || 'App lock update failed');
      } finally {
        setSaving(false);
      }
      return;
    }
    setPrivacy((p) => ({ ...p, [key]: val }));
    try {
      await api.updatePrivacy({ [key]: val });
      await sv.refreshBootstrap({ silent: true });
    } catch (err) {
      setNotice(err.message || 'Privacy update failed');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>PRIVACY &amp; APP LOCK</div>
      <div className="v3-settings-group">
        <div className="v3-settings-field-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Read Receipts</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Let contacts see when you've read messages</div>
          </div>
          <PillSwitch checked={privacy.readReceipts} onChange={(v) => togglePrivacy('readReceipts', v)} label="Read Receipts" />
        </div>

        <div className="v3-settings-field-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Show Last Seen</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Show when you were last active</div>
          </div>
          <PillSwitch checked={privacy.showLastSeen} onChange={(v) => togglePrivacy('showLastSeen', v)} label="Show Last Seen" />
        </div>

        <div className="v3-settings-field-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Auto-blur sensitive media</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
              {hasAutoBlurSupport()
                ? 'Flagged photos & videos blur automatically for sender & receiver (on-device pre-check + server guard)'
                : 'Flagged photos & videos blur automatically for sender & receiver via server guard'}
            </div>
          </div>
          {hasAutoBlurSupport() ? (
            <PillSwitch
              checked={!!prefs.autoBlurSensitive}
              onChange={(v) => updatePrefs({ autoBlurSensitive: v }, v ? 'Pre-send on-device check enabled.' : 'Using server guard only.')}
              label="Auto-blur sensitive media"
            />
          ) : (
            <span className="v3-chip" style={{ fontSize: '0.68rem', padding: '2px 8px', color: 'var(--success)' }}>ACTIVE</span>
          )}
        </div>

        <div className="v3-settings-field-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>App Lock</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
              {platform.isDesktop ? 'Unlock with Passkey, Windows Hello, or Touch ID' : 'Unlock with Face ID or Fingerprint'}
            </div>
          </div>
          <PillSwitch checked={privacy.biometricLock} onChange={(v) => togglePrivacy('biometricLock', v)} label="App Lock" pulseSeq={bioPulseSeq} />
        </div>

        <div className="v3-settings-field-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Saved Devices & Passkeys ({bioDevices.length})</div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Add this browser without clearing your other devices</div>
            </div>
            <GlassButton
              type="button"
              disabled={bioBusy}
              style={{ padding: '6px 10px', fontSize: '0.75rem' }}
              onClick={async () => {
                setBioBusy(true);
                try {
                  await registerBiometricKey();
                  setPrivacy((p) => ({ ...p, biometricLock: true }));
                  const st = await apiFetch('/api/biometric/status').catch(() => null);
                  if (st?.devices) setBioDevices(st.devices);
                  await sv.refreshBootstrap({ silent: true });
                  setNotice('This device passkey added.');
                } catch (err) {
                  setNotice(err?.message || 'Could not register passkey on this device');
                } finally {
                  setBioBusy(false);
                }
              }}
            >
              <Plus size={13} /> Add This Device
            </GlassButton>
          </div>
          {bioDevices.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {bioDevices.map((d) => (
                <div key={d.id} className={`v3-row-collapse v3-row-collapse-gap${removingBioIds.has(d.id) ? ' is-collapsing' : ''}`}>
                  <div className="v3-row-collapse-inner">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 9px', borderRadius: 10, background: 'var(--bg-glass-subtle)', fontSize: '0.75rem' }}>
                      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {d.device || 'Device'} · {new Date(d.created_at).toLocaleDateString()}
                      </span>
                      <button
                        type="button"
                        className="v3-icon-btn"
                        style={{ width: 26, height: 26, flexShrink: 0 }}
                        title="Remove passkey"
                        onClick={async () => {
                          if (removingBioRef.current.has(d.id)) return;
                          removingBioRef.current.add(d.id);
                          setRemovingBioIds(new Set(removingBioRef.current));
                          const waitMs = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 0 : 240;
                          const wait = waitMs ? new Promise((resolve) => {
                            const t = setTimeout(() => { bioDelTimersRef.current.delete(t); resolve(); }, waitMs);
                            bioDelTimersRef.current.add(t);
                          }) : Promise.resolve();
                          try {
                            const [res] = await Promise.all([api.deleteBiometricDevice(d.id), wait]);
                            removingBioRef.current.delete(d.id);
                            if (!bioMountedRef.current) return;
                            setRemovingBioIds(new Set(removingBioRef.current));
                            setBioDevices((prev) => prev.filter((x) => x.id !== d.id));
                            if (res?.count === 0) setPrivacy((p) => ({ ...p, biometricLock: false }));
                            await sv.refreshBootstrap({ silent: true });
                            setNotice('Passkey removed.');
                          } catch (err) {
                            removingBioRef.current.delete(d.id);
                            if (bioMountedRef.current) {
                              setRemovingBioIds(new Set(removingBioRef.current));
                              setNotice(err?.message || 'Remove failed');
                            }
                          }
                        }}
                      >
                        <Trash2 size={12} color="var(--danger)" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {platform.isDesktop && (
          <div className="v3-settings-field-row" style={{ gap: 12 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Auto-Hide on Tab Switch</div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Wait time before hiding Alira when switching browser tabs</div>
            </div>
            <div style={{ width: 'min(46%, 175px)', flexShrink: 0 }}>
              <GlassSelect
                options={DESKTOP_CURTAIN_OPTIONS}
                value={desktopCurtainMode}
                onChange={(v) => {
                  setDesktopCurtainMode(v);
                  updatePrefs({ desktopCurtainMode: v }, `Auto-hide timing: ${DESKTOP_CURTAIN_OPTIONS.find((o) => o.value === v)?.label}.`);
                }}
              />
            </div>
          </div>
        )}

        <div className="v3-settings-field-row" style={{ gap: 12 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Idle Auto-Lock</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Lock Alira automatically after inactivity</div>
          </div>
          <div style={{ width: 'min(46%, 145px)', flexShrink: 0 }}>
            <GlassSelect
              options={IDLE_OPTIONS}
              value={idleLockSec}
              onChange={(v) => {
                setIdleLockSec(v);
                updatePrefs({ idleLockSec: Number(v) }, `Idle lock: ${IDLE_OPTIONS.find((o) => o.value === v)?.label}.`);
              }}
            />
          </div>
        </div>

        {onLockVault && (
          <div className="v3-settings-field-row">
            <div>
              <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Lock App Now</div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Lock Alira immediately</div>
            </div>
            <GlassButton type="button" onClick={onLockVault} style={{ padding: '6px 12px', fontSize: '0.76rem' }}>
              <Lock size={13} /> Lock Now
            </GlassButton>
          </div>
        )}

        {platform.isDesktop && (
          <div className="v3-settings-field-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Backup Desktop Password</div>
                <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                  {winKeyConfigured ? 'Configured ✓ (Unlock fallback for Windows, macOS & Linux)' : 'Fallback unlock password for desktop browsers without biometrics'}
                </div>
              </div>
              {winKeyConfigured && (
                <GlassButton
                  type="button"
                  variant="danger"
                  style={{ padding: '5px 9px', fontSize: '0.74rem' }}
                  onClick={async () => {
                    try {
                      await api.clearDesktopKey();
                      setWinKeyConfigured(false);
                      setNotice('Backup desktop password removed.');
                    } catch (err) {
                      setNotice(err?.message || 'Remove failed');
                    }
                  }}
                >
                  Clear
                </GlassButton>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="password"
                className="v3-input"
                style={{ fontSize: '0.82rem' }}
                value={winKeyDraft}
                placeholder={winKeyConfigured ? 'Enter new password (6+ chars)' : 'Set backup password (min 6 chars)'}
                onChange={(e) => setWinKeyDraft(e.target.value)}
              />
              <GlassButton
                type="button"
                onClick={async () => {
                  const k = winKeyDraft.trim();
                  if (k.length < 6) { setNotice('Password must be at least 6 characters.'); return; }
                  try {
                    await api.saveDesktopKey(k);
                    setWinKeyConfigured(true);
                    setWinKeyDraft('');
                    setNotice('Backup desktop password saved.');
                  } catch (err) {
                    setNotice(err?.message || 'Save failed');
                  }
                }}
              >
                Save
              </GlassButton>
            </div>
          </div>
        )}
      </div>

      <div className="v3-settings-group-label">DISCREET NOTIFICATIONS</div>
      <div className="v3-settings-group">
        <div className="v3-settings-field-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Disguise Alerts as News</div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Show real news headlines instead of message previews on your lock screen.</div>
            </div>
            <PillSwitch checked={privacy.discreetPush} onChange={(v) => togglePrivacy('discreetPush', v)} label="Disguise Alerts as News" />
          </div>

          {privacy.discreetPush && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border-glass)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.82rem' }}>News Topic</div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Curated news sources</div>
                </div>
                <div style={{ width: 'min(46%, 165px)', flexShrink: 0 }}>
                  <GlassSelect
                    options={DISCREET_TOPIC_OPTIONS}
                    value={discreetTopic}
                    onChange={(v) => {
                      setDiscreetTopic(v);
                      updatePrefs({ discreetTopic: v }, `News topic: ${DISCREET_TOPIC_OPTIONS.find((o) => o.value === v)?.label}.`);
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.82rem' }}>Schedule Window</div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local'}</div>
                </div>
                <div style={{ width: 'min(46%, 165px)', flexShrink: 0 }}>
                  <GlassSelect
                    options={DISCREET_SCHEDULE_OPTIONS}
                    value={discreetSchedule}
                    onChange={(v) => {
                      setDiscreetSchedule(v);
                      const userTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
                      if (v === 'office') updatePrefs({ discreetSchedule: 'scheduled', discreetStartMin: 480, discreetEndMin: 1140, userTimeZone: userTz }, 'Office hours active (08:00-19:00).');
                      else if (v === 'always') updatePrefs({ discreetSchedule: 'always', userTimeZone: userTz }, 'Always active (24/7).');
                    }}
                  />
                </div>
              </div>

              {discreetSchedule === 'custom' && (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', paddingTop: 6, borderTop: '1px solid var(--border-glass)' }}>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>Active Hours:</div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input type="time" className="v3-input" style={{ width: 92, fontSize: '0.76rem', padding: '4px 6px' }} value={customStartTime} onChange={(e) => setCustomStartTime(e.target.value)} />
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>to</span>
                    <input type="time" className="v3-input" style={{ width: 92, fontSize: '0.76rem', padding: '4px 6px' }} value={customEndTime} onChange={(e) => setCustomEndTime(e.target.value)} />
                    <GlassButton
                      type="button"
                      onClick={() => {
                        const [sh, sm] = customStartTime.split(':').map(Number);
                        const [eh, em] = customEndTime.split(':').map(Number);
                        const userTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
                        updatePrefs({
                          discreetSchedule: 'scheduled',
                          discreetStartTime: customStartTime,
                          discreetEndTime: customEndTime,
                          discreetStartMin: (sh || 0) * 60 + (sm || 0),
                          discreetEndMin: (eh || 0) * 60 + (em || 0),
                          userTimeZone: userTz
                        }, `Custom window saved (${customStartTime} - ${customEndTime}).`);
                      }}
                      style={{ padding: '4px 8px', fontSize: '0.72rem' }}
                    >
                      Save
                    </GlassButton>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="v3-settings-group-label">QUICK HIDE &amp; FLIP-TO-HIDE</div>
      <div className="v3-settings-group">
        {!platform.isDesktop && (
          <div className="v3-settings-field-row">
            <div>
              <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Flip Phone Face-Down to Hide</div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Quickly hide Alira by flipping your phone face-down</div>
            </div>
            <PillSwitch checked={panicFlip} onChange={(v) => { setPanicFlip(v); updatePrefs({ panicFlip: v }); }} label="Flip Phone Face-Down to Hide" />
          </div>
        )}

        <div className="v3-settings-field-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Warn Active Chats by Default</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Notify peers in-chat to pause texting when you quick-hide (can be set per chat)</div>
          </div>
          <PillSwitch checked={panicAlertPeer} onChange={(v) => { setPanicAlertPeer(v); updatePrefs({ panicAlertPeer: v }, v ? 'Peer alert armed on quick-hide.' : 'Peer alert disarmed.'); }} label="Warn Active Chats by Default" />
        </div>

        <div className="v3-settings-field-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Sign Out on Quick Hide</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Also sign out of your account when triggered</div>
          </div>
          <PillSwitch checked={panicHardLogout} onChange={(v) => { setPanicHardLogout(v); updatePrefs({ panicHardLogout: v }); }} label="Sign Out on Quick Hide" />
        </div>

        <div className="v3-settings-field-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
          <div className="v3-micro-label" style={{ marginBottom: 0 }}>Decoy Website</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="v3-input" style={{ fontSize: '0.82rem' }} value={panicUrl} placeholder="https://instagram.com" onChange={(e) => setPanicUrl(e.target.value)} />
            <GlassButton type="button" onClick={() => updatePrefs({ panicRedirectUrl: panicUrl.trim() || 'https://instagram.com' }, 'Decoy website saved.')}>
              Save
            </GlassButton>
          </div>
        </div>
      </div>
      <div className="v3-settings-group-label">EXTRA SIGN-IN PROTECTION</div>
      <div className="v3-settings-group">
        <div className="v3-settings-field-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: "0.86rem" }}>Sign-In Passphrase {hasLoginPass && <span style={{ color: "var(--success)", fontSize: "0.74rem" }}>(On)</span>}</div>
            <div style={{ fontSize: "0.72rem", color: "var(--text-secondary)" }}>Asked only after Kavach sign-in — separate from your phone PIN and fingerprints.</div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <input type="password" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" className="v3-input" style={{ flex: 1 }} placeholder={hasLoginPass ? "Enter new passphrase..." : "Create passphrase (6+ chars)..."} value={loginPassDraft} onChange={(e) => setLoginPassDraft(e.target.value)} />
            <GlassButton type="button" variant="primary" onClick={async () => {
              try {
                await api.savePassphrase("login", loginPassDraft);
                setHasLoginPass(true);
                setLoginPassDraft("");
                setNotice("Sign-in passphrase saved.");
              } catch (err) { setNotice(err?.message || "Could not save passphrase."); }
            }}>Save</GlassButton>
            {hasLoginPass && <GlassButton type="button" variant="danger" onClick={async () => {
              try {
                await api.clearPassphrase("login");
                setHasLoginPass(false);
                setHasDuressPass(false);
                setNotice("Sign-in passphrase removed.");
              } catch (err) { setNotice(err?.message || "Remove failed."); }
            }}>Off</GlassButton>}
          </div>
        </div>

        {hasLoginPass && (
          <div className="v3-settings-field-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: "0.86rem" }}>Decoy Passphrase {hasDuressPass && <span style={{ color: "var(--success)", fontSize: "0.74rem" }}>(On)</span>}</div>
              <div style={{ fontSize: "0.72rem", color: "var(--text-secondary)" }}>Optional second passphrase that opens an empty, harmless screen with none of your chats.</div>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <input type="password" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" className="v3-input" style={{ flex: 1 }} placeholder={hasDuressPass ? "Enter new decoy passphrase..." : "Create decoy passphrase..."} value={duressPassDraft} onChange={(e) => setDuressPassDraft(e.target.value)} />
              <GlassButton type="button" onClick={async () => {
                try {
                  await api.savePassphrase("duress", duressPassDraft);
                  setHasDuressPass(true);
                  setDuressPassDraft("");
                  setNotice("Decoy passphrase saved.");
                } catch (err) { setNotice(err?.message || "Could not save decoy passphrase."); }
              }}>Save</GlassButton>
              {hasDuressPass && <GlassButton type="button" variant="danger" onClick={async () => {
                try {
                  await api.clearPassphrase("duress");
                  setHasDuressPass(false);
                  setNotice("Decoy passphrase removed.");
                } catch (err) { setNotice(err?.message || "Remove failed."); }
              }}>Off</GlassButton>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
