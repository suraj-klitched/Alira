import React, { useEffect, useState } from 'react';
import { Bell, Check, Copy, Shield, Trash2, UserPlus } from 'lucide-react';
import { api, apiFetch } from '../../lib/api';
import { GlassButton, GlassSelect, OdometerNumber, SegmentedDock, useHorizontalSwipe } from '../ui/GlassControls';

function formatRelativeTime(ts) {
  if (!ts) return 'Never';
  const diff = Math.max(0, Date.now() - Number(ts));
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function SettingsAdminTab({ sv, devToken, onSetDevToken, setNotice, onBackRoot, onFullViewUrl, onPurgeTarget, refreshToken }) {
  const [adminSubTab, setAdminSubTab] = useState('overview');
  const adminSwipe = useHorizontalSwipe({ items: ['overview', 'access', 'content', 'system'], active: adminSubTab, onChange: setAdminSubTab });
  const [contentView, setContentView] = useState('rooms');

  const [adminOverview, setAdminOverview] = useState(null);
  const [vaultOverview, setVaultOverview] = useState(null);
  const [adminRooms, setAdminRooms] = useState({ rooms: [], spaces: [] });
  const [devConfig, setDevConfig] = useState({ chalchitraEngine: 'jellyfin', chalchitraUrl: '', chalchitraKey: '', tenorApiKey: '', giphyApiKey: '', newDevKey: '', allowedApkCertSha256: '' });
  const [devStatus, setDevStatus] = useState({ hasChalchitraKey: false, hasTenorKey: false, hasGiphyKey: false });

  const [betaData, setBetaData] = useState({ betaMode: 'open', betaCap: 50, openUserCount: 0, invitedUserCount: 0, totalUserCount: 0, spotsRemaining: 50, invites: [] });
  const [betaCapInput, setBetaCapInput] = useState('50');
  const [inviteForm, setInviteForm] = useState({ username: '', email: '', note: '', expiresDays: '14' });
  const [copiedInviteId, setCopiedInviteId] = useState('');
  const [fbFilter, setFbFilter] = useState('all');

  const [vaultLoading, setVaultLoading] = useState(false);
  const [vaultErr, setVaultErr] = useState('');
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [adminBusy, setAdminBusy] = useState(false);
  const [mediaFilterUser, setMediaFilterUser] = useState('all');
  const [mediaFilterKind, setMediaFilterKind] = useState('all');

  async function loadAdminOverview() {
    if (!devToken) return;
    try { setAdminOverview(await api.getSecurityOverview(devToken)); } catch {}
  }

  async function loadVaultOverview() {
    if (!devToken) return;
    setVaultLoading(true);
    setVaultErr('');
    try {
      setVaultOverview(await api.getAdminVaultOverview(devToken));
    } catch (err) {
      if (err?.status === 403) {
        onSetDevToken?.('');
        onBackRoot?.();
        setNotice('Developer session expired — unlock again.');
      } else {
        setVaultErr(err?.message || 'Failed to load vault stats');
      }
    } finally {
      setVaultLoading(false);
    }
  }

  async function loadAdminRooms() {
    if (!devToken) return;
    try {
      const d = await api.getAdminRooms(devToken);
      setAdminRooms({ rooms: d?.rooms || [], spaces: d?.spaces || [] });
    } catch {}
  }

  async function loadDevConfig() {
    if (!devToken) return;
    try {
      const d = await api.getAdminDevConfig(devToken);
      setDevStatus({ hasChalchitraKey: !!d.hasChalchitraKey, hasTenorKey: !!d.hasTenorKey, hasGiphyKey: !!d.hasGiphyKey });
      setDevConfig((p) => ({ ...p, chalchitraEngine: d.chalchitraEngine || 'jellyfin', chalchitraUrl: d.chalchitraUrl || '', allowedApkCertSha256: d.allowedApkCertSha256 || '' }));
    } catch {}
  }

  async function loadBetaConfig() {
    if (!devToken) return;
    try {
      const d = await api.getAdminBetaConfig(devToken);
      if (d) {
        setBetaData(d);
        setBetaCapInput(String(d.betaCap ?? 50));
      }
    } catch {}
  }

  useEffect(() => {
    if (!sv.me?.is_admin || !devToken) return;
    loadAdminOverview();
    loadVaultOverview();
    loadAdminRooms();
    loadDevConfig();
    loadBetaConfig();
  }, [devToken, refreshToken]);

  async function sendTestPush(discreet = false) {
    if (!sv.me?.is_admin) return;
    setAdminBusy(true);
    setNotice('');
    try {
      const res = await apiFetch('/api/admin/test-push', { method: 'POST', headers: devToken ? { 'x-dev-token': devToken } : {}, body: { discreet } });
      if (!res.subCount) setNotice('No browser push subscription found.');
      else setNotice('Test push sent (Browser ' + res.sent + '/' + res.subCount + ').');
    } catch (err) {
      setNotice(err.message || 'Test push failed');
    } finally {
      setAdminBusy(false);
    }
  }

  async function copyInviteUrl(invite) {
    const url = `${window.location.origin}/auth/login?invite=${encodeURIComponent(invite.code)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInviteId(invite.id);
      setNotice('Invite link copied.');
      setTimeout(() => setCopiedInviteId((cur) => (cur === invite.id ? '' : cur)), 1800);
    } catch {
      setNotice('Copy failed — code: ' + invite.code);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} {...adminSwipe}>
      <SegmentedDock
        scrollable
        compact
        variant="underline"
        layoutId="admin-sub-pill"
        value={adminSubTab}
        onChange={setAdminSubTab}
        options={[
          { value: 'overview', label: 'Overview' },
          { value: 'access', label: 'People & Access' },
          { value: 'research', label: `Beta Research${researchData.summary?.feedbackStats?.open ? ` (${researchData.summary.feedbackStats.open})` : ''}` },
          { value: 'content', label: 'Chats & Media' },
          { value: 'system', label: 'System & Logs' }
        ]}
      />

      {adminSubTab === 'overview' && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' }}>
            <div className="v3-settings-group-label" style={{ padding: 0 }}>STORAGE OVERVIEW</div>
            <GlassButton type="button" disabled={vaultLoading} onClick={loadVaultOverview} style={{ padding: '4px 10px', fontSize: '0.72rem' }}>
              {vaultLoading ? 'Syncing...' : 'Refresh'}
            </GlassButton>
          </div>
          {vaultErr && <div style={{ fontSize: '0.76rem', color: 'var(--danger)' }}>{vaultErr}</div>}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div className="v3-glass-tile" style={{ padding: 12 }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Archived Messages</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 750 }}><OdometerNumber value={vaultOverview?.storage?.totalMsgs ?? '—'} /></div>
            </div>
            <div className="v3-glass-tile" style={{ padding: 12 }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Media &amp; Wallpapers</div>
              <div style={{ fontSize: '1.15rem', fontWeight: 750 }}>
                {vaultOverview?.storage?.media ? `${(((vaultOverview.storage.media.bytes || 0) + (vaultOverview.storage.themes?.bytes || 0)) / (1024 * 1024)).toFixed(1)} MB` : '—'}
              </div>
              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                {vaultOverview?.storage?.media?.count ?? 0} media · {vaultOverview?.storage?.themes?.count ?? 0} wallpapers
              </div>
            </div>
            <div className="v3-glass-tile" style={{ padding: 12 }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>View-Once Pool</div>
              <div style={{ fontSize: '1.15rem', fontWeight: 750 }}>
                {vaultOverview?.storage?.viewOnce ? `${(vaultOverview.storage.viewOnce.bytes / (1024 * 1024)).toFixed(1)} MB` : '—'}
              </div>
              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>{vaultOverview?.storage?.viewOnce?.count ?? 0} files</div>
            </div>
            <div className="v3-glass-tile" style={{ padding: 12 }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Vault DB Size</div>
              <div style={{ fontSize: '1.15rem', fontWeight: 750 }}>
                {vaultOverview?.storage?.dbBytes !== undefined ? `${(vaultOverview.storage.dbBytes / (1024 * 1024)).toFixed(2)} MB` : '—'}
              </div>
              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Encrypted SQLite WAL</div>
            </div>
          </div>

          <div className="v3-settings-group-label">USERS &amp; ACTIVE CLIENTS</div>
          <div className="v3-settings-group">
            {(vaultOverview?.users || []).map((u) => {
              const count = Number(u.activeClientCount || 0);
              const pillText = u.isOnline
                ? `Online · ${count} ${count === 1 ? 'client' : 'clients'}`
                : (count > 0 ? `Offline · ${count} linked` : 'Offline');
              return (
                <div key={u.id} className="v3-settings-field-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.85rem', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {u.display_name} <span style={{ fontWeight: 500, fontSize: '0.75rem', color: 'var(--text-secondary)' }}>@{u.username}</span>
                      {u.is_admin && <span style={{ marginLeft: 6, fontSize: '0.65rem', color: 'var(--accent-solid)', fontWeight: 700 }}>ADMIN</span>}
                      {!u.is_admin && u.signup_via_invite && <span style={{ marginLeft: 6, fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: 650 }}>INVITED</span>}
                    </div>
                    <span
                      className="v3-chip"
                      style={{
                        fontSize: '0.67rem',
                        padding: '2px 8px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        color: u.isOnline ? 'var(--success)' : 'var(--text-muted)',
                        flexShrink: 0
                      }}
                    >
                      <span style={{ width: 6, height: 6, borderRadius: '50%', background: u.isOnline ? 'var(--success)' : 'var(--text-muted)' }} />
                      {pillText}
                    </span>
                  </div>
                  {(u.clientLabels || []).length > 0 && (
                    <div style={{ fontSize: '0.69rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {u.clientLabels.join(' · ')}
                    </div>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                    <span>Sent <strong style={{ color: 'var(--text-primary)' }}><OdometerNumber value={u.sentMsgs} /></strong></span>
                    <span>Recv <strong style={{ color: 'var(--text-primary)' }}><OdometerNumber value={u.receivedMsgs} /></strong></span>
                    <span>Media <strong style={{ color: 'var(--text-primary)' }}><OdometerNumber value={u.mediaCount} /></strong> ({(u.mediaBytes / (1024 * 1024)).toFixed(1)} MB)</span>
                    <span>1x VO <strong style={{ color: 'var(--text-primary)' }}><OdometerNumber value={u.viewOnceCount} /></strong></span>
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <GlassButton
              type="button"
              disabled={backfillBusy}
              style={{ flex: '1 1 60%', fontSize: '0.78rem' }}
              onClick={async () => {
                setBackfillBusy(true);
                try {
                  const r = await api.backfillVideoPosters(devToken);
                  setNotice(`Backfilled ${r.updated || 0} video poster thumbnails (checked ${r.processed || 0}).`);
                } catch (err) {
                  setNotice(err?.message || 'Backfill failed');
                } finally { setBackfillBusy(false); }
              }}
            >
              {backfillBusy ? 'Generating Video Posters...' : 'Backfill Video Poster Thumbnails'}
            </GlassButton>
            <GlassButton
              type="button"
              variant="danger"
              style={{ flex: '1 1 32%', fontSize: '0.78rem' }}
              onClick={async () => {
                await api.lockDevMode(devToken).catch(() => {});
                onSetDevToken?.('');
                onBackRoot?.();
              }}
            >
              Lock Dev Mode
            </GlassButton>
          </div>
        </>
      )}

      {adminSubTab === 'access' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 4px' }}>
            <span className="v3-settings-group-label" style={{ padding: 0 }}>BETA ACCESS GATE</span>
            <span style={{ fontSize: '0.7rem', fontWeight: 700, color: betaData.betaMode === 'invite_only' ? 'var(--accent-solid)' : 'var(--success)' }}>
              Open: {betaData.openUserCount}/{betaData.betaCap === 0 ? '∞' : betaData.betaCap} · Invited: {betaData.invitedUserCount}
            </span>
          </div>
          <div className="v3-settings-group">
            <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <SegmentedDock
                compact
                layoutId="beta-mode-pill"
                value={betaData.betaMode || 'open'}
                onChange={async (mode) => {
                  try {
                    const res = await api.saveAdminBetaConfig(devToken, { betaMode: mode });
                    setBetaData((p) => ({ ...p, ...res }));
                    setNotice(mode === 'invite_only' ? 'Beta switched to Invite-Only.' : 'Beta switched to Open Cap.');
                  } catch (err) {
                    setNotice(err?.message || 'Failed to update mode');
                  }
                }}
                options={[
                  { value: 'open', label: 'Open Beta' },
                  { value: 'invite_only', label: 'Invite Only' }
                ]}
              />
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                <div style={{ flex: 1 }}>
                  <div className="v3-micro-label">Open Beta Cap (0 = unlimited; invites excluded)</div>
                  <input
                    type="number"
                    min="0"
                    max="100000"
                    className="v3-input"
                    value={betaCapInput}
                    onChange={(e) => setBetaCapInput(e.target.value)}
                  />
                </div>
                <GlassButton
                  type="button"
                  variant="primary"
                  disabled={adminBusy}
                  onClick={async () => {
                    setAdminBusy(true);
                    try {
                      const res = await api.saveAdminBetaConfig(devToken, { betaCap: Number(betaCapInput) });
                      setBetaData((p) => ({ ...p, ...res }));
                      setBetaCapInput(String(res.betaCap ?? 50));
                      setNotice('Beta cap saved.');
                    } catch (err) {
                      setNotice(err?.message || 'Invalid cap');
                    } finally { setAdminBusy(false); }
                  }}
                >
                  Save Cap
                </GlassButton>
              </div>
            </div>
          </div>

          <div className="v3-settings-group-label">ADMIN INVITES (ALWAYS OVERRIDE CAP &amp; MODE)</div>
          <div className="v3-settings-group">
            <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <input
                  className="v3-input"
                  placeholder="Username (optional)"
                  value={inviteForm.username}
                  onChange={(e) => setInviteForm((p) => ({ ...p, username: e.target.value }))}
                />
                <input
                  className="v3-input"
                  placeholder="Email (optional)"
                  value={inviteForm.email}
                  onChange={(e) => setInviteForm((p) => ({ ...p, email: e.target.value }))}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: 8 }}>
                <input
                  className="v3-input"
                  placeholder="Note (e.g. Cousin phone)"
                  value={inviteForm.note}
                  onChange={(e) => setInviteForm((p) => ({ ...p, note: e.target.value }))}
                />
                <input
                  type="number"
                  min="0"
                  className="v3-input"
                  placeholder="Days"
                  title="Expiry in days (0 = never)"
                  value={inviteForm.expiresDays}
                  onChange={(e) => setInviteForm((p) => ({ ...p, expiresDays: e.target.value }))}
                />
              </div>
              <GlassButton
                type="button"
                variant="primary"
                disabled={adminBusy}
                onClick={async () => {
                  setAdminBusy(true);
                  try {
                    const res = await api.createAdminBetaInvite(devToken, inviteForm);
                    setInviteForm({ username: '', email: '', note: '', expiresDays: '14' });
                    await loadBetaConfig();
                    if (res?.invite) await copyInviteUrl(res.invite);
                    else setNotice('Invite created.');
                  } catch (err) {
                    setNotice(err?.message || 'Invite creation failed');
                  } finally { setAdminBusy(false); }
                }}
              >
                <UserPlus size={14} /> Create &amp; Copy Invite Link
              </GlassButton>
            </div>
            {(betaData.invites || []).map((inv) => {
              const used = !!inv.used_by;
              const target = inv.username ? `@${inv.username}` : (inv.email || 'Shareable link');
              return (
                <div key={inv.id} className="v3-settings-field-row" style={{ gap: 8 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.79rem', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span>{inv.code}</span>
                      <span style={{ fontSize: '0.68rem', color: used ? 'var(--success)' : 'var(--accent-solid)', fontWeight: 650 }}>
                        {used ? `Used (${inv.used_username ? '@' + inv.used_username : 'redeemed'})` : 'Pending'}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {target}{inv.note ? ` · ${inv.note}` : ''}
                    </div>
                  </div>
                  {!used && (
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                      <GlassButton type="button" style={{ padding: '4px 8px', fontSize: '0.7rem' }} onClick={() => copyInviteUrl(inv)}>
                        {copiedInviteId === inv.id ? <Check size={12} className="v3-check-draw" /> : <Copy size={12} />}
                      </GlassButton>
                      <GlassButton
                        type="button"
                        variant="danger"
                        style={{ padding: '4px 8px', fontSize: '0.7rem' }}
                        onClick={async () => {
                          try {
                            await api.revokeAdminBetaInvite(devToken, inv.id);
                            await loadBetaConfig();
                            setNotice('Invite revoked.');
                          } catch (err) { setNotice(err?.message || 'Revoke failed'); }
                        }}
                      >
                        <Trash2 size={12} />
                      </GlassButton>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

        </div>
      )}

      {adminSubTab === 'content' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <SegmentedDock
            compact
            layoutId="admin-content-pill"
            value={contentView}
            onChange={setContentView}
            options={[
              { value: 'rooms', label: `Rooms & Circles (${adminRooms.spaces.length + adminRooms.rooms.length})` },
              { value: 'media', label: `Media Pool (${vaultOverview?.mediaItems?.length || 0})` }
            ]}
          />

          {contentView === 'rooms' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Metadata-only view (zero message content exposed)</div>
                <GlassButton type="button" onClick={loadAdminRooms} style={{ padding: '4px 10px', fontSize: '0.72rem' }}>Refresh</GlassButton>
              </div>
              <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>CIRCLES ({adminRooms.spaces.length})</div>
              <div className="v3-settings-group">
                {adminRooms.spaces.length === 0 ? (
                  <div className="v3-settings-card-inner" style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>No Circles created yet.</div>
                ) : adminRooms.spaces.map((sp) => (
                  <div key={sp.id} className="v3-settings-field-row" style={{ gap: 10 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>{sp.icon} {sp.name}</div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                        <OdometerNumber value={sp.memberCount} /> members · {sp.channelCount} channels · <OdometerNumber value={sp.msgCount} /> msgs · {(sp.bytes / (1024 * 1024)).toFixed(2)} MB
                      </div>
                    </div>
                    <GlassButton type="button" variant="danger" style={{ padding: '5px 10px', fontSize: '0.74rem' }} onClick={() => onPurgeTarget({ kind: 'space', id: sp.id, name: `${sp.icon} ${sp.name}` })}>
                      <Trash2 size={12} /> Purge
                    </GlassButton>
                  </div>
                ))}
              </div>
              <div className="v3-settings-group-label">STANDALONE ROOMS &amp; DMs ({adminRooms.rooms.length})</div>
              <div className="v3-settings-group">
                {adminRooms.rooms.map((r) => (
                  <div key={r.id} className="v3-settings-field-row" style={{ gap: 10 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 650, fontSize: '0.84rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.name}</div>
                      <div style={{ fontSize: '0.71rem', color: 'var(--text-secondary)' }}>
                        {r.type.toUpperCase()} · <OdometerNumber value={r.memberCount} /> members · <OdometerNumber value={r.msgCount} /> msgs · {(r.bytes / (1024 * 1024)).toFixed(2)} MB
                      </div>
                    </div>
                    {r.type !== 'saved' && (
                      <GlassButton type="button" variant="danger" style={{ padding: '5px 10px', fontSize: '0.74rem' }} onClick={() => onPurgeTarget({ kind: 'room', id: r.id, name: r.name })}>
                        <Trash2 size={12} /> Purge
                      </GlassButton>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}

          {contentView === 'media' && (() => {
            const allItems = vaultOverview?.mediaItems || [];
            const filtered = allItems.filter((it) => {
              if (mediaFilterUser !== 'all' && it.sender_id !== mediaFilterUser) return false;
              if (mediaFilterKind === 'wallpaper') return !!it.isWallpaper;
              if (mediaFilterKind === 'image') return !it.isWallpaper && it.file_mime?.startsWith('image/');
              if (mediaFilterKind === 'video') return !it.isWallpaper && it.file_mime?.startsWith('video/');
              if (mediaFilterKind === 'audio') return it.file_mime?.startsWith('audio/') || it.type === 'audio';
              if (mediaFilterKind === 'file') return !it.isWallpaper && !it.file_mime?.startsWith('image/') && !it.file_mime?.startsWith('video/') && !it.file_mime?.startsWith('audio/');
              return true;
            });
            const userOpts = [{ value: 'all', label: 'All Users' }, ...(vaultOverview?.users || []).map((u) => ({ value: u.id, label: `${u.display_name} (@${u.username})` }))];
            const kindOpts = [
              { value: 'all', label: 'All Types' },
              { value: 'wallpaper', label: 'Wallpapers' },
              { value: 'image', label: 'Photos & Stickers' },
              { value: 'video', label: 'Videos' },
              { value: 'audio', label: 'Audio / Voice' },
              { value: 'file', label: 'Documents' }
            ];
            return (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <GlassSelect options={userOpts} value={mediaFilterUser} onChange={setMediaFilterUser} />
                  <GlassSelect options={kindOpts} value={mediaFilterKind} onChange={setMediaFilterKind} />
                </div>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>Showing {filtered.length} of {allItems.length} vault media items</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {filtered.map((m) => {
                    const src = m.isWallpaper ? `/api/admin/wallpaper/${encodeURIComponent(m.filename)}?dt=${encodeURIComponent(devToken)}` : `/api/admin/media/${m.id}?dt=${encodeURIComponent(devToken)}`;
                    const isImg = m.file_mime?.startsWith('image/');
                    const isVid = m.file_mime?.startsWith('video/');
                    const isAud = m.file_mime?.startsWith('audio/') || m.type === 'audio';
                    return (
                      <div key={m.id} className="v3-glass-tile" style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {isImg ? (
                          <img src={src} alt={m.file_name} loading="lazy" onClick={() => onFullViewUrl(src)} style={{ width: '100%', height: 110, objectFit: 'cover', borderRadius: 10, cursor: 'pointer' }} />
                        ) : isVid ? (
                          <video src={src} controls preload="metadata" style={{ width: '100%', height: 110, borderRadius: 10, background: '#000' }} />
                        ) : isAud ? (
                          <audio className="v3-audio-player" src={src} controls preload="metadata" style={{ width: '100%' }} />
                        ) : (
                          <a href={`${src}&download=1`} style={{ fontSize: '0.76rem', color: 'var(--accent-solid)', wordBreak: 'break-all' }}>Download {m.file_name}</a>
                        )}
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          <strong>{m.sender_name}</strong> · {(m.file_size / 1024).toFixed(0)} KB
                        </div>
                        <div style={{ fontSize: '0.66rem', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between' }}>
                          <span>{m.room_name}</span>
                          {m.view_once && <span style={{ color: 'var(--accent-solid)' }}>1x VO</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            );
          })()}
        </div>
      )}

      {adminSubTab === 'system' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="v3-settings-group-label" style={{ paddingTop: 0 }}>ENGINES &amp; KEYS</div>
          <div className="v3-settings-group">
            <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <div className="v3-micro-label">Movie &amp; TV Server</div>
                <GlassSelect options={[{ value: 'jellyfin', label: 'Jellyfin' }, { value: 'emby', label: 'Emby' }, { value: 'plex', label: 'Plex' }]} value={devConfig.chalchitraEngine || 'jellyfin'} onChange={(v) => setDevConfig((p) => ({ ...p, chalchitraEngine: v }))} />
              </div>
              <div>
                <div className="v3-micro-label">Movie Server Address</div>
                <input className="v3-input" placeholder="https://media.example.com" value={devConfig.chalchitraUrl} onChange={(e) => setDevConfig((p) => ({ ...p, chalchitraUrl: e.target.value }))} />
              </div>
              <div>
                <div className="v3-micro-label">Movie Server Key {devStatus.hasChalchitraKey && <span style={{ color: 'var(--success)' }}>(Configured)</span>}</div>
                <input type="password" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" className="v3-input" placeholder="Leave blank to keep existing key" value={devConfig.chalchitraKey} onChange={(e) => setDevConfig((p) => ({ ...p, chalchitraKey: e.target.value }))} />
              </div>
              <div>
                <div className="v3-micro-label">Tenor GIF Key {devStatus.hasTenorKey && <span style={{ color: 'var(--success)' }}>(Configured)</span>}</div>
                <input type="password" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" className="v3-input" placeholder="Paste Tenor key" value={devConfig.tenorApiKey} onChange={(e) => setDevConfig((p) => ({ ...p, tenorApiKey: e.target.value }))} />
              </div>
              <div>
                <div className="v3-micro-label">GIPHY Key {devStatus.hasGiphyKey && <span style={{ color: 'var(--success)' }}>(Configured)</span>}</div>
                <input type="password" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" className="v3-input" placeholder="Paste GIPHY key" value={devConfig.giphyApiKey} onChange={(e) => setDevConfig((p) => ({ ...p, giphyApiKey: e.target.value }))} />
              </div>
              <div>
                <div className="v3-micro-label">Trusted App Signature Lock</div>
                <input className="v3-input" placeholder="Leave blank to allow all your signed Alira apps" value={devConfig.allowedApkCertSha256 || ''} onChange={(e) => setDevConfig((p) => ({ ...p, allowedApkCertSha256: e.target.value }))} />
              </div>
              <div>
                <div className="v3-micro-label">Change Developer Key (Optional)</div>
                <input type="password" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" className="v3-input" placeholder="New key (6+ characters, letters &amp; numbers)" value={devConfig.newDevKey} onChange={(e) => setDevConfig((p) => ({ ...p, newDevKey: e.target.value }))} />
              </div>
              <GlassButton
                type="button"
                variant="primary"
                disabled={adminBusy}
                onClick={async () => {
                  setAdminBusy(true);
                  try {
                    await api.saveAdminDevConfig(devToken, devConfig);
                    setDevConfig((p) => ({ ...p, chalchitraKey: '', tenorApiKey: '', giphyApiKey: '', newDevKey: '' }));
                    await loadDevConfig();
                    setNotice('Engine configuration saved.');
                  } catch (err) {
                    setNotice(err?.message || 'Save failed');
                  } finally { setAdminBusy(false); }
                }}
              >
                Save Settings
              </GlassButton>
            </div>
          </div>

          <div className="v3-settings-group-label">TEST ALERTS</div>
          <div className="v3-settings-group">
            <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>Test closed-app / locked-screen push delivery to your registered devices.</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <GlassButton type="button" variant="primary" onClick={() => sendTestPush(false)} disabled={adminBusy} style={{ flex: 1, fontSize: '0.78rem' }}>
                  <Bell size={13} /> Send Test Push
                </GlassButton>
                <GlassButton type="button" onClick={() => sendTestPush(true)} disabled={adminBusy} style={{ flex: 1, fontSize: '0.78rem' }}>
                  <Shield size={13} /> Test Disguised Alert
                </GlassButton>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 4px 0' }}>
            <span className="v3-settings-group-label" style={{ padding: 0 }}>LINKED PHONES</span>
            <GlassButton type="button" onClick={loadAdminOverview} style={{ padding: '4px 10px', fontSize: '0.72rem' }}>Refresh</GlassButton>
          </div>
          <div className="v3-settings-group">
            {(adminOverview?.attestedDevices || []).length === 0 ? (
              <div className="v3-settings-card-inner" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>No phones linked yet.</div>
            ) : (
              (adminOverview?.attestedDevices || []).map((ad) => (
                <div key={ad.id} className="v3-settings-field-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 3 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 650, fontSize: '0.78rem' }}>
                    <span>{ad.display_name || ad.username || ad.user_id} · {ad.package_name.endsWith('.full') ? 'Alira-full' : 'Alira-lean'}</span>
                    <span style={{ color: 'var(--success)', fontSize: '0.72rem' }}>{ad.version_name || 'APK'}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                    <span>{ad.device_label || 'Android'} · Verified app</span>
                    <GlassButton type="button" style={{ padding: '2px 8px', fontSize: '0.68rem' }} onClick={async () => {
                      await api.saveAdminDevConfig(devToken, { allowedApkCertSha256: ad.cert_sha256 });
                      setDevConfig((p) => ({ ...p, allowedApkCertSha256: ad.cert_sha256 }));
                      await loadAdminOverview();
                      setNotice('App signature lock updated.');
                    }}>Trust Only This</GlassButton>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="v3-settings-group-label">SECURITY ACTIVITY LOG</div>
          <div className="v3-settings-group">
            {(adminOverview?.logs || []).length === 0 ? (
              <div className="v3-settings-card-inner" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>No recent security activity.</div>
            ) : (
              <div style={{ maxHeight: 240, overflowY: 'auto' }}>
                {(adminOverview?.logs || []).map((lg) => (
                  <div key={lg.id} className="v3-settings-field-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 2 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 650, fontSize: '0.78rem' }}>
                      <span>{lg.event_type} · @{lg.username || 'user'}</span>
                      <span style={{ color: 'var(--text-muted)', fontWeight: 500, fontSize: '0.72rem' }}>{new Date(lg.created_at).toLocaleTimeString()}</span>
                    </div>
                    <div style={{ color: 'var(--text-secondary)', fontSize: '0.72rem' }}>
                      {lg.detail}{lg.user_agent ? (' · ' + lg.user_agent) : ''}{lg.ip ? (' · ' + lg.ip) : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
