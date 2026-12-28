import React, { useState } from 'react';
import { Vibrate } from 'lucide-react';
import { normalizeCodeEmojis, normalizeHapticPings } from '../../lib/n1cPrefs';
import { GlassButton, GlassSelect } from '../ui/GlassControls';
import { MEDIA_TAB_OPTIONS } from './settingsUtils';

export function SettingsPersonalizationTab({ sv, updatePrefs, onOpenCodeModal, onOpenHapticModal }) {
  const [defaultMediaTab, setDefaultMediaTab] = useState(sv.me?.prefs?.defaultMediaTab || 'emoji');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>MOOD BAR &amp; VIBRATION PINGS</div>
      <div className="v3-settings-group">
        <div className="v3-settings-card-inner">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>Quick Mood Emojis (5)</div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>Shown on your chat mood bar for quick silent status.</div>
            </div>
            <GlassButton type="button" variant="primary" onClick={onOpenCodeModal} style={{ padding: '6px 12px', fontSize: '0.76rem' }}>
              Edit
            </GlassButton>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {normalizeCodeEmojis(sv.me?.prefs?.codeEmojis).map((c, idx) => (
              <div key={idx} className="v3-settings-field-row" style={{ padding: '7px 0' }}>
                <span style={{ fontSize: '1.15rem', width: 28 }}>{c.emoji}</span>
                <span style={{ flex: 1, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>{c.meaning}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="v3-settings-group">
        <div className="v3-settings-card-inner">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.88rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Vibrate size={15} /> Custom Vibration Pings (Max 5)
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>Silent vibration patterns sent to your partner.</div>
            </div>
            <GlassButton type="button" onClick={onOpenHapticModal} style={{ padding: '6px 12px', fontSize: '0.76rem' }}>
              Edit
            </GlassButton>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {normalizeHapticPings(sv.me?.prefs?.hapticPings).map((h, idx) => (
              <span key={idx} className="v3-chip" style={{ fontSize: '0.76rem' }}>{h.emoji} {h.label}</span>
            ))}
          </div>
        </div>
      </div>

      <div className="v3-settings-group-label">EMOJI &amp; MEDIA TRAY</div>
      <div className="v3-settings-group">
        <div className="v3-settings-field-row" style={{ gap: 12 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Default Tray Tab</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Opens first when tapping the smiley icon</div>
          </div>
          <div style={{ width: 'min(46%, 155px)', flexShrink: 0 }}>
            <GlassSelect
              options={MEDIA_TAB_OPTIONS}
              value={defaultMediaTab}
              onChange={(v) => {
                setDefaultMediaTab(v);
                updatePrefs({ defaultMediaTab: v }, `Default tray tab: ${MEDIA_TAB_OPTIONS.find((o) => o.value === v)?.label}.`);
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
