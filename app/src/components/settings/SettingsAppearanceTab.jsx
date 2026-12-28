import React from 'react';
import { Moon, RotateCcw, Sparkles, Sun } from 'lucide-react';
import { api } from '../../lib/api';
import { isLeanApp } from '../../lib/nativeBridge';
import { AUTOPILOT_30_SCHEDULE, OKLCH_PALETTE_DOTS, SKINS, applyAccentOverrideToRoot, getLocalDayKey, resolveAutopilotSkin } from '../../lib/skins';
import { GlassButton, PillSwitch, SegmentedDock } from '../ui/GlassControls';
import { runThemeWipe } from '../../styles/motion';
import { triggerFeedback } from '../../lib/soundFx';

export function SettingsAppearanceTab({ sv, theme, skin, onSetTheme, onSetSkin, setNotice, platform }) {
  const tObj = sv.me?.theme || {};
  const ap = resolveAutopilotSkin(tObj);
  const activeDot = tObj.accentDot || '';
  const customHex = tObj.customAccentHex || '#f59e0b';
  const scheduledName = SKINS.find((s) => s.id === ap.scheduledSkin)?.name || ap.scheduledSkin;

  async function persistThemePatch(patch, okMsg = '', { skipDom = false } = {}) {
    const merged = { ...(sv.me?.theme || {}), ...patch };
    if (!skipDom) {
      const nextSkin = resolveAutopilotSkin(merged).skinId;
      onSetSkin?.(nextSkin);
      document.documentElement.setAttribute('data-skin', nextSkin);
      document.documentElement.setAttribute('data-envelope', merged.envelopeMode === 'living' ? 'living' : 'balanced');
      applyAccentOverrideToRoot(document.documentElement, merged);
    }
    try {
      await api.updateTheme(merged);
      await sv.refreshBootstrap({ silent: true });
      if (okMsg) setNotice(okMsg);
    } catch (err) {
      setNotice(err?.message || 'Theme update failed');
    }
  }

  async function applyMode(mode, originEv) {
    if (mode === theme) return;
    triggerFeedback('themeShift', { skinId: skin });
    await runThemeWipe(() => {
      document.documentElement.setAttribute('data-theme', mode);
      onSetTheme(mode);
    }, originEv);
    await persistThemePatch({ v3Mode: mode }, `Appearance: ${mode === 'dark' ? 'Dark' : 'Light'}.`, { skipDom: true });
  }

  async function selectSkin(skinId, originEv) {
    if (skinId === skin && !tObj.autopilot) return;
    const label = SKINS.find((s) => s.id === skinId)?.name || skinId;
    const patchObj = tObj.autopilot
      ? { autopilotOverrideDay: getLocalDayKey(), autopilotOverrideSkin: skinId }
      : { v3Skin: skinId };
    const msg = tObj.autopilot
      ? `1-day override: ${label} (Autopilot resumes tomorrow).`
      : `Theme active: ${label}.`;
    const merged = { ...(sv.me?.theme || {}), ...patchObj };
    const nextSkin = resolveAutopilotSkin(merged).skinId;
    triggerFeedback('themeShift', { skinId: nextSkin });
    await runThemeWipe(() => {
      document.documentElement.setAttribute('data-skin', nextSkin);
      onSetSkin?.(nextSkin);
      applyAccentOverrideToRoot(document.documentElement, merged);
    }, originEv);
    await persistThemePatch(patchObj, msg, { skipDom: true });
  }

  async function toggleAutopilot(enabled) {
    if (enabled) {
      await persistThemePatch({
        autopilot: true,
        autopilotStartMs: tObj.autopilotStartMs || Date.now(),
        autopilotStepOffset: tObj.autopilotStepOffset || 0,
        autopilotOverrideDay: '',
        autopilotOverrideSkin: ''
      }, 'Daily Theme Autopilot enabled.');
    } else {
      await persistThemePatch({ autopilot: false, autopilotOverrideDay: '', autopilotOverrideSkin: '' }, 'Autopilot paused on current theme.');
    }
  }

  async function oneClickNextAutopilotSkin() {
    const curIdx = SKINS.findIndex((s) => s.id === ap.skinId);
    const next = SKINS[(curIdx + 1) % SKINS.length];
    await persistThemePatch({ autopilotOverrideDay: getLocalDayKey(), autopilotOverrideSkin: next.id }, `Switched today to ${next.name}.`);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>THEME MODE</div>
      <div className="v3-settings-group">
        <div className="v3-settings-card-inner">
          <SegmentedDock
            value={theme}
            onChange={(m, ev) => applyMode(m, ev)}
            options={[
              { value: 'dark', label: 'Dark Mode', icon: <Moon size={15} /> },
              { value: 'light', label: 'Light Mode', icon: <Sun size={15} /> }
            ]}
          />
        </div>
      </div>

      <div className="v3-settings-group-label">MESSAGE BUBBLE STYLE</div>
      <div className="v3-settings-group">
        <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <SegmentedDock
            compact
            value={(tObj.envelopeMode || 'balanced') === 'living' ? 'living' : 'balanced'}
            onChange={(v) => persistThemePatch({ envelopeMode: v }, v === 'living' ? 'Bubble style: Expressive.' : 'Bubble style: Classic.')}
            options={[
              { value: 'balanced', label: 'Classic' },
              { value: 'living', label: 'Expressive' }
            ]}
          />
          <div style={{ fontSize: '0.71rem', color: 'var(--text-secondary)' }}>
            Classic keeps clean rounded bubbles; Expressive adds subtle theme-matched accents.
          </div>
        </div>
      </div>

      <div className="v3-settings-group-label">CHAT WALLPAPER</div>
      <div className="v3-settings-group">
        <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <SegmentedDock
            compact
            value={(tObj.wallpaperOverrideMode || 'keep_chat') === 'theme_default' ? 'theme_default' : 'keep_chat'}
            onChange={(v) => persistThemePatch({ wallpaperOverrideMode: v }, v === 'theme_default' ? 'Wallpaper: Theme Backdrop.' : 'Wallpaper: Keep Chat Wallpaper.')}
            options={[
              { value: 'keep_chat', label: 'Keep Chat Wallpaper' },
              { value: 'theme_default', label: 'Theme Backdrop' }
            ]}
          />
          <div style={{ fontSize: '0.71rem', color: 'var(--text-secondary)' }}>
            Theme Backdrop uses your active theme background locally without changing shared chat wallpapers.
          </div>
        </div>
      </div>

      {!platform.isDesktop && (
        <>
          <div className="v3-settings-group-label">3D TILT &amp; MOTION</div>
          <div className="v3-settings-group">
            <div className="v3-settings-field-row">
              <div>
                <div style={{ fontWeight: 650, fontSize: '0.86rem' }}>3D Tilt &amp; Parallax</div>
                <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                  Tilt your phone for subtle depth and glass reflections
                </div>
              </div>
              <PillSwitch
                checked={tObj.motionWallpaper !== false}
                onChange={async (val) => {
                  if (val && typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
                    try { await DeviceOrientationEvent.requestPermission(); } catch {}
                  }
                  persistThemePatch({ motionWallpaper: val }, val ? '3D Tilt & Parallax enabled.' : '3D Tilt & Parallax paused.');
                }}
                label="3D Tilt and Parallax"
              />
            </div>
          </div>
        </>
      )}

      <div className="v3-settings-group-label">DAILY THEME ROTATION</div>
      <div className="v3-settings-group">
        <div className="v3-settings-field-row">
          <div>
            <div style={{ fontWeight: 650, fontSize: '0.86rem' }}>Daily Theme Autopilot</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
              {ap.isAutopilot ? `Day ${ap.dayNumber} of ${AUTOPILOT_30_SCHEDULE.length} · Scheduled: ${scheduledName}` : 'Automatically rotate through all 12 themes daily'}
            </div>
          </div>
          <PillSwitch checked={!!tObj.autopilot} onChange={toggleAutopilot} label="Daily Theme Autopilot" />
        </div>
        {ap.isAutopilot && (
          <div className="v3-settings-card-inner" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', borderTop: '1px solid var(--border-glass)' }}>
            <GlassButton type="button" onClick={oneClickNextAutopilotSkin} style={{ flex: 1, padding: '7px 10px', fontSize: '0.76rem' }}>
              <Sparkles size={13} /> 1-Click Override Today
            </GlassButton>
            {ap.isOverriddenToday && (
              <GlassButton
                type="button"
                onClick={() => persistThemePatch({ autopilotOverrideDay: '', autopilotOverrideSkin: '' }, `Returned to Day ${ap.dayNumber} (${scheduledName}).`)}
                style={{ padding: '7px 10px', fontSize: '0.76rem' }}
              >
                <RotateCcw size={13} /> Revert Schedule
              </GlassButton>
            )}
          </div>
        )}
      </div>

      <div className="v3-settings-group-label">ACCENT COLOR</div>
      <div className="v3-settings-group">
        <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {OKLCH_PALETTE_DOTS.map((d) => {
                const isSel = activeDot === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    title={d.name}
                    aria-label={d.name}
                    onClick={() => persistThemePatch({ accentDot: d.id }, `Accent: ${d.name}.`) }
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: '50%',
                      border: isSel ? '2px solid var(--text-primary)' : '1px solid var(--border-glass-strong)',
                      boxShadow: isSel ? `0 0 0 2px ${d.hex}, 0 0 12px ${d.hex}` : 'none',
                      background: d.oklch,
                      cursor: 'pointer',
                      padding: 0
                    }}
                  />
                );
              })}
              <label
                title="Custom Accent Color"
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: '50%',
                  background: activeDot === 'custom' ? customHex : 'conic-gradient(#f59e0b, #ef4444, #a855f7, #38bdf8, #10b981, #f59e0b)',
                  border: activeDot === 'custom' ? '2px solid var(--text-primary)' : '1px solid var(--border-glass-strong)',
                  cursor: 'pointer',
                  display: 'inline-block',
                  overflow: 'hidden'
                }}
              >
                <input
                  type="color"
                  value={customHex}
                  onChange={(e) => persistThemePatch({ accentDot: 'custom', customAccentHex: e.target.value }, `Custom accent: ${e.target.value}`)}
                  style={{ opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                />
              </label>
            </div>
            <GlassButton
              type="button"
              onClick={() => persistThemePatch({ accentDot: '', customAccentHex: '' }, 'Reset accent to theme default.')}
              style={{ padding: '5px 9px', fontSize: '0.73rem' }}
            >
              <RotateCcw size={12} /> Theme Default
            </GlassButton>
          </div>
        </div>
      </div>

      <div className="v3-settings-group-label">12 APP THEMES</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {(isLeanApp() ? SKINS.filter((x) => x.id === "spatial" || x.id === "nordic") : SKINS).map((s) => {
          const active = skin === s.id;
          const pBg = theme === 'light' && s.lightBg ? s.lightBg : s.bg;
          const pAccent = theme === 'light' && s.lightAccent ? s.lightAccent : s.accent;
          const pBorder = theme === 'light' && s.lightBorder ? s.lightBorder : s.border;
          return (
            <button
              key={s.id}
              type="button"
              onClick={(ev) => selectSkin(s.id, ev)}
              className="v3-glass-tile"
              style={{
                padding: 10,
                textAlign: 'left',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                borderColor: active ? 'var(--accent-solid)' : 'var(--border-glass)',
                boxShadow: active ? '0 0 0 1px var(--accent-solid), 0 8px 22px var(--accent-glow)' : 'var(--shadow-glass)'
              }}
            >
              <div style={{ height: 34, borderRadius: 8, background: pBg, border: `1px solid ${pBorder}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 8px' }}>
                <span style={{ width: 22, height: 7, borderRadius: 99, background: pAccent }} />
                {active && <span style={{ fontSize: '0.65rem', fontWeight: 750, color: '#fff', background: theme === 'light' ? 'rgba(15,23,42,0.84)' : 'rgba(0,0,0,0.58)', padding: '1px 6px', borderRadius: 99 }}>ACTIVE</span>}
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.82rem', color: 'var(--text-primary)' }}>{s.name}</div>
              <div style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', lineHeight: 1.25 }}>{s.tag}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
