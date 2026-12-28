import React, { useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bell, Bug, ChevronRight, KeyRound, Laptop, Palette, Shield, Sparkles, Trash2, Upload } from 'lucide-react';
import { triggerFeedback } from '../lib/soundFx';
import { AnimatePresence, motion } from 'framer-motion';
import { api, apiFetch } from '../lib/api';
import { verifyBiometricKey } from '../lib/biometrics';
import { isLeanApp } from '../lib/nativeBridge';
import { normalizeCodeEmojis } from '../lib/n1cPrefs';
import { BUILD_NUMBER, BUILD_VERSION, SIGN_OFF_MOTTOS } from '../lib/buildInfo';
import { SKINS } from '../lib/skins';
import { popHistoryIfState, useBackLayer } from '../lib/backStack';
import { useSkinMotion } from '../styles/motion';
import { Avatar, FloatingPortal, GlassButton, GlassSheet } from './ui/GlassControls';
import { AvatarStudioModal } from './AvatarStudioModal';
import { MemberProfileCard, captureOriginRect } from './MemberProfileCard';
import { CodeEmojiModal } from './CodeEmojiModal';
import { HapticPingsModal } from './HapticPingsModal';
import { ChatImporterModal } from './ChatImporterModal';
import { SETTINGS_TITLES, getPlatformContext } from './settings/settingsUtils';
import { SettingsProfileTab } from './settings/SettingsProfileTab';
import { SettingsAppearanceTab } from './settings/SettingsAppearanceTab';
import { SettingsPersonalizationTab } from './settings/SettingsPersonalizationTab';
import { SettingsNotificationsTab } from './settings/SettingsNotificationsTab';
import { SettingsPrivacyTab } from './settings/SettingsPrivacyTab';
import { SettingsSessionsTab } from './settings/SettingsSessionsTab';
import { SettingsAdminTab } from './settings/SettingsAdminTab';

