import React, { useEffect, useState } from 'react';
import { Camera, Image, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { isLeanApp } from '../../lib/nativeBridge';
import { captureOriginRect } from '../MemberProfileCard';
import { Avatar, GlassButton, usePulse } from '../ui/GlassControls';

export function SettingsProfileTab({ sv, saving, setSaving, setNotice, onOpenAvatarPicker, onOpenBannerPicker, onRemoveBanner, onRemoveDefaultAvatar, onRemoveAltAvatar, onOpenSelfCard, onFullViewUrl }) {
  const [displayName, setDisplayName] = useState(sv.me?.display_name || '');
  const [bio, setBio] = useState(sv.me?.bio || '');
  const [profilePulseSeq, fireProfilePulse] = usePulse();

  useEffect(() => {
    if (!sv.me) return;
    setDisplayName(sv.me.display_name || '');
    setBio(sv.me.bio || '');
  }, [sv.me?.id]);

  async function saveProfile(e) {
    e.preventDefault();
    setSaving(true);
    setNotice('');
    try {
      await api.updateProfile({ display_name: displayName, bio });
      await sv.refreshBootstrap({ silent: true });
      fireProfilePulse();
      setNotice('Profile saved.');
    } catch (err) {
      setNotice(err.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={saveProfile} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="v3-settings-group">
        <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ position: 'relative', borderRadius: 14, overflow: 'hidden', height: 96, background: sv.me?.banner_url ? 'transparent' : 'linear-gradient(135deg, var(--accent-solid), rgba(128,128,128,0.28))' }}>
            {sv.me?.banner_url && <img src={sv.me.banner_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', cursor: 'pointer' }} onClick={() => onFullViewUrl?.(sv.me.banner_url)} />}
            <div style={{ position: 'absolute', right: 8, bottom: 8, display: 'flex', gap: 6 }}>
              <GlassButton type="button" disabled={saving} onClick={onOpenBannerPicker} style={{ padding: '4px 9px', fontSize: '0.72rem' }}>
                <Image size={12} /> {sv.me?.banner_url ? 'Change Banner' : 'Banner'}
              </GlassButton>
              {sv.me?.banner_url && (
                <GlassButton type="button" variant="danger" disabled={saving} onClick={onRemoveBanner} style={{ padding: '4px 7px' }} aria-label="Remove Profile Banner" title="Remove Profile Banner">
                  <Trash2 size={12} />
                </GlassButton>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <Avatar
              src={sv.me?.avatar_url}
              name={sv.me?.display_name}
              size={60}
              radius={18}
              style={{ fontSize: '1.1rem', cursor: 'pointer' }}
              onClick={(e) => sv.me && onOpenSelfCard({ member: { ...sv.me, bio: sv.me.bio || 'Available' }, origin: captureOriginRect(e.currentTarget) })}
              title="Preview Profile Card"
            />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 700 }}>{sv.me?.display_name}</div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: 6 }}>@{sv.me?.username}</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <GlassButton type="button" onClick={() => onOpenAvatarPicker(null)} style={{ padding: '6px 11px', fontSize: '0.78rem' }}>
                  <Camera size={13} /> {sv.me?.avatar_url ? 'Edit / Change' : 'Set Avatar'}
                </GlassButton>
                {sv.me?.avatar_url && (
                  <GlassButton type="button" variant="danger" onClick={onRemoveDefaultAvatar} disabled={saving} style={{ padding: '6px 10px', fontSize: '0.76rem' }}>
                    <Trash2 size={13} /> Remove
                  </GlassButton>
                )}
              </div>
            </div>
          </div>
          <div>
            <div className="v3-micro-label">Display Name</div>
            <input className="v3-input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={50} />
          </div>
          <div>
            <div className="v3-micro-label">Bio / Status</div>
            <input className="v3-input" value={bio} onChange={(e) => setBio(e.target.value)} maxLength={140} />
          </div>
          <GlassButton type="submit" variant="primary" disabled={saving} pulseSeq={profilePulseSeq}>
            {saving ? 'Saving...' : 'Save Profile'}
          </GlassButton>
        </div>
      </div>

      {!isLeanApp() && (<><div className="v3-settings-group-label">PER-CONTACT ALT AVATARS</div>
      <div className="v3-settings-group">
        {(sv.users || []).filter((u) => u.id !== sv.me?.id).length === 0 ? (
          <div className="v3-settings-card-inner" style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            {sv.me?.is_admin ? 'No other contacts available yet.' : 'No contacts added yet. Add a contact by username in New Chat first.'}
          </div>
        ) : (
          (sv.users || []).filter((u) => u.id !== sv.me?.id).map((u) => {
            const ov = (sv.me?.avatar_overrides || []).find((o) => o.viewer_id === u.id);
            return (
              <div key={u.id} className="v3-settings-field-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                  <Avatar
                    src={ov?.avatar_url || u.avatar_url}
                    name={u.display_name}
                    size={38}
                    radius={12}
                    style={{ fontSize: '0.8rem', flexShrink: 0, cursor: (ov?.avatar_url || u.avatar_url) ? 'pointer' : 'default' }}
                    onClick={() => (ov?.avatar_url || u.avatar_url) && onFullViewUrl(ov?.avatar_url || u.avatar_url)}
                    title="View full size"
                  />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: '0.84rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {u.display_name}{u.is_placeholder ? ' (Blank)' : ''}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: ov ? 'var(--accent-solid)' : 'var(--text-muted)' }}>
                      {ov ? 'Custom Alt Avatar' : 'Default Avatar'}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <GlassButton type="button" onClick={() => onOpenAvatarPicker(u)} style={{ padding: '5px 9px', fontSize: '0.75rem' }}>
                    <Camera size={12} /> {ov ? 'Change' : 'Set Alt'}
                  </GlassButton>
                  {ov && (
                    <GlassButton type="button" variant="danger" onClick={() => onRemoveAltAvatar(u)} disabled={saving} style={{ padding: '5px 8px', fontSize: '0.75rem' }} title="Reset to Default">
                      <Trash2 size={12} />
                    </GlassButton>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div></>)}
    </form>
  );
}
