import React, { useEffect, useMemo, useRef, useState } from 'react';
import { TerminalDecodeMessage } from './ui/TerminalDecode';
import {
  BarChart3,
  BellOff,
  Check,
  CheckCheck,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Flame,
  Forward,
  Gamepad2,
  Lock,
  MapPin,
  Pin,
  Sparkles,
  Ticket,
  Wallet
} from 'lucide-react';
import { api } from '../lib/api';
import { triggerHaptic } from '../lib/haptics';
import { triggerFeedback } from '../lib/soundFx';
import { isDesktopPointer } from '../lib/biometrics';
import { SwipeableMessage } from './SwipeableMessage';
import { VoiceNotePlayer } from './VoiceNotePlayer';
import { renderRichText, renderHighlightedSlice } from '../lib/richText';

const SCRATCH_RE = /^%%[\s\S]+%%$/;
const URL_RE = /(https?:\/\/[^\s<>"{}|\\^`[\]]+)/i;
const linkMetaRamCache = new Map();

function fmtTime(ts) {
  return ts ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
}

function fmtBytes(n) {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

function groupReactions(list, myId) {
  if (!list || !list.length) return [];
  const map = new Map();
  for (const r of list) {
    let e = map.get(r.emoji);
    if (!e) {
      e = { emoji: r.emoji, count: 0, mine: false };
      map.set(r.emoji, e);
    }
    e.count += 1;
    if (myId && r.user_id === myId) e.mine = true;
  }
  return Array.from(map.values());
}

function parseLocationPayload(raw) {
  try {
    const obj = JSON.parse(raw || '{}');
    if (obj && typeof obj.lat === 'number' && typeof obj.lng === 'number') return obj;
  } catch {}
  return null;
}

export const MessageRow = React.memo(function MessageRow({
  msg: m,
  myId,
  isMe,
  isGroup,
  showDate,
  dateLabel,
  onOpenProfile = null,
  readByPeer,
  soundUrl,
  animateEnter = false,
  onLongPress,
  onSwipeReply,
  onSwipeEdit,
  onOpenViewOnce,
  onOpenLightbox,
  onRedeemWish,
  onOpenFeature,
  onReact,
  onVotePoll,
  onClosePoll,
  highlightQuery = ''
}) {
  const [revealed, setRevealed] = useState(false);
  const [linkPreview, setLinkPreview] = useState(null);
  const isScratchMsg = !m.deleted && !!m.content && SCRATCH_RE.test(m.content.trim());
  const cleanText = isScratchMsg ? m.content.trim().slice(2, -2) : m.content;
  const isNsfwMedia = !m.deleted && !!m.nsfw_flag;
  const isSpoilerLike = !m.deleted && (!!m.is_spoiler || isNsfwMedia || isScratchMsg);
  const hiddenContent = isSpoilerLike && !revealed;

  // Automatically re-blur revealed sensitive/spoiler content when app hides or locks
  useEffect(() => {
    if (!revealed) return undefined;
    const hide = () => setRevealed(false);
    const onVis = () => { if (document.hidden) setRevealed(false); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('alira:lock-dev', hide);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('alira:lock-dev', hide);
    };
  }, [revealed]);
  const isSticker = !m.view_once && !!m.media_url && (m.type === 'sticker' || (m.file_mime === 'image/webp' && !m.content));
  const isTile = !m.deleted && (m.type === 'ping' || m.type === 'expense' || m.type === 'game' || m.type === 'wish');
  const isPoll = !m.deleted && m.type === 'poll' && m.poll;
  const isLocation = !m.deleted && m.type === 'location';
  const locData = useMemo(() => (isLocation ? parseLocationPayload(m.content) : null), [isLocation, m.content]);
  const firstUrl = useMemo(() => {
    if (m.deleted || m.view_once || isSpoilerLike || isTile || isPoll || isLocation) return '';
    const match = String(cleanText || '').match(URL_RE);
    return match ? match[1] : '';
  }, [cleanText, m.deleted, m.view_once, isSpoilerLike, isTile, isPoll, isLocation]);

  useEffect(() => {
    if (!firstUrl) { setLinkPreview(null); return; }
    const hit = linkMetaRamCache.get(firstUrl);
    if (hit !== undefined) {
      setLinkPreview(hit);
      return;
    }
    let dead = false;
    api.getLinkPreview(firstUrl)
      .then((d) => {
        if (linkMetaRamCache.size > 200) linkMetaRamCache.delete(linkMetaRamCache.keys().next().value);
        linkMetaRamCache.set(firstUrl, d || null);
        if (!dead && d && (d.title || d.description)) setLinkPreview(d);
      })
      .catch(() => {
        linkMetaRamCache.set(firstUrl, null);
      });
    return () => { dead = true; };
  }, [firstUrl]);

  const canSwipeEdit = isMe && !m.deleted && !m.view_once && m.type === 'text';
  const canSwipeHeart = !isMe && !m.deleted;
  const groupedReacts = useMemo(() => groupReactions(m.reactions, myId), [m.reactions, myId]);
  const animateEnterRef = useRef(!!animateEnter);
  const mentionsMe = !isMe && Array.isArray(m.mentions) && myId && m.mentions.includes(myId);

  if (m.deleted) {
    return showDate ? <div className="v3-date-chip">{dateLabel}</div> : null;
  }

  return (
    <>
      {showDate && <div className="v3-date-chip">{dateLabel}</div>}

      <SwipeableMessage
        disabled={!!m.deleted}
        onLongPress={(pos) => onLongPress(m, pos)}
        onSwipeReply={() => onSwipeReply(m)}
        onSwipeRight={canSwipeEdit ? () => onSwipeEdit?.(m) : (canSwipeHeart ? () => onReact?.(m.id, '❤️') : null)}
        rightSwipeKind={canSwipeEdit ? 'edit' : 'heart'}
      >
        <div className={`v3-bubble-row ${isMe ? 'me' : 'other'}${animateEnterRef.current ? ' v3-msg-enter' : ''}`}>
          <div style={{ maxWidth: 'min(84%, 480px)', display: 'flex', flexDirection: 'column', alignItems: isMe ? 'flex-end' : 'flex-start' }}>
            {isTile ? (
              <div
                className={`v3-action-tile ${m.type}`}
                onClick={() => {
                  if (m.type === 'wish') onRedeemWish(m);
                  else onOpenFeature(m.type, m);
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.72rem', fontWeight: 750, letterSpacing: '0.07em', textTransform: 'uppercase', opacity: 0.85, marginBottom: 5 }}>
                  {m.type === 'ping' && <><Flame size={13} color="var(--danger)" /> Safety Ping</>}
                  {m.type === 'expense' && <><Wallet size={13} color="var(--success)" /> Expense Split</>}
                  {m.type === 'game' && <><Gamepad2 size={13} color="#a78bfa" /> Alira Arcade</>}
                  {m.type === 'wish' && <><Ticket size={13} color="var(--accent-solid)" /> Golden Wish Ticket</>}
                </div>
                <div style={{ fontSize: '0.94rem', lineHeight: 1.4 }}>{m.content}</div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, fontSize: '0.73rem', opacity: 0.78 }}>
                  <span>
                    {m.type === 'wish'
                      ? (m.wish_redeemed ? '✓ Redeemed' : 'Tap to Redeem →')
                      : m.type === 'game'
                      ? 'Open Game Arena →'
                      : m.type === 'expense'
                      ? 'View Balances →'
                      : m.sender_name}
                  </span>
                  <span>{fmtTime(m.created_at)}</span>
                </div>
              </div>
            ) : isPoll ? (
              <div className="v3-poll-card" onClick={(e) => e.stopPropagation()}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.7rem', fontWeight: 750, color: 'var(--accent-solid)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    <BarChart3 size={13} /> Group Poll {m.poll.allow_multiple ? '· Multi' : ''}
                  </span>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                    {m.poll.closed ? 'Closed' : `${m.poll.totalVoters} voted`}
                  </span>
                </div>
                <div style={{ fontWeight: 720, fontSize: '0.94rem', marginBottom: 8 }}>{m.poll.question}</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {(m.poll.options || []).map((opt, idx) => {
                    const cnt = m.poll.counts?.[idx] || 0;
                    const pct = m.poll.totalVotes > 0 ? Math.round((cnt / m.poll.totalVotes) * 100) : 0;
                    const picked = (m.poll.myVotes || []).includes(idx);
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={m.poll.closed}
                        className={`v3-poll-opt ${picked ? 'picked' : ''}`}
                        onClick={() => onVotePoll?.(m.room_id, m.poll.id, idx)}
                      >
                        <div className="v3-poll-fill" style={{ width: `${pct}%` }} />
                        <span className="v3-poll-opt-txt">
                          {picked && <Check size={13} className="v3-check-draw" style={{ flexShrink: 0 }} />}
                          <span>{opt}</span>
                        </span>
                        <span className="v3-poll-pct">{pct}% ({cnt})</span>
                      </button>
                    );
                  })}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                  <span>By {m.sender_name} · {fmtTime(m.created_at)}</span>
                  {!m.poll.closed && m.poll.creator_id === myId && (
                    <button
                      type="button"
                      onClick={() => onClosePoll?.(m.room_id, m.poll.id)}
                      style={{ border: 'none', background: 'transparent', color: 'var(--accent-solid)', fontWeight: 700, fontSize: '0.72rem', cursor: 'pointer', padding: 0 }}
                    >
                      <Lock size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />Close Poll
                    </button>
                  )}
                </div>
              </div>
            ) : isLocation && locData ? (
              <div className="v3-loc-card" onClick={(e) => e.stopPropagation()}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <span className="v3-loc-pin">
                    <MapPin size={16} color="#fff" />
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 720, fontSize: '0.88rem' }}>{locData.label || 'Safe Location Check-In'}</div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                      {locData.lat.toFixed(5)}, {locData.lng.toFixed(5)} {locData.acc ? `· ±${Math.round(locData.acc)}m` : ''}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4 }}>
                  <a
                    href={locData.url || `https://www.openstreetmap.org/?mlat=${locData.lat}&mlon=${locData.lng}#map=16/${locData.lat}/${locData.lng}`}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="v3-loc-open"
                  >
                    Open Map <ExternalLink size={12} />
                  </a>
                  <span style={{ fontSize: '0.69rem', color: 'var(--text-muted)' }}>{fmtTime(m.created_at)}</span>
                </div>
              </div>
            ) : isSticker ? (
              <div style={{ padding: 4 }}>
                <img
                  src={m.media_url}
                  alt="Sticker"
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  onClick={() => {
                    if (soundUrl) {
                      try { new Audio(soundUrl).play().catch(() => {}); } catch {}
                      triggerHaptic(12);
                    }
                  }}
                  style={{ maxWidth: 152, maxHeight: 152, display: 'block', borderRadius: 12, cursor: soundUrl ? 'pointer' : 'default' }}
                />
                <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', textAlign: isMe ? 'right' : 'left', marginTop: 2 }}>
                  {fmtTime(m.created_at)}
                </div>
              </div>
            ) : (
              <div className={`v3-bubble ${isMe ? 'me' : 'other'}${mentionsMe ? ' mention-hit' : ''}`}>
                {!isMe && isGroup && (
                  <div role={onOpenProfile ? 'button' : undefined} onClick={onOpenProfile ? (e) => { e.stopPropagation(); onOpenProfile(m.sender_id, m, e.currentTarget); } : undefined} style={{ display: 'flex', width: 'fit-content', alignItems: 'center', gap: 5, fontSize: '0.74rem', fontWeight: 700, opacity: 0.88, marginBottom: 4, minHeight: onOpenProfile ? 24 : undefined, cursor: onOpenProfile ? 'pointer' : 'default' }}>
                    {m.sender_avatar && <img src={m.sender_avatar} alt="" style={{ width: 18, height: 18, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }} />}
                    <span>{m.sender_name}</span>
                  </div>
                )}

                {m.forwarded && !m.deleted && (
                  <div style={{ fontSize: '0.7rem', opacity: 0.72, display: 'flex', alignItems: 'center', gap: 4, marginBottom: 4 }}>
                    <Forward size={11} /> Forwarded
                  </div>
                )}

                {m.reply_to && !m.deleted && (
                  <div style={{ borderLeft: '3px solid currentColor', paddingLeft: 8, marginBottom: 6, opacity: 0.82, fontSize: '0.78rem' }}>
                    <div style={{ fontWeight: 700 }}>{m.reply_to.senderName}</div>
                    <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 260 }}>
                      {m.reply_to.text}
                    </div>
                  </div>
                )}

                {m.deleted ? (
                  <div style={{ fontStyle: 'italic', opacity: 0.72, fontSize: '0.86rem' }}>
                    {m.expired ? '⏱ Disappearing message expired' : 'Message deleted'}
                  </div>
                ) : m.view_once ? (
                  <button
                    type="button"
                    onClick={() => onOpenViewOnce(m)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      border: '1px solid currentColor',
                      borderRadius: 12,
                      padding: '7px 11px',
                      background: 'rgba(0,0,0,0.14)',
                      color: 'inherit',
                      fontFamily: 'inherit',
                      fontSize: '0.86rem',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    {m.viewed || (isMe && !String(m.room_id || '').startsWith('saved_')) ? <EyeOff size={15} /> : <Eye size={15} />}
                    <span>
                      {m.viewed
                        ? '1x View-Once · Opened'
                        : isMe && !String(m.room_id || '').startsWith('saved_')
                        ? '1x View-Once · Sent'
                        : 'Tap to Open 1x View-Once'}
                    </span>
                  </button>
                ) : (
                  <>
                    {m.media_url && (
                      <div style={{ marginBottom: cleanText ? 6 : 0 }}>
                        {(m.file_mime?.startsWith('image/') || m.type === 'gif') ? (
                          isSpoilerLike ? (
                            <div
                              className={`v3-spoiler-hold is-media ${revealed ? 'revealed' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (hiddenContent) {
                                  setRevealed(true);
                                  triggerFeedback('reveal');
                                } else {
                                  onOpenLightbox(m.media_url);
                                }
                              }}
                            >
                              <img
                                src={m.media_url}
                                alt={m.file_name || 'Media'}
                                loading="lazy"
                                decoding="async"
                                draggable={false}
                                style={{
                                  width: cleanText ? '100%' : 'auto',
                                  maxWidth: '100%',
                                  maxHeight: 340,
                                  objectFit: cleanText ? 'cover' : 'contain',
                                  borderRadius: 12,
                                  display: 'block',
                                  cursor: 'pointer',
                                  filter: hiddenContent ? 'blur(24px) saturate(0.65)' : 'none',
                                  transform: hiddenContent ? 'scale(1.06)' : 'none',
                                  transition: 'filter 220ms cubic-bezier(0.22, 1, 0.36, 1), transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
                                }}
                              />
                              {hiddenContent ? (
                                <div className="v3-spoiler-badge">
                                  <span className="v3-spoiler-badge-pill">
                                    <EyeOff size={13} />
                                    <span>{isNsfwMedia ? 'Sensitive · Tap to view' : 'Tap to reveal'}</span>
                                  </span>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  className="v3-spoiler-hide-btn"
                                  aria-label="Hide media"
                                  onClick={(e) => { e.stopPropagation(); setRevealed(false); triggerFeedback('hide'); }}
                                >
                                  <EyeOff size={11} /> Hide
                                </button>
                              )}
                            </div>
                          ) : (
                            <img
                              src={m.media_url}
                              alt={m.file_name || 'Media'}
                              loading="lazy"
                              decoding="async"
                              draggable={false}
                              onClick={() => onOpenLightbox(m.media_url)}
                              style={{
                                width: cleanText ? '100%' : 'auto',
                                maxWidth: '100%',
                                maxHeight: 340,
                                objectFit: cleanText ? 'cover' : 'contain',
                                borderRadius: 12,
                                display: 'block',
                                cursor: 'pointer'
                              }}
                            />
                          )
                        ) : m.file_mime?.startsWith('video/') ? (
                          isSpoilerLike ? (
                            <div
                              className={`v3-spoiler-hold is-media ${revealed ? 'revealed' : ''}`}
                              onClick={(e) => {
                                if (hiddenContent) {
                                  e.stopPropagation();
                                  setRevealed(true);
                                  triggerFeedback('reveal');
                                }
                              }}
                            >
                              <video
                                src={m.media_url}
                                poster={m.poster_url || undefined}
                                controls={!hiddenContent}
                                controlsList="nodownload noplaybackrate"
                                disablePictureInPicture
                                onContextMenu={(e) => e.preventDefault()}
                                playsInline
                                preload="metadata"
                                style={{
                                  maxWidth: '100%',
                                  maxHeight: 260,
                                  borderRadius: 12,
                                  display: 'block',
                                  pointerEvents: hiddenContent ? 'none' : 'auto',
                                  filter: hiddenContent ? 'blur(24px) saturate(0.65)' : 'none',
                                  transform: hiddenContent ? 'scale(1.06)' : 'none',
                                  transition: 'filter 220ms cubic-bezier(0.22, 1, 0.36, 1), transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
                                }}
                              />
                              {hiddenContent ? (
                                <div className="v3-spoiler-badge">
                                  <span className="v3-spoiler-badge-pill">
                                    <EyeOff size={13} />
                                    <span>{isNsfwMedia ? 'Sensitive · Tap to view' : 'Tap to reveal'}</span>
                                  </span>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  className="v3-spoiler-hide-btn"
                                  aria-label="Hide video"
                                  onClick={(e) => { e.stopPropagation(); setRevealed(false); triggerFeedback('hide'); }}
                                >
                                  <EyeOff size={11} /> Hide
                                </button>
                              )}
                            </div>
                          ) : (
                            <video src={m.media_url} poster={m.poster_url || undefined} controls controlsList="nodownload noplaybackrate" disablePictureInPicture onContextMenu={(e) => e.preventDefault()} playsInline preload="metadata" style={{ maxWidth: '100%', maxHeight: 260, borderRadius: 12, display: 'block' }} />
                          )
                        ) : m.file_mime?.startsWith('audio/') || m.type === 'audio' ? (
                          <VoiceNotePlayer src={m.media_url} isMe={isMe} />
                        ) : (
                          <a
                            href={m.media_url}
                            target="_blank"
                            rel="noreferrer"
                            style={{ color: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.85rem' }}
                          >
                            <FileText size={15} />
                            <span>{m.file_name || 'Attachment'} {m.file_size ? `(${fmtBytes(m.file_size)})` : ''}</span>
                          </a>
                        )}
                      </div>
                    )}

                    {cleanText && (
                      isSpoilerLike ? (
                        <div
                          className={`v3-spoiler-hold ${revealed ? 'revealed' : ''}`}
                          onClick={(e) => {
                            if (hiddenContent) {
                              e.stopPropagation();
                              setRevealed(true);
                              triggerFeedback('reveal');
                            }
                          }}
                        >
                          <div className="v3-spoiler-inner" style={{ whiteSpace: 'pre-wrap' }}>
                            {renderRichText(cleanText, isGroup, highlightQuery)}
                            {revealed && (
                              <button
                                type="button"
                                className="v3-spoiler-hide-inline"
                                aria-label="Hide spoiler"
                                onClick={(e) => { e.stopPropagation(); setRevealed(false); triggerFeedback('hide'); }}
                              >
                                <EyeOff size={10} /> Hide
                              </button>
                            )}
                          </div>
                          {hiddenContent && (
                            <div className="v3-spoiler-badge">
                              <span className="v3-spoiler-badge-pill">
                                <Sparkles size={12} />
                                <span>Tap to reveal</span>
                              </span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="v3-msg-text" style={{ whiteSpace: 'pre-wrap' }}>
                          <TerminalDecodeMessage text={cleanText} active={animateEnterRef.current && !isMe && !hiddenContent}>
                            {renderRichText(cleanText, isGroup, highlightQuery)}
                          </TerminalDecodeMessage>
                        </span>
                      )
                    )}

                    {linkPreview && (
                      <a
                        href={linkPreview.url || firstUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="v3-link-preview"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {linkPreview.imageUrl && (
                          <img src={linkPreview.imageUrl} alt="" loading="lazy" className="v3-lp-img" />
                        )}
                        <div className="v3-lp-body">
                          <div className="v3-lp-domain">{linkPreview.siteName || linkPreview.domain}</div>
                          {linkPreview.title && <div className="v3-lp-title">{linkPreview.title}</div>}
                          {linkPreview.description && <div className="v3-lp-desc">{linkPreview.description}</div>}
                        </div>
                      </a>
                    )}
                  </>
                )}

                <div className="v3-bubble-meta">
                  {m.silent && <BellOff size={10} title="Sent silently" />}
                  {m.pinned && <Pin size={10} />}
                  {m.ttl_seconds > 0 && <Clock size={10} />}
                  {m.edited && <span>edited</span>}
                  <span>{fmtTime(m.created_at)}</span>
                  {isMe && !m.deleted && (readByPeer ? <CheckCheck size={13} className="v3-check-draw" /> : <Check size={13} className="v3-check-draw" />)}
                </div>
              </div>
            )}

            {groupedReacts.length > 0 && !m.deleted && (
              <div className="v3-reactions">
                {groupedReacts.map((g) => (
                  <button
                    key={g.emoji}
                    type="button"
                    className={`v3-react-pill ${g.mine ? 'mine' : ''}`}
                    onClick={() => onReact(m.id, g.emoji)}
                  >
                    <span>{g.emoji}</span>
                    {g.count > 1 && <span>{g.count}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </SwipeableMessage>
    </>
  );
});