export function SettingsHub({ open, onClose, sv, theme, onSetTheme, skin = 'spatial', onSetSkin, inline = false, devToken = '', onSetDevToken, view: controlledView, onViewChange, onLockVault }) {
  const { tab: tabMotion } = useSkinMotion();
  const platform = useMemo(() => getPlatformContext(), []);
  const clearClipIfUnused = ('clipPath' in (tabMotion.animate || {})) ? undefined : 'none';
  const clearFilterIfUnused = ('filter' in (tabMotion.animate || {})) ? undefined : 'none';

  const [tab, setTab] = useState('profile');
  const [internalView, setInternalView] = useState('root');
  const view = controlledView ?? internalView;
  const setView = (next) => {
    if (onViewChange) onViewChange(next);
    else setInternalView(next);
  };

  const [saving, setSaving] = useState(false);
  const [notice, setNoticeState] = useState('');
  const noticeTimerRef = useRef(null);
  const setNotice = (msg) => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setNoticeState(msg || '');
    if (msg) {
      const isErr = /(fail|error|denied|invalid|mismatch|could not|missing|unable|expired)/i.test(String(msg));
      triggerFeedback(isErr ? 'error' : 'saved');
      noticeTimerRef.current = setTimeout(() => setNoticeState(''), 2600);
    }
  };

  const sessionMotto = useMemo(
    () => SIGN_OFF_MOTTOS[Math.floor(Math.random() * SIGN_OFF_MOTTOS.length)],
    [sv.authState, sv.me?.id]
  );

  const avatarInputRef = useRef(null);
  const bannerInputRef = useRef(null);
  const craftTapRef = useRef({ count: 0, lastTs: 0 });
  const [studioState, setStudioState] = useState({ open: false, file: null, targetUser: null });
  const [fullViewUrl, setFullViewUrl] = useState(null);
  const [selfCard, setSelfCard] = useState(null);
  const [hapticModalOpen, setHapticModalOpen] = useState(false);
  const [codeModalOpen, setCodeModalOpen] = useState(false);

  const [devGateOpen, setDevGateOpen] = useState(false);
  const [devGateStatus, setDevGateStatus] = useState({ keyConfigured: true, biometricRegistered: false });
  const [devKeyInput, setDevKeyInput] = useState('');
  const [devKeyConfirm, setDevKeyConfirm] = useState('');
  const [devGateErr, setDevGateErr] = useState('');
  const [devGateBusy, setDevGateBusy] = useState(false);

  const [purgeTarget, setPurgeTarget] = useState(null);
  const [purgeConfirm, setPurgeConfirm] = useState('');
  const [purgeKey, setPurgeKey] = useState('');
  const [purgeErr, setPurgeErr] = useState('');
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [adminRefreshToken, setAdminRefreshToken] = useState(0);

  useBackLayer(devGateOpen, () => setDevGateOpen(false), 'sh-dev-gate');
  useBackLayer(codeModalOpen, () => setCodeModalOpen(false), 'sh-code');
  useBackLayer(hapticModalOpen, () => setHapticModalOpen(false), 'sh-haptic');
  useBackLayer(!!purgeTarget, () => { if (!purgeBusy) setPurgeTarget(null); }, 'sh-purge');
  useBackLayer(studioState.open, () => setStudioState({ open: false, file: null, targetUser: null }), 'sh-studio');
  useBackLayer(!!fullViewUrl, () => setFullViewUrl(null), 'sh-fullview');
  useBackLayer(!!selfCard, () => setSelfCard(null), 'sh-selfcard');

  const openSection = (nextTab) => {
    triggerFeedback('enter');
    setTab(nextTab);
    setNotice('');
    setView('detail');
  };

  async function updatePrefs(patch, msg = '') {
    try {
      await api.updateProfile({ prefs: patch });
      await sv.refreshBootstrap({ silent: true });
      if (msg) setNotice(msg);
    } catch (err) {
      setNotice(err.message || 'Preference update failed');
    }
  }

  function openAvatarPicker(targetUser = null) {
    if (!avatarInputRef.current) return;
    avatarInputRef.current.dataset.targetId = targetUser ? targetUser.id : '';
    avatarInputRef.current.click();
  }

  function onAvatarPick(e) {
    const file = e.target.files?.[0];
    const targetId = e.target.dataset.targetId || '';
    e.target.value = '';
    if (!file) return;
    const targetUser = targetId ? (sv.users || []).find((u) => u.id === targetId) || null : null;
    if (isLeanApp()) { handleAvatarStudioConfirm(file, targetUser); return; }
    setStudioState({ open: true, file, targetUser });
  }

  async function handleAvatarStudioConfirm(croppedFile, explicitTargetUser = undefined) {
    const targetUser = explicitTargetUser !== undefined ? explicitTargetUser : studioState.targetUser;
    const fd = new FormData();
    fd.append('file', croppedFile);
    if (targetUser) fd.append('viewer_id', targetUser.id);
    setSaving(true);
    setNotice('');
    try {
      const endpoint = targetUser ? '/api/profile/avatar/override' : '/api/profile/avatar';
      await apiFetch(endpoint, { method: 'POST', body: fd, isForm: true });
      await sv.refreshBootstrap({ silent: true });
      setNotice(targetUser ? `Alt avatar updated for ${targetUser.display_name}.` : 'Default avatar updated (1080x1080).');
      setStudioState({ open: false, file: null, targetUser: null });
    } catch (err) {
      setNotice(err.message || 'Avatar upload failed');
    } finally {
      setSaving(false);
    }
  }

  function openBannerPicker() {
    if (!bannerInputRef.current) return;
    bannerInputRef.current.click();
  }

  async function onBannerPick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSaving(true);
    setNotice('');
    try {
      await api.uploadProfileBanner(file);
      await sv.refreshBootstrap({ silent: true });
      setNotice('Profile banner updated.');
    } catch (err) {
      setNotice(err?.message || 'Banner upload failed');
    } finally {
      setSaving(false);
    }
  }

  async function removeBanner() {
    setSaving(true);
    setNotice('');
    try {
      await api.deleteProfileBanner();
      await sv.refreshBootstrap({ silent: true });
      setNotice('Profile banner removed.');
    } catch (err) {
      setNotice(err?.message || 'Banner remove failed');
    } finally {
      setSaving(false);
    }
  }

  async function removeDefaultAvatar() {
    setSaving(true);
    setNotice('');
    try {
      await apiFetch('/api/profile/avatar', { method: 'DELETE' });
      await sv.refreshBootstrap({ silent: true });
      setNotice('Default avatar removed.');
    } catch (err) {
      setNotice(err.message || 'Remove failed');
    } finally {
      setSaving(false);
    }
  }

  async function removeAltAvatar(targetUser) {
    setSaving(true);
    setNotice('');
    try {
      await apiFetch(`/api/profile/avatar/override/${encodeURIComponent(targetUser.id)}`, { method: 'DELETE' });
      await sv.refreshBootstrap({ silent: true });
      setNotice(`Alt avatar cleared for ${targetUser.display_name}.`);
    } catch (err) {
      setNotice(err.message || 'Clear failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleCraftTap() {
    if (!sv.me?.is_admin) return;
    const now = Date.now();
    if (now - craftTapRef.current.lastTs > 3500) craftTapRef.current.count = 0;
    craftTapRef.current.count += 1;
    craftTapRef.current.lastTs = now;
    if (craftTapRef.current.count >= 7) {
      craftTapRef.current.count = 0;
      if (devToken) { openSection('admin'); return; }
      setDevGateErr('');
      setDevKeyInput('');
      setDevKeyConfirm('');
      try { setDevGateStatus(await api.getDevStatus()); } catch {}
      setDevGateOpen(true);
    }
  }

  async function submitDevUnlock(e) {
    e.preventDefault();
    setDevGateErr('');
    const key = devKeyInput.trim();
    if (!/^[a-zA-Z0-9_-]{6,64}$/.test(key) || !/[a-zA-Z]/.test(key) || !/[0-9]/.test(key)) {
      setDevGateErr('Enter an AlphaNumeric key (6+ chars, letters + numbers).');
      return;
    }
    if (!devGateStatus.keyConfigured && key !== devKeyConfirm.trim()) {
      setDevGateErr('Keys do not match.');
      return;
    }
    setDevGateBusy(true);
    try {
      await verifyBiometricKey();
      const res = await api.unlockDevMode(key);
      if (res?.devToken) {
        onSetDevToken?.(res.devToken);
        setDevGateOpen(false);
        setDevKeyInput('');
        setDevKeyConfirm('');
        openSection('admin');
      }
    } catch (err) {
      setDevGateErr(err?.message || 'Fingerprint or AlphaNumeric key verification failed.');
    } finally {
      setDevGateBusy(false);
    }
  }

  const settingsContent = (
    <div className="v3-settings-page">
      <input ref={avatarInputRef} type="file" accept="image/*" hidden onChange={onAvatarPick} />
      <input ref={bannerInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={onBannerPick} />
      <AnimatePresence initial={false}>
        {view === 'root' ? (
          <motion.div key="root" className="v3-settings-view-stage" {...tabMotion} style={{ clipPath: clearClipIfUnused, filter: clearFilterIfUnused }}>
            <div className="v3-settings-topbar">
              <h2 style={{ margin: 0, fontSize: '1.18rem', fontWeight: 750 }}>Settings</h2>
              {!inline && (
                <button type="button" className="v3-icon-btn" onClick={onClose} aria-label="Close Settings">✕</button>
              )}
            </div>
            <div className="v3-settings-scroll">
              <button type="button" className="v3-settings-hero" onClick={() => openSection('profile')}>
                <span onClick={(e) => { if (!sv.me) return; e.stopPropagation(); setSelfCard({ member: { ...sv.me, bio: sv.me.bio || 'Available' }, origin: captureOriginRect(e.currentTarget) }); }} style={{ display: 'inline-flex', borderRadius: 18 }}>
                  <Avatar src={sv.me?.avatar_url} name={sv.me?.display_name} size={54} radius={18} style={{ fontSize: '1.05rem' }} />
                </span>
                <div style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                  <div style={{ fontWeight: 720, fontSize: '0.98rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {sv.me?.display_name || 'Alira User'}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    @{sv.me?.username} · {sv.me?.bio || 'Available'}
                  </div>
                </div>
                <ChevronRight size={17} color="var(--text-muted)" />
              </button>

              <div className="v3-settings-group-label">ACCOUNT &amp; DATA</div>
              <div className="v3-settings-group">
                <button type="button" className="v3-settings-row" onClick={() => openSection('sessions')}>
                  <span className="v3-settings-icon" style={{ background: 'rgba(99, 102, 241, 0.16)', color: '#818cf8' }}><Laptop size={16} /></span>
                  <span className="v3-settings-row-main">
                    <span className="v3-settings-row-title">Active Sessions</span>
                    <span className="v3-settings-row-sub">Signed-in devices &amp; sign out</span>
                  </span>
                  <ChevronRight size={16} color="var(--text-muted)" />
                </button>
                {!isLeanApp() && (
                <button type="button" className="v3-settings-row" onClick={() => openSection('import')}>
                  <span className="v3-settings-icon" style={{ background: 'rgba(56, 189, 248, 0.16)', color: '#38bdf8' }}><Upload size={16} /></span>
                  <span className="v3-settings-row-main">
                    <span className="v3-settings-row-title">Import Chat History</span>
                    <span className="v3-settings-row-sub">WhatsApp, Discord, Telegram &amp; Google Chat</span>
                  </span>
                  <ChevronRight size={16} color="var(--text-muted)" />
                </button>
                )}
              </div>

              <div className="v3-settings-group-label">APPEARANCE</div>
              <div className="v3-settings-group">
                <button type="button" className="v3-settings-row" onClick={() => openSection('appearance')}>
                  <span className="v3-settings-icon" style={{ background: 'rgba(139, 92, 246, 0.16)', color: '#a78bfa' }}><Palette size={16} /></span>
                  <span className="v3-settings-row-main">
                    <span className="v3-settings-row-title">Themes, Colors &amp; Motion</span>
                    <span className="v3-settings-row-sub">
                      {SKINS.find((s) => s.id === skin)?.name || 'Spatial UI'} · {theme === 'dark' ? 'Dark' : 'Light'}{sv.me?.theme?.autopilot ? ' · Autopilot' : ''}
                    </span>
                  </span>
                  <ChevronRight size={16} color="var(--text-muted)" />
                </button>
                <button type="button" className="v3-settings-row" onClick={() => openSection('codeemojis')}>
                  <span className="v3-settings-icon" style={{ background: 'rgba(56, 189, 248, 0.16)', color: '#38bdf8' }}><Sparkles size={16} /></span>
                  <span className="v3-settings-row-main">
                    <span className="v3-settings-row-title">Chat Personalization</span>
                    <span className="v3-settings-row-sub">Mood emojis, vibration pings &amp; emoji tray</span>
                  </span>
                  <ChevronRight size={16} color="var(--text-muted)" />
                </button>
              </div>

              <div className="v3-settings-group-label">PRIVACY &amp; SAFETY</div>
              <div className="v3-settings-group">
                <button type="button" className="v3-settings-row" onClick={() => openSection('privacy')}>
                  <span className="v3-settings-icon" style={{ background: 'rgba(16, 185, 129, 0.16)', color: 'var(--success)' }}><Shield size={16} /></span>
                  <span className="v3-settings-row-main">
                    <span className="v3-settings-row-title">Privacy &amp; Quick Hide</span>
                    <span className="v3-settings-row-sub">App lock, discreet alerts &amp; quick hide</span>
                  </span>
                  <ChevronRight size={16} color="var(--text-muted)" />
                </button>
              </div>

              <div className="v3-settings-group-label">NOTIFICATIONS &amp; CALLS</div>
              <div className="v3-settings-group">
                <button type="button" className="v3-settings-row" onClick={() => openSection('notifications')}>
                  <span className="v3-settings-icon" style={{ background: 'var(--accent-soft)', color: 'var(--accent-solid)' }}><Bell size={16} /></span>
                  <span className="v3-settings-row-main">
                    <span className="v3-settings-row-title">Notifications, Sounds &amp; Calls</span>
                    <span className="v3-settings-row-sub">Permissions, storage, vibration &amp; call camera</span>
                  </span>
                  <ChevronRight size={16} color="var(--text-muted)" />
                </button>
              </div>

              {sv.me?.is_admin && devToken && (
                <>
                  <div className="v3-settings-group-label">ADMIN &amp; SYSTEM VAULT</div>
                  <div className="v3-settings-group">
                    <button type="button" className="v3-settings-row" onClick={() => openSection('admin')}>
                      <span className="v3-settings-icon" style={{ background: 'rgba(239, 68, 68, 0.16)', color: 'var(--danger)' }}><KeyRound size={16} /></span>
                      <span className="v3-settings-row-main">
                        <span className="v3-settings-row-title">Admin &amp; System Vault</span>
                        <span className="v3-settings-row-sub">Instance health, rooms &amp; purge, media pool &amp; keys</span>
                      </span>
                      <ChevronRight size={16} color="var(--text-muted)" />
                    </button>
                  </div>
                </>
              )}

              <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 14, paddingBottom: 8 }}>
                <button type="button" className="v3-craft-pill" onClick={handleCraftTap}>
                  <span style={{ display: 'block', fontWeight: 700, color: 'var(--text-secondary)' }}>
                    Alira {BUILD_VERSION} · Build #{String(BUILD_NUMBER).padStart(3, '0')}
                  </span>
                  <span style={{ display: 'block', fontSize: '0.67rem', opacity: 0.86, marginTop: 2 }}>{sessionMotto}</span>
                </button>
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div key="detail" className="v3-settings-view-stage" {...tabMotion} style={{ clipPath: clearClipIfUnused, filter: clearFilterIfUnused }}>
            <div className="v3-settings-topbar">
              <button
                type="button"
                className="v3-settings-back-btn"
                onClick={() => {
                  triggerFeedback('back');
                  setView('root');
                  setNotice('');
                  popHistoryIfState((s) => s?.v3SettingsView === 'detail');
                }}
              >
                <ArrowLeft size={16} />
                <span>Settings</span>
              </button>
              <div style={{ fontWeight: 720, fontSize: '0.94rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {SETTINGS_TITLES[tab] || 'Settings'}
              </div>
            </div>

            <div className="v3-settings-scroll">
              {tab === 'profile' && (
                <SettingsProfileTab
                  sv={sv}
                  saving={saving}
                  setSaving={setSaving}
                  setNotice={setNotice}
                  onOpenAvatarPicker={openAvatarPicker}
                  onOpenBannerPicker={openBannerPicker}
                  onRemoveBanner={removeBanner}
                  onRemoveDefaultAvatar={removeDefaultAvatar}
                  onRemoveAltAvatar={removeAltAvatar}
                  onOpenSelfCard={setSelfCard}
                  onFullViewUrl={setFullViewUrl}
                />
              )}
              {tab === 'appearance' && (
                <SettingsAppearanceTab
                  sv={sv}
                  theme={theme}
                  skin={skin}
                  onSetTheme={onSetTheme}
                  onSetSkin={onSetSkin}
                  setNotice={setNotice}
                  platform={platform}
                />
              )}
              {tab === 'codeemojis' && (
                <SettingsPersonalizationTab
                  sv={sv}
                  updatePrefs={updatePrefs}
                  onOpenCodeModal={() => setCodeModalOpen(true)}
                  onOpenHapticModal={() => setHapticModalOpen(true)}
                />
              )}
              {tab === 'notifications' && (
                <SettingsNotificationsTab
                  sv={sv}
                  saving={saving}
                  setSaving={setSaving}
                  setNotice={setNotice}
                  updatePrefs={updatePrefs}
                  platform={platform}
                />
              )}
              {tab === 'privacy' && (
                <SettingsPrivacyTab
                  sv={sv}
                  setSaving={setSaving}
                  setNotice={setNotice}
                  updatePrefs={updatePrefs}
                  onLockVault={onLockVault}
                  platform={platform}
                />
              )}
              {tab === 'sessions' && <SettingsSessionsTab />}
              {tab === 'import' && !isLeanApp() && (
                <ChatImporterModal
                  inline
                  open
                  onClose={() => {
                    setView('root');
                    popHistoryIfState((s) => s?.v3SettingsView === 'detail');
                  }}
                  sv={sv}
                  onImported={(res) => setNotice(`Imported ${res.importedCount} messages (${res.skippedDuplicates} duplicates skipped)`)}
                />
              )}
              {tab === 'admin' && sv.me?.is_admin && devToken && (
                <SettingsAdminTab
                  sv={sv}
                  devToken={devToken}
                  onSetDevToken={onSetDevToken}
                  setNotice={setNotice}
                  onBackRoot={() => setView('root')}
                  onFullViewUrl={setFullViewUrl}
                  onPurgeTarget={(t) => { setPurgeTarget(t); setPurgeConfirm(''); setPurgeKey(''); setPurgeErr(''); }}
                  refreshToken={adminRefreshToken}
                />
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );

  return (
    <>
      {inline ? settingsContent : (
        <GlassSheet open={open} onClose={onClose} title="Settings Hub">
          {settingsContent}
        </GlassSheet>
      )}

      <GlassSheet open={devGateOpen} onClose={() => setDevGateOpen(false)} title="Developer Mode Gate" zIndex={520}>
        <form onSubmit={submitDevUnlock} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            {devGateStatus.keyConfigured
              ? 'Verify your hardware fingerprint and AlphaNumeric Developer Key to enter System Vault.'
              : 'First-Run Setup: Verify your hardware fingerprint and create your AlphaNumeric Developer Key.'}
          </div>
          {!devGateStatus.biometricRegistered && (
            <div style={{ fontSize: '0.78rem', color: 'var(--danger)', padding: '8px 10px', borderRadius: 10, background: 'rgba(239,68,68,0.12)' }}>
              Register App Lock in Privacy &amp; Quick Hide before unlocking Developer Mode.
            </div>
          )}
          <div>
            <div className="v3-micro-label">AlphaNumeric Developer Key</div>
            <input type="password" className="v3-input" placeholder="Letters + Numbers (min 6 chars)" value={devKeyInput} onChange={(e) => setDevKeyInput(e.target.value)} autoFocus />
          </div>
          {!devGateStatus.keyConfigured && (
            <div>
              <div className="v3-micro-label">Confirm AlphaNumeric Developer Key</div>
              <input type="password" className="v3-input" placeholder="Re-enter key" value={devKeyConfirm} onChange={(e) => setDevKeyConfirm(e.target.value)} />
            </div>
          )}
          {devGateErr && <div style={{ fontSize: '0.78rem', color: 'var(--danger)' }}>{devGateErr}</div>}
          <GlassButton type="submit" variant="primary" disabled={devGateBusy || !devGateStatus.biometricRegistered}>
            <KeyRound size={15} /> {devGateBusy ? 'Verifying Fingerprint...' : 'Verify Fingerprint & Unlock'}
          </GlassButton>
        </form>
      </GlassSheet>

      {codeModalOpen && <CodeEmojiModal open={codeModalOpen} onClose={() => setCodeModalOpen(false)} initialItems={normalizeCodeEmojis(sv.me?.prefs?.codeEmojis)} onSave={(list) => updatePrefs({ codeEmojis: list }, 'Mood emojis updated.')} />}
      {hapticModalOpen && <HapticPingsModal open={hapticModalOpen} onClose={() => setHapticModalOpen(false)} initialItems={sv.me?.prefs?.hapticPings} onSave={(list) => updatePrefs({ hapticPings: list }, 'Custom vibration pings saved.')} />}

      {notice && (
        <FloatingPortal>
          <div
            role="status"
            style={{
              position: 'fixed',
              bottom: 'calc(88px + var(--safe-bottom))',
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 'var(--z-toast, 11000)',
              maxWidth: 'min(90vw, 360px)',
              padding: '9px 16px',
              borderRadius: 'var(--radius-pill, 999px)',
              background: 'var(--bg-glass-strong)',
              backdropFilter: 'var(--blur-glass)',
              WebkitBackdropFilter: 'var(--blur-glass)',
              border: 'var(--border-width, 1px) solid var(--accent-solid)',
              boxShadow: 'var(--shadow-glass)',
              color: 'var(--text-primary)',
              fontSize: '0.82rem',
              fontWeight: 620,
              textAlign: 'center',
              pointerEvents: 'none'
            }}
          >
            {notice}
          </div>
        </FloatingPortal>
      )}

      <GlassSheet open={!!purgeTarget} onClose={() => !purgeBusy && setPurgeTarget(null)} title="Confirm Admin Purge" zIndex={560}>
        {purgeTarget && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPurgeErr('');
              if (purgeConfirm.trim() !== 'DELETE') return setPurgeErr('Type DELETE in all caps to confirm.');
              if (!purgeKey.trim()) return setPurgeErr('Enter your AlphaNumeric Developer Key.');
              setPurgeBusy(true);
              try {
                if (purgeTarget.kind === 'space') await api.purgeAdminSpace(devToken, purgeTarget.id, purgeConfirm.trim(), purgeKey.trim());
                else await api.purgeAdminRoom(devToken, purgeTarget.id, purgeConfirm.trim(), purgeKey.trim());
                if (sv.activeRoomId === purgeTarget.id) sv.selectRoom(null);
                setPurgeTarget(null);
                setAdminRefreshToken((n) => n + 1);
                await sv.refreshBootstrap({ silent: true });
                setNotice('Purged cleanly.');
              } catch (err) {
                setPurgeErr(err?.message || 'Purge failed');
              } finally { setPurgeBusy(false); }
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <div style={{ fontSize: '0.82rem', color: 'var(--danger)', lineHeight: 1.4 }}>
              Permanently delete <strong>{purgeTarget.name}</strong>, all its messages, and orphaned media? This cannot be undone.
            </div>
            <div>
              <div className="v3-micro-label">Type DELETE to confirm</div>
              <input className="v3-input" placeholder="DELETE" value={purgeConfirm} onChange={(e) => setPurgeConfirm(e.target.value)} autoFocus />
            </div>
            <div>
              <div className="v3-micro-label">AlphaNumeric Developer Key</div>
              <input type="password" className="v3-input" placeholder="Developer key..." value={purgeKey} onChange={(e) => setPurgeKey(e.target.value)} />
            </div>
            {purgeErr && <div style={{ fontSize: '0.78rem', color: 'var(--danger)' }}>{purgeErr}</div>}
            <GlassButton type="submit" variant="danger" disabled={purgeBusy}>
              <Trash2 size={14} /> {purgeBusy ? 'Purging...' : 'Permanently Purge'}
            </GlassButton>
          </form>
        )}
      </GlassSheet>

      {!!selfCard && <MemberProfileCard member={selfCard.member} origin={selfCard.origin} onClose={() => setSelfCard(null)} onViewAvatar={(url) => setFullViewUrl(url)} zIndex={580} />}
      {!isLeanApp() && studioState.open && <AvatarStudioModal open={studioState.open} file={studioState.file} targetLabel={studioState.targetUser ? `Alt Avatar for ${studioState.targetUser.display_name}` : 'Default Avatar (Everyone)'} onCancel={() => setStudioState({ open: false, file: null, targetUser: null })} onConfirm={handleAvatarStudioConfirm} />}

      {fullViewUrl && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 320, background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(16px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={() => setFullViewUrl(null)}>
          <div style={{ position: 'relative', maxWidth: 520, width: '100%', maxHeight: '90vh', display: 'flex', flexDirection: 'column', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
            <img src={fullViewUrl} alt="Full View" style={{ width: '100%', height: 'auto', maxHeight: '80vh', objectFit: 'contain', borderRadius: 20, border: '1px solid var(--border-glass-strong)', boxShadow: '0 20px 50px rgba(0,0,0,0.6)' }} />
            <button type="button" className="v3-icon-btn" style={{ position: 'absolute', top: -14, right: -14, background: 'rgba(20,20,28,0.9)', border: '1px solid rgba(255,255,255,0.2)', borderRadius: '50%', width: 34, height: 34 }} onClick={() => setFullViewUrl(null)}>✕</button>
          </div>
        </div>
      )}
    </>
  );
}
