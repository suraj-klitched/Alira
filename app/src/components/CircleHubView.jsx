import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Camera,
  Check,
  Image,
  Edit3,
  Hash,
  Lock,
  LogOut,
  Megaphone,
  MicOff,
  Plus,
  Settings,
  Shield,
  Trash2,
  UserPlus,
  Users,
  Volume2
} from 'lucide-react';
import { api } from '../lib/api';
import { isLeanApp } from '../lib/nativeBridge';
import { initialsOf } from '../lib/initials';
import { Avatar, GlassButton, GlassSheet, OdometerNumber } from './ui/GlassControls';
import { useBackLayer } from '../lib/backStack';
import { AvatarStudioModal } from './AvatarStudioModal';
import { MemberProfileCard, captureOriginRect } from './MemberProfileCard';

const CIRCLE_ICONS = ['🌀', '🏠', '🔥', '🎮', '🎬', '💼', '🎧', '✨', '🛡️', '🌿'];

export function CircleHubView({ sv, space, activeLoungeRoomId, onBack, onSelectRoom, onJoinVoiceLounge }) {
  const [chModal, setChModal] = useState(null); // null | { mode: 'create' | 'edit', room?: object }
  const [chName, setChName] = useState('');
  const [chType, setChType] = useState('text');
  const [chMode, setChMode] = useState('standard');
  const [chAllowed, setChAllowed] = useState([]);
  const [chBusy, setChBusy] = useState(false);
  const [chErr, setChErr] = useState('');

  const [infoOpen, setInfoOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editIcon, setEditIcon] = useState('🌀');
  const [addMemberIds, setAddMemberIds] = useState([]);
  const [confirmLeaveSpace, setConfirmLeaveSpace] = useState(false);
  const [confirmDeleteSpace, setConfirmDeleteSpace] = useState(false);
  const [confirmDeleteChannel, setConfirmDeleteChannel] = useState(false);
  const [infoBusy, setInfoBusy] = useState(false);
  const [infoErr, setInfoErr] = useState('');
  useBackLayer(!!chModal, () => setChModal(null), 'ch-modal');
  useBackLayer(infoOpen, () => setInfoOpen(false), 'ch-info');
  const [reassignTarget, setReassignTarget] = useState(null);
  const [reassignIdentifier, setReassignIdentifier] = useState('');
  const [reassignBlankName, setReassignBlankName] = useState('');
  const [reassignKeepSource, setReassignKeepSource] = useState(false);
  const [reassignBusy, setReassignBusy] = useState(false);
  const [reassignErr, setReassignErr] = useState('');
  const [reassignNotice, setReassignNotice] = useState('');
  useBackLayer(!!reassignTarget, () => setReassignTarget(null), 'ch-reassign');
  const [profileTarget, setProfileTarget] = useState(null);
  const [profName, setProfName] = useState('');
  const [profBio, setProfBio] = useState('');
  const [profBusy, setProfBusy] = useState(false);
  const [profErr, setProfErr] = useState('');
  const [profNotice, setProfNotice] = useState('');
  const [profStudio, setProfStudio] = useState({ open: false, file: null });
  const [cardMember, setCardMember] = useState(null);
  const [cardOrigin, setCardOrigin] = useState(null);
  const profAvatarRef = useRef(null);
  const profBannerRef = useRef(null);
  useBackLayer(!!profileTarget, () => setProfileTarget(null), 'ch-profile');
  useBackLayer(!!cardMember, () => setCardMember(null), 'ch-card');

  const isOwner = !!(sv.me && space?.owner_id === sv.me.id);
  const isAdmin = !!(isOwner || space?.my_role === 'admin' || space?.is_admin);
  const canReassignAny = isOwner;
  const reassignCandidates = useMemo(() => {
    if (!reassignTarget) return [];
    const seen = new Set([reassignTarget.id]);
    const out = [];
    const push = (u) => { if (u && u.id && !seen.has(u.id)) { seen.add(u.id); out.push(u); } };
    push(sv.me);
    for (const u of (sv.users || [])) { if (!u.is_placeholder) push(u); }
    for (const u of (sv.users || [])) { if (u.is_placeholder) push(u); }
    return out;
  }, [reassignTarget, sv.me, sv.users]);

  const channels = useMemo(() => {
    if (!space) return [];
    return sv.rooms
      .filter((r) => r.space_id === space.id)
      .sort((a, b) => (Number(a.position || 0) - Number(b.position || 0)) || (Number(a.created_at || 0) - Number(b.created_at || 0)));
  }, [sv.rooms, space]);

  const textChannels = useMemo(() => channels.filter((c) => c.channel_type !== 'voice'), [channels]);
  const voiceChannels = useMemo(() => channels.filter((c) => c.channel_type === 'voice'), [channels]);

  const nonMemberContacts = useMemo(() => {
    if (!space) return [];
    const memberSet = new Set((space.members || []).map((m) => m.id));
    return sv.users.filter((u) => u.id !== sv.me?.id && !memberSet.has(u.id));
  }, [sv.users, sv.me?.id, space]);

  if (!space) return null;

  const mySpaceMember = (space.members || []).find((m) => m.id === sv.me?.id) || null;
  const liveProfileTarget = profileTarget ? ((space.members || []).find((m) => m.id === profileTarget.id) || profileTarget) : null;
  const liveCardMember = cardMember ? ((space.members || []).find((m) => m.id === cardMember.id) || cardMember) : null;
  const canEditMemberProfile = (m) => !!(m && (m.id === sv.me?.id || (isAdmin && (m.is_placeholder || canReassignAny))));

  function openProfileEditor(member) {
    if (!member) return;
    setProfileTarget(member);
    setProfName(member.profile_name || '');
    setProfBio(member.profile_bio || '');
    setProfErr('');
    setProfNotice('');
  }

  async function saveCircleProfile(e) {
    e.preventDefault();
    if (!liveProfileTarget || profBusy) return;
    setProfBusy(true); setProfErr(''); setProfNotice('');
    try {
      await api.saveSpaceProfile(space.id, { userId: liveProfileTarget.id, profile_name: profName.trim(), profile_bio: profBio.trim() });
      await sv.refreshBootstrap({ silent: true });
      if (sv.privateUnlocked && sv.refreshPrivateBootstrap) await sv.refreshPrivateBootstrap();
      setProfNotice('Circle profile saved!');
      setTimeout(() => setProfNotice(''), 2500);
    } catch (ex) { setProfErr(ex?.message || 'Save failed'); } finally { setProfBusy(false); }
  }

  async function handleCircleAvatarConfirm(croppedFile) {
    if (!liveProfileTarget) return;
    setProfBusy(true); setProfErr('');
    try {
      await api.uploadSpaceAvatar(space.id, croppedFile, liveProfileTarget.id);
      await sv.refreshBootstrap({ silent: true });
      if (sv.privateUnlocked && sv.refreshPrivateBootstrap) await sv.refreshPrivateBootstrap();
      setProfStudio({ open: false, file: null });
      setProfNotice('Circle avatar updated!');
      setTimeout(() => setProfNotice(''), 2500);
    } catch (ex) { setProfErr(ex?.message || 'Avatar upload failed'); } finally { setProfBusy(false); }
  }

  async function handleCircleBannerPick(e) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f || !liveProfileTarget) return;
    setProfBusy(true); setProfErr('');
    try {
      await api.uploadSpaceBanner(space.id, f, liveProfileTarget.id);
      await sv.refreshBootstrap({ silent: true });
      if (sv.privateUnlocked && sv.refreshPrivateBootstrap) await sv.refreshPrivateBootstrap();
      setProfNotice('Circle banner updated!');
      setTimeout(() => setProfNotice(''), 2500);
    } catch (ex) { setProfErr(ex?.message || 'Banner upload failed'); } finally { setProfBusy(false); }
  }

  async function clearCircleMedia(kind) {
    if (!liveProfileTarget || profBusy) return;
    setProfBusy(true); setProfErr('');
    try {
      if (kind === 'avatar') await api.deleteSpaceAvatar(space.id, liveProfileTarget.id);
      else await api.deleteSpaceBanner(space.id, liveProfileTarget.id);
      await sv.refreshBootstrap({ silent: true });
      if (sv.privateUnlocked && sv.refreshPrivateBootstrap) await sv.refreshPrivateBootstrap();
      setProfNotice(kind === 'avatar' ? 'Circle avatar reset.' : 'Circle banner removed.');
      setTimeout(() => setProfNotice(''), 2500);
    } catch (ex) { setProfErr(ex?.message || 'Remove failed'); } finally { setProfBusy(false); }
  }

  function openReassign(member) {
    setReassignTarget(member);
    setReassignIdentifier('');
    setReassignBlankName(member.is_placeholder ? member.display_name : '');
    setReassignKeepSource(member.role === 'owner');
    setReassignErr('');
  }

  async function submitReassign(mode, overrideId = '') {
    if (!reassignTarget || reassignBusy) return;
    const payload = mode === 'rename_blank'
      ? { sourceUserId: reassignTarget.id, mode, displayName: reassignBlankName.trim() }
      : mode === 'new_blank'
        ? { sourceUserId: reassignTarget.id, mode, displayName: reassignBlankName.trim(), keepSource: reassignKeepSource }
        : { sourceUserId: reassignTarget.id, mode: 'user', targetIdentifier: (overrideId || reassignIdentifier).trim(), keepSource: reassignKeepSource };
    setReassignBusy(true);
    setReassignErr('');
    try {
      const res = await api.reassignSpaceMember(space.id, payload);
      await sv.refreshBootstrap({ silent: true });
      if (sv.privateUnlocked && sv.refreshPrivateBootstrap) await sv.refreshPrivateBootstrap();
      const msg = mode === 'rename_blank' ? "Renamed blank label to " + res.display_name : "Reassigned " + (res.movedMessages || 0) + " msgs -> " + (res.targetUser?.display_name || 'updated');
      setReassignNotice(msg);
      setTimeout(() => setReassignNotice(''), 3500);
      setReassignTarget(null);
    } catch (ex) {
      setReassignErr(ex?.message || 'Reassignment failed');
    } finally {
      setReassignBusy(false);
    }
  }

  function openCreateChannel(defaultType = 'text') {
    setChErr('');
    setChName('');
    setChType(defaultType);
    setChMode('standard');
    setChAllowed([]);
    setConfirmDeleteChannel(false);
    setChModal({ mode: 'create' });
  }

  function openEditChannel(room) {
    setChErr('');
    setChName(room.name || '');
    setChType(room.channel_type || 'text');
    setChMode(room.channel_mode || 'standard');
    setChAllowed(Array.isArray(room.allowed_members) ? room.allowed_members : []);
    setConfirmDeleteChannel(false);
    setChModal({ mode: 'edit', room });
  }

  async function saveChannel(e) {
    e.preventDefault();
    const clean = chName.trim().replace(/^#/, '');
    if (!clean || chBusy) return;
    setChBusy(true);
    setChErr('');
    try {
      if (chModal.mode === 'create') {
        const res = await api.createChannel(space.id, {
          name: clean,
          channelType: chType,
          channelMode: chMode,
          allowedMemberIds: chMode === 'restricted' ? chAllowed : []
        });
        await sv.refreshBootstrap({ silent: true });
        setChModal(null);
        if (res?.channelId && chType === 'text') onSelectRoom?.(res.channelId);
      } else if (chModal.room) {
        await api.updateChannel(space.id, chModal.room.id, {
          name: clean,
          channelMode: chMode,
          allowedMemberIds: chMode === 'restricted' ? chAllowed : []
        });
        await sv.refreshBootstrap({ silent: true });
        setChModal(null);
      }
    } catch (err) {
      setChErr(err.message || 'Could not save channel');
    } finally {
      setChBusy(false);
    }
  }

  async function handleDeleteChannel() {
    if (!chModal?.room || chBusy) return;
    setChBusy(true);
    setChErr('');
    try {
      const delId = chModal.room.id;
      await api.deleteChannel(space.id, delId);
      if (sv.activeRoomId === delId) sv.selectRoom(null);
      await sv.refreshBootstrap({ silent: true });
      setChModal(null);
    } catch (err) {
      setChErr(err.message || 'Could not delete channel');
    } finally {
      setChBusy(false);
    }
  }

  function openInfoModal() {
    setInfoErr('');
    setEditName(space.name || '');
    setEditIcon(space.icon || '🌀');
    setAddMemberIds([]);
    setConfirmLeaveSpace(false);
    setConfirmDeleteSpace(false);
    setInfoOpen(true);
  }

  async function saveSpaceMeta(e) {
    e.preventDefault();
    if (!editName.trim() || infoBusy) return;
    setInfoBusy(true);
    setInfoErr('');
    try {
      await api.updateSpace(space.id, { name: editName.trim(), icon: editIcon });
      await sv.refreshBootstrap({ silent: true });
    } catch (err) {
      setInfoErr(err.message || 'Update failed');
    } finally {
      setInfoBusy(false);
    }
  }

  async function handleAddMembers() {
    if (!addMemberIds.length || infoBusy) return;
    setInfoBusy(true);
    setInfoErr('');
    try {
      await api.addSpaceMembers(space.id, addMemberIds);
      setAddMemberIds([]);
      await sv.refreshBootstrap({ silent: true });
    } catch (err) {
      setInfoErr(err.message || 'Could not add members');
    } finally {
      setInfoBusy(false);
    }
  }

  async function handleLeaveSpace() {
    if (infoBusy) return;
    setInfoBusy(true);
    try {
      await api.leaveSpace(space.id);
      setInfoOpen(false);
      sv.selectRoom(null);
      onBack?.();
      await sv.refreshBootstrap({ silent: true });
    } catch (err) {
      setInfoErr(err.message || 'Leave failed');
    } finally {
      setInfoBusy(false);
    }
  }

  async function handleDeleteSpace() {
    if (infoBusy) return;
    setInfoBusy(true);
    try {
      await api.deleteSpace(space.id);
      setInfoOpen(false);
      sv.selectRoom(null);
      onBack?.();
      await sv.refreshBootstrap({ silent: true });
    } catch (err) {
      setInfoErr(err.message || 'Delete failed');
    } finally {
      setInfoBusy(false);
    }
  }

  return (
    <div className="v3-circle-hub">
      <div className="v3-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: 1 }}>
          <button type="button" className="v3-icon-btn" onClick={onBack} aria-label="Back to Chats" title="Back to Chats">
            <ArrowLeft size={16} />
          </button>
          <div className="v3-circle-badge-lg">{space.icon || '🌀'}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 750, fontSize: '0.98rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {space.name}
            </div>
            <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
              <OdometerNumber value={space.members?.length || 1} /> member{(space.members?.length || 1) === 1 ? '' : 's'} · {channels.length} channel{channels.length === 1 ? '' : 's'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          {isAdmin && (
            <button type="button" className="v3-icon-btn" onClick={() => openCreateChannel('text')} title="New Channel" aria-label="New Channel">
              <Plus size={16} />
            </button>
          )}
          <button type="button" className="v3-icon-btn" onClick={openInfoModal} title="Circle Settings & Members" aria-label="Circle Settings">
            <Settings size={15} />
          </button>
        </div>
      </div>

      <div className="v3-room-list">
        <div className="v3-circle-cat-row">
          <span>TEXT CHANNELS</span>
          {isAdmin && (
            <button type="button" className="v3-circle-cat-add" onClick={() => openCreateChannel('text')}>
              + Add
            </button>
          )}
        </div>

        {textChannels.length === 0 && (
          <div className="v3-muted-hint" style={{ padding: '10px 8px' }}>No text channels yet</div>
        )}

        {textChannels.map((ch) => {
          const active = sv.activeRoomId === ch.id;
          const isAnn = ch.channel_mode === 'announcement';
          const isRest = ch.channel_mode === 'restricted';
          return (
            <div key={ch.id} className={`v3-channel-row ${active ? 'active' : ''}`}>
              <button
                type="button"
                className="v3-channel-main-btn"
                onClick={() => onSelectRoom?.(ch.id)}
              >
                <span className="v3-channel-ico">
                  {isAnn ? <Megaphone size={15} color="var(--accent-solid)" /> : isRest ? <Lock size={15} color="#38bdf8" /> : <Hash size={15} />}
                </span>
                <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className="v3-room-title" style={{ fontSize: '0.9rem' }}>{ch.name}</span>
                    {isAnn && <span className="v3-channel-tag">Read-Only</span>}
                    {isRest && <span className="v3-channel-tag restricted">Restricted</span>}
                  </div>
                  <div className="v3-room-preview" style={{ fontSize: '0.76rem' }}>
                    {ch.lastMsg?.text || (isAnn ? 'Admins post announcements here' : 'No messages yet')}
                  </div>
                </div>
                {ch.unread_count > 0 && <span className="v3-unread-badge"><OdometerNumber value={ch.unread_count} /></span>}
              </button>
              {isAdmin && (
                <button
                  type="button"
                  className="v3-icon-btn"
                  style={{ width: 28, height: 28, borderRadius: 9 }}
                  onClick={() => openEditChannel(ch)}
                  title="Edit Channel"
                  aria-label="Edit Channel"
                >
                  <Edit3 size={13} />
                </button>
              )}
            </div>
          );
        })}

        <div className="v3-circle-cat-row" style={{ marginTop: 10 }}>
          <span>VOICE LOUNGES</span>
          {isAdmin && (
            <button type="button" className="v3-circle-cat-add" onClick={() => openCreateChannel('voice')}>
              + Add
            </button>
          )}
        </div>

        {voiceChannels.length === 0 && (
          <div className="v3-muted-hint" style={{ padding: '10px 8px' }}>No voice lounges yet</div>
        )}

        {voiceChannels.map((ch) => {
          const participants = Array.isArray(sv.voiceByRoom?.[ch.id]) ? sv.voiceByRoom[ch.id] : [];
          const joinedHere = activeLoungeRoomId === ch.id;
          return (
            <div key={ch.id} className={`v3-channel-row voice ${joinedHere ? 'active' : ''}`} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="v3-channel-main-btn"
                  onClick={() => onJoinVoiceLounge?.({ roomId: ch.id, spaceId: space.id, spaceName: space.name, channelName: ch.name })}
                >
                  <span className="v3-channel-ico">
                    <Volume2 size={15} color={joinedHere || participants.length ? 'var(--success)' : 'currentColor'} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className="v3-room-title" style={{ fontSize: '0.9rem' }}>{ch.name}</span>
                      {ch.channel_mode === 'restricted' && <span className="v3-channel-tag restricted">Restricted</span>}
                    </div>
                    <div className="v3-room-preview" style={{ fontSize: '0.75rem' }}>
                      {participants.length > 0
                        ? `${participants.length} in lounge`
                        : 'Tap to join voice'}
                    </div>
                  </div>
                  <span className={`v3-lounge-pill ${joinedHere ? 'joined' : ''}`}>
                    {joinedHere ? 'Live' : 'Join'}
                  </span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    className="v3-icon-btn"
                    style={{ width: 28, height: 28, borderRadius: 9 }}
                    onClick={() => openEditChannel(ch)}
                    title="Edit Lounge"
                    aria-label="Edit Lounge"
                  >
                    <Edit3 size={13} />
                  </button>
                )}
              </div>

              {participants.length > 0 && (
                <div className="v3-lounge-roster">
                  {participants.map((p) => (
                    <div key={p.userId} role="button" tabIndex={0} onClick={(e) => { setCardOrigin(captureOriginRect(e.currentTarget)); const found = (space.members || []).find((m) => m.id === p.userId); setCardMember(found || { id: p.userId, display_name: p.displayName, username: '', avatar_url: p.avatarUrl, bio: 'Available' }); }} className="v3-lounge-user" style={{ cursor: 'pointer' }}>
                      <Avatar src={p.avatarUrl} name={p.displayName} size={22} radius={7} style={{ fontSize: '0.62rem' }} />
                      <span>{p.displayName}</span>
                      {p.muted && <MicOff size={11} color="var(--danger)" />}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Create / Edit Channel Sheet */}
      <GlassSheet
        open={!!chModal}
        onClose={() => setChModal(null)}
        title={chModal?.mode === 'edit' ? `Edit #${chModal?.room?.name}` : 'Create Channel'}
      >
        {chModal && (
          <form onSubmit={saveChannel} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {chModal.mode === 'create' && (
              <div style={{ display: 'flex', gap: 8 }}>
                <GlassButton variant={chType === 'text' ? 'primary' : 'default'} onClick={() => setChType('text')} style={{ flex: 1 }}>
                  <Hash size={14} /> Text Channel
                </GlassButton>
                <GlassButton variant={chType === 'voice' ? 'primary' : 'default'} onClick={() => setChType('voice')} style={{ flex: 1 }}>
                  <Volume2 size={14} /> Voice Lounge
                </GlassButton>
              </div>
            )}

            <div>
              <div className="v3-micro-label">CHANNEL NAME</div>
              <input
                type="text"
                className="v3-input"
                placeholder={chType === 'voice' ? 'e.g. Chill Lounge' : 'e.g. weekend-plans'}
                value={chName}
                onChange={(e) => setChName(e.target.value)}
                maxLength={36}
                autoFocus
              />
            </div>

            <div>
              <div className="v3-micro-label">CHANNEL MODE</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button
                  type="button"
                  className={`v3-fx-pill ${chMode === 'standard' ? 'active' : ''}`}
                  onClick={() => setChMode('standard')}
                >
                  <span>💬 Standard (All members)</span>
                  <strong>{chMode === 'standard' ? 'ON' : 'OFF'}</strong>
                </button>
                {chType === 'text' && (
                  <button
                    type="button"
                    className={`v3-fx-pill ${chMode === 'announcement' ? 'active' : ''}`}
                    onClick={() => setChMode('announcement')}
                  >
                    <span>📢 Announcements (Admin-only post)</span>
                    <strong>{chMode === 'announcement' ? 'ON' : 'OFF'}</strong>
                  </button>
                )}
                <button
                  type="button"
                  className={`v3-fx-pill ${chMode === 'restricted' ? 'active' : ''}`}
                  onClick={() => setChMode('restricted')}
                >
                  <span>🔒 Member-Restricted Sub-Channel</span>
                  <strong>{chMode === 'restricted' ? 'ON' : 'OFF'}</strong>
                </button>
              </div>
            </div>

            {chMode === 'restricted' && (
              <div>
                <div className="v3-micro-label">ALLOWED MEMBERS (OWNER &amp; ADMINS ALWAYS INCLUDED)</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 160, overflowY: 'auto' }}>
                  {(space.members || []).filter((m) => m.role !== 'owner' && m.role !== 'admin').map((m) => {
                    const checked = chAllowed.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className={`v3-room-item ${checked ? 'active' : ''}`}
                        style={{ border: '1px solid var(--border-glass)', padding: '7px 10px' }}
                        onClick={() => setChAllowed((prev) => (prev.includes(m.id) ? prev.filter((id) => id !== m.id) : [...prev, m.id]))}
                      >
                        <div className="v3-room-main">
                          <div className="v3-room-title" style={{ fontSize: '0.84rem' }}>{m.display_name}</div>
                        </div>
                        {checked && <Check size={14} color="var(--accent-solid)" className="v3-check-draw" />}
                      </button>
                    );
                  })}
                  {(space.members || []).filter((m) => m.role !== 'owner' && m.role !== 'admin').length === 0 && (
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Only admins/owner are in this Circle right now.</div>
                  )}
                </div>
              </div>
            )}

            {chErr && <div style={{ color: 'var(--danger)', fontSize: '0.8rem' }}>{chErr}</div>}

            <GlassButton type="submit" variant="primary" disabled={chBusy || !chName.trim()}>
              {chBusy ? 'Saving...' : (chModal.mode === 'edit' ? 'Save Channel' : 'Create Channel')}
            </GlassButton>

            {chModal.mode === 'edit' && channels.length > 1 && (
              !confirmDeleteChannel ? (
                <GlassButton type="button" variant="danger" onClick={() => setConfirmDeleteChannel(true)}>
                  <Trash2 size={14} /> Delete Channel
                </GlassButton>
              ) : (
                <GlassButton type="button" variant="danger" disabled={chBusy} onClick={handleDeleteChannel}>
                  <Trash2 size={14} /> Confirm Delete #{chModal.room?.name}
                </GlassButton>
              )
            )}
          </form>
        )}
      </GlassSheet>

      {/* Circle Settings & Members Sheet */}
      <GlassSheet open={infoOpen} onClose={() => setInfoOpen(false)} title={`${space.icon || '🌀'} ${space.name}`}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxHeight: '72dvh', overflowY: 'auto' }}>
          {infoErr && <div style={{ color: 'var(--danger)', fontSize: '0.8rem' }}>{infoErr}</div>}

          {isAdmin && (
            <form onSubmit={saveSpaceMeta} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="v3-micro-label">CIRCLE IDENTITY</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {CIRCLE_ICONS.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    className={`v3-chip ${editIcon === ic ? 'active' : ''}`}
                    style={{ fontSize: '1rem', padding: '4px 9px' }}
                    onClick={() => setEditIcon(ic)}
                  >
                    {ic}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  className="v3-input"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  maxLength={40}
                  placeholder="Circle name"
                />
                <GlassButton type="submit" variant="primary" disabled={infoBusy || !editName.trim()}>Save</GlassButton>
              </div>
            </form>
          )}

          {mySpaceMember && (
            <div className="v3-house-row" style={{ justifyContent: 'space-between', border: '1px solid var(--border-glass)', borderRadius: 12, padding: '8px 10px' }}>
              <div role="button" tabIndex={0} onClick={(e) => { setCardOrigin(captureOriginRect(e.currentTarget)); setCardMember(mySpaceMember); }} style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: 1, cursor: 'pointer' }}>
                <Avatar src={mySpaceMember.avatar_url} name={mySpaceMember.display_name} size={34} radius={10} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.84rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {mySpaceMember.display_name}{mySpaceMember.has_circle_profile && <span style={{ fontSize: '0.58rem', fontWeight: 700, padding: '1px 5px', borderRadius: 6, background: 'rgba(128,128,128,0.18)', color: 'var(--accent-solid)', marginLeft: 6 }}>CIRCLE</span>}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>My Profile in This Circle</div>
                </div>
              </div>
              <GlassButton type="button" style={{ padding: '5px 10px', fontSize: '0.75rem' }} onClick={() => openProfileEditor(mySpaceMember)}>
                <Edit3 size={12} /> Edit
              </GlassButton>
            </div>
          )}

          <div>
            <div className="v3-micro-label">MEMBERS (<OdometerNumber value={space.members?.length || 0} />)</div>
            {reassignNotice && <div style={{ fontSize: '0.76rem', color: 'var(--accent-solid)', marginBottom: 6, fontWeight: 600 }}>{reassignNotice}</div>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(space.members || []).map((m) => (
                <div key={m.id} className="v3-house-row" style={{ justifyContent: 'space-between' }}>
                  <div role="button" tabIndex={0} onClick={(e) => { setCardOrigin(captureOriginRect(e.currentTarget)); setCardMember(m); }} style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: 1, cursor: 'pointer' }}>
                    <Avatar src={m.avatar_url} name={m.display_name} size={32} radius={10} style={{ fontSize: '0.76rem' }} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 650, fontSize: '0.85rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {m.display_name} {m.id === sv.me?.id ? '(You)' : ''}{m.is_placeholder && <span style={{ fontSize: '0.62rem', fontWeight: 700, padding: '1px 5px', borderRadius: 6, background: 'rgba(128,128,128,0.18)', color: 'var(--accent-solid)', marginLeft: 6 }}>BLANK</span>}{m.has_circle_profile && <span style={{ fontSize: '0.58rem', fontWeight: 700, padding: '1px 5px', borderRadius: 6, background: 'rgba(128,128,128,0.14)', color: 'var(--text-secondary)', marginLeft: 5 }}>CIRCLE</span>}
                      </div>
                      <div style={{ fontSize: '0.71rem', color: 'var(--text-secondary)' }}>
                        @{m.username} · {m.role === 'owner' ? 'Owner' : m.role === 'admin' ? 'Admin' : 'Member'}
                      </div>
                    </div>
                  </div>
                  {(canEditMemberProfile(m) || (m.is_placeholder ? isAdmin : canReassignAny) || (isAdmin && m.role !== 'owner' && m.id !== sv.me?.id)) && (
                  <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                    {canEditMemberProfile(m) && (
                      <button type="button" className="v3-icon-btn" style={{ width: 28, height: 28 }} title="Edit Circle Profile" onClick={() => openProfileEditor(m)}>
                        <Edit3 size={13} />
                      </button>
                    )}
                    {(m.is_placeholder ? isAdmin : canReassignAny) && (
                      <button type="button" className="v3-icon-btn" style={{ width: 28, height: 28 }} title="Reassign Persona" onClick={() => openReassign(m)}>
                        <ArrowRightLeft size={13} />
                      </button>
                    )}
                    {isAdmin && m.role !== 'owner' && m.id !== sv.me?.id && (
                    <>
                      <button
                        type="button"
                        className="v3-icon-btn"
                        style={{ width: 28, height: 28 }}
                        title={m.role === 'admin' ? 'Demote to Member' : 'Promote to Admin'}
                        onClick={async () => {
                          await api.setSpaceMemberRole(space.id, m.id, m.role === 'admin' ? 'member' : 'admin');
                          await sv.refreshBootstrap({ silent: true });
                        }}
                      >
                        <Shield size={13} color={m.role === 'admin' ? 'var(--accent-solid)' : 'currentColor'} />
                      </button>
                      <button
                        type="button"
                        className="v3-icon-btn"
                        style={{ width: 28, height: 28 }}
                        title="Remove Member"
                        onClick={async () => {
                          await api.removeSpaceMember(space.id, m.id);
                          await sv.refreshBootstrap({ silent: true });
                        }}
                      >
                        <Trash2 size={13} color="var(--danger)" />
                      </button>
                    </>
                  )}
                  </div>
                )}
                </div>
              ))}
            </div>
          </div>

          {isAdmin && nonMemberContacts.length > 0 && (
            <div>
              <div className="v3-micro-label">INVITE CONTACTS TO CIRCLE</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 150, overflowY: 'auto' }}>
                {nonMemberContacts.map((u) => {
                  const picked = addMemberIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      className={`v3-room-item ${picked ? 'active' : ''}`}
                      style={{ border: '1px solid var(--border-glass)', padding: '7px 10px' }}
                      onClick={() => setAddMemberIds((prev) => (prev.includes(u.id) ? prev.filter((id) => id !== u.id) : [...prev, u.id]))}
                    >
                      <div className="v3-room-main">
                        <div className="v3-room-title" style={{ fontSize: '0.84rem' }}>{u.display_name}{u.is_placeholder ? ' (Blank)' : ''}</div>
                        <div className="v3-room-preview">@{u.username}</div>
                      </div>
                      {picked && <Check size={14} color="var(--accent-solid)" className="v3-check-draw" />}
                    </button>
                  );
                })}
              </div>
              {addMemberIds.length > 0 && (
                <GlassButton type="button" variant="primary" style={{ marginTop: 8, width: '100%' }} disabled={infoBusy} onClick={handleAddMembers}>
                  <UserPlus size={14} /> Add {addMemberIds.length} Member{addMemberIds.length > 1 ? 's' : ''}
                </GlassButton>
              )}
            </div>
          )}

          {sv.privateUnlocked && (
            <GlassButton
              type="button"
              disabled={infoBusy}
              onClick={async () => {
                setInfoBusy(true);
                try {
                  await api.moveToVault('space', space.id, !space.is_private, sv.privateToken);
                  setInfoOpen(false);
                  sv.setActiveSpaceId(null);
                  sv.selectRoom(null);
                  await sv.refreshBootstrap({ silent: true });
                  await sv.refreshPrivateBootstrap();
                } finally { setInfoBusy(false); }
              }}
            >
              <Lock size={14} /> {space.is_private ? 'Move Circle to Main Chats' : 'Move Circle to Private Sanctuary'}
            </GlassButton>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border-glass)', paddingTop: 10 }}>
            {!confirmLeaveSpace ? (
              <GlassButton type="button" variant="danger" onClick={() => setConfirmLeaveSpace(true)} disabled={infoBusy}>
                <LogOut size={14} /> Leave Circle
              </GlassButton>
            ) : (
              <GlassButton type="button" variant="danger" disabled={infoBusy} onClick={handleLeaveSpace}>
                <LogOut size={14} /> Confirm Leave Circle
              </GlassButton>
            )}
            {isOwner && (
              !confirmDeleteSpace ? (
                <GlassButton type="button" variant="danger" onClick={() => setConfirmDeleteSpace(true)}>
                  <Trash2 size={14} /> Delete Circle
                </GlassButton>
              ) : (
                <GlassButton type="button" variant="danger" disabled={infoBusy} onClick={handleDeleteSpace}>
                  <Trash2 size={14} /> Confirm Permanently Delete Circle
                </GlassButton>
              )
            )}
          </div>
        </div>
      </GlassSheet>

      {/* Reassign Persona Sheet */}
      <GlassSheet open={!!reassignTarget} onClose={() => setReassignTarget(null)} title="Reassign Persona">
        {reassignTarget && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: '72dvh', overflowY: 'auto' }}>
            <div className="v3-house-row" style={{ gap: 9 }}>
              <Avatar src={reassignTarget.avatar_url} name={reassignTarget.display_name} size={34} radius={10} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                  {reassignTarget.display_name}{reassignTarget.is_placeholder && <span style={{ fontSize: '0.62rem', fontWeight: 700, padding: '1px 5px', borderRadius: 6, background: 'rgba(128,128,128,0.18)', color: 'var(--accent-solid)', marginLeft: 6 }}>BLANK</span>}
                </div>
                <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>@{reassignTarget.username}</div>
              </div>
            </div>
            {!reassignTarget.is_placeholder && (
              <div style={{ fontSize: '0.74rem', color: 'var(--danger)', padding: '8px 10px', borderRadius: 10, border: '1px solid var(--danger)' }}>
                Moves this member&apos;s messages &amp; activity in this Circle only (other Circles &amp; DMs stay untouched).
              </div>
            )}
            {reassignCandidates.length > 0 && (
              <div>
                <div className="v3-micro-label">EXISTING USERS</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {reassignCandidates.map((u) => {
                    const active = reassignIdentifier === u.id;
                    return (
                      <button key={u.id} type="button" onClick={() => setReassignIdentifier(u.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 9px', borderRadius: 999, border: active ? '1px solid var(--accent-solid)' : '1px solid var(--border-glass)', background: active ? 'rgba(128,128,128,0.22)' : 'transparent', color: 'var(--text-primary)', fontSize: '0.76rem', cursor: 'pointer' }}>
                        <Avatar src={u.avatar_url} name={u.display_name} size={20} radius={6} />
                        <span>{u.display_name}{u.id === sv.me?.id ? ' (You)' : u.is_placeholder ? ' (Blank)' : ''}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="v3-micro-label">OR @USERNAME / USER ID</div>
              <input className="v3-input" placeholder="@username or User ID..." value={reassignIdentifier} onChange={(e) => setReassignIdentifier(e.target.value)} />
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.76rem', color: 'var(--text-secondary)', cursor: reassignTarget.role === 'owner' ? 'not-allowed' : 'pointer' }}>
                <input type="checkbox" checked={reassignTarget.role === 'owner' ? true : reassignKeepSource} disabled={reassignTarget.role === 'owner'} onChange={(e) => setReassignKeepSource(e.target.checked)} />
                <span>Keep original member in this Circle{reassignTarget.role === 'owner' ? ' (Owner always stays)' : ''}</span>
              </label>
              <GlassButton type="button" variant="primary" disabled={reassignBusy || !reassignIdentifier.trim()} onClick={() => submitReassign('user')}>
                {reassignBusy ? 'Reassigning...' : 'Reassign in This Circle'}
              </GlassButton>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border-glass)', paddingTop: 10 }}>
              <div className="v3-micro-label">BLANK / FUTURE USER</div>
              <input className="v3-input" placeholder="Label for blank profile..." value={reassignBlankName} onChange={(e) => setReassignBlankName(e.target.value)} />
              <div style={{ display: 'flex', gap: 8 }}>
                {reassignTarget.is_placeholder && (
                  <GlassButton type="button" style={{ flex: 1 }} disabled={reassignBusy || !reassignBlankName.trim()} onClick={() => submitReassign('rename_blank')}>
                    Rename Blank Label
                  </GlassButton>
                )}
                <GlassButton type="button" style={{ flex: 1 }} disabled={reassignBusy || !reassignBlankName.trim()} onClick={() => submitReassign('new_blank')}>
                  Split / New Blank Profile
                </GlassButton>
              </div>
            </div>
            {reassignErr && <div style={{ color: 'var(--danger)', fontSize: '0.78rem' }}>{reassignErr}</div>}
          </div>
        )}
      </GlassSheet>

      {/* Member Profile Card (Discord-Style) */}
      <MemberProfileCard member={liveCardMember} origin={cardOrigin} onClose={() => setCardMember(null)} canEdit={canEditMemberProfile(liveCardMember)} canReassign={!!(liveCardMember && (liveCardMember.is_placeholder ? isAdmin : canReassignAny))} onEdit={openProfileEditor} onReassign={openReassign} />

      {/* Per-Circle Profile Editor Sheet */}
      <GlassSheet open={!!liveProfileTarget} onClose={() => setProfileTarget(null)} title={liveProfileTarget?.id === sv.me?.id ? 'My Circle Profile' : 'Edit Circle Persona'}>
        {liveProfileTarget && (
          <form onSubmit={saveCircleProfile} style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: '74dvh', overflowY: 'auto' }}>
            <input ref={profAvatarRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { if (isLeanApp()) handleCircleAvatarConfirm(f); else setProfStudio({ open: true, file: f }); } }} />
            <input ref={profBannerRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" style={{ display: 'none' }} onChange={handleCircleBannerPick} />
            <div style={{ position: 'relative', borderRadius: 14, overflow: 'hidden', height: 96, background: liveProfileTarget.banner_url ? 'transparent' : 'linear-gradient(135deg, var(--accent-solid), rgba(128,128,128,0.28))' }}>
              {liveProfileTarget.banner_url && <img src={liveProfileTarget.banner_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
              <div style={{ position: 'absolute', right: 8, bottom: 8, display: 'flex', gap: 6 }}>
                <GlassButton type="button" disabled={profBusy} onClick={() => profBannerRef.current?.click()} style={{ padding: '4px 9px', fontSize: '0.72rem' }}><Image size={12} /> Banner</GlassButton>
                {liveProfileTarget.profile_banner_url && <GlassButton type="button" variant="danger" disabled={profBusy} onClick={() => clearCircleMedia('banner')} style={{ padding: '4px 7px' }} aria-label="Reset Circle Banner" title="Reset Circle Banner"><Trash2 size={12} /></GlassButton>}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Avatar src={liveProfileTarget.avatar_url} name={liveProfileTarget.display_name} size={50} radius={14} />
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <GlassButton type="button" disabled={profBusy} onClick={() => profAvatarRef.current?.click()} style={{ padding: '5px 10px', fontSize: '0.75rem' }}><Camera size={12} /> Circle Avatar</GlassButton>
                {liveProfileTarget.profile_avatar_url && <GlassButton type="button" variant="danger" disabled={profBusy} onClick={() => clearCircleMedia('avatar')} style={{ padding: '5px 8px' }} title="Reset Circle Avatar"><Trash2 size={12} /></GlassButton>}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="v3-micro-label">CIRCLE DISPLAY NAME</div>
              <input className="v3-input" maxLength={50} placeholder={liveProfileTarget.global_display_name || liveProfileTarget.display_name} value={profName} onChange={(e) => setProfName(e.target.value)} />
              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Shown only inside {space.name}. Leave blank to use global name.</div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="v3-micro-label">CIRCLE BIO</div>
              <textarea className="v3-input" rows={3} maxLength={140} placeholder="Bio shown only inside this Circle..." value={profBio} onChange={(e) => setProfBio(e.target.value)} />
            </div>
            <GlassButton type="submit" variant="primary" disabled={profBusy}>{profBusy ? 'Saving...' : 'Save Circle Profile'}</GlassButton>
            {profNotice && <div style={{ color: 'var(--accent-solid)', fontSize: '0.78rem', fontWeight: 600 }}>{profNotice}</div>}
            {profErr && <div style={{ color: 'var(--danger)', fontSize: '0.78rem' }}>{profErr}</div>}
          </form>
        )}
      </GlassSheet>

      {!isLeanApp() && <AvatarStudioModal
        open={profStudio.open}
        file={profStudio.file}
        targetLabel={liveProfileTarget ? `${liveProfileTarget.display_name} (${space.name})` : 'Circle Avatar'}
        onCancel={() => setProfStudio({ open: false, file: null })}
        onConfirm={handleCircleAvatarConfirm}
      />}
    </div>
  );
}
