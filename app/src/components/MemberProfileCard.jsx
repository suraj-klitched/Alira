import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowRightLeft, Edit3, X } from 'lucide-react';
import { useSkinMotion } from '../styles/motion';
import { Avatar, FloatingPortal, GlassButton } from './ui/GlassControls';

export function captureOriginRect(target) {
  if (!target || typeof target.getBoundingClientRect !== 'function') return null;
  const avatarEl = target.querySelector?.('.v3-avatar, img') || target;
  const r = avatarEl.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  return {
    x: Math.round(r.left + r.width / 2),
    y: Math.round(r.top + r.height / 2),
    w: Math.round(r.width),
    h: Math.round(r.height)
  };
}

export function MemberProfileCard({ member, origin = null, onClose, canEdit = false, canReassign = false, onEdit, onReassign, onViewAvatar = null, zIndex = 580 }) {
  const { springUi } = useSkinMotion();
  const reduced = useReducedMotion();
  const lastMemberRef = useRef(null);
  const lastOriginRef = useRef(null);
  if (member) {
    lastMemberRef.current = member;
    lastOriginRef.current = origin;
  }
  const shown = member || lastMemberRef.current;
  const activeOrigin = member ? origin : lastOriginRef.current;

  useEffect(() => {
    if (!member) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [member, onClose]);

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const dx = activeOrigin ? Math.max(-vw * 0.48, Math.min(vw * 0.48, activeOrigin.x - vw / 2)) : 0;
  const dy = activeOrigin ? Math.max(-vh * 0.48, Math.min(vh * 0.48, activeOrigin.y - vh / 2)) : 28;
  const initScale = activeOrigin ? Math.max(0.18, Math.min(0.45, Math.max(activeOrigin.w || 40, activeOrigin.h || 40) / 340)) : 0.88;

  const panelInitial = reduced
    ? { opacity: 0 }
    : { opacity: 0, x: dx, y: dy, scale: initScale, borderRadius: 48 };
  const panelAnimate = reduced
    ? { opacity: 1 }
    : { opacity: 1, x: 0, y: 0, scale: 1, borderRadius: 22 };
  const panelExit = reduced
    ? { opacity: 0, transition: { duration: 0.01 } }
    : { opacity: 0, x: dx * 0.65, y: dy * 0.65, scale: Math.max(0.26, initScale), borderRadius: 40, transition: { duration: 0.18, ease: 'easeIn' } };
  const panelTransition = reduced ? { duration: 0.01 } : springUi;

  return (
    <FloatingPortal>
      <AnimatePresence>
        {member && shown && (
          <motion.div
            className="v3-fab-card-backdrop"
            style={{ zIndex }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: reduced ? 0.01 : 0.18 } }}
            transition={{ duration: reduced ? 0.01 : 0.18 }}
            onClick={onClose}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={shown.display_name || 'Member'}
              className="v3-fab-card-panel"
              initial={panelInitial}
              animate={panelAnimate}
              exit={panelExit}
              transition={panelTransition}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <h3 style={{ margin: 0, fontSize: '0.96rem', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shown.has_circle_profile ? 'Circle Profile' : 'Profile'}</h3>
                <GlassButton onClick={onClose} style={{ padding: '6px 8px', borderRadius: 12, flexShrink: 0 }} aria-label="Close">
                  <X size={16} />
                </GlassButton>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ position: 'relative', borderRadius: 14, overflow: 'hidden', height: 112, background: shown.banner_url ? 'transparent' : 'linear-gradient(135deg, var(--accent-solid), rgba(128,128,128,0.28))' }}>
                  {shown.banner_url && <img src={shown.banner_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, marginTop: -40, padding: '0 10px', position: 'relative' }}>
                  <div style={{ borderRadius: 18, padding: 3, background: 'var(--bg-canvas, #121212)', display: 'inline-flex' }}>
                    <Avatar src={shown.avatar_url} name={shown.display_name} size={64} radius={15} style={shown.avatar_url && onViewAvatar ? { cursor: 'pointer' } : undefined} onClick={() => shown.avatar_url && onViewAvatar?.(shown.avatar_url)} title={shown.avatar_url && onViewAvatar ? 'View full size' : undefined} />
                  </div>
                  <div style={{ minWidth: 0, paddingBottom: 4 }}>
                    <div style={{ fontWeight: 750, fontSize: '1.05rem', lineHeight: 1.2 }}>{shown.display_name}</div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>@{shown.username || 'user'}{shown.global_display_name && shown.global_display_name !== shown.display_name ? ` (aka ${shown.global_display_name})` : ''}</div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '0 4px' }}>
                  {shown.role && <span style={{ fontSize: '0.66rem', fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: 'rgba(128,128,128,0.18)', color: 'var(--text-primary)' }}>{shown.role === 'owner' ? 'Owner' : shown.role === 'admin' ? 'Admin' : 'Member'}</span>}
                  {shown.is_placeholder && <span style={{ fontSize: '0.66rem', fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: 'rgba(128,128,128,0.18)', color: 'var(--accent-solid)' }}>BLANK</span>}
                  {shown.has_circle_profile && <span style={{ fontSize: '0.66rem', fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: 'rgba(128,128,128,0.18)', color: 'var(--accent-solid)' }}>PER-CIRCLE PROFILE</span>}
                </div>
                <div className="v3-settings-card-inner" style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>{shown.bio || 'Available'}</div>
                {(canEdit || canReassign) && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    {canEdit && onEdit && <GlassButton type="button" variant="primary" style={{ flex: 1 }} onClick={() => { onClose(); onEdit(shown); }}><Edit3 size={13} /> Edit Circle Profile</GlassButton>}
                    {canReassign && onReassign && <GlassButton type="button" style={{ flex: 1 }} onClick={() => { onClose(); onReassign(shown); }}><ArrowRightLeft size={13} /> Reassign Persona</GlassButton>}
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </FloatingPortal>
  );
}
