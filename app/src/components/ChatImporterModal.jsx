import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileArchive,
  FileText,
  Hash,
  Loader2,
  Minimize2,
  Server,
  Upload,
  UserPlus,
  Users
} from 'lucide-react';
import { api } from '../lib/api';
import { GlassButton, GlassCard, GlassSelect, GlassSheet, PillSwitch } from './ui/GlassControls';

const CIRCLE_ICONS = ['🌀', '💬', '🎮', '🔥', '🏠', '🎬', '🛡️', '✨'];

export function ChatImporterModal({ open, onClose, room = null, initialFile = null, sv, onImported, inline = false }) {
  const [importMode, setImportMode] = useState('single'); // 'single' | 'server'
  const [pickedRoomId, setPickedRoomId] = useState('');
  const [step, setStep] = useState('pick'); // 'pick' | 'map' | 'progress' | 'done'
  const [busy, setBusy] = useState(false);
  const [uploadPct, setUploadPct] = useState(null);
  const [err, setErr] = useState('');

  const [preview, setPreview] = useState(null);
  const [mapping, setMapping] = useState({});
  const [includeMedia, setIncludeMedia] = useState(true);

  // Server -> Circle options
  const [targetMode, setTargetMode] = useState('new'); // 'new' | 'existing'
  const [spaceName, setSpaceName] = useState('');
  const [spaceIcon, setSpaceIcon] = useState('🌀');
  const [targetSpaceId, setTargetSpaceId] = useState('');
  const [makePrivate, setMakePrivate] = useState(false);

  // Quick blank DM creator for Single Chat mode
  const [blankName, setBlankName] = useState('');
  const [blankBusy, setBlankBusy] = useState(false);

  // Active background job ID
  const [activeJobId, setActiveJobId] = useState('');

  const fileRef = useRef(null);
  const serverFileRef = useRef(null);
  const loadedInitRef = useRef(null);

  const selectableRooms = useMemo(() => {
    const all = [
      ...(sv?.rooms || []),
      ...(sv?.privateUnlocked ? (sv?.privateRooms || []) : [])
    ].filter((r) => r.channel_type !== 'voice');
    const spacesById = new Map(
      [...(sv?.spaces || []), ...(sv?.privateUnlocked ? (sv?.privateSpaces || []) : [])].map((s) => [s.id, s])
    );
    return all.map((r) => {
      const sp = r.space_id ? spacesById.get(r.space_id) : null;
      const label = sp ? `${sp.icon || '🌀'} ${sp.name} · #${r.name}` : (r.title || r.name);
      return { ...r, _selectLabel: label };
    });
  }, [sv?.rooms, sv?.privateRooms, sv?.spaces, sv?.privateSpaces, sv?.privateUnlocked]);

  const adminCircles = useMemo(() => {
    return [
      ...(sv?.spaces || []),
      ...(sv?.privateUnlocked ? (sv?.privateSpaces || []) : [])
    ].filter((sp) => sp.is_admin);
  }, [sv?.spaces, sv?.privateSpaces, sv?.privateUnlocked]);

  const targetRoom = useMemo(
    () => room || selectableRooms.find((r) => r.id === pickedRoomId) || selectableRooms[0] || null,
    [room, selectableRooms, pickedRoomId]
  );

  const singleMemberOpts = useMemo(() => {
    const members = targetRoom?.members || [];
    const opts = members.map((m) => ({ value: m.id, label: `${m.display_name}${m.is_placeholder ? ' (Blank)' : ` (@${m.username})`}` }));
    opts.push({ value: '__new_placeholder__', label: '+ Create Blank User (attach ID later)' });
    opts.push({ value: '__skip__', label: 'Skip messages from this sender' });
    return opts;
  }, [targetRoom?.members]);

  const serverMemberOpts = useMemo(() => {
    const users = (sv?.users || []).map((u) => ({
      value: u.id,
      label: `${u.display_name}${u.is_placeholder ? ' (Blank)' : ` (@${u.username})`}`
    }));
    users.push({ value: '__new_placeholder__', label: '+ Create Blank User (attach ID later)' });
    users.push({ value: '__skip__', label: 'Skip messages from this sender' });
    return users;
  }, [sv?.users]);

  const activeJob = useMemo(
    () => (activeJobId ? (sv?.importJobs || []).find((j) => j.id === activeJobId) || null : null),
    [activeJobId, sv?.importJobs]
  );

  useEffect(() => {
    if (activeJob && step === 'progress' && activeJob.status === 'done') {
      setStep('done');
      onImported?.(activeJob);
    } else if (activeJob && step === 'progress' && activeJob.status === 'error') {
      setErr(activeJob.error || 'Import failed');
      setStep('map');
    }
  }, [activeJob, step, onImported]);

  useEffect(() => {
    if (!open) {
      setStep('pick');
      setBusy(false);
      setUploadPct(null);
      setErr('');
      setPreview(null);
      setMapping({});
      setActiveJobId('');
      loadedInitRef.current = null;
      return;
    }
    if (room) setImportMode('single');
    if (!room && !pickedRoomId) {
      const def = sv?.activeRoomId || selectableRooms[0]?.id || '';
      if (def) setPickedRoomId(def);
    }
    if (!targetSpaceId && adminCircles[0]?.id) {
      setTargetSpaceId(adminCircles[0].id);
    }
    if (initialFile && loadedInitRef.current !== initialFile) {
      loadedInitRef.current = initialFile;
      analyzeSingleFile(initialFile);
    }
  }, [open, initialFile]); // eslint-disable-line react-hooks/exhaustive-deps

  function autoMapParticipants(participants, poolUsers) {
    const initMap = {};
    for (const p of participants || []) {
      const low = String(p.name || '').trim().toLowerCase();
      const exact = poolUsers.find(
        (m) =>
          String(m.display_name || '').trim().toLowerCase() === low ||
          String(m.username || '').trim().toLowerCase() === low
      );
      const partial = !exact && low
        ? poolUsers.find((m) => {
            const dn = String(m.display_name || '').trim().toLowerCase();
            return dn && (dn.includes(low) || low.includes(dn.split(' ')[0]));
          })
        : null;
      initMap[p.name] = exact?.id || partial?.id || '__new_placeholder__';
    }
    return initMap;
  }

  async function createQuickBlankDm(e) {
    e.preventDefault();
    if (!blankName.trim() || blankBusy) return;
    setBlankBusy(true);
    setErr('');
    try {
      const res = await api.createPlaceholderContact(blankName.trim(), true, !!sv?.privateUnlocked, sv?.privateToken || '');
      await sv.refreshBootstrap({ silent: true });
      if (sv?.privateUnlocked) await sv.refreshPrivateBootstrap();
      if (res?.roomId) setPickedRoomId(res.roomId);
      setBlankName('');
    } catch (ex) {
      setErr(ex?.message || 'Could not create blank contact');
    } finally {
      setBlankBusy(false);
    }
  }

  async function analyzeSingleFile(file) {
    if (!file || !targetRoom?.id) return;
    setBusy(true);
    setUploadPct(0);
    setErr('');
    try {
      const data = await api.previewChatImport(targetRoom.id, file, (pct) => setUploadPct(pct));
      setPreview({ ...data, mode: 'single' });
      const members = targetRoom.members || [];
      setMapping(autoMapParticipants(data.participants, members));
      setStep('map');
    } catch (ex) {
      setErr(ex?.message || 'Could not parse chat export file.');
      setStep('pick');
    } finally {
      setBusy(false);
      setUploadPct(null);
    }
  }

  async function analyzeServerFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setBusy(true);
    setUploadPct(0);
    setErr('');
    try {
      const data = await api.previewDiscordServerImport(files, (pct) => setUploadPct(pct));
      setPreview({ ...data, mode: 'server' });
      setSpaceName(data.serverName || 'Imported Discord Server');
      setTargetMode('new');
      setMakePrivate(!!sv?.privateUnlocked);
      setMapping(autoMapParticipants(data.participants, sv?.users || []));
      setStep('map');
    } catch (ex) {
      setErr(ex?.message || 'Could not parse Discord server export.');
      setStep('pick');
    } finally {
      setBusy(false);
      setUploadPct(null);
    }
  }

  async function commitImport(e) {
    e?.preventDefault();
    if (!preview?.importId || busy) return;
    setBusy(true);
    setErr('');
    try {
      let res;
      if (preview.mode === 'server') {
        res = await api.commitDiscordServerImport({
          importId: preview.importId,
          targetMode,
          spaceId: targetMode === 'existing' ? targetSpaceId : '',
          spaceName: spaceName.trim() || preview.serverName || 'Imported Server',
          spaceIcon,
          isPrivate: makePrivate,
          senderMap: mapping,
          includeMedia
        }, sv?.privateToken || '');
      } else {
        if (!targetRoom?.id) throw new Error('Select a destination chat');
        res = await api.commitChatImport(targetRoom.id, {
          importId: preview.importId,
          senderMap: mapping,
          includeMedia
        });
      }
      if (res?.job) sv?.upsertImportJob?.(res.job);
      setActiveJobId(res?.jobId || '');
      setStep('progress');
    } catch (ex) {
      setErr(ex?.message || 'Import start failed');
    } finally {
      setBusy(false);
    }
  }

  const titleText = preview?.mode === 'server'
    ? `Import Server → ${targetMode === 'existing' ? 'Existing Circle' : (spaceName || 'New Circle')}`
    : targetRoom && importMode === 'single'
    ? `Import History → ${targetRoom._selectLabel || targetRoom.title || targetRoom.name}`
    : 'Import Chat & Server History';

  const body = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {err && (
          <div style={{ padding: '8px 11px', borderRadius: 10, background: 'rgba(239,68,68,0.14)', color: 'var(--danger)', fontSize: '0.8rem' }}>
            {err}
          </div>
        )}

        {step === 'pick' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            {!room && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <GlassButton
                  type="button"
                  variant={importMode === 'single' ? 'primary' : 'default'}
                  onClick={() => setImportMode('single')}
                  style={{ padding: '8px 10px', fontSize: '0.78rem' }}
                >
                  <FileText size={14} /> Single Chat / DM
                </GlassButton>
                <GlassButton
                  type="button"
                  variant={importMode === 'server' ? 'primary' : 'default'}
                  onClick={() => setImportMode('server')}
                  style={{ padding: '8px 10px', fontSize: '0.78rem' }}
                >
                  <Server size={14} /> Discord Server → Circle
                </GlassButton>
              </div>
            )}

            {importMode === 'single' ? (
              <>
                {!room && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div>
                      <div className="v3-micro-label">DESTINATION CHAT OR CIRCLE CHANNEL</div>
                      <GlassSelect
                        options={selectableRooms.map((r) => ({ value: r.id, label: r._selectLabel }))}
                        value={targetRoom?.id || ''}
                        onChange={setPickedRoomId}
                        placeholder="Select destination chat..."
                      />
                    </div>
                    <form onSubmit={createQuickBlankDm} style={{ display: 'flex', gap: 6 }}>
                      <input
                        className="v3-input"
                        style={{ flex: 1, fontSize: '0.8rem' }}
                        placeholder="Or create Blank DM contact (attach ID later)..."
                        value={blankName}
                        onChange={(e) => setBlankName(e.target.value)}
                      />
                      <GlassButton type="submit" disabled={blankBusy || !blankName.trim()} style={{ padding: '6px 10px', fontSize: '0.76rem' }}>
                        <UserPlus size={13} /> {blankBusy ? '...' : 'New Blank DM'}
                      </GlassButton>
                    </form>
                  </div>
                )}
                <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                  Import a <strong>WhatsApp</strong> (<code>.zip</code> / <code>.txt</code>), <strong>Discord</strong> (DM / Channel <code>.json</code> / <code>.zip</code> or GDPR package), <strong>Telegram</strong> (<code>.zip</code> / <code>result.json</code>), or <strong>Google Chat</strong> (<code>.zip</code> / <code>.json</code>) export into this chat. Existing messages stay untouched via SHA-256 deduplication.
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".zip,.txt,.json,application/zip,text/plain,application/json"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) analyzeSingleFile(f);
                  }}
                />
                <GlassButton
                  type="button"
                  variant="primary"
                  disabled={busy}
                  onClick={() => fileRef.current?.click()}
                  style={{ padding: '14px 16px' }}
                >
                  {busy ? <Loader2 size={16} className="v3-spin" /> : <Upload size={16} />}
                  {busy
                    ? (uploadPct !== null && uploadPct < 100
                        ? `Uploading ${uploadPct}%...`
                        : 'Extracting & Parsing Archive on Server...')
                    : 'Select .zip / .txt / .json Export'}
                </GlassButton>
              </>
            ) : (
              <>
                <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                  Upload an <strong>entire Discord Server export</strong> (a <code>.zip</code> containing all channel <code>.json</code> + media files, or select multiple channel <code>.json</code> files). All <code>#channel</code> names, categories, and media are retained inside a new or existing Circle.
                </div>
                <input
                  ref={serverFileRef}
                  type="file"
                  multiple
                  accept=".zip,.json,application/zip,application/json"
                  hidden
                  onChange={(e) => {
                    const list = e.target.files;
                    if (list && list.length) analyzeServerFiles(list);
                    e.target.value = '';
                  }}
                />
                <GlassButton
                  type="button"
                  variant="primary"
                  disabled={busy}
                  onClick={() => serverFileRef.current?.click()}
                  style={{ padding: '14px 16px' }}
                >
                  {busy ? <Loader2 size={16} className="v3-spin" /> : <Server size={16} />}
                  {busy
                    ? (uploadPct !== null && uploadPct < 100
                        ? `Uploading ${uploadPct}%...`
                        : 'Scanning Discord Channels & Media...')
                    : 'Select Server .zip or Multiple .json Files'}
                </GlassButton>
              </>
            )}

            {busy && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ height: 6, borderRadius: 99, background: 'var(--bg-glass-subtle)', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: uploadPct !== null && uploadPct < 100 ? `${Math.max(5, uploadPct)}%` : '100%',
                      height: '100%',
                      background: 'var(--accent-solid)',
                      opacity: uploadPct === 100 ? 0.72 : 1,
                      transition: 'width 180ms ease'
                    }}
                  />
                </div>
                <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
                  {uploadPct !== null && uploadPct < 100
                    ? `Uploading archive (${uploadPct}%)...`
                    : 'Upload complete — extracting & indexing channels/messages on server...'}
                </div>
              </div>
            )}
          </div>
        )}

        {step === 'map' && preview && (
          <form onSubmit={commitImport} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <GlassCard style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontWeight: 700, fontSize: '0.86rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {preview.mode === 'server' ? <Server size={15} color="var(--accent-solid)" /> : preview.isZip ? <FileArchive size={15} color="var(--accent-solid)" /> : <FileText size={15} color="var(--accent-solid)" />}
                  {preview.mode === 'server' ? `${preview.serverName} (${preview.channels?.length || 0} channels)` : `Detected: ${preview.formatLabel}`}
                </span>
                <span className="v3-chip active" style={{ fontSize: '0.7rem', padding: '2px 8px' }}>
                  SHA-256 Dedupe ON
                </span>
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                <strong>{preview.totalMessages}</strong> messages · <strong>{preview.mediaCount}</strong> media files found
              </div>
              {preview.mode === 'server' && preview.channels?.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, maxHeight: 74, overflowY: 'auto', marginTop: 2 }}>
                  {preview.channels.map((c) => (
                    <span key={c.key} className="v3-chip" style={{ fontSize: '0.68rem', padding: '2px 7px', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <Hash size={10} /> {c.name} ({c.msgCount})
                    </span>
                  ))}
                </div>
              )}
            </GlassCard>

            {preview.mode === 'server' && (
              <div className="v3-settings-group">
                <div className="v3-settings-card-inner" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <GlassButton
                      type="button"
                      variant={targetMode === 'new' ? 'primary' : 'default'}
                      onClick={() => setTargetMode('new')}
                      style={{ padding: '6px 8px', fontSize: '0.76rem' }}
                    >
                      New Circle
                    </GlassButton>
                    <GlassButton
                      type="button"
                      variant={targetMode === 'existing' ? 'primary' : 'default'}
                      disabled={adminCircles.length === 0}
                      onClick={() => setTargetMode('existing')}
                      style={{ padding: '6px 8px', fontSize: '0.76rem' }}
                    >
                      Existing Circle ({adminCircles.length})
                    </GlassButton>
                  </div>

                  {targetMode === 'new' ? (
                    <>
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        {CIRCLE_ICONS.map((ic) => (
                          <button
                            key={ic}
                            type="button"
                            className={`v3-chip ${spaceIcon === ic ? 'active' : ''}`}
                            style={{ fontSize: '0.95rem', padding: '3px 8px' }}
                            onClick={() => setSpaceIcon(ic)}
                          >
                            {ic}
                          </button>
                        ))}
                      </div>
                      <input
                        className="v3-input"
                        placeholder="New Circle Name..."
                        value={spaceName}
                        maxLength={40}
                        onChange={(e) => setSpaceName(e.target.value)}
                      />
                      {sv?.privateUnlocked && (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>Create inside Private Sanctuary</span>
                          <PillSwitch checked={makePrivate} onChange={setMakePrivate} label="Private Circle" />
                        </div>
                      )}
                    </>
                  ) : (
                    <GlassSelect
                      options={adminCircles.map((sp) => ({ value: sp.id, label: `${sp.icon || '🌀'} ${sp.name}` }))}
                      value={targetSpaceId}
                      onChange={setTargetSpaceId}
                      placeholder="Select Circle..."
                    />
                  )}
                </div>
              </div>
            )}

            <div>
              <div className="v3-settings-group-label" style={{ paddingTop: 0, display: 'flex', alignItems: 'center', gap: 5 }}>
                <Users size={12} /> MAP PARTICIPANTS ({preview.participants?.length || 0})
              </div>
              <div className="v3-settings-group" style={{ maxHeight: 205, overflowY: 'auto' }}>
                {(preview.participants || []).map((p) => (
                  <div key={p.name} className="v3-settings-field-row" style={{ gap: 10 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 650, fontSize: '0.83rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {p.name}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{p.count} messages</div>
                    </div>
                    <div style={{ width: 195 }}>
                      <GlassSelect
                        options={preview.mode === 'server' ? serverMemberOpts : singleMemberOpts}
                        value={mapping[p.name] || '__new_placeholder__'}
                        onChange={(v) => setMapping((prev) => ({ ...prev, [p.name]: v }))}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {preview.mediaCount > 0 && (
              <div className="v3-settings-group">
                <div className="v3-settings-field-row">
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>Import Media Attachments</div>
                    <div style={{ fontSize: '0.71rem', color: 'var(--text-secondary)' }}>EXIF &amp; GPS metadata stripped automatically</div>
                  </div>
                  <PillSwitch checked={includeMedia} onChange={setIncludeMedia} label="Import Media Attachments" />
                </div>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8 }}>
              <GlassButton type="button" disabled={busy} onClick={() => { setPreview(null); setStep('pick'); }} style={{ flex: 1 }}>
                Back
              </GlassButton>
              <GlassButton type="submit" variant="primary" disabled={busy} style={{ flex: 2 }}>
                {busy ? 'Starting...' : `Start Background Import (${preview.totalMessages})`}
              </GlassButton>
            </div>
          </form>
        )}

        {step === 'progress' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 0' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontWeight: 700, fontSize: '0.92rem', display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <Loader2 size={16} className="v3-spin" color="var(--accent-solid)" />
                Importing in Background...
              </span>
              <strong style={{ color: 'var(--accent-solid)', fontSize: '0.92rem' }}>{activeJob?.pct ?? 0}%</strong>
            </div>
            <div style={{ height: 8, borderRadius: 99, background: 'var(--bg-glass-subtle)', overflow: 'hidden' }}>
              <div
                style={{
                  width: `${Math.max(4, activeJob?.pct ?? 4)}%`,
                  height: '100%',
                  background: 'linear-gradient(90deg, var(--accent-start), var(--accent-end))',
                  transition: 'width 180ms ease'
                }}
              />
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <span>Processed {activeJob?.processedMessages || 0} / {activeJob?.totalMessages || preview?.totalMessages || 0}</span>
              <span>{activeJob?.importedCount || 0} imported · {activeJob?.mediaImported || 0} media · {activeJob?.skippedDuplicates || 0} dupes</span>
            </div>
            <GlassButton type="button" onClick={onClose}>
              <Minimize2 size={14} /> Run in Background (Continue Chatting)
            </GlassButton>
          </div>
        )}

        {step === 'done' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, textAlign: 'center', padding: '8px 0' }}>
            <CheckCircle2 size={36} color="var(--success)" style={{ margin: '0 auto' }} />
            <div style={{ fontWeight: 750, fontSize: '1rem' }}>Import Complete</div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Imported <strong>{activeJob?.importedCount || 0}</strong> messages ({activeJob?.mediaImported || 0} media files).
              {activeJob?.channelsCreated ? <><br />Created <strong>{activeJob.channelsCreated}</strong> new channels.</> : null}
              <br />Skipped <strong>{activeJob?.skippedDuplicates || 0}</strong> duplicates via SHA-256 check.
            </div>
            <GlassButton type="button" variant="primary" onClick={onClose}>
              Done
            </GlassButton>
          </div>
        )}
    </div>
  );

  if (inline) return body;

  return (
    <GlassSheet
      open={open}
      onClose={busy ? () => {} : onClose}
      title={titleText}
      zIndex={560}
    >
      {body}
    </GlassSheet>
  );
}
