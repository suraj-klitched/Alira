import React, { useEffect, useState } from 'react';
import { LogOut, Trash2 } from 'lucide-react';
import { api, apiFetch } from '../../lib/api';
import { GlassButton } from '../ui/GlassControls';

export function SettingsSessionsTab() {
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);

  function loadSessions() {
    setSessionsLoading(true);
    api.getSessions().then((d) => setSessions(d.sessions || [])).catch(() => {}).finally(() => setSessionsLoading(false));
  }

  useEffect(() => { loadSessions(); }, []);

  async function revokeSession(sid) {
    try {
      await api.revokeSession(sid);
      setSessions((prev) => prev.filter((s) => s.id !== sid));
    } catch {}
  }

  async function handleLogout(all = false) {
    try {
      let endpoint = '';
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager?.getSubscription();
        if (sub) {
          endpoint = sub.endpoint || '';
          await sub.unsubscribe().catch(() => {});
        }
      }
      if (all) await api.logoutAll();
      else await apiFetch('/auth/logout', { method: 'POST', body: { endpoint } });
      window.location.href = '/';
    } catch {}
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' }}>
        <div className="v3-settings-group-label" style={{ padding: 0 }}>SIGNED-IN DEVICES ({sessions.length})</div>
        <GlassButton type="button" disabled={sessionsLoading} onClick={loadSessions} style={{ padding: '4px 10px', fontSize: '0.72rem' }}>
          {sessionsLoading ? 'Syncing...' : 'Refresh'}
        </GlassButton>
      </div>
      <div className="v3-settings-group">
        {sessionsLoading && sessions.length === 0 ? (
          <div className="v3-settings-card-inner" style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Loading active sessions...</div>
        ) : sessions.length === 0 ? (
          <div className="v3-settings-card-inner" style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>No active sessions found. Tap Refresh to sync.</div>
        ) : sessions.map((s) => (
          <div key={s.id} className="v3-settings-field-row">
            <div>
              <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>
                {s.device} {s.isCurrent && <span style={{ color: 'var(--success)', fontSize: '0.74rem' }}>· This device</span>}
              </div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Active {new Date(s.last_active).toLocaleString()}</div>
            </div>
            {!s.isCurrent && (
              <GlassButton variant="danger" onClick={() => revokeSession(s.id)} style={{ padding: '6px 9px' }}>
                <Trash2 size={14} />
              </GlassButton>
            )}
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        <GlassButton variant="danger" onClick={() => handleLogout(false)} style={{ flex: 1 }}>
          <LogOut size={15} /> Sign Out
        </GlassButton>
        <GlassButton variant="danger" onClick={() => handleLogout(true)} style={{ flex: 1 }}>
          Sign Out All
        </GlassButton>
      </div>
    </div>
  );
}
