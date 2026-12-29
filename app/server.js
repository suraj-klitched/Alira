const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const zlib = require('zlib');
const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const Database = require('better-sqlite3');
const { Server } = require('socket.io');
const webpush = require('web-push');


// === [PURE EXIF / GPS / METADATA STRIPPER] ===
const { execFile, execFileSync, spawn } = require('child_process');

function stripJpegMetadata(buf) {
  if (buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return buf;
  const out = [buf.subarray(0, 2)];
  let pos = 2;
  while (pos + 4 <= buf.length) {
    if (buf[pos] !== 0xFF) return buf;
    while (pos < buf.length && buf[pos] === 0xFF) pos++;
    if (pos >= buf.length) break;
    const marker = buf[pos++];
    if (marker === 0xD9) { out.push(Buffer.from([0xFF, 0xD9])); break; }
    if (marker === 0xDA) {
      out.push(Buffer.from([0xFF, 0xDA]), buf.subarray(pos));
      return Buffer.concat(out);
    }
    if ((marker >= 0xD0 && marker <= 0xD7) || marker === 0x01) {
      out.push(Buffer.from([0xFF, marker]));
      continue;
    }
    if (pos + 2 > buf.length) return buf;
    const segLen = buf.readUInt16BE(pos);
    if (segLen < 2 || pos + segLen > buf.length) return buf;
    const isMeta = (marker >= 0xE1 && marker <= 0xEF) || marker === 0xFE;
    if (!isMeta) out.push(Buffer.from([0xFF, marker]), buf.subarray(pos, pos + segLen));
    pos += segLen;
  }
  return Buffer.concat(out);
}

function stripPngMetadata(buf) {
  const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  if (buf.length < 16 || !buf.subarray(0, 8).equals(sig)) return buf;
  const STRIP_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
  const out = [sig];
  let pos = 8;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString('ascii');
    const total = 12 + len;
    if (pos + total > buf.length) return buf;
    if (!STRIP_CHUNKS.has(type)) out.push(buf.subarray(pos, pos + total));
    pos += total;
    if (type === 'IEND') break;
  }
  return Buffer.concat(out);
}

function stripFileMetadata(filePath, mime) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return;
    const m = String(mime || '').toLowerCase();
    const ext = path.extname(filePath).toLowerCase();
    if (m === 'image/jpeg' || m === 'image/jpg' || ext === '.jpg' || ext === '.jpeg') {
      const orig = fs.readFileSync(filePath);
      const clean = stripJpegMetadata(orig);
      if (clean.length > 0 && clean.length !== orig.length) fs.writeFileSync(filePath, clean);
      return;
    }
    if (m === 'image/png' || ext === '.png') {
      const orig = fs.readFileSync(filePath);
      const clean = stripPngMetadata(orig);
      if (clean.length > 0 && clean.length !== orig.length) fs.writeFileSync(filePath, clean);
      return;
    }
    if (m.startsWith('video/') || m.startsWith('audio/')) {
      const tmp = `${filePath}.clean${ext || '.mp4'}`;
      try {
        execFileSync('ffmpeg', ['-y', '-i', filePath, '-map_metadata', '-1', '-c', 'copy', tmp], { stdio: 'ignore', timeout: 15000 });
        if (fs.existsSync(tmp) && fs.statSync(tmp).size > 0) fs.renameSync(tmp, filePath);
      } catch {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
      }
    }
  } catch {}
}
// === [END PURE EXIF STRIPPER] ===

const PORT = Number(process.env.PORT || 3100);
const APP_URL = (process.env.APP_URL || 'http://localhost:3100').replace(/\/$/, '');
const COOKIE_SECURE = APP_URL.startsWith('https://');
const OIDC_ISSUER = (process.env.OIDC_ISSUER || '').replace(/\/$/, '');
const OIDC_INTERNAL_URL = (process.env.OIDC_INTERNAL_URL || '').replace(/\/$/, '');
const OIDC_CLIENT_ID = process.env.OIDC_CLIENT_ID || '';
const OIDC_CLIENT_SECRET = process.env.OIDC_CLIENT_SECRET || '';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').toLowerCase();
const ANDROID_APP_ID = (process.env.ANDROID_APP_ID || 'org.alira.app').trim();
const ANDROID_APP_ID_FULL = `${ANDROID_APP_ID}.full`;
const ALLOWED_ANDROID_PKGS = [ANDROID_APP_ID, ANDROID_APP_ID_FULL];
const TENOR_API_KEY = process.env.TENOR_API_KEY || '';
const GIPHY_API_KEY = process.env.GIPHY_API_KEY || '';

const DATA_DIR = '/app/data';
const VAULT_DIR = '/app/vault';
const MEDIA_DIR = path.join(VAULT_DIR, 'media');
const VIEW_ONCE_DIR = path.join(VAULT_DIR, 'view-once');
const THEMES_DIR = path.join(VAULT_DIR, 'themes');
const AVATARS_DIR = path.join(VAULT_DIR, 'avatars');
const IMPORT_TMP_DIR = path.join(VAULT_DIR, 'tmp-imports');
const POSTERS_DIR = path.join(VAULT_DIR, 'posters');
const activePanicRooms = new Map();
const activePanicUsers = new Map();
const recentBioVerified = new Map(); // userId -> ts
const devAdminTokens = new Map(); // token -> { userId, exp }
const privateVaultTokens = new Map(); // token -> { userId, sid, exp }
const privateUnlockFails = new Map(); // userId -> { count, until }

function isValidPrivateKeyword(raw) {
  const kw = String(raw || '');
  return kw.length >= 8 && kw.length <= 128 && /[a-zA-Z]/.test(kw) && /[0-9]/.test(kw) && /[^a-zA-Z0-9\s]/.test(kw);
}

function hashPrivateKeyword(kw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(kw), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPrivateKeyword(kw, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expectedHex] = stored.split(':');
  try {
    const actualBuf = crypto.scryptSync(String(kw || ''), salt, 64);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

function getPrivateTokenFromReq(req) {
  return String(req?.headers?.['x-private-token'] || '').trim();
}

function verifyPrivateTokenForUser(userId, token) {
  if (!userId || !token) return false;
  const rec = privateVaultTokens.get(String(token));
  if (!rec || rec.userId !== userId || rec.exp < Date.now()) {
    if (rec) privateVaultTokens.delete(String(token));
    return false;
  }
  rec.exp = Date.now() + 30 * 60 * 1000;
  return true;
}

function hasPrivateVaultUnlocked(req) {
  return verifyPrivateTokenForUser(req?.user?.id, getPrivateTokenFromReq(req));
}

function revokeUserPrivateTokens(userId, sid = null) {
  for (const [tok, rec] of privateVaultTokens.entries()) {
    if (rec.userId === userId && (!sid || rec.sid === sid)) {
      privateVaultTokens.delete(tok);
    }
  }
  try {
    for (const s of io.sockets.sockets.values()) {
      if (s.user && s.user.id === userId && (!sid || s.sessionToken === sid)) {
        s.privateToken = '';
        for (const rName of Array.from(s.rooms)) {
          if (rName.startsWith('room:')) {
            const rid = rName.slice(5);
            if (isUserRoomPrivate(rid, userId)) s.leave(rName);
          }
        }
      }
    }
  } catch {}
}

function isUserSpacePrivate(spaceId, userId) {
  if (!spaceId || !userId) return false;
  const sm = db.prepare('SELECT is_private FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, userId);
  return !!(sm && sm.is_private);
}

function isUserRoomPrivate(roomId, userId) {
  if (!roomId || !userId) return false;
  const rm = db.prepare('SELECT is_private FROM room_members WHERE room_id = ? AND user_id = ?').get(roomId, userId);
  if (!rm) return false;
  if (rm.is_private) return true;
  const r = db.prepare('SELECT space_id FROM rooms WHERE id = ?').get(roomId);
  if (r && r.space_id) return isUserSpacePrivate(r.space_id, userId);
  return false;
}

function isCallPrivateForUser(callRow, userId) {
  if (!callRow || !userId) return false;
  if (callRow.room_id && isUserRoomPrivate(callRow.room_id, userId)) return true;
  if (callRow.caller_id && callRow.callee_id) {
    const pair = [callRow.caller_id, callRow.callee_id].sort();
    const dmId = `dm_${crypto.createHash('sha1').update(pair.join(':')).digest('hex').slice(0, 16)}`;
    if (isUserRoomPrivate(dmId, userId)) return true;
  }
  return false;
}

function getAppConfig(key, fallback = '') {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(key);
    return row && row.value !== undefined && row.value !== null ? String(row.value) : fallback;
  } catch {
    return fallback;
  }
}

function setAppConfig(key, val) {
  db.prepare('INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)').run(key, String(val ?? ''));
}


function getBetaStats() {
  const modeRaw = getAppConfig('beta_mode', 'open').trim().toLowerCase();
  const betaMode = modeRaw === 'invite_only' ? 'invite_only' : 'open';
  const rawCap = Number(getAppConfig('beta_cap', '50'));
  const betaCap = Number.isFinite(rawCap) && rawCap >= 0 ? Math.floor(rawCap) : 50;
  const openUserCount = db.prepare(
    'SELECT COUNT(*) AS c FROM users WHERE COALESCE(is_placeholder, 0) = 0 AND COALESCE(signup_via_invite, 0) = 0 AND COALESCE(is_admin, 0) = 0'
  ).get().c;
  const invitedUserCount = db.prepare(
    'SELECT COUNT(*) AS c FROM users WHERE COALESCE(is_placeholder, 0) = 0 AND COALESCE(signup_via_invite, 0) = 1'
  ).get().c;
  const totalUserCount = db.prepare(
    'SELECT COUNT(*) AS c FROM users WHERE COALESCE(is_placeholder, 0) = 0'
  ).get().c;
  const spotsRemaining = betaCap > 0 ? Math.max(0, betaCap - openUserCount) : null;
  const registrationOpen = betaMode === 'open' && (betaCap === 0 || openUserCount < betaCap);
  return { betaMode, betaCap, openUserCount, invitedUserCount, totalUserCount, spotsRemaining, registrationOpen };
}

function hashDevKey(rawKey) {
  return crypto.createHash('sha256').update(String(SESSION_SECRET) + ':samvaad-dev:' + String(rawKey)).digest('hex');
}

function getGifKeys() {
  const dbTenor = getAppConfig('tenor_api_key', '').trim();
  const dbGiphy = getAppConfig('giphy_api_key', '').trim();
  return {
    tenor: dbTenor || TENOR_API_KEY,
    giphy: dbGiphy || GIPHY_API_KEY
  };
}

function verifyDevToken(userId, token) {
  if (!token) return false;
  const rec = devAdminTokens.get(String(token));
  if (!rec || rec.userId !== userId || rec.exp < Date.now()) {
    if (rec) devAdminTokens.delete(String(token));
    return false;
  }
  return true;
}

function requireDevAdmin(req, res, next) {
  if (!req.user?.is_admin) return res.status(403).json({ error: 'Admin access required' });
  const tok = String(req.headers['x-dev-token'] || req.query.dt || '').trim();
  if (!verifyDevToken(req.user.id, tok)) {
    return res.status(403).json({ error: 'Developer mode locked' });
  }
  next();
}

// Multi-Feed Vetted RSS News Cache & Per-User Non-Repetition Ring Buffer
const RSS_FEEDS = {
  tech: [
    { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/index' },
    { name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml' }
  ],
  world: [
    { name: 'AP News', url: 'https://feedx.net/rss/ap.xml' },
    { name: 'NPR News', url: 'https://feeds.npr.org/1001/rss.xml' }
  ],
  finance: [
    { name: 'MarketWatch', url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories' },
    { name: 'CNBC Markets', url: 'https://search.cnbc.com/rs/search/view.html?partnerId=2000&keywords=finance&sort=date' }
  ],
  science: [
    { name: 'Phys.org', url: 'https://phys.org/rss-feed/' },
    { name: 'ScienceDaily', url: 'https://www.sciencedaily.com/rss/top/science.xml' }
  ]
};

const cachedNewsArticles = []; // { id, title, source, url, image, topic }
const userSeenArticleIds = new Map(); // userId -> Set of seen article IDs (max 150 per user)

const FALLBACK_DISCREET_ITEMS = [
  { title: 'Tech Daily: Quantum processors achieve new coherence benchmark', source: 'Tech Review', url: 'https://arstechnica.com', image: '' },
  { title: 'Global News: Maritime environmental summit announces target date', source: 'World News', url: 'https://bbc.com/news', image: '' },
  { title: 'Markets Brief: Index holds steady ahead of central bank session', source: 'Market Digest', url: 'https://cnbc.com', image: '' },
  { title: 'Science Update: Orbiting solar observatory captures coronal activity', source: 'Science Wire', url: 'https://phys.org', image: '' }
];

function cleanXmlTag(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}[^>]*>(<!\[CDATA\[)?([\s\S]*?)(\]\]>)?<\/${tag}>`, 'i'));
  return m ? m[2].trim().replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"') : '';
}

function extractImageUrl(itemXml) {
  let m = itemXml.match(/<media:(content|thumbnail)[^>]+url="([^"]+)"/i);
  if (m && m[2]) return m[2];
  m = itemXml.match(/<enclosure[^>]+url="([^"]+)"[^>]+type="image\/[^"]+"/i);
  if (m && m[2]) return m[2];
  m = itemXml.match(/<img[^>]+src="([^">]+\.(jpg|jpeg|png|webp)[^">]*)"/i);
  return (m && m[1]) ? m[1] : '';
}

async function refreshRssFeed(topic, { name, url }) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NewsReader/1.0)' }, signal: AbortSignal.timeout(4500) });
    if (!res.ok) return [];
    const text = await res.text();
    const items = text.split(/<item[s>]/i).slice(1);
    const parsed = [];
    for (const raw of items.slice(0, 18)) {
      const title = cleanXmlTag(raw, 'title');
      const link = cleanXmlTag(raw, 'link') || cleanXmlTag(raw, 'guid');
      if (!title || title.length < 12) continue;
      const image = extractImageUrl(raw);
      const hash = crypto.createHash('md5').update(title + link).digest('hex').slice(0, 12);
      parsed.push({
        id: hash,
        title: title.slice(0, 110),
        source: name,
        url: link.startsWith('http') ? link : `https://${link}`,
        image,
        topic
      });
    }
    return parsed;
  } catch {
    return [];
  }
}

async function refreshAllRssFeeds() {
  const allTasks = [];
  for (const [topic, feedList] of Object.entries(RSS_FEEDS)) {
    for (const f of feedList) allTasks.push(refreshRssFeed(topic, f));
  }
  const results = await Promise.allSettled(allTasks);
  const collected = [];
  for (const r of results) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) collected.push(...r.value);
  }
  if (collected.length > 0) {
    cachedNewsArticles.length = 0;
    cachedNewsArticles.push(...collected);
  }
}

// Refresh feeds every 20 minutes
refreshAllRssFeeds().catch(() => {});
setInterval(() => refreshAllRssFeeds().catch(() => {}), 20 * 60 * 1000);

function getNextDiscreetHeadline(userId, userPrefs = {}) {
  const chosenTopic = userPrefs.discreetTopic || 'all';
  let pool = cachedNewsArticles;
  if (chosenTopic !== 'all') {
    const filtered = cachedNewsArticles.filter((a) => a.topic === chosenTopic);
    if (filtered.length > 0) pool = filtered;
  }
  if (!pool.length) pool = FALLBACK_DISCREET_ITEMS;

  if (!userSeenArticleIds.has(userId)) userSeenArticleIds.set(userId, new Set());
  const seenSet = userSeenArticleIds.get(userId);

  let chosen = pool.find((a) => !seenSet.has(a.id || a.title));
  if (!chosen) {
    seenSet.clear();
    chosen = pool[Math.floor(Math.random() * pool.length)];
  }
  seenSet.add(chosen.id || chosen.title);
  if (seenSet.size > 200) {
    const arr = Array.from(seenSet);
    userSeenArticleIds.set(userId, new Set(arr.slice(arr.length - 80)));
  }
  return chosen;
}
const STICKERS_DIR = path.join(VAULT_DIR, 'stickers');
const TONES_DIR = path.join(VAULT_DIR, 'tones');

for (const d of [DATA_DIR, MEDIA_DIR, VIEW_ONCE_DIR, THEMES_DIR, AVATARS_DIR, STICKERS_DIR, TONES_DIR, IMPORT_TMP_DIR, POSTERS_DIR]) {
  fs.mkdirSync(d, { recursive: true });
}

// ---------- VAPID Web Push ----------
const vapidFile = path.join(DATA_DIR, 'vapid.json');
let vapidKeys;
if (fs.existsSync(vapidFile)) {
  vapidKeys = JSON.parse(fs.readFileSync(vapidFile, 'utf8'));
} else {
  vapidKeys = webpush.generateVAPIDKeys();
  fs.writeFileSync(vapidFile, JSON.stringify(vapidKeys, null, 2));
}
const vapidSubject = (process.env.SMTP_FROM || process.env.SMTP_USER || '').includes('@')
  ? `mailto:${(process.env.SMTP_FROM || process.env.SMTP_USER).trim()}`
  : 'mailto:admin@alira.local';
webpush.setVapidDetails(vapidSubject, vapidKeys.publicKey, vapidKeys.privateKey);

// ---------- WebRTC ICE Servers ----------
let ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];
if (process.env.ICE_SERVERS_JSON) {
  try { ICE_SERVERS = JSON.parse(process.env.ICE_SERVERS_JSON); } catch {}
}
function getIceServersForUser(userId) {
  const turnSecret = (process.env.TURN_SECRET || "").trim();
  const turnHost = (process.env.TURN_HOST || "").trim();
  if (turnSecret && turnHost) {
    const ttl = Math.max(3600, Number(process.env.TURN_TTL_SEC || 86400));
    const unixTs = Math.floor(Date.now() / 1000) + ttl;
    const safeUid = String(userId || "anon").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "anon";
    const username = `${unixTs}:${safeUid}`;
    const credential = crypto.createHmac("sha1", turnSecret).update(username).digest("base64");
    return [
      { urls: `stun:${turnHost}:3478` },
      { urls: "stun:stun.l.google.com:19302" },
      {
        urls: [
          `turn:${turnHost}:3478?transport=udp`,
          `turn:${turnHost}:3478?transport=tcp`,
          `turns:${turnHost}:5349?transport=tcp`
        ],
        username,
        credential
      }
    ];
  }
  return ICE_SERVERS;
}

// ---------- SQLite Archival Database ----------
const db = new Database(path.join(DATA_DIR, 'samvaad.db'));
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    email TEXT,
    is_admin INTEGER DEFAULT 0,
    avatar_path TEXT,
    bio TEXT DEFAULT 'Available',
    theme_json TEXT DEFAULT '{}',
    privacy_json TEXT DEFAULT '{"discreetPush":true,"privacyCurtain":true,"readReceipts":true,"showLastSeen":true}',
    prefs_json TEXT DEFAULT '{"sound":true,"vibrate":true,"fontSize":"md","bubbleStyle":"rounded","wallpaperDim":35,"defaultCamera":"user"}',
    last_seen INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    user_agent TEXT DEFAULT '',
    created_at INTEGER DEFAULT 0,
    last_active INTEGER DEFAULT 0,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    created_by TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS room_members (
    room_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    last_read_id INTEGER DEFAULT 0,
    pinned_chat INTEGER DEFAULT 0,
    muted INTEGER DEFAULT 0,
    nickname TEXT DEFAULT '',
    wallpaper_path TEXT DEFAULT '',
    default_ttl INTEGER DEFAULT 0,
    PRIMARY KEY (room_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'text',
    content TEXT DEFAULT '',
    original_content TEXT,
    edit_history TEXT DEFAULT '[]',
    edited_at INTEGER,
    file_path TEXT,
    file_mime TEXT,
    file_name TEXT,
    file_size INTEGER DEFAULT 0,
    view_once INTEGER DEFAULT 0,
    viewed INTEGER DEFAULT 0,
    viewed_by TEXT,
    viewed_at INTEGER,
    reply_to INTEGER,
    forwarded_from INTEGER,
    pinned INTEGER DEFAULT 0,
    pinned_by TEXT,
    pinned_at INTEGER,
    expires_at INTEGER,
    expired_notified INTEGER DEFAULT 0,
    deleted_at INTEGER,
    deleted_by TEXT,
    source_hash TEXT UNIQUE,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_messages_room_time ON messages(room_id, created_at, id);
  CREATE INDEX IF NOT EXISTS idx_messages_expires ON messages(expires_at);
  CREATE INDEX IF NOT EXISTS idx_messages_room_shared ON messages(room_id, deleted_at, view_once, created_at DESC);
  CREATE TABLE IF NOT EXISTS reactions (
    message_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    emoji TEXT NOT NULL,
    PRIMARY KEY (message_id, user_id, emoji)
  );
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    sub_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS call_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT,
    caller_id TEXT NOT NULL,
    callee_id TEXT NOT NULL,
    call_type TEXT NOT NULL DEFAULT 'audio',
    status TEXT NOT NULL DEFAULT 'missed',
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    duration_sec INTEGER DEFAULT 0
  );
`);

// Safe forward-compatible migrations for existing v1 DB
function addColumnIfMissing(table, col, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumnIfMissing('users', 'avatar_path', 'TEXT');
addColumnIfMissing('users', 'banner_path', "TEXT DEFAULT ''");
db.exec(`
  CREATE TABLE IF NOT EXISTS user_avatar_overrides (
    owner_id TEXT NOT NULL,
    viewer_id TEXT NOT NULL,
    avatar_path TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, viewer_id)
  );
  CREATE TABLE IF NOT EXISTS user_contacts (
    owner_id TEXT NOT NULL,
    contact_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, contact_id)
  );
`);
addColumnIfMissing('users', 'bio', "TEXT DEFAULT 'Available'");
addColumnIfMissing('users', 'prefs_json', `TEXT DEFAULT '{}'`);
addColumnIfMissing('sessions', 'user_agent', "TEXT DEFAULT ''");
addColumnIfMissing('sessions', 'created_at', 'INTEGER DEFAULT 0');
addColumnIfMissing('sessions', 'last_active', 'INTEGER DEFAULT 0');
addColumnIfMissing('sessions', 'is_duress', 'INTEGER DEFAULT 0');
addColumnIfMissing('room_members', 'pinned_chat', 'INTEGER DEFAULT 0');
addColumnIfMissing('room_members', 'muted', 'INTEGER DEFAULT 0');
addColumnIfMissing('room_members', 'nickname', "TEXT DEFAULT ''");
addColumnIfMissing('room_members', 'wallpaper_path', "TEXT DEFAULT ''");
addColumnIfMissing('room_members', 'wallpaper_prefs', "TEXT DEFAULT '{}'");
addColumnIfMissing('room_members', 'wallpaper_prefs', "TEXT DEFAULT '{}'");
addColumnIfMissing('room_members', 'default_ttl', 'INTEGER DEFAULT 0');
addColumnIfMissing('room_members', 'folder', "TEXT DEFAULT ''");
addColumnIfMissing('room_members', 'alert_peer_panic', 'INTEGER DEFAULT 0');
addColumnIfMissing('rooms', 'wallpaper_path', "TEXT DEFAULT ''");
addColumnIfMissing('rooms', 'wallpaper_prefs', "TEXT DEFAULT '{}'");
db.exec(`
  CREATE TABLE IF NOT EXISTS device_attestations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    key_id TEXT NOT NULL,
    package_name TEXT NOT NULL,
    version_name TEXT DEFAULT '',
    cert_sha256 TEXT NOT NULL,
    public_key_spki TEXT NOT NULL,
    device_label TEXT DEFAULT '',
    last_verified_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
`);
addColumnIfMissing('device_attestations', 'version_name', "TEXT DEFAULT ''");
addColumnIfMissing('device_attestations', 'device_label', "TEXT DEFAULT ''");
addColumnIfMissing('users', 'signup_via_invite', 'INTEGER DEFAULT 0');
db.exec(`
  CREATE TABLE IF NOT EXISTS beta_invites (
    id TEXT PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    email TEXT DEFAULT '',
    username TEXT DEFAULT '',
    note TEXT DEFAULT '',
    created_by TEXT DEFAULT '',
    used_by TEXT DEFAULT '',
    used_at INTEGER DEFAULT 0,
    revoked INTEGER DEFAULT 0,
    expires_at INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_beta_invites_code ON beta_invites(code);

`);

// One-time backfill: promote any existing per-member wallpaper to shared room wallpaper
try {
  const emptyWpRooms = db.prepare(`SELECT id FROM rooms WHERE wallpaper_path IS NULL OR wallpaper_path = ''`).all();
  for (const r of emptyWpRooms) {
    const m = db.prepare(`SELECT wallpaper_path, wallpaper_prefs FROM room_members WHERE room_id = ? AND wallpaper_path IS NOT NULL AND wallpaper_path != '' LIMIT 1`).get(r.id);
    if (m) {
      db.prepare(`UPDATE rooms SET wallpaper_path = ?, wallpaper_prefs = ? WHERE id = ?`).run(m.wallpaper_path, m.wallpaper_prefs || '{}', r.id);
    }
  }
} catch {}

const LIVE_WALLPAPER_IDS = new Set(['aurora-silk', 'midnight-nebula', 'velvet-rose', 'ocean-glow', 'golden-embers', 'emerald-mist']);
function clampWpPrefs(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const clamp = (v, min, max, def) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  return {
    posX: Math.round(clamp(p.posX, 0, 100, 50) * 10) / 10,
    posY: Math.round(clamp(p.posY, 0, 100, 50) * 10) / 10,
    zoom: Math.round(clamp(p.zoom, 1, 2.5, 1) * 100) / 100,
    dim: Math.round(clamp(p.dim, 0, 75, 35)),
    speed: Math.round(clamp(p.speed, 0.5, 2, 1) * 10) / 10
  };
}
function buildRoomWallpaperMeta(wpPath, wpPrefsRaw) {
  const prefs = clampWpPrefs(typeof wpPrefsRaw === 'string' ? parseJsonSafe(wpPrefsRaw, {}) : wpPrefsRaw);
  const raw = String(wpPath || '');
  if (raw.startsWith('live:')) {
    const id = raw.slice(5);
    if (LIVE_WALLPAPER_IDS.has(id)) {
      return { wallpaper: raw, wallpaperType: 'live', wallpaperPrefs: prefs };
    }
  }
  if (raw) {
    const base = path.basename(raw);
    const isVid = /\.(mp4|webm|mov|m4v)$/i.test(base);
    return {
      wallpaper: `/api/theme/wallpaper/${encodeURIComponent(base)}`,
      wallpaperType: isVid ? 'video' : 'image',
      wallpaperPrefs: prefs
    };
  }
  return { wallpaper: '', wallpaperType: 'none', wallpaperPrefs: prefs };
}
addColumnIfMissing('messages', 'forwarded_from', 'INTEGER');
addColumnIfMissing('messages', 'is_spoiler', 'INTEGER DEFAULT 0');
addColumnIfMissing('messages', 'nsfw_flag', 'INTEGER DEFAULT 0');
addColumnIfMissing('messages', 'nsfw_checked', 'INTEGER DEFAULT 0');
addColumnIfMissing('messages', 'ttl_seconds', 'INTEGER DEFAULT 0');

db.exec(`
  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    paid_by TEXT NOT NULL,
    title TEXT NOT NULL,
    amount REAL NOT NULL,
    split_between TEXT NOT NULL,
    settled INTEGER DEFAULT 0,
    settled_at INTEGER,
    settled_by TEXT,
    logged_by TEXT DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_expenses_room ON expenses(room_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS room_vault_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'General',
    label TEXT NOT NULL,
    value TEXT NOT NULL,
    is_secret INTEGER DEFAULT 0,
    updated_by TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_vault_notes_room ON room_vault_notes(room_id, updated_at DESC);
  CREATE TABLE IF NOT EXISTS room_milestones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    title TEXT NOT NULL,
    event_date TEXT NOT NULL,
    icon TEXT DEFAULT '🎂',
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_milestones_room ON room_milestones(room_id);
  CREATE TABLE IF NOT EXISTS room_memory_labels (
    room_id TEXT NOT NULL,
    month_key TEXT NOT NULL,
    label TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (room_id, month_key)
  );
  CREATE TABLE IF NOT EXISTS room_memory_hidden (
    room_id TEXT NOT NULL,
    msg_id INTEGER NOT NULL,
    hidden_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (room_id, msg_id)
  );
  CREATE TABLE IF NOT EXISTS security_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT DEFAULT '',
    username TEXT DEFAULT '',
    event_type TEXT NOT NULL,
    detail TEXT DEFAULT '',
    ip TEXT DEFAULT '',
    user_agent TEXT DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bio_locks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    cred_id TEXT NOT NULL,
    device TEXT DEFAULT '',
    rp_id TEXT DEFAULT '',
    public_key TEXT DEFAULT '',
    cose_alg INTEGER DEFAULT 0,
    sign_count INTEGER DEFAULT 0,
    last_used_at INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL
  );
`);
addColumnIfMissing('expenses', 'logged_by', "TEXT DEFAULT ''");
addColumnIfMissing('bio_locks', 'public_key', "TEXT DEFAULT ''");
addColumnIfMissing('bio_locks', 'cose_alg', 'INTEGER DEFAULT 0');
addColumnIfMissing('bio_locks', 'sign_count', 'INTEGER DEFAULT 0');
addColumnIfMissing('bio_locks', 'last_used_at', 'INTEGER DEFAULT 0');
try { db.exec("ALTER TABLE bio_locks ADD COLUMN rp_id TEXT DEFAULT ''"); } catch {}
let defaultRpId = 'localhost';
try { defaultRpId = new URL(APP_URL).hostname.toLowerCase(); } catch {}
try { db.prepare("UPDATE bio_locks SET rp_id = ? WHERE rp_id = '' OR rp_id IS NULL").run(defaultRpId); } catch {}

// === [MODULE: STAGE N-1D TABLES] ===
const STICKER_SOUNDS_DIR = path.join(VAULT_DIR, 'sticker-sounds');
fs.mkdirSync(STICKER_SOUNDS_DIR, { recursive: true });
db.exec(`
  CREATE TABLE IF NOT EXISTS n1d_bucket_list (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    item TEXT NOT NULL,
    done INTEGER DEFAULT 0,
    added_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS n1d_room_auras (
    room_id TEXT PRIMARY KEY,
    aura TEXT DEFAULT 'default',
    updated_by TEXT,
    updated_at INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS n1d_sticker_sounds (
    sticker_key TEXT PRIMARY KEY,
    sound_file TEXT NOT NULL,
    uploaded_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);
addColumnIfMissing('messages', 'wish_redeemed', 'INTEGER DEFAULT 0');
addColumnIfMissing('messages', 'is_scratch', 'INTEGER DEFAULT 0');
db.exec('CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT DEFAULT "")');
if (!getAppConfig('beta_mode', '')) setAppConfig('beta_mode', 'open');
if (getAppConfig('beta_cap', '') === '') setAppConfig('beta_cap', '50');
db.exec(`
  CREATE TABLE IF NOT EXISTS n1d_used_prompts (
    room_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    prompt_hash TEXT NOT NULL,
    used_at INTEGER NOT NULL,
    PRIMARY KEY (room_id, game_type, prompt_hash)
  );
  CREATE TABLE IF NOT EXISTS n1d_ai_pool (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_type TEXT NOT NULL,
    prompt_hash TEXT UNIQUE NOT NULL,
    payload_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);
db.exec('CREATE TABLE IF NOT EXISTS chalchitra_progress (room_id TEXT NOT NULL, item_id TEXT NOT NULL, pos_sec INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0, PRIMARY KEY (room_id, item_id))');
// === [END MODULE: STAGE N-1D TABLES] ===
addColumnIfMissing('messages', 'silent', 'INTEGER DEFAULT 0');
addColumnIfMissing('messages', 'mentions_json', "TEXT DEFAULT '[]'");
addColumnIfMissing('room_members', 'role', "TEXT DEFAULT 'member'");
addColumnIfMissing('room_members', 'last_read_ts', 'INTEGER DEFAULT 0');
try {
  db.exec(`
    UPDATE room_members
    SET last_read_ts = COALESCE(
      (SELECT created_at FROM messages WHERE id = room_members.last_read_id),
      0
    )
    WHERE last_read_ts = 0 AND last_read_id > 0;
  `);
} catch {}
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS scheduled_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'text',
      content TEXT NOT NULL,
      reply_to INTEGER,
      ttl_seconds INTEGER DEFAULT 0,
      is_spoiler INTEGER DEFAULT 0,
      silent INTEGER DEFAULT 0,
      mentions_json TEXT DEFAULT '[]',
      scheduled_for INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sched_due ON scheduled_messages(status, scheduled_for);

    CREATE TABLE IF NOT EXISTS polls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL,
      message_id INTEGER,
      creator_id TEXT NOT NULL,
      question TEXT NOT NULL,
      options_json TEXT NOT NULL,
      allow_multiple INTEGER DEFAULT 0,
      closed INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_polls_room ON polls(room_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS poll_votes (
      poll_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      option_idx INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (poll_id, user_id, option_idx)
    );
  `);
  db.exec(`
    UPDATE room_members SET role = 'admin'
    WHERE role != 'admin' AND EXISTS (
      SELECT 1 FROM rooms r WHERE r.id = room_members.room_id AND r.type = 'group' AND r.created_by = room_members.user_id
    );
  `);
} catch (e) { console.error('Track6 table init error:', e); }
// === [STAGE 5A: CIRCLES (SPACES & CHANNELS)] ===
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS spaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      icon TEXT DEFAULT '🌀',
      owner_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      private_origin INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS space_members (
      space_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT DEFAULT 'member',
      is_private INTEGER DEFAULT 0,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (space_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_space_members_user ON space_members(user_id);
  `);
  addColumnIfMissing('rooms', 'space_id', "TEXT DEFAULT ''");
  addColumnIfMissing('rooms', 'channel_type', "TEXT DEFAULT 'text'");
  addColumnIfMissing('rooms', 'channel_mode', "TEXT DEFAULT 'standard'");
  addColumnIfMissing('rooms', 'category', "TEXT DEFAULT 'Channels'");
  addColumnIfMissing('rooms', 'position', 'INTEGER DEFAULT 0');
  addColumnIfMissing('rooms', 'allowed_members_json', "TEXT DEFAULT '[]'");
  db.exec('CREATE INDEX IF NOT EXISTS idx_rooms_space ON rooms(space_id, position, created_at)');
  addColumnIfMissing('space_members', 'profile_name', "TEXT DEFAULT ''");
  addColumnIfMissing('space_members', 'profile_bio', "TEXT DEFAULT ''");
  addColumnIfMissing('space_members', 'profile_avatar_path', "TEXT DEFAULT ''");
  addColumnIfMissing('space_members', 'profile_banner_path', "TEXT DEFAULT ''");
} catch (e) { console.error('Stage 5A table init error:', e); }
// === [STAGE 5B: PRIVATE VAULT SCHEMA] ===
try {
  addColumnIfMissing('users', 'private_vault_hash', "TEXT DEFAULT ''");
  addColumnIfMissing('room_members', 'is_private', 'INTEGER DEFAULT 0');
} catch (e) { console.error('Stage 5B table init error:', e); }
// === [STAGE 5D: VIDEO POSTERS & DURATION] ===
try {
  addColumnIfMissing('messages', 'poster_url', "TEXT DEFAULT ''");
  addColumnIfMissing('messages', 'duration_sec', 'INTEGER DEFAULT 0');
  addColumnIfMissing('users', 'is_placeholder', 'INTEGER DEFAULT 0');
} catch (e) { console.error('Stage 5D table init error:', e); }
// === [ANCHOR:SERVER_TABLES] ===
// [4E-1 Zero-Leak] Legacy shared 'general' room creation removed — isolated saved_<userId> vault only.

// ---------- Helpers ----------
function parseJsonSafe(str, fallback) {
  try { return JSON.parse(str || '') || fallback; } catch { return fallback; }
}

function getUserPrivacy(user) {
  return {
    discreetPush: true,
    privacyCurtain: true,
    readReceipts: true,
    showLastSeen: true,
    biometricLock: false,
    ...parseJsonSafe(user && user.privacy_json, {})
  };
}

function getUserPrefs(user) {
  return {
    sound: true,
    tone: 'chime',
    ringtone: 'classic',
    vibrate: true,
    fontSize: 'md',
    bubbleStyle: 'rounded',
    wallpaperDim: 35,
    defaultCamera: 'user',
    ...parseJsonSafe(user && user.prefs_json, {})
  };
}

function getAvatarOverrideMapForViewer(viewerId) {
  const map = new Map();
  if (!viewerId) return map;
  for (const row of db.prepare('SELECT owner_id, avatar_path FROM user_avatar_overrides WHERE viewer_id = ?').all(viewerId)) {
    map.set(row.owner_id, row.avatar_path);
  }
  return map;
}

function getVisibleUserIdsFor(user) {
  if (!user || user.is_admin) return null;
  const set = new Set([user.id]);
  for (const r of db.prepare('SELECT contact_id FROM user_contacts WHERE owner_id = ?').all(user.id)) {
    set.add(r.contact_id);
  }
  for (const r of db.prepare(
    "SELECT DISTINCT rm2.user_id AS peer_id FROM room_members rm1 JOIN room_members rm2 ON rm1.room_id = rm2.room_id WHERE rm1.user_id = ?"
  ).all(user.id)) {
    set.add(r.peer_id);
  }
  for (const r of db.prepare(
    "SELECT DISTINCT sm2.user_id AS peer_id FROM space_members sm1 JOIN space_members sm2 ON sm1.space_id = sm2.space_id WHERE sm1.user_id = ?"
  ).all(user.id)) {
    set.add(r.peer_id);
  }
  return set;
}

function emitRoomsRefreshForUser(userId) {
  for (const s of io.sockets.sockets.values()) {
    if (!s.user || s.isDuress) continue;
    if (s.user.is_admin || s.user.id === userId) {
      s.emit('rooms:refresh');
      continue;
    }
    const vis = getVisibleUserIdsFor(s.user);
    if (vis && vis.has(userId)) s.emit('rooms:refresh');
  }
}

function avatarUrlFor(user, viewerId = null, overrideMap = null) {
  if (!user) return null;
  let ap = user.avatar_path || null;
  if (viewerId && user.id && viewerId !== user.id) {
    if (overrideMap && overrideMap.has(user.id)) {
      ap = overrideMap.get(user.id);
    } else if (!overrideMap) {
      const ov = db.prepare('SELECT avatar_path FROM user_avatar_overrides WHERE owner_id = ? AND viewer_id = ?').get(user.id, viewerId);
      if (ov && ov.avatar_path) ap = ov.avatar_path;
    }
  }
  return ap ? `/api/avatars/${encodeURIComponent(path.basename(ap))}` : null;
}

function removeAvatarFileIfUnused(fname) {
  if (!fname) return;
  const base = path.basename(fname);
  const inUsers = db.prepare('SELECT 1 FROM users WHERE avatar_path = ? OR banner_path = ?').get(base, base);
  const inOv = db.prepare('SELECT 1 FROM user_avatar_overrides WHERE avatar_path = ?').get(base);
  const inSp = db.prepare('SELECT 1 FROM space_members WHERE profile_avatar_path = ? OR profile_banner_path = ?').get(base, base);
  if (inUsers || inOv || inSp) return;
  const fp = path.join(AVATARS_DIR, base);
  try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch {}
}

function getSpaceProfileForRoom(roomId, userId) {
  if (!roomId || !userId) return null;
  const rm = db.prepare('SELECT space_id FROM rooms WHERE id = ?').get(roomId);
  if (!rm || !rm.space_id) return null;
  return db.prepare('SELECT profile_name, profile_bio, profile_avatar_path, profile_banner_path FROM space_members WHERE space_id = ? AND user_id = ?').get(rm.space_id, userId) || null;
}

function getSpaceProfileMapForRooms(roomIds) {
  const roomSpaceMap = new Map();
  const spaceProfMap = new Map();
  const uniq = Array.from(new Set((roomIds || []).filter(Boolean)));
  if (!uniq.length) return { roomSpaceMap, spaceProfMap };
  const ph = uniq.map(() => '?').join(',');
  const spIds = new Set();
  for (const r of db.prepare(`SELECT id, space_id FROM rooms WHERE id IN (${ph}) AND space_id IS NOT NULL AND space_id != ''`).all(...uniq)) {
    roomSpaceMap.set(r.id, r.space_id);
    spIds.add(r.space_id);
  }
  if (spIds.size > 0) {
    const sArr = Array.from(spIds);
    const sph = sArr.map(() => '?').join(',');
    for (const sm of db.prepare(`SELECT space_id, user_id, profile_name, profile_bio, profile_avatar_path, profile_banner_path FROM space_members WHERE space_id IN (${sph})`).all(...sArr)) {
      if (sm.profile_name || sm.profile_bio || sm.profile_avatar_path || sm.profile_banner_path) {
        spaceProfMap.set(`${sm.space_id}:${sm.user_id}`, sm);
      }
    }
  }
  return { roomSpaceMap, spaceProfMap };
}

function resolveSpaceName(user, spProf) {
  if (spProf && spProf.profile_name) return spProf.profile_name;
  return user ? user.display_name : 'Unknown';
}

function resolveSpaceAvatar(user, spProf, viewerId = null, ovMap = null) {
  if (spProf && spProf.profile_avatar_path) return `/api/avatars/${encodeURIComponent(path.basename(spProf.profile_avatar_path))}`;
  return avatarUrlFor(user, viewerId, ovMap);
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function getSessionUser(token) {
  if (!token) return null;
  const nowTs = Date.now();
  const row = db.prepare(`
    SELECT u.*, s.last_active AS _sa, s.is_duress AS _is_duress FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > ?
  `).get(token, nowTs);
  if (row && (nowTs - (row._sa || 0) > 60000)) {
    db.prepare(`UPDATE sessions SET last_active = ? WHERE token = ?`).run(nowTs, token);
  }
  return row || null;
}

function canAccessRoomRow(room, userId) {
  if (!room || !userId) return false;
  if (!db.prepare('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?').get(room.id, userId)) return false;
  if (!room.space_id) return true;
  const sp = db.prepare('SELECT id, owner_id FROM spaces WHERE id = ?').get(room.space_id);
  if (!sp) return false;
  const sm = db.prepare('SELECT role FROM space_members WHERE space_id = ? AND user_id = ?').get(room.space_id, userId);
  if (!sm) return false;
  if (room.channel_mode === 'restricted') {
    if (sp.owner_id === userId || sm.role === 'admin') return true;
    const allowed = parseJsonSafe(room.allowed_members_json, []);
    return Array.isArray(allowed) && allowed.includes(userId);
  }
  return true;
}

function isRoomMember(roomId, userId) {
  const room = db.prepare('SELECT id, space_id, channel_mode, allowed_members_json FROM rooms WHERE id = ?').get(roomId);
  return canAccessRoomRow(room, userId);
}

function isSpaceAdmin(spaceId, user) {
  if (!spaceId || !user) return false;
  const sp = db.prepare('SELECT owner_id FROM spaces WHERE id = ?').get(spaceId);
  if (!sp) return false;
  if (sp.owner_id === user.id) return true;
  const sm = db.prepare('SELECT role FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, user.id);
  return sm?.role === 'admin';
}

function canPostInRoom(roomId, user) {
  if (!user) return false;
  const room = db.prepare('SELECT id, space_id, channel_mode, allowed_members_json FROM rooms WHERE id = ?').get(roomId);
  if (!canAccessRoomRow(room, user.id)) return false;
  if (room.space_id && room.channel_mode === 'announcement') {
    return isSpaceAdmin(room.space_id, user);
  }
  return true;
}

function syncChannelMembers(spaceId, roomId, channelMode, allowedIds = []) {
  const spaceMembers = db.prepare('SELECT user_id, role FROM space_members WHERE space_id = ?').all(spaceId);
  const sp = db.prepare('SELECT owner_id FROM spaces WHERE id = ?').get(spaceId);
  const allowSet = new Set(Array.isArray(allowedIds) ? allowedIds.map(String) : []);
  const eligible = new Set();
  for (const sm of spaceMembers) {
    if (channelMode !== 'restricted' || sm.user_id === sp?.owner_id || sm.role === 'admin' || allowSet.has(sm.user_id)) {
      eligible.add(sm.user_id);
    }
  }
  const existing = db.prepare('SELECT user_id FROM room_members WHERE room_id = ?').all(roomId).map((r) => r.user_id);
  const del = db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?');
  for (const uid of existing) {
    if (!eligible.has(uid)) del.run(roomId, uid);
  }
  const ins = db.prepare('INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, role) VALUES (?, ?, 0, ?)');
  for (const sm of spaceMembers) {
    if (eligible.has(sm.user_id)) {
      ins.run(roomId, sm.user_id, sm.user_id === sp?.owner_id || sm.role === 'admin' ? 'admin' : 'member');
    }
  }
}

function sanitizeFilename(name) {
  return (name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
}

function isExpiredRow(row, nowTs = Date.now()) {
  return !!(row.expires_at && row.expires_at <= nowTs);
}

function getFormattedPoll(pollId, viewerId = null) {
  const p = db.prepare('SELECT * FROM polls WHERE id = ?').get(Number(pollId));
  if (!p) return null;
  const options = parseJsonSafe(p.options_json, []);
  const votes = db.prepare('SELECT user_id, option_idx FROM poll_votes WHERE poll_id = ?').all(p.id);
  const counts = options.map(() => 0);
  const votersSet = new Set();
  const myVotes = [];
  for (const v of votes) {
    if (v.option_idx >= 0 && v.option_idx < counts.length) {
      counts[v.option_idx] += 1;
      votersSet.add(v.user_id);
      if (viewerId && v.user_id === viewerId) myVotes.push(v.option_idx);
    }
  }
  return {
    id: p.id,
    room_id: p.room_id,
    creator_id: p.creator_id,
    question: p.question,
    options,
    counts,
    totalVotes: votes.length,
    totalVoters: votersSet.size,
    myVotes,
    allow_multiple: !!p.allow_multiple,
    closed: !!p.closed,
    created_at: p.created_at
  };
}

function getFormattedPollsMap(pollIds, viewerId = null) {
  const map = new Map();
  if (!pollIds.length) return map;
  const ph = pollIds.map(() => '?').join(',');
  const polls = db.prepare(`SELECT * FROM polls WHERE id IN (${ph})`).all(...pollIds);
  const votes = db.prepare(`SELECT poll_id, user_id, option_idx FROM poll_votes WHERE poll_id IN (${ph})`).all(...pollIds);
  const votesByPoll = new Map();
  for (const v of votes) {
    if (!votesByPoll.has(v.poll_id)) votesByPoll.set(v.poll_id, []);
    votesByPoll.get(v.poll_id).push(v);
  }
  for (const p of polls) {
    const options = parseJsonSafe(p.options_json, []);
    const counts = options.map(() => 0);
    const votersSet = new Set();
    const myVotes = [];
    for (const v of (votesByPoll.get(p.id) || [])) {
      if (v.option_idx >= 0 && v.option_idx < counts.length) {
        counts[v.option_idx] += 1;
        votersSet.add(v.user_id);
        if (viewerId && v.user_id === viewerId) myVotes.push(v.option_idx);
      }
    }
    map.set(p.id, {
      id: p.id,
      room_id: p.room_id,
      creator_id: p.creator_id,
      question: p.question,
      options,
      counts,
      totalVotes: (votesByPoll.get(p.id) || []).length,
      totalVoters: votersSet.size,
      myVotes,
      allow_multiple: !!p.allow_multiple,
      closed: !!p.closed,
      created_at: p.created_at
    });
  }
  return map;
}

function resolveGroupMentions(roomId, text, explicitIds = []) {
  const members = db.prepare('SELECT u.id, u.username, u.display_name FROM room_members rm JOIN users u ON u.id = rm.user_id WHERE rm.room_id = ?').all(roomId);
  const valid = new Set(members.map((m) => m.id));
  const out = new Set(Array.isArray(explicitIds) ? explicitIds.map(String).filter((id) => valid.has(id)) : []);
  const txt = String(text || '').toLowerCase();
  if (txt.includes('@')) {
    for (const m of members) {
      const uname = String(m.username || '').toLowerCase();
      if (uname && new RegExp('(^|\\s)@' + uname.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&') + '(\\b|\\s|$)', 'i').test(txt)) {
        out.add(m.id);
      }
    }
  }
  return Array.from(out);
}

function formatMessage(row, viewerId = null) {
  const sender = db.prepare(`SELECT id, username, display_name, avatar_path, is_admin FROM users WHERE id = ?`).get(row.sender_id);
  const spProf = getSpaceProfileForRoom(row.room_id, row.sender_id);
  const nowTs = Date.now();
  const isDeleted = !!row.deleted_at;
  const isExpired = isExpiredRow(row, nowTs);

  if (isDeleted || isExpired) {
    return {
      id: row.id,
      room_id: row.room_id,
      sender_id: row.sender_id,
      sender_name: resolveSpaceName(sender, spProf),
      sender_username: sender ? sender.username : '',
      sender_avatar: resolveSpaceAvatar(sender, spProf, viewerId),
      type: 'text',
      content: '',
      deleted: true,
      expired: isExpired,
      edited: false,
      pinned: false,
      forwarded: false,
      is_spoiler: false, nsfw_flag: false,
      media_url: null,
      file_mime: null,
      file_name: null,
      file_size: 0,
      view_once: false,
      viewed: false,
      reply_to: null,
      reactions: [],
      expires_at: row.expires_at || null,
    ttl_seconds: Number(row.ttl_seconds || 0),
      created_at: row.created_at
    };
  }

  const reactions = db.prepare(`SELECT emoji, user_id FROM reactions WHERE message_id = ?`).all(row.id);
  let replyPreview = null;
  if (row.reply_to) {
    const r = db.prepare(`SELECT m.id, m.type, m.content, m.view_once, m.is_spoiler, m.deleted_at, m.expires_at, u.display_name FROM messages m LEFT JOIN users u ON u.id = m.sender_id WHERE m.id = ?`).get(row.reply_to);
    if (r) {
      const hidden = !!(r.deleted_at || isExpiredRow(r, nowTs));
      replyPreview = {
        id: r.id,
        senderName: r.display_name || 'User',
        text: hidden ? 'Message unavailable' : (r.view_once ? 'View-once media' : (r.is_spoiler ? 'Spoiler message' : (r.content || (r.type === 'audio' ? 'Voice note' : 'Attachment'))))
      };
    }
  }

  return {
    id: row.id,
    room_id: row.room_id,
    sender_id: row.sender_id,
    sender_name: resolveSpaceName(sender, spProf),
    sender_username: sender ? sender.username : '',
    sender_avatar: resolveSpaceAvatar(sender, spProf, viewerId),
    type: row.type,
    content: row.content || '',
    deleted: false,
    expired: false,
    edited: !!row.edited_at,
    pinned: !!row.pinned,
    forwarded: !!row.forwarded_from,
    is_spoiler: !!row.is_spoiler, nsfw_flag: !!row.nsfw_flag, wish_redeemed: !!row.wish_redeemed,
    silent: !!row.silent,
    mentions: parseJsonSafe(row.mentions_json, []),
    poll: row.type === 'poll' ? (() => { const meta = parseJsonSafe(row.content, {}); return meta.pollId ? getFormattedPoll(meta.pollId, viewerId) : null; })() : null,
    media_url: (!row.view_once && row.file_path) ? `/api/media/${row.id}` : null,
    poster_url: (!row.view_once && row.poster_url && !String(row.poster_url).startsWith('__')) ? `/api/media/${row.id}/poster` : null,
    duration_sec: Number(row.duration_sec || 0),
    file_mime: row.file_mime || null,
    file_name: row.view_once ? null : (row.file_name || null),
    file_size: row.view_once ? 0 : (row.file_size || 0),
    view_once: !!row.view_once,
    viewed: !!row.viewed,
    reply_to: replyPreview,
    reactions,
    expires_at: row.expires_at || null,
    ttl_seconds: Number(row.ttl_seconds || 0),
    created_at: row.created_at
  };
}

function formatMessagesBatch(rows, viewerId = null) {
  if (!rows || !rows.length) return [];
  const nowTs = Date.now();
  const ovMap = getAvatarOverrideMapForViewer(viewerId);
  const { roomSpaceMap, spaceProfMap } = getSpaceProfileMapForRooms(rows.map((r) => r.room_id));
  const userMap = new Map(db.prepare('SELECT id, username, display_name, avatar_path, is_admin FROM users').all().map((u) => [u.id, u]));
  const ids = rows.map((r) => r.id);
  const reactMap = new Map();
  const ph = ids.map(() => '?').join(',');
  for (const rc of db.prepare(`SELECT message_id, emoji, user_id FROM reactions WHERE message_id IN (${ph})`).all(...ids)) {
    if (!reactMap.has(rc.message_id)) reactMap.set(rc.message_id, []);
    reactMap.get(rc.message_id).push({ emoji: rc.emoji, user_id: rc.user_id });
  }
  const pollIds = Array.from(new Set(rows.filter((r) => r.type === 'poll').map((r) => parseJsonSafe(r.content, {}).pollId).filter(Boolean)));
  const pollsMap = getFormattedPollsMap(pollIds, viewerId);
  const replyIds = Array.from(new Set(rows.map((r) => r.reply_to).filter(Boolean)));
  const replyMap = new Map();
  if (replyIds.length) {
    const rph = replyIds.map(() => '?').join(',');
    for (const rp of db.prepare(`SELECT id, sender_id, type, content, view_once, is_spoiler, deleted_at, expires_at FROM messages WHERE id IN (${rph})`).all(...replyIds)) {
      const ru = userMap.get(rp.sender_id);
      const hidden = !!(rp.deleted_at || isExpiredRow(rp, nowTs));
      replyMap.set(rp.id, {
        id: rp.id,
        senderName: ru ? ru.display_name : 'User',
        text: hidden ? 'Message unavailable' : (rp.view_once ? 'View-once media' : (rp.is_spoiler ? 'Spoiler message' : (rp.content || (rp.type === 'audio' ? 'Voice note' : 'Attachment'))))
      });
    }
  }
  return rows.map((row) => {
    const sender = userMap.get(row.sender_id);
    const isDeleted = !!row.deleted_at;
    const _spId = roomSpaceMap.get(row.room_id) || '';
    const _spProf = _spId ? spaceProfMap.get(`${_spId}:${row.sender_id}`) : null;
    const isExpired = isExpiredRow(row, nowTs);
    if (isDeleted || isExpired) {
      return {
        id: row.id, room_id: row.room_id, sender_id: row.sender_id,
        sender_name: resolveSpaceName(sender, _spProf),
        sender_username: sender ? sender.username : '',
        sender_avatar: resolveSpaceAvatar(sender, _spProf, viewerId, ovMap),
        type: 'text', content: '', deleted: true, expired: isExpired,
        edited: false, pinned: false, forwarded: false, is_spoiler: false, nsfw_flag: false,
        media_url: null, file_mime: null, file_name: null, file_size: 0,
        view_once: false, viewed: false, reply_to: null, reactions: [],
        expires_at: row.expires_at || null,
    ttl_seconds: Number(row.ttl_seconds || 0), created_at: row.created_at
      };
    }
    return {
      id: row.id, room_id: row.room_id, sender_id: row.sender_id,
      sender_name: resolveSpaceName(sender, _spProf),
      sender_username: sender ? sender.username : '',
      sender_avatar: resolveSpaceAvatar(sender, _spProf, viewerId, ovMap),
      type: row.type, content: row.content || '',
      deleted: false, expired: false, edited: !!row.edited_at,
      pinned: !!row.pinned, forwarded: !!row.forwarded_from, is_spoiler: !!row.is_spoiler, nsfw_flag: !!row.nsfw_flag, wish_redeemed: !!row.wish_redeemed,
      silent: !!row.silent,
      mentions: parseJsonSafe(row.mentions_json, []),
      poll: row.type === 'poll' ? (pollsMap.get(parseJsonSafe(row.content, {}).pollId) || null) : null,
      media_url: (!row.view_once && row.file_path) ? `/api/media/${row.id}` : null,
      poster_url: (!row.view_once && row.poster_url && !String(row.poster_url).startsWith('__')) ? `/api/media/${row.id}/poster` : null,
      duration_sec: Number(row.duration_sec || 0),
      file_mime: row.file_mime || null,
      file_name: row.view_once ? null : (row.file_name || null),
      file_size: row.view_once ? 0 : (row.file_size || 0),
      view_once: !!row.view_once, viewed: !!row.viewed,
      reply_to: row.reply_to ? (replyMap.get(row.reply_to) || null) : null,
      reactions: reactMap.get(row.id) || [],
      expires_at: row.expires_at || null,
    ttl_seconds: Number(row.ttl_seconds || 0), created_at: row.created_at
    };
  });
}

function summarizeMessage(row) {
  if (!row) return null;
  if (row.deleted_at || isExpiredRow(row)) return { text: 'Message removed', created_at: row.created_at };
  if (row.view_once) return { text: row.viewed ? 'Opened view-once media' : 'View-once media', created_at: row.created_at };
  if (row.type === 'sticker') return { text: 'Sticker', created_at: row.created_at };
  if (row.type === 'gif') return { text: 'GIF', created_at: row.created_at };
  if (row.type === 'poll') { const p = parseJsonSafe(row.content, {}); return { text: p.question ? `📊 Poll: ${p.question}` : '📊 Poll', created_at: row.created_at }; }
  if (row.type === 'location') return { text: '📍 Safe Location Check-In', created_at: row.created_at };
  if (row.type === 'audio') return { text: 'Voice message', created_at: row.created_at };
  if (row.file_path) {
    const mime = row.file_mime || '';
    const tag = mime.startsWith('image/') ? 'Photo' : (mime.startsWith('video/') ? 'Video' : (row.file_name || 'File'));
    return { text: row.content ? `${tag}: ${row.content}` : tag, created_at: row.created_at };
  }
  return { text: row.content || '', created_at: row.created_at };
}

function summarizeDevice(ua) {
  const s = String(ua || '');
  let os = 'Unknown Device';
  if (/iPhone|iPad/i.test(s)) os = 'iOS';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/Windows/i.test(s)) os = 'Windows';
  else if (/Macintosh|Mac OS/i.test(s)) os = 'macOS';
  else if (/Linux/i.test(s)) os = 'Linux';
  let browser = 'Browser';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/Chrome\//i.test(s)) browser = 'Chrome';
  else if (/Safari\//i.test(s)) browser = 'Safari';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  return `${os} • ${browser}`;
}

function dirStats(dir) {
  let count = 0; let bytes = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      const st = fs.statSync(path.join(dir, f));
      if (st.isFile()) { count++; bytes += st.size; }
    }
  } catch {}
  return { count, bytes };
}

// ---------- OIDC Discovery ----------
let oidcCache = null;
function toOidcFetchUrl(url) { if (!OIDC_INTERNAL_URL || !OIDC_ISSUER) return url; const s = String(url || ''); return s.startsWith(OIDC_ISSUER) ? OIDC_INTERNAL_URL + s.slice(OIDC_ISSUER.length) : url; }
async function getOidcConfig() {
  if (oidcCache) return oidcCache;
  const res = await fetch(toOidcFetchUrl(`${OIDC_ISSUER}/.well-known/openid-configuration`));
  if (!res.ok) throw new Error(`OIDC discovery failed: ${res.status}`);
  oidcCache = await res.json();
  return oidcCache;
}

function decodeJwtPayload(jwt) {
  try {
    const parts = jwt.split('.');
    if (parts.length < 2) return {};
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  } catch { return {}; }
}

// ---------- One-Time View-Once Tokens ----------
const viewOnceTokens = new Map();
setInterval(() => {
  const t = Date.now();
  for (const [k, v] of viewOnceTokens.entries()) {
    if (v.expiresAt < t) viewOnceTokens.delete(k);
  }
}, 15000);

// ---------- Privacy-First Push Helper ----------
function logSecurityAudit(req, user, eventType, detail = '') {
  try {
    const ip = String((req && (req.headers['x-forwarded-for'] || req.socket?.remoteAddress)) || '').split(',')[0].trim().slice(0, 64);
    const ua = req ? summarizeDevice(req.headers['user-agent']) : '';
    db.prepare('INSERT INTO security_audit_logs (user_id, username, event_type, detail, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(user?.id || '', user?.username || '', String(eventType), String(detail).slice(0, 140), ip, ua, Date.now());
    db.prepare('DELETE FROM security_audit_logs WHERE id NOT IN (SELECT id FROM security_audit_logs ORDER BY id DESC LIMIT 200)').run();
  } catch {}
}

function isUserInPanicCloak(userId) {
  if (!userId || !activePanicUsers.has(userId)) return false;
  const exp = activePanicUsers.get(userId);
  if (exp < Date.now()) { activePanicUsers.delete(userId); return false; }
  return true;
}

function isRoomInPanicCover(roomId) {
  if (!roomId || !activePanicRooms.has(roomId)) return false;
  const entry = activePanicRooms.get(roomId);
  if (entry.expiresAt < Date.now()) { activePanicRooms.delete(roomId); return false; }
  return true;
}

const lastPushHealthByUser = new Map();

function computeUserTotalUnread(userId) {
  try {
    const nowTs = Date.now();
    const rows = db.prepare('SELECT room_id, last_read_id, last_read_ts FROM room_members WHERE user_id = ?').all(userId);
    let total = 0;
    for (const r of rows) {
      if (isUserRoomPrivate(r.room_id, userId)) continue;
      const rTs = Number(r.last_read_ts || 0);
      const rId = Number(r.last_read_id || 0);
      const c = rTs > 0
        ? db.prepare(`SELECT COUNT(*) AS cnt FROM messages WHERE room_id = ? AND sender_id != ? AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > ?) AND (created_at > ? OR (created_at = ? AND id > ?))`).get(r.room_id, userId, nowTs, rTs, rTs, rId)
        : db.prepare(`SELECT COUNT(*) AS cnt FROM messages WHERE room_id = ? AND id > ? AND sender_id != ? AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)`).get(r.room_id, rId, userId, nowTs);
      total += Number(c?.cnt || 0);
    }
    return total;
  } catch {
    return 0;
  }
}

const MOBILE_APK_DIR = "/app/apk";
const attestChallenges = new Map();
const nativeAuthHandoffs = new Map();
const pendingPassphraseLogins = new Map();
function hashSecretPass(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(pw), salt, 64).toString("hex");
  return salt + ":" + hash;
}
function verifySecretPass(pw, stored) {
  if (!pw || !stored || !stored.includes(":")) return false;
  const parts = stored.split(":");
  const salt = parts[0], hex = parts[1];
  if (!salt || !hex) return false;
  try {
    const a = crypto.scryptSync(String(pw), salt, 64);
    const b = Buffer.from(hex, "hex");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch { return false; }
}

async function sendPushToUser(userId, payload) {
  if (isUserInPanicCloak(userId)) {
    lastPushHealthByUser.set(userId, { status: 'skipped', detail: 'Panic cloak active', at: Date.now() });
    return;
  }
  if (payload && payload.roomId && isRoomInPanicCover(payload.roomId)) {
    const entry = activePanicRooms.get(payload.roomId);
    if (entry && entry.userId === userId) {
      lastPushHealthByUser.set(userId, { status: 'skipped', detail: 'Room panic cover active', at: Date.now() });
      return;
    }
  }
  const isPrivatePush = !!(
    (payload?.roomId && isUserRoomPrivate(payload.roomId, userId)) ||
    (payload?.isCall && payload?.callerId && isCallPrivateForUser({ room_id: payload.roomId, caller_id: payload.callerId, callee_id: userId }, userId))
  );
  const user = db.prepare(`SELECT privacy_json, prefs_json FROM users WHERE id = ?`).get(userId);
  const privacy = getUserPrivacy(user);
  if (isPrivatePush && !privacy.discreetPush) {
    return;
  }
  const subs = db.prepare(`SELECT endpoint, sub_json FROM push_subscriptions WHERE user_id = ?`).all(userId);
  const prefs = getUserPrefs(user);
  let safePayload = { ...payload };
  if (privacy.discreetPush || isPrivatePush) {
    if (payload?.isCall) {
      const item = getNextDiscreetHeadline(userId, prefs);
      safePayload = {
        title: 'Breaking Brief',
        body: item.title,
        image: item.image || undefined,
        url: `/?discreet_article=${encodeURIComponent(item.url)}`,
        articleUrl: item.url,
        roomId: '',
        tag: `call-brief-${payload.callerId || 'alert'}`,
        vibrate: [260, 120, 260, 120, 500],
        isCall: false
      };
    } else {
      const scheduleMode = prefs.discreetSchedule || 'always';
      let inSchedule = true;
      if (scheduleMode === 'scheduled') {
        try {
          const tz = prefs.userTimeZone || 'UTC';
          const now = new Date();
          const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(now);
          const h = Number(parts.find(p => p.type === 'hour')?.value || 0);
          const m = Number(parts.find(p => p.type === 'minute')?.value || 0);
          const currentMin = h * 60 + m;

          const startMin = Number(prefs.discreetStartMin ?? (Number(prefs.discreetStartHour ?? 8) * 60));
          const endMin = Number(prefs.discreetEndMin ?? (Number(prefs.discreetEndHour ?? 19) * 60));
          if (startMin <= endMin) {
            inSchedule = currentMin >= startMin && currentMin < endMin;
          } else {
            inSchedule = currentMin >= startMin || currentMin < endMin;
          }
        } catch { inSchedule = true; }
      }

      if (inSchedule) {
        const item = getNextDiscreetHeadline(userId, prefs);
        safePayload = {
          title: item.source || 'News Brief',
          body: item.title,
          image: item.image || undefined,
          url: `/?discreet_article=${encodeURIComponent(item.url)}`,
          articleUrl: item.url,
          roomId: '',
          tag: 'news-brief'
        };
      } else {
        safePayload = { title: 'System Sync', body: 'Background update complete', roomId: '', tag: 'sys-sync' };
      }
      if (!payload?.silent && Array.isArray(payload?.vibrate) && payload.vibrate.length) {
        safePayload = { ...safePayload, vibrate: payload.vibrate };
      }
      if (payload?.silent) {
        safePayload = { ...safePayload, silent: true };
        delete safePayload.vibrate;
      }
    }
  } else if (payload?.isCall) {
    const ring = prefs.ringtone || 'pulse';
    const cType = payload.callType === 'video' ? 'video' : 'audio';
    const wakeUrl = `/?call_wake=1&call_from=${encodeURIComponent(payload.callerId || '')}&caller_name=${encodeURIComponent(payload.callerName || '')}&call_type=${encodeURIComponent(cType)}&room_id=${encodeURIComponent(payload.roomId || '')}&ringtone=${encodeURIComponent(ring)}`;
    safePayload = {
      ...payload,
      ringtone: ring,
      requireInteraction: true,
      vibrate: [300, 150, 300, 150, 400],
      actions: [
        { action: 'answer', title: 'Answer' },
        { action: 'decline', title: 'Decline' }
      ],
      url: wakeUrl
    };
  } else if (payload?.silent) {
    safePayload = { ...safePayload, silent: true };
    delete safePayload.vibrate;
  } else if (Array.isArray(payload?.vibrate) && payload.vibrate.length) {
    safePayload = { ...safePayload, vibrate: payload.vibrate };
  }
  const unreadCount = Math.max(1, computeUserTotalUnread(userId));
  safePayload = { ...safePayload, unreadCount };
  const body = JSON.stringify(safePayload);
  for (const s of subs) {
    try {
      const resp = await webpush.sendNotification(JSON.parse(s.sub_json), body);
      lastPushHealthByUser.set(userId, { status: 'ok', code: resp?.statusCode || 201, detail: 'Delivered to push service', at: Date.now() });
    } catch (err) {
      const code = Number(err?.statusCode || 0);
      if (code === 400 || code === 401 || code === 403 || code === 404 || code === 410) {
        db.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ?`).run(s.endpoint);
        lastPushHealthByUser.set(userId, { status: 'pruned', code, detail: `Removed stale endpoint (HTTP ${code})`, at: Date.now() });
      } else {
        lastPushHealthByUser.set(userId, { status: 'error', code, detail: err?.body || err?.message || 'Push service error', at: Date.now() });
        console.error('WebPush error:', code || '', err?.body || err?.message || err);
      }
    }
  }
}

async function sendPushToRoom(roomId, excludeUserId, payload, mentionUserIds = []) {
  const mentionSet = new Set(Array.isArray(mentionUserIds) ? mentionUserIds : []);
  const members = db.prepare(`SELECT user_id, muted FROM room_members WHERE room_id = ?`).all(roomId);
  for (const m of members) {
    if (m.user_id === excludeUserId) continue;
    if (!isRoomMember(roomId, m.user_id)) continue;
    const isMentioned = mentionSet.has(m.user_id);
    if (m.muted && !isMentioned) continue;
    const msgPayload = isMentioned && !payload?.silent
      ? { ...payload, title: `@Mention · ${payload.title || 'Group'}`, tag: `mention-${roomId}` }
      : payload;
    await sendPushToUser(m.user_id, msgPayload);
  }
}

// ---------- Express App ----------
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
app.use(express.json({ limit: '5mb' }));
app.use(cookieParser(SESSION_SECRET));

function noStore(req, res, next) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
}
// ---------- Zero-Disk Speed Hack: Server RAM Cache & JSON Gzip ----------
const RAM_CACHE_MAX = 40 * 1024 * 1024;
let ramCacheBytes = 0;
const ramFileCache = new Map();
const CHAL_POSTER_CACHE_MAX = 16 * 1024 * 1024;
let chalPosterBytes = 0;
const chalPosterCache = new Map();

function sendFileRamCached(res, filePath, contentType, disposition, opts = {}) {
  try {
    const st = fs.statSync(filePath);
    if (opts.etag) {
      const etag = `"sv3-${Math.floor(st.mtimeMs)}-${st.size}"`;
      res.setHeader('ETag', etag);
      if (!opts.keepCacheControl) {
        res.setHeader('Cache-Control', 'private, max-age=300, must-revalidate');
      }
      const inm = opts.req?.headers?.['if-none-match'];
      if (inm && inm === etag) {
        return res.status(304).end();
      }
    } else {
      res.setHeader('Cache-Control', 'no-store, private');
    }
    if (st.size <= 2 * 1024 * 1024) {
      const key = filePath + ':' + st.mtimeMs;
      let buf = ramFileCache.get(key);
      if (buf) {
        ramFileCache.delete(key);
        ramFileCache.set(key, buf);
      } else {
        buf = fs.readFileSync(filePath);
        while (ramCacheBytes + buf.length > RAM_CACHE_MAX && ramFileCache.size > 0) {
          const oldestKey = ramFileCache.keys().next().value;
          ramCacheBytes -= ramFileCache.get(oldestKey).length;
          ramFileCache.delete(oldestKey);
        }
        ramFileCache.set(key, buf);
        ramCacheBytes += buf.length;
      }
      if (contentType) res.setHeader('Content-Type', contentType);
      if (disposition) res.setHeader('Content-Disposition', disposition);
      res.setHeader('Content-Length', buf.length);
      return res.end(buf);
    }
  } catch {}
  if (contentType) res.setHeader('Content-Type', contentType);
  if (disposition) res.setHeader('Content-Disposition', disposition);
  return res.sendFile(filePath);
}

app.use((req, res, next) => {
  const ae = String(req.headers['accept-encoding'] || '');
  if (!ae.includes('gzip')) return next();
  const origJson = res.json.bind(res);
  res.json = (body) => {
    const raw = Buffer.from(JSON.stringify(body));
    if (raw.length < 1024) return origJson(body);
    zlib.gzip(raw, (err, gz) => {
      if (err) return origJson(body);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', gz.length);
      res.end(gz);
    });
    return res;
  };
  next();
});


app.use('/api', noStore);
app.use('/auth', noStore);
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache, private')
}));



// === [ALIRA ROOT MOUNT] ===
app.get(['/manifest.webmanifest', '/v3/manifest.webmanifest'], (req, res) => {
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, private');
  res.json({
    id: '/',
    name: 'Alira',
    short_name: 'Alira',
    description: 'Private Sovereign Communications',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#07090e',
    theme_color: '#07090e',
    orientation: 'portrait-primary',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
    ],
    share_target: {
      action: '/share-target',
      method: 'POST',
      enctype: 'multipart/form-data',
      params: {
        title: 'title',
        text: 'text',
        url: 'url',
        files: [
          {
            name: 'files',
            accept: [
              'image/*',
              'video/*',
              'audio/*',
              'application/zip',
              'application/x-zip-compressed',
              'text/plain',
              'application/json',
              'application/pdf',
              '*/*'
            ]
          }
        ]
      }
    }
  });
});

app.post(['/share-target', '/v3/share-target'], (req, res) => {
  res.redirect(303, '/');
});

const v3DistDir = path.join(__dirname, 'dist-v3');
// Serve Alira app directly at / (chats if authenticated, Sign-In card if not).
// Public showcase & APK hub remains live at /home, /full, and /lean.
app.use('/', express.static(v3DistDir, {
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache, private')
}));
app.get(['/v3', '/v3/*'], (req, res) => {
  res.redirect(301, '/');
});
// === [END ALIRA ROOT MOUNT] ===

function handleDuressRequest(req, res) {
  const p = String(req.path || "/").replace(/\/+$/, "") || "/";
  const m = String(req.method || "GET").toUpperCase();
  const me = req.user;
  if (m === "GET" && p === "/api/bootstrap") {
    return res.json({
      me: {
        id: me.id, username: me.username, display_name: me.display_name, email: "", avatar_url: null, banner_url: null,
        just_logged_in: false, avatar_overrides: [], bio: "Available", is_admin: false, theme: {},
        privacy: { discreetPush: true, privacyCurtain: false, readReceipts: true, showLastSeen: true, biometricLock: false, biometricNeedsDomainEnroll: false },
        biometricCount: 0, prefs: {}
      },
      users: [], rooms: [], spaces: [], voiceByRoom: {}, onlineUserIds: [], vapidPublicKey: "", iceServers: []
    });
  }
  if (m === "GET" && p === "/api/sessions") {
    const row = db.prepare("SELECT token, user_agent, created_at, last_active FROM sessions WHERE token = ? AND is_duress = 1").get(req.sessionToken);
    return res.json({ sessions: row ? [{ id: row.token.slice(0, 12), device: summarizeDevice(row.user_agent), created_at: row.created_at || row.last_active || Date.now(), last_active: row.last_active || row.created_at || Date.now(), isCurrent: true }] : [] });
  }
  if (m === "DELETE" && p.startsWith("/api/sessions/")) {
    const prefix = p.slice("/api/sessions/".length);
    if (prefix && req.sessionToken && req.sessionToken.slice(0, 12) === prefix) {
      db.prepare("DELETE FROM sessions WHERE token = ? AND is_duress = 1").run(req.sessionToken);
      res.clearCookie("samvaad_sid");
    }
    return res.json({ ok: true });
  }
  if (m === "POST" && p === "/auth/logout-all") {
    if (req.sessionToken) db.prepare("DELETE FROM sessions WHERE token = ? AND is_duress = 1").run(req.sessionToken);
    res.clearCookie("samvaad_sid");
    return res.json({ ok: true });
  }
  if (m === "GET" && p === "/api/calls") return res.json({ calls: [] });
  if (m === "GET" && p === "/api/stats") return res.json({ totalMsgs: 0, myMsgs: 0, media: { count: 0, bytes: 0 }, viewOnce: { count: 0, bytes: 0 }, isAdmin: false });
  if (m === "GET" && p === "/api/stickers") return res.json({ saved: [], packs: [] });
  if (m === "GET" && p === "/api/import/jobs") return res.json({ jobs: [] });
  if (m === "GET" && p === "/api/biometric/status") return res.json({ enabled: false, credIds: [], count: 0, devices: [], windowsKeyConfigured: false, desktopKeyConfigured: false, isWindowsClient: isWindowsUa(req) });
  if (m === "GET" && p === "/api/push/diagnostics") return res.json({ subCount: 0, endpointSynced: false, panicActive: false, discreetPush: false, lastHealth: null });
  if (m === "GET" && p === "/api/security/passphrases") return res.json({ hasLoginPassphrase: false, hasDuressPassphrase: false });
  return res.status(403).json({ error: "Forbidden" });
}

function requireAuth(req, res, next) {
  const user = getSessionUser(req.cookies.samvaad_sid);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  req.user = user;
  req.sessionToken = req.cookies.samvaad_sid;
  req.isDuress = !!(user && user._is_duress);
  if (req.isDuress) return handleDuressRequest(req, res);
  next();
}

// ---------- Auth Routes (Kavach OIDC) ----------
function sanitizeAuthNext(raw) {
  const s = String(raw || '').trim();
  if (s.startsWith('/') && !s.startsWith('//') && !/[\r\n\\]/.test(s)) return s;
  return '/';
}

app.get('/auth/login', async (req, res) => {
  try {
    const cfg = await getOidcConfig();
    const state = crypto.randomBytes(24).toString('hex');
    const safeNext = sanitizeAuthNext(req.query.next);
    const isSwitch = req.query.switch === '1' || req.query.switch === 'true';
    res.cookie('samvaad_oidc_state', state, { httpOnly: true, secure: COOKIE_SECURE, sameSite: 'lax', maxAge: 10 * 60 * 1000 });
    res.cookie("samvaad_oidc_next", safeNext, { httpOnly: true, secure: COOKIE_SECURE, sameSite: "lax", maxAge: 10 * 60 * 1000 });
    const inviteCode = String(req.query.invite || '').trim().slice(0, 64);
    if (inviteCode) {
      res.cookie('samvaad_beta_invite', inviteCode, { httpOnly: true, secure: COOKIE_SECURE, sameSite: 'lax', maxAge: 15 * 60 * 1000 });
    } else {
      res.clearCookie('samvaad_beta_invite');
    }
    const nativeScheme = String(req.query.native_scheme || "").trim();
    if (ALLOWED_ANDROID_PKGS.includes(nativeScheme)) {
      res.cookie("samvaad_oidc_native", nativeScheme, { httpOnly: true, secure: COOKIE_SECURE, sameSite: "lax", maxAge: 10 * 60 * 1000 });
    } else {
      res.clearCookie("samvaad_oidc_native");
    }
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: OIDC_CLIENT_ID,
      redirect_uri: `${APP_URL}/auth/callback`,
      scope: 'openid profile email groups',
      state
    });
    if (req.query.reauth === "1") { params.set("prompt", "login"); params.set("max_age", "0"); } else if (isSwitch) params.set("prompt", "select_account");
    res.redirect(`${cfg.authorization_endpoint}?${params.toString()}`);
  } catch (err) {
    console.error('OIDC login error:', err);
    res.status(500).send('Unable to reach OIDC login server.');
  }
});

app.get('/auth/callback', async (req, res) => {
  try {
    const { code, state, error, error_description } = req.query;
    if (error) return res.status(403).type('text/plain').send(`Sign-in denied: ${error_description || error}`);
    if (!code || !state || state !== req.cookies.samvaad_oidc_state) {
      return res.status(400).send('Invalid or expired login state. <a href="/auth/login">Try again</a>');
    }
    const nextReturnUrl = sanitizeAuthNext(req.cookies.samvaad_oidc_next);
    res.clearCookie('samvaad_oidc_state');
    res.clearCookie('samvaad_oidc_next');
    const nativeScheme = String(req.cookies.samvaad_oidc_native || "").trim();
    res.clearCookie("samvaad_oidc_native");
    const cfg = await getOidcConfig();
    const tokenRes = await fetch(toOidcFetchUrl(cfg.token_endpoint), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: String(code),
        redirect_uri: `${APP_URL}/auth/callback`,
        client_id: OIDC_CLIENT_ID,
        client_secret: OIDC_CLIENT_SECRET
      })
    });
    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      console.error('Token exchange failed:', tokenData);
      return res.status(401).send('OIDC token exchange failed.');
    }

    let userInfo = {};
    if (cfg.userinfo_endpoint) {
      const uiRes = await fetch(toOidcFetchUrl(cfg.userinfo_endpoint), { headers: { Authorization: `Bearer ${tokenData.access_token}` } });
      if (uiRes.ok) userInfo = await uiRes.json();
    }
    const idClaims = tokenData.id_token ? decodeJwtPayload(tokenData.id_token) : {};
    const merged = { ...idClaims, ...userInfo };

    const sub = String(merged.sub || '');
    if (!sub) return res.status(401).send('Missing user identity from OIDC provider.');
    const username = String(merged.preferred_username || merged.email || sub).trim();
    const displayName = String(merged.display_name || merged.name || username).trim();
    const email = String(merged.email || '');
    const groups = Array.isArray(merged.groups) ? merged.groups.map(g => String(g).toLowerCase()) : [];
    const isAdmin = (username.toLowerCase() === ADMIN_USERNAME || groups.includes('administrator')) ? 1 : 0;

    const ts = Date.now();
    const inviteCodeCookie = String(req.cookies.samvaad_beta_invite || '').trim();
    res.clearCookie('samvaad_beta_invite');
    const existing = db.prepare(`SELECT display_name, signup_via_invite FROM users WHERE id = ?`).get(sub);
    let signupViaInvite = existing ? Number(existing.signup_via_invite || 0) : 0;
    let matchedInviteId = '';

    if (!existing && !isAdmin) {
      const matchedInvite = db.prepare(`
        SELECT id, code FROM beta_invites
        WHERE revoked = 0 AND (used_by IS NULL OR used_by = '')
          AND (expires_at = 0 OR expires_at > ?)
          AND (
            (? != '' AND UPPER(code) = UPPER(?))
            OR (? != '' AND LOWER(email) = LOWER(?))
            OR (? != '' AND LOWER(username) = LOWER(?))
          )
        ORDER BY created_at DESC LIMIT 1
      `).get(ts, inviteCodeCookie, inviteCodeCookie, email, email, username, username);

      if (matchedInvite) {
        signupViaInvite = 1;
        matchedInviteId = matchedInvite.id;
      } else {
        const stats = getBetaStats();
        if (stats.betaMode === 'invite_only') {
          logSecurityAudit(req, { id: sub, username }, 'beta_gate_denied', 'Invite-only mode');
          return res.status(403).send('<!doctype html><html><body style="font-family:system-ui;background:#0b0f17;color:#eef2ff;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px"><div style="max-width:420px;text-align:center"><h2>Private Beta — Invite Required</h2><p style="color:#94a3b8">Alira is currently invite-only. Ask an administrator for an invite link or ask them to invite your username/email.</p><a href="/" style="color:#7dd3fc">Back to Alira</a></div></body></html>');
        }
        if (stats.betaCap > 0 && stats.openUserCount >= stats.betaCap) {
          logSecurityAudit(req, { id: sub, username }, 'beta_gate_denied', 'Beta cap reached');
          return res.status(403).send('<!doctype html><html><body style="font-family:system-ui;background:#0b0f17;color:#eef2ff;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px"><div style="max-width:420px;text-align:center"><h2>Private Beta Capacity Reached</h2><p style="color:#94a3b8">All open beta slots are currently full. Admin invites are still accepted.</p><a href="/" style="color:#7dd3fc">Back to Alira</a></div></body></html>');
        }
      }
    }

    db.prepare(`
      INSERT INTO users (id, username, display_name, email, is_admin, signup_via_invite, last_seen, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        username = excluded.username,
        display_name = COALESCE(NULLIF(users.display_name, ''), excluded.display_name),
        email = excluded.email,
        is_admin = excluded.is_admin,
        last_seen = excluded.last_seen
    `).run(sub, username, existing ? existing.display_name : displayName, email, isAdmin, signupViaInvite, ts, ts);

    if (matchedInviteId) {
      db.prepare('UPDATE beta_invites SET used_by = ?, used_at = ? WHERE id = ?').run(sub, ts, matchedInviteId);
      logSecurityAudit(req, { id: sub, username }, 'beta_invite_redeemed', 'Joined via admin invite');
    }

    // [4E-1 Zero-Leak] Auto-join 'general' removed — new users start strictly isolated in saved_<userId>.

    const loginPwHash = getAppConfig("login_pw_" + sub, "").trim();
    if (loginPwHash) {
      const pendingToken = crypto.randomBytes(24).toString("hex");
      const nowMs = Date.now();
      for (const [k, v] of pendingPassphraseLogins.entries()) {
        if (v.expiresAt < nowMs) pendingPassphraseLogins.delete(k);
      }
      pendingPassphraseLogins.set(pendingToken, {
        userId: sub, username, ua: String(req.headers["user-agent"] || "").slice(0, 240),
        nativeScheme, nextReturnUrl, fails: 0, expiresAt: nowMs + 300000
      });
      if (ALLOWED_ANDROID_PKGS.includes(nativeScheme)) {
        return res.redirect(nativeScheme + "://auth?pending=" + encodeURIComponent(pendingToken));
      }
      res.cookie("samvaad_pw_pending", pendingToken, { httpOnly: true, secure: COOKIE_SECURE, sameSite: "lax", maxAge: 300000 });
      return res.redirect("/?passphrase=1");
    }
    const sessionToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = ts + 30 * 24 * 60 * 60 * 1000;
    const ua = String(req.headers['user-agent'] || '').slice(0, 240);
    db.prepare(`INSERT INTO sessions (token, user_id, user_agent, created_at, last_active, expires_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(sessionToken, sub, ua, ts, ts, expiresAt);
    logSecurityAudit(req, { id: sub, username }, 'oidc_login', 'OIDC session issued');

    res.cookie('samvaad_sid', sessionToken, {
      httpOnly: true,
      secure: COOKIE_SECURE,
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000
    });
    if (ALLOWED_ANDROID_PKGS.includes(nativeScheme)) {
      const code = crypto.randomBytes(32).toString("hex");
      const nowMs = Date.now();
      for (const [k, v] of nativeAuthHandoffs.entries()) {
        if (v.expiresAt < nowMs) nativeAuthHandoffs.delete(k);
      }
      nativeAuthHandoffs.set(code, { sessionToken, expiresAt: nowMs + 60000 });
      return res.redirect(nativeScheme + "://auth?code=" + encodeURIComponent(code));
    }
    res.redirect(nextReturnUrl);
  } catch (err) {
    console.error('OIDC callback error:', err);
    res.status(500).send('Authentication error. <a href="/">Return to Alira</a>');
  }
});

app.get("/auth/native-exchange", (req, res) => {
  const pending = String(req.query.pending || "").trim();
  if (pending) {
    const pe = pendingPassphraseLogins.get(pending);
    if (!pe || pe.expiresAt < Date.now()) return res.redirect("/auth/login?next=/");
    res.cookie("samvaad_pw_pending", pending, { httpOnly: true, secure: COOKIE_SECURE, sameSite: "lax", maxAge: 300000 });
    return res.redirect("/?passphrase=1");
  }
  const code = String(req.query.code || "").trim();
  const entry = code ? nativeAuthHandoffs.get(code) : null;
  if (code) nativeAuthHandoffs.delete(code);
  if (!entry || entry.expiresAt < Date.now()) {
    return res.redirect("/auth/login?next=/");
  }
  res.cookie("samvaad_sid", entry.sessionToken, {
    httpOnly: true,
    secure: COOKIE_SECURE,
    sameSite: "lax",
    maxAge: 30 * 24 * 60 * 60 * 1000
  });
  return res.redirect("/");
});

app.post('/auth/logout', (req, res) => {
  const sid = req.cookies.samvaad_sid;
  if (sid) {
    const dSess = db.prepare("SELECT is_duress FROM sessions WHERE token = ?").get(sid);
    if (dSess && dSess.is_duress) {
      db.prepare("DELETE FROM sessions WHERE token = ? AND is_duress = 1").run(sid);
      res.clearCookie("samvaad_sid");
      return res.json({ ok: true });
    }
  }
  const endpoint = req.body?.endpoint ? String(req.body.endpoint) : '';
  if (endpoint) {
    db.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ?`).run(endpoint);
  }
  if (sid) {
    const sess = db.prepare(`SELECT user_id FROM sessions WHERE token = ?`).get(sid);
    if (sess?.user_id) revokeUserPrivateTokens(sess.user_id, sid);
    if (!endpoint && sess?.user_id) {
      db.prepare(`DELETE FROM push_subscriptions WHERE user_id = ?`).run(sess.user_id);
    }
    db.prepare(`DELETE FROM sessions WHERE token = ?`).run(sid);
  }
  res.clearCookie('samvaad_sid');
  res.json({ ok: true });
});

app.post('/auth/logout-all', requireAuth, (req, res) => {
  revokeUserPrivateTokens(req.user.id);
  db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(req.user.id);
  db.prepare(`DELETE FROM push_subscriptions WHERE user_id = ?`).run(req.user.id);
  io.to(`user:${req.user.id}`).emit('session:revoked');
  res.clearCookie('samvaad_sid');
  res.json({ ok: true });
});

// ---------- Uploads Storage ----------
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const kind = String(req.uploadKind || req.query.kind || 'media');
    if (kind === 'view_once') return cb(null, VIEW_ONCE_DIR);
    if (kind === 'wallpaper') return cb(null, THEMES_DIR);
    if (kind === 'avatar') return cb(null, AVATARS_DIR);
    if (kind === 'sticker') return cb(null, STICKERS_DIR);
    if (kind === 'tone') return cb(null, TONES_DIR);
    return cb(null, MEDIA_DIR);
  },
  filename: (req, file, cb) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const uname = sanitizeFilename(req.user ? req.user.username : 'user');
    const orig = sanitizeFilename(file.originalname || 'upload.bin');
    const rand = crypto.randomBytes(3).toString('hex');
    cb(null, `${stamp}_${uname}_${rand}_${orig}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 500 * 1024 * 1024 } });

// ---------- Bootstrap, Profile, Privacy, Sessions, Stats ----------
const onlineUsers = new Map();

function buildRoomsAndSpacesForUser(me, { privateOnly = false } = {}) {
  const nowTs = Date.now();
  const viewerOverrideMap = getAvatarOverrideMapForViewer(me.id);
  const visibleSet = getVisibleUserIdsFor(me);
  const rawUsers = db.prepare(`SELECT id, username, display_name, avatar_path, banner_path, bio, privacy_json, is_admin, is_placeholder, last_seen FROM users ORDER BY display_name ASC`).all()
    .filter((u) => !visibleSet || visibleSet.has(u.id));
  const users = rawUsers.map((u) => {
    const p = getUserPrivacy(u);
    return {
      id: u.id,
      username: u.username,
      display_name: u.display_name,
      avatar_url: avatarUrlFor(u, me.id, viewerOverrideMap),
      banner_url: u.banner_path ? `/api/avatars/${encodeURIComponent(path.basename(u.banner_path))}` : null,
      bio: u.bio || 'Available',
      is_admin: !!u.is_admin,
      is_placeholder: !!u.is_placeholder,
      last_seen: p.showLastSeen ? u.last_seen : 0
    };
  });
  const usersById = new Map(users.map((u) => [u.id, u]));

  const roomRows = db.prepare(`
    SELECT r.*, r.wallpaper_path AS shared_wp_path, r.wallpaper_prefs AS shared_wp_prefs,
           rm.last_read_id, rm.last_read_ts, rm.pinned_chat, rm.muted, rm.nickname, rm.default_ttl, rm.folder, rm.alert_peer_panic, rm.is_private AS my_is_private
    FROM rooms r
    JOIN room_members rm ON rm.room_id = r.id
    WHERE rm.user_id = ?
  `).all(me.id).filter((r) => {
    if (!canAccessRoomRow(r, me.id)) return false;
    const priv = isUserRoomPrivate(r.id, me.id);
    return privateOnly ? priv : !priv;
  });

  const enrichedRooms = roomRows.map((r) => {
    const spMemProf = new Map();
    if (r.space_id) {
      for (const sm of db.prepare('SELECT user_id, profile_name, profile_bio, profile_avatar_path, profile_banner_path FROM space_members WHERE space_id = ?').all(r.space_id)) {
        spMemProf.set(sm.user_id, sm);
      }
    }
    const members = db.prepare(`
      SELECT u.id, u.display_name, u.username, u.avatar_path, u.banner_path, u.bio, rm.last_read_id, rm.role
      FROM room_members rm JOIN users u ON u.id = rm.user_id
      WHERE rm.room_id = ?
    `).all(r.id).map((m) => {
      const spP = spMemProf.get(m.id) || null;
      return {
        id: m.id,
        display_name: resolveSpaceName(m, spP),
        global_display_name: m.display_name,
        username: m.username,
        avatar_url: resolveSpaceAvatar(m, spP, me.id, viewerOverrideMap),
        bio: (spP && spP.profile_bio) ? spP.profile_bio : (m.bio || 'Available'),
        banner_url: (spP && spP.profile_banner_path) ? `/api/avatars/${encodeURIComponent(path.basename(spP.profile_banner_path))}` : (m.banner_path ? `/api/avatars/${encodeURIComponent(path.basename(m.banner_path))}` : null),
        last_read_id: m.last_read_id || 0,
        role: m.role || (r.created_by === m.id ? 'admin' : 'member')
      };
    });

    let title = r.name;
    let peerId = null;
    let peerAvatar = null;
    let peerBanner = null;
    let peerBio = '';
    let peerLastSeen = 0;
    let peerIsPlaceholder = false;
    if (r.type === 'dm') {
      const other = members.find((m) => m.id !== me.id) || members[0];
      if (other) {
        const u = usersById.get(other.id);
        title = other.display_name;
        peerId = other.id;
        peerAvatar = other.avatar_url;
        peerBanner = other.banner_url || null;
        peerBio = other.bio;
        peerLastSeen = u ? u.last_seen : 0;
        peerIsPlaceholder = !!(u && u.is_placeholder);
      }
    }

    const lastRow = db.prepare(`
      SELECT * FROM messages
      WHERE room_id = ? AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY created_at DESC, id DESC LIMIT 1
    `).get(r.id, nowTs);

    const rLastTs = Number(r.last_read_ts || 0);
    const rLastId = Number(r.last_read_id || 0);
    const unreadRow = rLastTs > 0
      ? db.prepare(`
          SELECT COUNT(*) as cnt FROM messages
          WHERE room_id = ? AND sender_id != ?
            AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
            AND (created_at > ? OR (created_at = ? AND id > ?))
        `).get(r.id, me.id, nowTs, rLastTs, rLastTs, rLastId)
      : db.prepare(`
          SELECT COUNT(*) as cnt FROM messages
          WHERE room_id = ? AND id > ? AND sender_id != ?
            AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
        `).get(r.id, rLastId, me.id, nowTs);

    const lastMsg = summarizeMessage(lastRow);
    const panicEntry = activePanicRooms.get(r.id);
    const panicActiveByPeer = !!(panicEntry && panicEntry.expiresAt > nowTs && panicEntry.alertPeer && panicEntry.userId !== me.id);
    return {
      id: r.id,
      name: r.name,
      type: r.type,
      space_id: r.space_id || '',
      channel_type: r.channel_type || 'text',
      channel_mode: r.channel_mode || 'standard',
      category: r.category || 'Channels',
      position: Number(r.position || 0),
      allowed_members: parseJsonSafe(r.allowed_members_json, []),
      created_by: r.created_by || '',
      title: r.nickname ? r.nickname : title,
      originalTitle: title,
      nickname: r.nickname || '',
      peerId,
      peerAvatar,
      peerBanner,
      peerBio,
      peerLastSeen,
      peerIsPlaceholder,
      pinned_chat: r.type === 'saved' ? true : !!r.pinned_chat,
      isSaved: r.type === 'saved',
      is_private: !!isUserRoomPrivate(r.id, me.id),
      folder: r.folder || '',
      muted: !!r.muted,
      alert_peer_panic: !!r.alert_peer_panic,
      panicActive: panicActiveByPeer,
      panicTriggeredByName: panicActiveByPeer ? (panicEntry.triggeredByName || 'Peer') : '',
      panicExpiresAt: panicActiveByPeer ? panicEntry.expiresAt : 0,
      ...buildRoomWallpaperMeta(r.shared_wp_path, r.shared_wp_prefs),
      default_ttl: Number(r.default_ttl || 0),
      last_read_id: rLastId,
      last_read_ts: rLastTs,
      unread_count: Number(unreadRow ? unreadRow.cnt : 0),
      lastMsg,
      sortTs: lastMsg ? lastMsg.created_at : r.created_at,
      members
    };
  });

  enrichedRooms.sort((a, b) => (Number(b.isSaved) - Number(a.isSaved)) || (Number(b.pinned_chat) - Number(a.pinned_chat)) || (b.sortTs - a.sortTs));

  const spaceRows = db.prepare(`
    SELECT s.*, sm.role AS my_role, sm.is_private AS my_is_private
    FROM spaces s
    JOIN space_members sm ON sm.space_id = s.id
    WHERE sm.user_id = ?
    ORDER BY s.created_at DESC
  `).all(me.id).filter((sp) => (privateOnly ? !!sp.my_is_private : !sp.my_is_private));

  const enrichedSpaces = spaceRows.map((sp) => {
    const sMembers = db.prepare(`
      SELECT u.id, u.username, u.display_name, u.avatar_path, u.banner_path, u.bio, u.is_placeholder, sm.role, sm.profile_name, sm.profile_bio, sm.profile_avatar_path, sm.profile_banner_path
      FROM space_members sm
      JOIN users u ON u.id = sm.user_id
      WHERE sm.space_id = ?
      ORDER BY CASE WHEN u.id = ? THEN 0 WHEN sm.role = 'admin' THEN 1 ELSE 2 END, u.display_name ASC
    `).all(sp.id, sp.owner_id).map((m) => ({
      id: m.id,
      username: m.username,
      display_name: m.profile_name || m.display_name,
      global_display_name: m.display_name,
      avatar_url: m.profile_avatar_path ? `/api/avatars/${encodeURIComponent(path.basename(m.profile_avatar_path))}` : avatarUrlFor(m, me.id, viewerOverrideMap),
      bio: m.profile_bio || m.bio || 'Available',
      banner_url: m.profile_banner_path ? `/api/avatars/${encodeURIComponent(path.basename(m.profile_banner_path))}` : (m.banner_path ? `/api/avatars/${encodeURIComponent(path.basename(m.banner_path))}` : null),
      profile_name: m.profile_name || '',
      profile_bio: m.profile_bio || '',
      profile_avatar_url: m.profile_avatar_path ? `/api/avatars/${encodeURIComponent(path.basename(m.profile_avatar_path))}` : null,
      profile_banner_url: m.profile_banner_path ? `/api/avatars/${encodeURIComponent(path.basename(m.profile_banner_path))}` : null,
      has_circle_profile: !!(m.profile_name || m.profile_bio || m.profile_avatar_path || m.profile_banner_path),
      role: m.id === sp.owner_id ? 'owner' : (m.role || 'member'),
      is_placeholder: !!m.is_placeholder
    }));

    const channels = enrichedRooms
      .filter((r) => r.space_id === sp.id)
      .sort((a, b) => (a.position - b.position) || (a.sortTs - b.sortTs));

    let unreadTotal = 0;
    let latestSortTs = sp.created_at;
    let latestMsg = null;
    for (const ch of channels) {
      unreadTotal += Number(ch.unread_count || 0);
      if (ch.lastMsg && ch.lastMsg.created_at >= latestSortTs) {
        latestSortTs = ch.lastMsg.created_at;
        latestMsg = { ...ch.lastMsg, text: `#${ch.name}: ${ch.lastMsg.text}` };
      }
    }

    return {
      id: sp.id,
      name: sp.name,
      icon: sp.icon || '🌀',
      owner_id: sp.owner_id,
      my_role: sp.owner_id === me.id ? 'owner' : (sp.my_role || 'member'),
      is_admin: sp.owner_id === me.id || sp.my_role === 'admin',
      created_at: sp.created_at,
      private_origin: !!sp.private_origin,
      is_private: !!sp.my_is_private,
      members: sMembers,
      channelIds: channels.map((c) => c.id),
      unread_count: unreadTotal,
      lastMsg: latestMsg,
      sortTs: latestSortTs
    };
  });

  return { users, visibleSet, viewerOverrideMap, rooms: enrichedRooms, spaces: enrichedSpaces };
}

app.get('/api/bootstrap', requireAuth, (req, res) => {
  const me = req.user;
  const nowTs = Date.now();
  const savedRoomId = `saved_${me.id}`;
  if (!db.prepare('SELECT 1 FROM rooms WHERE id = ?').get(savedRoomId)) {
    db.prepare("INSERT OR IGNORE INTO rooms (id, name, type, created_by, created_at) VALUES (?, 'Saved Messages', 'saved', ?, ?)").run(savedRoomId, me.id, nowTs);
    db.prepare('INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, pinned_chat) VALUES (?, ?, 0, 1)').run(savedRoomId, me.id);
  }
  const myAvatarOverrides = db.prepare('SELECT viewer_id, avatar_path, updated_at FROM user_avatar_overrides WHERE owner_id = ?').all(me.id).map((ov) => ({
    viewer_id: ov.viewer_id,
    avatar_url: `/api/avatars/${encodeURIComponent(path.basename(ov.avatar_path))}`,
    updated_at: ov.updated_at
  }));
  const { users, visibleSet, rooms: enrichedRooms, spaces: enrichedSpaces } = buildRoomsAndSpacesForUser(me, { privateOnly: false });
  const voiceByRoom = typeof getVoiceLoungeSnapshotForUser === 'function' ? getVoiceLoungeSnapshotForUser(me.id) : {};

  res.json({
    me: {
      id: me.id,
      username: me.username,
      display_name: me.display_name,
      email: me.email || '',
      avatar_url: avatarUrlFor(me),
      banner_url: me.banner_path ? `/api/avatars/${encodeURIComponent(path.basename(me.banner_path))}` : null,
      just_logged_in: (() => {
        const s = req.sessionToken ? db.prepare('SELECT created_at FROM sessions WHERE token = ?').get(req.sessionToken) : null;
        return !!(s && (Date.now() - Number(s.created_at || 0) < 45000));
      })(),
      avatar_overrides: myAvatarOverrides,
      bio: me.bio || 'Available',
      is_admin: !!me.is_admin,
      theme: parseJsonSafe(me.theme_json, {}),
      privacy: (() => {
        const p = getUserPrivacy(me);
        const rpId = getBioRpId(req);
        const bc = db.prepare('SELECT COUNT(*) AS c FROM bio_locks WHERE user_id = ? AND rp_id = ? AND LENGTH(TRIM(public_key)) > 0').get(me.id, rpId).c;
        const sRow = req.sessionToken ? db.prepare('SELECT created_at FROM sessions WHERE token = ?').get(req.sessionToken) : null;
        const jli = !!(sRow && (Date.now() - Number(sRow.created_at || 0) < 45000));
        return { ...p, biometricLock: !!(p.biometricLock && (bc > 0 || !jli)), biometricNeedsDomainEnroll: !!(p.biometricLock && bc === 0) };
      })(),
      biometricCount: db.prepare('SELECT COUNT(*) AS c FROM bio_locks WHERE user_id = ? AND rp_id = ? AND LENGTH(TRIM(public_key)) > 0').get(me.id, getBioRpId(req)).c,
      prefs: getUserPrefs(me)
    },
    users,
    rooms: enrichedRooms,
    spaces: enrichedSpaces,
    voiceByRoom,
    onlineUserIds: Array.from(onlineUsers.keys()).filter((uid) => !visibleSet || visibleSet.has(uid)),
    vapidPublicKey: vapidKeys.publicKey,
    iceServers: getIceServersForUser(me.id)
  });
});

app.post('/api/profile', requireAuth, (req, res) => {
  const displayName = req.body.display_name !== undefined ? String(req.body.display_name).trim().slice(0, 50) : req.user.display_name;
  const bio = req.body.bio !== undefined ? String(req.body.bio).trim().slice(0, 140) : (req.user.bio || 'Available');
  const prefs = req.body.prefs ? { ...getUserPrefs(req.user), ...req.body.prefs } : getUserPrefs(req.user);
  db.prepare(`UPDATE users SET display_name = ?, bio = ?, prefs_json = ? WHERE id = ?`)
    .run(displayName || req.user.username, bio, JSON.stringify(prefs), req.user.id);
  emitRoomsRefreshForUser(req.user.id);
  res.json({ ok: true, display_name: displayName || req.user.username, bio, prefs });
});

app.post('/api/profile/avatar', requireAuth, (req, res, next) => { req.uploadKind = 'avatar'; next(); }, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No image uploaded' });
  const prev = req.user.avatar_path;
  db.prepare(`UPDATE users SET avatar_path = ? WHERE id = ?`).run(req.file.filename, req.user.id);
  if (prev && prev !== req.file.filename) removeAvatarFileIfUnused(prev);
  emitRoomsRefreshForUser(req.user.id);
  res.json({ ok: true, avatar_url: `/api/avatars/${encodeURIComponent(req.file.filename)}` });
});

app.post('/api/profile/tone', requireAuth, (req, res, next) => { req.uploadKind = 'tone'; next(); }, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No audio file uploaded' });
  const target = req.body.target === 'ringtone' ? 'ringtone' : 'message';
  const url = `/api/tones/${encodeURIComponent(req.file.filename)}`;
  const prefs = getUserPrefs(req.user);
  if (target === 'ringtone') {
    prefs.customRingtoneUrl = url;
    prefs.customRingtoneName = String(req.file.originalname || 'Custom Ringtone').slice(0, 40);
    prefs.ringtone = 'custom';
  } else {
    prefs.customToneUrl = url;
    prefs.customToneName = String(req.file.originalname || 'Custom Tone').slice(0, 40);
    prefs.tone = 'custom';
  }
  db.prepare('UPDATE users SET prefs_json = ? WHERE id = ?').run(JSON.stringify(prefs), req.user.id);
  res.json({ ok: true, url, prefs });
});

app.delete('/api/profile/tone/:target', requireAuth, (req, res) => {
  const prefs = getUserPrefs(req.user);
  if (req.params.target === 'ringtone') {
    prefs.customRingtoneUrl = '';
    prefs.customRingtoneName = '';
    prefs.ringtone = 'classic';
  } else {
    prefs.customToneUrl = '';
    prefs.customToneName = '';
    prefs.tone = 'glass';
  }
  db.prepare('UPDATE users SET prefs_json = ? WHERE id = ?').run(JSON.stringify(prefs), req.user.id);
  res.json({ ok: true, prefs });
});

app.get('/api/tones/:filename', requireAuth, (req, res) => {
  const safePath = path.join(TONES_DIR, path.basename(req.params.filename));
  if (!fs.existsSync(safePath)) return res.status(404).end();
  sendFileRamCached(res, safePath, mimeFromExt(safePath));
});

app.delete('/api/profile/avatar', requireAuth, (req, res) => {
  const prev = req.user.avatar_path;
  db.prepare(`UPDATE users SET avatar_path = NULL WHERE id = ?`).run(req.user.id);
  removeAvatarFileIfUnused(prev);
  emitRoomsRefreshForUser(req.user.id);
  res.json({ ok: true });
});

app.post('/api/profile/banner', requireAuth, (req, res, next) => { req.uploadKind = 'avatar'; next(); }, upload.single('file'), (req, res) => {
  if (!isSafeProfileImage(req.file)) { if (req.file) { try { fs.unlinkSync(req.file.path); } catch {} } return res.status(400).json({ error: 'Upload a valid image (PNG/JPG/WEBP/GIF, max 15 MB)' }); }
  const prev = req.user.banner_path;
  db.prepare(`UPDATE users SET banner_path = ? WHERE id = ?`).run(req.file.filename, req.user.id);
  if (prev && prev !== req.file.filename) removeAvatarFileIfUnused(prev);
  emitRoomsRefreshForUser(req.user.id);
  res.json({ ok: true, banner_url: `/api/avatars/${encodeURIComponent(req.file.filename)}` });
});

app.delete('/api/profile/banner', requireAuth, (req, res) => {
  const prev = req.user.banner_path;
  db.prepare(`UPDATE users SET banner_path = '' WHERE id = ?`).run(req.user.id);
  if (prev) removeAvatarFileIfUnused(prev);
  emitRoomsRefreshForUser(req.user.id);
  res.json({ ok: true });
});

app.post('/api/profile/avatar/override', requireAuth, (req, res, next) => { req.uploadKind = 'avatar'; next(); }, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No image uploaded' });
  const viewerId = String(req.body.viewer_id || '').trim();
  if (!viewerId || viewerId === req.user.id) {
    try { fs.unlinkSync(req.file.path); } catch {}
    return res.status(400).json({ error: 'Invalid target contact' });
  }
  const targetUser = db.prepare('SELECT id FROM users WHERE id = ?').get(viewerId);
  const visSet = getVisibleUserIdsFor(req.user);
  if (!targetUser || (visSet && !visSet.has(viewerId))) {
    try { fs.unlinkSync(req.file.path); } catch {}
    return res.status(403).json({ error: 'Contact not in your list' });
  }
  const prev = db.prepare('SELECT avatar_path FROM user_avatar_overrides WHERE owner_id = ? AND viewer_id = ?').get(req.user.id, viewerId);
  db.prepare(`
    INSERT INTO user_avatar_overrides (owner_id, viewer_id, avatar_path, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(owner_id, viewer_id) DO UPDATE SET avatar_path = excluded.avatar_path, updated_at = excluded.updated_at
  `).run(req.user.id, viewerId, req.file.filename, Date.now());
  if (prev && prev.avatar_path && prev.avatar_path !== req.file.filename) {
    removeAvatarFileIfUnused(prev.avatar_path);
  }
  io.to(`user:${req.user.id}`).to(`user:${viewerId}`).emit('rooms:refresh');
  res.json({ ok: true, viewer_id: viewerId, avatar_url: `/api/avatars/${encodeURIComponent(req.file.filename)}` });
});

app.delete('/api/profile/avatar/override/:viewerId', requireAuth, (req, res) => {
  const viewerId = String(req.params.viewerId || '').trim();
  const prev = db.prepare('SELECT avatar_path FROM user_avatar_overrides WHERE owner_id = ? AND viewer_id = ?').get(req.user.id, viewerId);
  db.prepare('DELETE FROM user_avatar_overrides WHERE owner_id = ? AND viewer_id = ?').run(req.user.id, viewerId);
  if (prev && prev.avatar_path) removeAvatarFileIfUnused(prev.avatar_path);
  io.to(`user:${req.user.id}`).to(`user:${viewerId}`).emit('rooms:refresh');
  res.json({ ok: true });
});

app.get('/api/avatars/:filename', requireAuth, (req, res) => {
  const fname = path.basename(req.params.filename);
  const ovRows = db.prepare('SELECT owner_id, viewer_id FROM user_avatar_overrides WHERE avatar_path = ?').all(fname);
  const spRows = db.prepare('SELECT space_id FROM space_members WHERE profile_avatar_path = ? OR profile_banner_path = ?').all(fname, fname);
  if (ovRows.length > 0 || spRows.length > 0) {
    const isPublicDefault = !!db.prepare('SELECT 1 FROM users WHERE avatar_path = ?').get(fname);
    if (!isPublicDefault && !req.user.is_admin) {
      const ovOk = ovRows.some((r) => r.owner_id === req.user.id || r.viewer_id === req.user.id);
      const spOk = spRows.some((r) => !!db.prepare('SELECT 1 FROM space_members WHERE space_id = ? AND user_id = ?').get(r.space_id, req.user.id));
      if (!ovOk && !spOk) return res.status(403).end();
    }
  }
  let safePath = path.join(AVATARS_DIR, fname);
  if (!fs.existsSync(safePath)) safePath = path.join(MEDIA_DIR, fname);
  if (!fs.existsSync(safePath)) return res.status(404).end();
  sendFileRamCached(res, safePath, mimeFromExt(safePath), null, { etag: true, req });
});

app.post('/api/privacy', requireAuth, (req, res) => {
  const cur = getUserPrivacy(req.user);
  const next = {
    discreetPush: req.body.discreetPush !== undefined ? !!req.body.discreetPush : cur.discreetPush,
    privacyCurtain: req.body.privacyCurtain !== undefined ? !!req.body.privacyCurtain : cur.privacyCurtain,
    readReceipts: req.body.readReceipts !== undefined ? !!req.body.readReceipts : cur.readReceipts,
    showLastSeen: req.body.showLastSeen !== undefined ? !!req.body.showLastSeen : cur.showLastSeen,
    biometricLock: req.body.biometricLock !== undefined ? !!req.body.biometricLock : !!cur.biometricLock
  };
  db.prepare(`UPDATE users SET privacy_json = ? WHERE id = ?`).run(JSON.stringify(next), req.user.id);
  res.json({ ok: true, privacy: next });
});

app.get('/api/sessions', requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT token, user_agent, created_at, last_active, expires_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_active DESC`).all(req.user.id, Date.now());
  res.json({
    sessions: rows.map((s) => ({
      id: s.token.slice(0, 12),
      device: summarizeDevice(s.user_agent),
      created_at: s.created_at || s.last_active || Date.now(),
      last_active: s.last_active || s.created_at || Date.now(),
      isCurrent: s.token === req.sessionToken
    }))
  });
});

app.delete('/api/sessions/:sid', requireAuth, (req, res) => {
  const prefix = String(req.params.sid || '');
  db.prepare(`DELETE FROM sessions WHERE user_id = ? AND substr(token, 1, 12) = ?`).run(req.user.id, prefix);
  res.json({ ok: true });
});

app.get('/api/stats', requireAuth, (req, res) => {
  const totalMsgs = db.prepare(`SELECT COUNT(*) as c FROM messages WHERE room_id IN (SELECT room_id FROM room_members WHERE user_id = ?)`).get(req.user.id).c;
  const myMsgs = db.prepare(`SELECT COUNT(*) as c FROM messages WHERE sender_id = ?`).get(req.user.id).c;
  const isAdmin = !!req.user.is_admin;
  const media = isAdmin ? dirStats(MEDIA_DIR) : { count: 0, bytes: 0 };
  const viewOnce = isAdmin ? dirStats(VIEW_ONCE_DIR) : { count: 0, bytes: 0 };
  res.json({ totalMsgs, myMsgs, media, viewOnce, isAdmin });
});

// ---------- Per-User Contacts (Zero-Leak OpSec) ----------
app.post('/api/contacts/add', requireAuth, (req, res) => {
  const raw = String(req.body?.identifier || '').trim().replace(/^@/, '');
  if (!raw) return res.status(400).json({ error: 'Enter a username or user ID' });
  const target = db.prepare(`SELECT id, username, display_name FROM users WHERE COALESCE(is_placeholder, 0) = 0 AND (lower(username) = lower(?) OR id = ?)`).get(raw, raw);
  if (!target || target.id === req.user.id) return res.status(404).json({ error: 'User not found' });
  db.prepare(`INSERT OR IGNORE INTO user_contacts (owner_id, contact_id, created_at) VALUES (?, ?, ?)`).run(req.user.id, target.id, Date.now());
  res.json({ ok: true, contact: target });
});

function createPlaceholderUserFor(ownerId, displayName) {
  const cleanName = String(displayName || 'Blank Contact').trim().slice(0, 50) || 'Blank Contact';
  const phId = `ph_${crypto.randomBytes(8).toString('hex')}`;
  const phUname = `blank_${crypto.randomBytes(4).toString('hex')}`;
  const nowTs = Date.now();
  db.prepare(`
    INSERT INTO users (id, username, display_name, bio, is_admin, is_placeholder, last_seen, created_at)
    VALUES (?, ?, ?, 'Blank profile · Attach User ID later', 0, 1, 0, ?)
  `).run(phId, phUname, cleanName, nowTs);
  db.prepare('INSERT OR IGNORE INTO user_contacts (owner_id, contact_id, created_at) VALUES (?, ?, ?)').run(ownerId, phId, nowTs);
  return { id: phId, username: phUname, display_name: cleanName, is_placeholder: true };
}

app.post('/api/contacts/placeholder', requireAuth, (req, res) => {
  const displayName = String(req.body?.displayName || '').trim().slice(0, 50);
  if (!displayName) return res.status(400).json({ error: 'Display name is required' });
  const createDm = req.body?.createDm !== false;
  const isPrivate = !!(req.body?.isPrivate && hasPrivateVaultUnlocked(req));
  const user = createPlaceholderUserFor(req.user.id, displayName);
  let roomId = '';
  if (createDm) {
    const pair = [req.user.id, user.id].sort();
    roomId = `dm_${crypto.createHash('sha1').update(pair.join(':')).digest('hex').slice(0, 16)}`;
    db.prepare('INSERT INTO rooms (id, name, type, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(roomId, 'DM', 'dm', req.user.id, Date.now());
    db.prepare('INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, is_private) VALUES (?, ?, 0, ?)')
      .run(roomId, req.user.id, isPrivate ? 1 : 0);
    db.prepare('INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, is_private) VALUES (?, ?, 0, 0)')
      .run(roomId, user.id);
    joinUserSocketsToRoom(req.user.id, roomId, isPrivate);
  }
  io.to(`user:${req.user.id}`).emit('rooms:refresh');
  res.json({ ok: true, user, roomId });
});

app.post('/api/contacts/placeholder/:placeholderId/attach', requireAuth, (req, res) => {
  const phId = String(req.params.placeholderId || '').trim();
  const raw = String(req.body?.identifier || '').trim().replace(/^@/, '');
  if (!phId || !raw) return res.status(400).json({ error: 'Enter target @username or User ID' });

  const phUser = db.prepare('SELECT id, display_name, is_placeholder FROM users WHERE id = ?').get(phId);
  if (!phUser || !phUser.is_placeholder) return res.status(404).json({ error: 'Blank contact not found' });

  const hasContact = !!db.prepare('SELECT 1 FROM user_contacts WHERE owner_id = ? AND contact_id = ?').get(req.user.id, phId);
  const sharedRoom = !!db.prepare('SELECT 1 FROM room_members rm1 JOIN room_members rm2 ON rm1.room_id = rm2.room_id WHERE rm1.user_id = ? AND rm2.user_id = ? LIMIT 1').get(req.user.id, phId);
  if (!hasContact && !sharedRoom && !req.user.is_admin) return res.status(403).json({ error: 'Forbidden' });

  const realUser = db.prepare('SELECT id, username, display_name FROM users WHERE COALESCE(is_placeholder, 0) = 0 AND (lower(username) = lower(?) OR id = ?)').get(raw, raw);
  if (!realUser || realUser.id === req.user.id) return res.status(404).json({ error: 'Target real user not found' });

  let newDmRoomId = '';
  let ovFilesToCheck = [];
  const tx = db.transaction(() => {
    const nowTs = Date.now();
    db.prepare('INSERT OR IGNORE INTO user_contacts (owner_id, contact_id, created_at) VALUES (?, ?, ?)').run(req.user.id, realUser.id, nowTs);
    db.prepare('DELETE FROM user_contacts WHERE contact_id = ?').run(phId);

    // Collect avatar overrides
    const ovs = db.prepare('SELECT avatar_path FROM user_avatar_overrides WHERE owner_id = ? OR viewer_id = ?').all(phId, phId);
    ovFilesToCheck = ovs.map(o => o.avatar_path);
    db.prepare('DELETE FROM user_avatar_overrides WHERE owner_id = ? OR viewer_id = ?').run(phId, phId);

    // Update rooms allowed_members_json
    const rooms = db.prepare('SELECT id, allowed_members_json FROM rooms WHERE allowed_members_json LIKE ?').all(`%${phId}%`);
    for (const rr of rooms) {
      let members = parseJsonSafe(rr.allowed_members_json, []);
      if (Array.isArray(members) && members.includes(phId)) {
        members = Array.from(new Set([...members.filter(m => m !== phId), realUser.id]));
        db.prepare('UPDATE rooms SET allowed_members_json = ? WHERE id = ?').run(JSON.stringify(members), rr.id);
      }
    }

    db.prepare('UPDATE messages SET sender_id = ? WHERE sender_id = ?').run(realUser.id, phId);
    db.prepare('UPDATE OR IGNORE reactions SET user_id = ? WHERE user_id = ?').run(realUser.id, phId);
    db.prepare('DELETE FROM reactions WHERE user_id = ?').run(phId);
    db.prepare('UPDATE OR IGNORE poll_votes SET user_id = ? WHERE user_id = ?').run(realUser.id, phId);
    db.prepare('DELETE FROM poll_votes WHERE user_id = ?').run(phId);
    db.prepare('UPDATE expenses SET paid_by = ? WHERE paid_by = ?').run(realUser.id, phId);
    db.prepare('UPDATE expenses SET logged_by = ? WHERE logged_by = ?').run(realUser.id, phId);
    db.prepare('UPDATE room_milestones SET created_by = ? WHERE created_by = ?').run(realUser.id, phId);
    db.prepare('UPDATE room_vault_notes SET updated_by = ? WHERE updated_by = ?').run(realUser.id, phId);
    db.prepare('UPDATE scheduled_messages SET sender_id = ? WHERE sender_id = ?').run(realUser.id, phId);
    db.prepare('UPDATE call_logs SET caller_id = ? WHERE caller_id = ?').run(realUser.id, phId);
    db.prepare('UPDATE call_logs SET callee_id = ? WHERE callee_id = ?').run(realUser.id, phId);

    // Migrate space memberships
    const spRows = db.prepare('SELECT space_id, role, is_private, joined_at FROM space_members WHERE user_id = ?').all(phId);
    for (const sp of spRows) {
      db.prepare('INSERT OR IGNORE INTO space_members (space_id, user_id, role, is_private, joined_at) VALUES (?, ?, ?, ?, ?)')
        .run(sp.space_id, realUser.id, sp.role || 'member', sp.is_private ? 1 : 0, sp.joined_at || nowTs);
    }
    db.prepare('DELETE FROM space_members WHERE user_id = ?').run(phId);

    // Migrate non-DM memberships & merge DM rooms
    const rmRows = db.prepare(`
      SELECT rm.*, r.type, r.created_by, r.wallpaper_path, r.wallpaper_prefs
      FROM room_members rm JOIN rooms r ON r.id = rm.room_id
      WHERE rm.user_id = ?
    `).all(phId);

    for (const rm of rmRows) {
      if (rm.type === 'dm') {
        const pair = [req.user.id, realUser.id].sort();
        const targetDmId = `dm_${crypto.createHash('sha1').update(pair.join(':')).digest('hex').slice(0, 16)}`;
        newDmRoomId = targetDmId;
        const myOldRm = db.prepare('SELECT * FROM room_members WHERE room_id = ? AND user_id = ?').get(rm.room_id, req.user.id);
        const keepPrivate = myOldRm?.is_private ? 1 : 0;

        if (!db.prepare('SELECT 1 FROM rooms WHERE id = ?').get(targetDmId)) {
          db.prepare('INSERT INTO rooms (id, name, type, created_by, created_at, wallpaper_path, wallpaper_prefs) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(targetDmId, 'DM', 'dm', req.user.id, nowTs, rm.wallpaper_path || '', rm.wallpaper_prefs || '{}');
        }
        db.prepare('INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, is_private) VALUES (?, ?, 0, ?)')
          .run(targetDmId, req.user.id, keepPrivate);
        if (keepPrivate) {
          db.prepare('UPDATE room_members SET is_private = 1 WHERE room_id = ? AND user_id = ?').run(targetDmId, req.user.id);
        }
        db.prepare('INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, is_private) VALUES (?, ?, 0, 0)')
          .run(targetDmId, realUser.id);

        if (rm.room_id !== targetDmId) {
          db.prepare('UPDATE OR IGNORE messages SET room_id = ? WHERE room_id = ?').run(targetDmId, rm.room_id);
          db.prepare('DELETE FROM messages WHERE room_id = ?').run(rm.room_id);
          db.prepare('UPDATE expenses SET room_id = ? WHERE room_id = ?').run(targetDmId, rm.room_id);
          db.prepare('UPDATE room_vault_notes SET room_id = ? WHERE room_id = ?').run(targetDmId, rm.room_id);
          db.prepare('UPDATE room_milestones SET room_id = ? WHERE room_id = ?').run(targetDmId, rm.room_id);
          db.prepare('UPDATE OR IGNORE room_memory_labels SET room_id = ? WHERE room_id = ?').run(targetDmId, rm.room_id);
          db.prepare('DELETE FROM room_memory_labels WHERE room_id = ?').run(rm.room_id);
          db.prepare('UPDATE OR IGNORE room_memory_hidden SET room_id = ? WHERE room_id = ?').run(targetDmId, rm.room_id);
          db.prepare('DELETE FROM room_memory_hidden WHERE room_id = ?').run(rm.room_id);
          db.prepare('UPDATE n1d_bucket_list SET room_id = ? WHERE room_id = ?').run(targetDmId, rm.room_id);
          db.prepare('UPDATE scheduled_messages SET room_id = ? WHERE room_id = ?').run(targetDmId, rm.room_id);
          db.prepare('UPDATE call_logs SET room_id = ? WHERE room_id = ?').run(targetDmId, rm.room_id);
          db.prepare('DELETE FROM room_members WHERE room_id = ?').run(rm.room_id);
          db.prepare('DELETE FROM rooms WHERE id = ?').run(rm.room_id);
        }
      } else {
        db.prepare('INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, role, is_private) VALUES (?, ?, 0, ?, ?)')
          .run(rm.room_id, realUser.id, rm.role || 'member', rm.is_private ? 1 : 0);
      }
    }
    db.prepare('DELETE FROM room_members WHERE user_id = ?').run(phId);
    db.prepare('DELETE FROM users WHERE id = ? AND is_placeholder = 1').run(phId);
  });

  tx();
  for (const fp of ovFilesToCheck) removeAvatarFileIfUnused(fp);
  io.to(`user:${req.user.id}`).to(`user:${realUser.id}`).emit('rooms:refresh');
  res.json({ ok: true, realUser, roomId: newDmRoomId });
});

app.delete('/api/contacts/:contactId', requireAuth, (req, res) => {
  db.prepare(`DELETE FROM user_contacts WHERE owner_id = ? AND contact_id = ?`).run(req.user.id, String(req.params.contactId || ''));
  res.json({ ok: true });
});

// ---------- Rooms & Per-Chat Settings ----------
app.post('/api/rooms/dm', requireAuth, (req, res) => {
  const targetId = String(req.body.targetUserId || '');
  if (!targetId || targetId === req.user.id) return res.status(400).json({ error: 'Invalid user' });
  const target = db.prepare(`SELECT id FROM users WHERE id = ?`).get(targetId);
  if (!target) return res.status(404).json({ error: 'User not found' });
  const visSet = getVisibleUserIdsFor(req.user);
  if (visSet && !visSet.has(targetId)) return res.status(403).json({ error: 'Add this user to your contacts first' });

  const isPrivate = !!(req.body?.isPrivate && hasPrivateVaultUnlocked(req));
  const pair = [req.user.id, targetId].sort();
  const roomId = `dm_${crypto.createHash('sha1').update(pair.join(':')).digest('hex').slice(0, 16)}`;
  if (!db.prepare(`SELECT 1 FROM rooms WHERE id = ?`).get(roomId)) {
    db.prepare(`INSERT INTO rooms (id, name, type, created_by, created_at) VALUES (?, 'DM', 'dm', ?, ?)`).run(roomId, req.user.id, Date.now());
    db.prepare(`INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, is_private) VALUES (?, ?, 0, ?)`).run(roomId, req.user.id, isPrivate ? 1 : 0);
    db.prepare(`INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, is_private) VALUES (?, ?, 0, 0)`).run(roomId, targetId);
    if (isPrivate) joinUserSocketsToRoom(req.user.id, roomId, true);
    else joinUserSocketsToRoom(req.user.id, roomId, false);
    joinUserSocketsToRoom(targetId, roomId, false);
    io.to(`user:${req.user.id}`).to(`user:${targetId}`).emit('rooms:refresh');
  } else if (isPrivate) {
    db.prepare('UPDATE room_members SET is_private = 1 WHERE room_id = ? AND user_id = ?').run(roomId, req.user.id);
    joinUserSocketsToRoom(req.user.id, roomId, true);
    io.to(`user:${req.user.id}`).emit('rooms:refresh');
  }
  res.json({ roomId });
});

app.post('/api/rooms/group', requireAuth, (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 40);
  const memberIds = Array.isArray(req.body.memberIds) ? req.body.memberIds.map(String) : [];
  if (!name) return res.status(400).json({ error: 'Room name required' });
  const visSet = getVisibleUserIdsFor(req.user);
  if (visSet && memberIds.some((uid) => !visSet.has(uid))) {
    return res.status(403).json({ error: 'You can only add contacts to groups' });
  }
  const roomId = `grp_${crypto.randomBytes(8).toString('hex')}`;
  db.prepare(`INSERT INTO rooms (id, name, type, created_by, created_at) VALUES (?, ?, 'group', ?, ?)`).run(roomId, name, req.user.id, Date.now());
  const allMembers = Array.from(new Set([req.user.id, ...memberIds]));
  const ins = db.prepare(`INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, role) VALUES (?, ?, 0, ?)`);
  for (const uid of allMembers) {
    ins.run(roomId, uid, uid === req.user.id ? 'admin' : 'member');
    io.to(`user:${uid}`).emit('rooms:refresh');
  }
  res.json({ roomId });
});

app.post('/api/rooms/:roomId/settings', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const row = db.prepare(`SELECT * FROM room_members WHERE room_id = ? AND user_id = ?`).get(roomId, req.user.id);
  const roomRow = db.prepare(`SELECT wallpaper_path, wallpaper_prefs FROM rooms WHERE id = ?`).get(roomId) || {};
  const pinned = req.body.pinned_chat !== undefined ? (req.body.pinned_chat ? 1 : 0) : row.pinned_chat;
  const muted = req.body.muted !== undefined ? (req.body.muted ? 1 : 0) : row.muted;
  const nickname = req.body.nickname !== undefined ? String(req.body.nickname).trim().slice(0, 40) : (row.nickname || '');
  const defaultTtl = req.body.default_ttl !== undefined ? Number(req.body.default_ttl || 0) : Number(row.default_ttl || 0);
  const folder = req.body.folder !== undefined ? String(req.body.folder).trim().slice(0, 24) : (row.folder || '');
  const alertPeerPanic = req.body.alert_peer_panic !== undefined ? (req.body.alert_peer_panic ? 1 : 0) : (row.alert_peer_panic ? 1 : 0);

  db.prepare(`UPDATE room_members SET pinned_chat = ?, muted = ?, nickname = ?, default_ttl = ?, folder = ?, alert_peer_panic = ? WHERE room_id = ? AND user_id = ?`)
    .run(pinned, muted, nickname, defaultTtl, folder, alertPeerPanic, roomId, req.user.id);

  let wpChanged = false;
  let wp = roomRow.wallpaper_path || '';
  let wpPrefsStr = roomRow.wallpaper_prefs || '{}';
  if (req.body.clearWallpaper) {
    wp = '';
    wpPrefsStr = '{}';
    wpChanged = true;
  } else {
    if (req.body.liveWallpaper && LIVE_WALLPAPER_IDS.has(String(req.body.liveWallpaper))) {
      wp = `live:${String(req.body.liveWallpaper)}`;
      wpChanged = true;
    }
    if (req.body.wallpaper_prefs && typeof req.body.wallpaper_prefs === 'object') {
      wpPrefsStr = JSON.stringify(clampWpPrefs(req.body.wallpaper_prefs));
      wpChanged = true;
    }
  }
  if (wpChanged) {
    db.prepare(`UPDATE rooms SET wallpaper_path = ?, wallpaper_prefs = ? WHERE id = ?`).run(wp, wpPrefsStr, roomId);
    const meta = buildRoomWallpaperMeta(wp, wpPrefsStr);
    io.to(`room:${roomId}`).emit('room:wallpaper', { roomId, ...meta, updatedBy: req.user.display_name });
  }
  res.json({ ok: true });
});

app.post('/api/rooms/:roomId/wallpaper', requireAuth, (req, res, next) => { req.uploadKind = 'wallpaper'; next(); }, upload.single('file'), (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (!req.file) return res.status(400).json({ error: 'No wallpaper' });
  const mime = String(req.file.mimetype || '').toLowerCase();
  const extOk = /\.(jpg|jpeg|png|webp|gif|mp4|webm|mov|m4v)$/i.test(req.file.originalname || '');
  if (!mime.startsWith('image/') && !mime.startsWith('video/') && !extOk) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: 'Unsupported wallpaper format' });
  }
  stripFileMetadata(req.file.path, req.file.mimetype);
  db.prepare(`UPDATE rooms SET wallpaper_path = ?, wallpaper_prefs = '{}' WHERE id = ?`).run(req.file.filename, roomId);
  const meta = buildRoomWallpaperMeta(req.file.filename, '{}');
  io.to(`room:${roomId}`).emit('room:wallpaper', { roomId, ...meta, updatedBy: req.user.display_name });
  res.json({ ok: true, wallpaperUrl: meta.wallpaper, ...meta });
});

app.post('/api/rooms/:roomId/unread', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const last = db.prepare(`SELECT id, created_at FROM messages WHERE room_id = ? AND sender_id != ? ORDER BY created_at DESC, id DESC LIMIT 1`).get(roomId, req.user.id);
  const newReadId = last ? Math.max(0, last.id - 1) : 0;
  const newReadTs = last ? Math.max(0, Number(last.created_at || 0) - 1) : 0;
  db.prepare(`UPDATE room_members SET last_read_id = ?, last_read_ts = ? WHERE room_id = ? AND user_id = ?`).run(newReadId, newReadTs, roomId, req.user.id);
  res.json({ ok: true });
});

// ---------- Messages, Search, Pinned, Shared, Forward, Info ----------
app.get('/api/rooms/:roomId/messages', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const limit = Math.min(Math.max(Number(req.query.limit || 60), 10), 150);
  const aroundId = req.query.aroundId ? Number(req.query.aroundId) : null;
  const beforeTs = req.query.beforeTs ? Number(req.query.beforeTs) : null;
  const beforeId = req.query.beforeId ? Number(req.query.beforeId) : null;
  const afterTs = req.query.afterTs ? Number(req.query.afterTs) : null;
  const afterId = req.query.afterId ? Number(req.query.afterId) : null;
  const dateStr = req.query.date ? String(req.query.date) : null;
  const nowTs = Date.now();
  let rows = [], hasMore = false, hasNewer = false;

  if (aroundId) {
    const target = db.prepare(`SELECT id, created_at FROM messages WHERE id = ? AND room_id = ? AND (expires_at IS NULL OR expires_at > ?)`).get(aroundId, roomId, nowTs);
    if (target) {
      const half = Math.max(15, Math.floor(limit / 2));
      const olderRaw = db.prepare(`SELECT * FROM messages WHERE room_id = ? AND (expires_at IS NULL OR expires_at > ?) AND (created_at < ? OR (created_at = ? AND id <= ?)) ORDER BY created_at DESC, id DESC LIMIT ?`).all(roomId, nowTs, target.created_at, target.created_at, target.id, half + 1);
      hasMore = olderRaw.length > half;
      const older = (hasMore ? olderRaw.slice(0, half) : olderRaw).reverse();
      const newerRaw = db.prepare(`SELECT * FROM messages WHERE room_id = ? AND (expires_at IS NULL OR expires_at > ?) AND (created_at > ? OR (created_at = ? AND id > ?)) ORDER BY created_at ASC, id ASC LIMIT ?`).all(roomId, nowTs, target.created_at, target.created_at, target.id, half + 1);
      hasNewer = newerRaw.length > half;
      rows = [...older, ...(hasNewer ? newerRaw.slice(0, half) : newerRaw)];
    }
  } else if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const startTs = new Date(`${dateStr}T00:00:00+05:30`).getTime();
    const raw = db.prepare(`SELECT * FROM messages WHERE room_id = ? AND (expires_at IS NULL OR expires_at > ?) AND created_at >= ? ORDER BY created_at ASC, id ASC LIMIT ?`).all(roomId, nowTs, startTs, limit + 1);
    hasNewer = raw.length > limit;
    rows = hasNewer ? raw.slice(0, limit) : raw;
    if (rows.length) hasMore = !!db.prepare(`SELECT 1 FROM messages WHERE room_id = ? AND (expires_at IS NULL OR expires_at > ?) AND (created_at < ? OR (created_at = ? AND id < ?)) LIMIT 1`).get(roomId, nowTs, rows[0].created_at, rows[0].created_at, rows[0].id);
  } else if (afterTs !== null && afterId !== null) {
    const raw = db.prepare(`SELECT * FROM messages WHERE room_id = ? AND (expires_at IS NULL OR expires_at > ?) AND (created_at > ? OR (created_at = ? AND id > ?)) ORDER BY created_at ASC, id ASC LIMIT ?`).all(roomId, nowTs, afterTs, afterTs, afterId, limit + 1);
    hasNewer = raw.length > limit;
    rows = hasNewer ? raw.slice(0, limit) : raw;
  } else if (beforeTs !== null && beforeId !== null) {
    const raw = db.prepare(`SELECT * FROM messages WHERE room_id = ? AND (expires_at IS NULL OR expires_at > ?) AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT ?`).all(roomId, nowTs, beforeTs, beforeTs, beforeId, limit + 1);
    hasMore = raw.length > limit;
    rows = (hasMore ? raw.slice(0, limit) : raw).reverse();
  } else {
    const raw = db.prepare(`SELECT * FROM messages WHERE room_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC, id DESC LIMIT ?`).all(roomId, nowTs, limit + 1);
    hasMore = raw.length > limit;
    rows = (hasMore ? raw.slice(0, limit) : raw).reverse();
  }

  const readStates = db.prepare(`SELECT rm.user_id, rm.last_read_id, u.display_name FROM room_members rm JOIN users u ON u.id = rm.user_id WHERE rm.room_id = ? AND rm.user_id != ?`).all(roomId, req.user.id);
  res.json({ messages: formatMessagesBatch(rows, req.user.id), hasMore, hasNewer, readStates });
});

app.get('/api/rooms/:roomId/search', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ messages: [] });
  const like = `%${q}%`;
  const rows = db.prepare(`
    SELECT * FROM messages
    WHERE room_id = ? AND deleted_at IS NULL AND view_once = 0
      AND (expires_at IS NULL OR expires_at > ?)
      AND (content LIKE ? OR file_name LIKE ?)
    ORDER BY created_at DESC LIMIT 80
  `).all(roomId, Date.now(), like, like);
  res.json({ messages: formatMessagesBatch(rows, req.user.id) });
});

app.get('/api/rooms/:roomId/pinned', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const rows = db.prepare(`
    SELECT * FROM messages
    WHERE room_id = ? AND pinned = 1 AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
    ORDER BY pinned_at DESC LIMIT 50
  `).all(roomId, Date.now());
  res.json({ messages: formatMessagesBatch(rows, req.user.id) });
});

app.get('/api/rooms/:roomId/shared', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const filter = String(req.query.filter || 'media');
  const limit = Math.min(Math.max(Number(req.query.limit || (filter === 'media' ? 24 : 40)), 6), 100);
  const offset = Math.max(Number(req.query.offset || 0), 0);
  let where = `m.room_id = ? AND m.deleted_at IS NULL AND m.view_once = 0 AND (m.expires_at IS NULL OR m.expires_at > ?)`;
  if (filter === 'media') where += ` AND m.file_path IS NOT NULL AND (m.file_mime LIKE 'image/%' OR m.file_mime LIKE 'video/%')`;
  else if (filter === 'audio') where += ` AND m.file_path IS NOT NULL AND (m.type = 'audio' OR m.file_mime LIKE 'audio/%')`;
  else if (filter === 'files') where += ` AND m.file_path IS NOT NULL AND NOT (m.file_mime LIKE 'image/%' OR m.file_mime LIKE 'video/%' OR m.file_mime LIKE 'audio/%' OR m.type = 'audio')`;
  else if (filter === 'links') where += ` AND (m.content LIKE '%http://%' OR m.content LIKE '%https://%')`;
  else where += ` AND m.file_path IS NOT NULL`;

  const raw = db.prepare(`
    SELECT m.id, m.room_id, m.sender_id, m.type, m.content, m.file_path, m.file_mime, m.file_name, m.file_size, m.poster_url, m.duration_sec, m.is_spoiler, m.nsfw_flag, m.created_at, u.display_name AS sender_name
    FROM messages m LEFT JOIN users u ON u.id = m.sender_id
    WHERE ${where}
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT ? OFFSET ?
  `).all(roomId, Date.now(), limit + 1, offset);

  const hasMore = raw.length > limit;
  const slice = hasMore ? raw.slice(0, limit) : raw;
  const messages = slice.map((r) => ({
    id: r.id,
    room_id: r.room_id,
    sender_id: r.sender_id,
    sender_name: r.sender_name || 'Unknown',
    type: r.type,
    content: r.content || '',
    media_url: r.file_path ? `/api/media/${r.id}` : null,
    poster_url: (r.poster_url && !String(r.poster_url).startsWith('__')) ? `/api/media/${r.id}/poster` : null,
    duration_sec: Number(r.duration_sec || 0),
    file_mime: r.file_mime || null,
    file_name: r.file_name || null,
    file_size: r.file_size || 0,
    is_spoiler: !!r.is_spoiler,
    nsfw_flag: !!r.nsfw_flag,
    created_at: r.created_at
  }));
  res.json({ messages, hasMore, nextOffset: offset + messages.length });
});

app.post('/api/messages/bulk-delete', requireAuth, (req, res) => {
  const rawIds = Array.isArray(req.body.messageIds) ? req.body.messageIds : [];
  const ids = Array.from(new Set(rawIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)));
  if (!ids.length) return res.status(400).json({ error: 'No messages selected' });
  if (ids.length > 100) return res.status(400).json({ error: 'Maximum 100 messages can be deleted at once' });
  const nowTs = Date.now();
  const ph = ids.map(() => '?').join(',');
  const rows = db.prepare(`SELECT * FROM messages WHERE id IN (${ph}) AND deleted_at IS NULL`).all(...ids);
  const allowed = rows.filter((m) => isRoomMember(m.room_id, req.user.id) && (m.sender_id === req.user.id || req.user.is_admin));
  if (!allowed.length) return res.status(403).json({ error: 'No eligible messages to delete' });
  const upd = db.prepare('UPDATE messages SET deleted_at = ?, deleted_by = ?, pinned = 0 WHERE id = ?');
  const tx = db.transaction((list) => { for (const m of list) upd.run(nowTs, req.user.id, m.id); });
  tx(allowed);
  const byRoom = new Map();
  for (const m of allowed) {
    if (!byRoom.has(m.room_id)) byRoom.set(m.room_id, []);
    byRoom.get(m.room_id).push(m.id);
  }
  for (const [roomId, delIds] of byRoom.entries()) {
    const updatedRows = db.prepare(`SELECT * FROM messages WHERE id IN (${delIds.map(() => '?').join(',')})`).all(...delIds);
    for (const fm of formatMessagesBatch(updatedRows)) io.to(`room:${roomId}`).emit('message:updated', fm);
    io.to(`room:${roomId}`).emit('rooms:refresh');
  }
  res.json({ ok: true, deletedCount: allowed.length });
});

app.post('/api/messages/:msgId/forward', requireAuth, (req, res) => {
  const src = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(req.params.msgId));
  const targetRoomId = String(req.body.targetRoomId || '');
  if (!src || src.deleted_at || src.view_once || isExpiredRow(src)) return res.status(404).json({ error: 'Cannot forward' });
  if (!isRoomMember(src.room_id, req.user.id) || !isRoomMember(targetRoomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const nowTs = Date.now();
  const info = db.prepare(`
    INSERT INTO messages (room_id, sender_id, type, content, original_content, file_path, file_mime, file_name, file_size, view_once, viewed, forwarded_from, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
  `).run(targetRoomId, req.user.id, src.type, src.content, src.content, src.file_path, src.file_mime, src.file_name, src.file_size || 0, src.id, nowTs);
  const isScratch = (req.body.isScratch === '1' || req.body.isScratch === 'true') ? 1 : 0;
  if (isScratch) db.prepare('UPDATE messages SET is_scratch = 1 WHERE id = ?').run(info.lastInsertRowid);
  const formatted = formatMessage(db.prepare(`SELECT * FROM messages WHERE id = ?`).get(info.lastInsertRowid));
  io.to(`room:${targetRoomId}`).emit('message:new', formatted);
  res.json({ ok: true, message: formatted });
});

app.get('/api/messages/:msgId/info', requireAuth, (req, res) => {
  const msg = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(req.params.msgId));
  if (!msg || !isRoomMember(msg.room_id, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const readers = db.prepare(`
    SELECT u.display_name, u.username FROM room_members rm JOIN users u ON u.id = rm.user_id
    WHERE rm.room_id = ? AND rm.user_id != ? AND rm.last_read_id >= ?
  `).all(msg.room_id, msg.sender_id, msg.id);
  const edits = parseJsonSafe(msg.edit_history, []);
  res.json({
    created_at: msg.created_at,
    edited_at: msg.edited_at || null,
    edit_count: edits.length,
    expires_at: msg.expires_at || null,
    readers
  });
});

// ---------- Private Stickers & Privacy-Proxied GIFs ----------
function mimeFromExt(f) {
  return ({ '.webp': 'image/webp', '.gif': 'image/gif', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.aac': 'audio/aac', '.webm': 'audio/webm' })[path.extname(f || '').toLowerCase()] || 'application/octet-stream';
}
function isAllowedGifUrl(raw) {
  try { const u = new URL(String(raw || '')); return u.protocol === 'https:' && /(^|\.)(tenor\.com|giphy\.com)$/i.test(u.hostname); } catch { return false; }
}
async function fetchAllowedGif(rawUrl, maxBytes = 15 * 1024 * 1024) {
  let cur = String(rawUrl || '');
  for (let i = 0; i < 3; i++) {
    if (!isAllowedGifUrl(cur)) throw new Error('Blocked');
    const r = await fetch(cur, { redirect: 'manual', signal: AbortSignal.timeout(12000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { cur = new URL(r.headers.get('location'), cur).toString(); continue; }
    if (!r.ok) throw new Error('Upstream');
    const mime = (r.headers.get('content-type') || 'image/gif').split(';')[0].trim().toLowerCase();
    if (!mime.startsWith('image/')) throw new Error('Bad mime');
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('Too big');
    return { buffer: buf, mime };
  }
  throw new Error('Redirects');
}

const stickerCache = new Map();
app.get('/api/stickers', requireAuth, (req, res) => {
  const hit = stickerCache.get(req.user.id);
  if (hit && Date.now() - hit.ts < 120000) return res.json(hit.data);
  const okExt = new Set(['.webp', '.png', '.jpg', '.jpeg']);
  let saved = [], packs = [];
  try {
    const entries = fs.readdirSync(STICKERS_DIR, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.isDirectory()) {
        const pDir = path.join(STICKERS_DIR, ent.name);
        const files = fs.readdirSync(pDir)
          .filter((f) => okExt.has(path.extname(f).toLowerCase()))
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
          .map((f) => ({ filename: f, pack: ent.name, url: `/api/stickers/file/${encodeURIComponent(f)}?pack=${encodeURIComponent(ent.name)}`, source: 'vault' }));
        if (files.length) packs.push({ name: ent.name, stickers: files });
      } else if (ent.isFile() && okExt.has(path.extname(ent.name).toLowerCase())) {
        saved.push({ filename: ent.name, pack: '', url: `/api/stickers/file/${encodeURIComponent(ent.name)}`, source: 'vault', mtime: fs.statSync(path.join(STICKERS_DIR, ent.name)).mtimeMs });
      }
    }
    packs.sort((a, b) => a.name.localeCompare(b.name));
    saved.sort((a, b) => b.mtime - a.mtime);
    saved = saved.slice(0, 120);
  } catch {}
  const recent = db.prepare(`
    SELECT MAX(m.id) as id, m.file_path, MAX(m.created_at) as last_used
    FROM messages m JOIN room_members rm ON rm.room_id = m.room_id AND rm.user_id = ?
    WHERE m.deleted_at IS NULL AND m.view_once = 0 AND m.file_path IS NOT NULL
      AND m.type != 'gif' AND COALESCE(m.file_size, 0) <= 650000 AND (m.type = 'sticker' OR m.file_mime = 'image/webp')
    GROUP BY m.file_path ORDER BY last_used DESC LIMIT 30
  `).all(req.user.id)
    .filter((r) => fs.existsSync(path.join(MEDIA_DIR, path.basename(r.file_path))))
    .map((r) => ({ msgId: r.id, filename: path.basename(r.file_path), url: `/api/media/${r.id}`, source: 'media' }));
  const data = { packs, saved, recent };
  stickerCache.set(req.user.id, { ts: Date.now(), data });
  res.json(data);
});

app.get('/api/stickers/file/:filename', requireAuth, (req, res) => {
  const safeName = path.basename(req.params.filename);
  const pack = req.query.pack ? path.basename(String(req.query.pack)) : '';
  const p = pack ? path.join(STICKERS_DIR, pack, safeName) : path.join(STICKERS_DIR, safeName);
  if (!fs.existsSync(p)) return res.status(404).end();
  sendFileRamCached(res, p, mimeFromExt(safeName), null, { etag: true, req });
});

app.post('/api/stickers/upload', requireAuth, (req, res, next) => { req.uploadKind = 'sticker'; next(); }, upload.single('file'), (req, res) => {
  if (!req.file || !(req.file.mimetype || '').startsWith('image/')) { if (req.file) fs.unlink(req.file.path, () => {}); return res.status(400).json({ error: 'Invalid sticker' }); }
  stickerCache.clear(); res.json({ ok: true, filename: req.file.filename, url: `/api/stickers/file/${encodeURIComponent(req.file.filename)}` });
});

app.post('/api/stickers/save-from-message/:msgId', requireAuth, (req, res) => {
  const row = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(req.params.msgId));
  if (!row || !row.file_path || row.view_once || row.deleted_at || !isRoomMember(row.room_id, req.user.id)) return res.status(404).json({ error: 'Not found' });
  const src = path.join(MEDIA_DIR, path.basename(row.file_path));
  if (!fs.existsSync(src)) return res.status(404).json({ error: 'Missing' });
  const buf = fs.readFileSync(src);
  const ext = path.extname(row.file_name || row.file_path || '.webp').toLowerCase() || '.webp';
  const name = `saved_${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 20)}${ext}`;
  if (!fs.existsSync(path.join(STICKERS_DIR, name))) fs.writeFileSync(path.join(STICKERS_DIR, name), buf);
  stickerCache.clear(); res.json({ ok: true, filename: name });
});

app.delete('/api/stickers/:filename', requireAuth, (req, res) => {
  const p = path.join(STICKERS_DIR, path.basename(req.params.filename));
  if (fs.existsSync(p)) try { fs.unlinkSync(p); } catch {}
  stickerCache.clear();
  res.json({ ok: true });
});

app.post('/api/stickers/send', requireAuth, (req, res) => {
  const roomId = String(req.body.roomId || '');
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  if (!canPostInRoom(roomId, req.user)) return res.status(403).json({ error: 'Announcements channel: only Circle admins can post' });
  let filePath = '', fileMime = 'image/webp', fileName = 'sticker.webp', fileSize = 0;
  if (req.body.source === 'media' && req.body.msgId) {
    const src = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(req.body.msgId));
    if (!src || !src.file_path || src.view_once || src.deleted_at || !isRoomMember(src.room_id, req.user.id)) return res.status(404).json({ error: 'Not found' });
    filePath = path.basename(src.file_path); fileMime = src.file_mime || mimeFromExt(filePath); fileName = src.file_name || filePath; fileSize = src.file_size || 0;
  } else {
    const safeName = path.basename(String(req.body.filename || ''));
    const pack = req.body.pack ? path.basename(String(req.body.pack)) : '';
    const vp = pack ? path.join(STICKERS_DIR, pack, safeName) : path.join(STICKERS_DIR, safeName);
    if (!safeName || !fs.existsSync(vp)) return res.status(404).json({ error: 'Not found' });
    const buf = fs.readFileSync(vp);
    const ext = path.extname(safeName).toLowerCase() || '.webp';
    filePath = `stk_${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 20)}${ext}`;
    if (!fs.existsSync(path.join(MEDIA_DIR, filePath))) fs.writeFileSync(path.join(MEDIA_DIR, filePath), buf);
    fileMime = mimeFromExt(safeName); fileName = safeName; fileSize = buf.length;
  }
  const nowTs = Date.now(), ttl = Number(req.body.ttlSeconds || 0);
  const info = db.prepare(`INSERT INTO messages (room_id, sender_id, type, content, original_content, file_path, file_mime, file_name, file_size, view_once, viewed, reply_to, expires_at, created_at) VALUES (?, ?, 'sticker', '', '', ?, ?, ?, ?, 0, 0, ?, ?, ?)`)
    .run(roomId, req.user.id, filePath, fileMime, fileName, fileSize, req.body.replyTo ? Number(req.body.replyTo) : null, ttl > 0 ? nowTs + ttl * 1000 : null, nowTs);
  const formatted = formatMessage(db.prepare(`SELECT * FROM messages WHERE id = ?`).get(info.lastInsertRowid));
  io.to(`room:${roomId}`).emit('message:new', formatted);
  sendPushToRoom(roomId, req.user.id, { title: req.user.display_name, body: 'Sent a sticker', roomId }).catch(() => {});
  res.json({ ok: true, message: formatted });
});

app.get('/api/gifs/search', requireAuth, async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  const localGifs = db.prepare(`
    SELECT MAX(m.id) as id, m.file_path, m.file_name, MAX(m.created_at) as last_used
    FROM messages m JOIN room_members rm ON rm.room_id = m.room_id AND rm.user_id = ?
    WHERE m.deleted_at IS NULL AND m.view_once = 0 AND m.file_path IS NOT NULL
      AND (m.type = 'gif' OR m.file_mime = 'image/gif' OR LOWER(m.file_name) LIKE '%.gif')
    GROUP BY m.file_path ORDER BY last_used DESC LIMIT 40
  `).all(req.user.id).filter((r) => fs.existsSync(path.join(MEDIA_DIR, path.basename(r.file_path))))
    .map((r) => ({ id: `local_${r.id}`, msgId: r.id, title: r.file_name || 'GIF', previewUrl: `/api/media/${r.id}`, source: 'local' }));
  try {
    const { tenor: tenorKey, giphy: giphyKey } = getGifKeys();
    if (tenorKey) {
      const ep = q ? `https://tenor.googleapis.com/v2/search?q=${encodeURIComponent(q)}&key=${encodeURIComponent(tenorKey)}&limit=24&media_filter=tinygif,gif&contentfilter=medium`
        : `https://tenor.googleapis.com/v2/featured?key=${encodeURIComponent(tenorKey)}&limit=24&media_filter=tinygif,gif&contentfilter=medium`;
      const data = await (await fetch(ep)).json();
      const results = (data.results || []).map((it) => {
        const p = it.media_formats?.tinygif?.url || it.media_formats?.gif?.url || '';
        return p ? { id: it.id, title: it.content_description || 'GIF', previewUrl: `/api/gifs/proxy?url=${encodeURIComponent(p)}`, fullUrl: it.media_formats?.gif?.url || p, source: 'remote' } : null;
      }).filter(Boolean);
      return res.json({ configured: true, results, localGifs });
    }
    if (giphyKey) {
      const ep = q ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(giphyKey)}&q=${encodeURIComponent(q)}&limit=24&rating=pg-13`
        : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(giphyKey)}&limit=24&rating=pg-13`;
      const data = await (await fetch(ep)).json();
      const results = (data.data || []).map((it) => {
        const p = it.images?.fixed_width_small?.url || it.images?.fixed_width?.url || '';
        return p ? { id: it.id, title: it.title || 'GIF', previewUrl: `/api/gifs/proxy?url=${encodeURIComponent(p)}`, fullUrl: it.images?.downsized_medium?.url || p, source: 'remote' } : null;
      }).filter(Boolean);
      return res.json({ configured: true, results, localGifs });
    }
  } catch {}
  const { tenor: tk, giphy: gk } = getGifKeys();
  res.json({ configured: !!(tk || gk), results: [], localGifs });
});

app.get('/api/gifs/proxy', requireAuth, async (req, res) => {
  if (!isAllowedGifUrl(req.query.url)) return res.status(400).end();
  try { const { buffer, mime } = await fetchAllowedGif(req.query.url, 8 * 1024 * 1024); res.setHeader('Content-Type', mime); res.send(buffer); } catch { res.status(502).end(); }
});

app.post('/api/gifs/send', requireAuth, async (req, res) => {
  const roomId = String(req.body.roomId || '');
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  if (!canPostInRoom(roomId, req.user)) return res.status(403).json({ error: 'Announcements channel: only Circle admins can post' });
  let filePath = '', fileMime = 'image/gif', fileName = 'gif.gif', fileSize = 0;
  try {
    if (req.body.source === 'local' && req.body.msgId) {
      const src = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(req.body.msgId));
      if (!src || !src.file_path || !isRoomMember(src.room_id, req.user.id)) return res.status(404).json({ error: 'Not found' });
      filePath = path.basename(src.file_path); fileMime = src.file_mime || 'image/gif'; fileName = src.file_name || 'gif.gif'; fileSize = src.file_size || 0;
    } else {
      const { buffer, mime } = await fetchAllowedGif(req.body.url, 15 * 1024 * 1024);
      const ext = mime === 'image/webp' ? '.webp' : '.gif';
      filePath = `gif_${crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 20)}${ext}`;
      if (!fs.existsSync(path.join(MEDIA_DIR, filePath))) fs.writeFileSync(path.join(MEDIA_DIR, filePath), buffer);
      fileMime = mime; fileName = sanitizeFilename(String(req.body.title || 'gif').slice(0, 40) + ext); fileSize = buffer.length;
    }
  } catch { return res.status(502).json({ error: 'GIF fetch failed' }); }
  const nowTs = Date.now(), ttl = Number(req.body.ttlSeconds || 0);
  const info = db.prepare(`INSERT INTO messages (room_id, sender_id, type, content, original_content, file_path, file_mime, file_name, file_size, view_once, viewed, reply_to, expires_at, created_at) VALUES (?, ?, 'gif', '', '', ?, ?, ?, ?, 0, 0, ?, ?, ?)`)
    .run(roomId, req.user.id, filePath, fileMime, fileName, fileSize, req.body.replyTo ? Number(req.body.replyTo) : null, ttl > 0 ? nowTs + ttl * 1000 : null, nowTs);
  const formatted = formatMessage(db.prepare(`SELECT * FROM messages WHERE id = ?`).get(info.lastInsertRowid));
  io.to(`room:${roomId}`).emit('message:new', formatted);
  sendPushToRoom(roomId, req.user.id, { title: req.user.display_name, body: 'Sent a GIF', roomId }).catch(() => {});
  res.json({ ok: true, message: formatted });
});

// ---------- Calls Log API ----------
app.get('/api/calls', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT cl.*,
      c1.display_name as caller_name, c1.avatar_path as caller_avatar,
      c2.display_name as callee_name, c2.avatar_path as callee_avatar
    FROM call_logs cl
    LEFT JOIN users c1 ON c1.id = cl.caller_id
    LEFT JOIN users c2 ON c2.id = cl.callee_id
    WHERE cl.caller_id = ? OR cl.callee_id = ?
    ORDER BY cl.started_at DESC LIMIT 60
  `).all(req.user.id, req.user.id);

  const vaultOpen = hasPrivateVaultUnlocked(req);
  const filteredCalls = vaultOpen ? rows : rows.filter((r) => !isCallPrivateForUser(r, req.user.id));
  const ovMap = getAvatarOverrideMapForViewer(req.user.id);
  res.json({
    calls: filteredCalls.map((r) => {
      const isOutgoing = r.caller_id === req.user.id;
      const peerId = isOutgoing ? r.callee_id : r.caller_id;
      return {
        id: r.id,
        room_id: r.room_id,
        peer_id: peerId,
        peer_name: isOutgoing ? (r.callee_name || 'User') : (r.caller_name || 'User'),
        peer_avatar: avatarUrlFor({ id: peerId, avatar_path: isOutgoing ? r.callee_avatar : r.caller_avatar }, req.user.id, ovMap),
        direction: isOutgoing ? 'outgoing' : 'incoming',
        call_type: r.call_type,
        status: r.status,
        started_at: r.started_at,
        duration_sec: r.duration_sec || 0
      };
    })
  });
});

app.post('/api/calls/decline', requireAuth, (req, res) => {
  const fromUserId = String(req.body?.fromUserId || '').trim();
  if (!fromUserId) return res.status(400).json({ error: 'Missing caller' });
  const pairKey = [req.user.id, fromUserId].sort().join(':');
  const active = activeCalls.get(pairKey);
  if (active) {
    db.prepare(`UPDATE call_logs SET status = 'declined', ended_at = ? WHERE id = ?`).run(Date.now(), active.callId);
    activeCalls.delete(pairKey);
  }
  io.to(`user:${fromUserId}`).emit('call:rejected', { fromUserId: req.user.id });
  io.to(`user:${req.user.id}`).to(`user:${fromUserId}`).emit('calls:refresh');
  res.json({ ok: true });
});

// ---------- Uploads, Media, View-Once Vault, Themes, Push ----------
function runFfmpegAsync(args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function probeVideoDurationSec(videoPath) {
  return new Promise((resolve) => {
    execFile(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', videoPath],
      { timeout: 10000 },
      (err, stdout) => {
        if (err) return resolve(0);
        const sec = Math.round(Number(String(stdout || '').trim()));
        resolve(Number.isFinite(sec) && sec > 0 ? sec : 0);
      }
    );
  });
}

async function generateVideoPosterAndMeta(videoPath, baseKey) {
  const result = { posterFile: '', durationSec: 0 };
  if (!videoPath || !fs.existsSync(videoPath)) return result;
  result.durationSec = await probeVideoDurationSec(videoPath);
  const safeBase = sanitizeFilename(String(baseKey || 'vid').replace(/\.[^.]+$/, ''));
  const posterName = `${safeBase}_poster.jpg`;
  const posterPath = path.join(POSTERS_DIR, posterName);
  const seekAt = result.durationSec > 1 ? '00:00:00.5' : '00:00:00';
  try {
    await runFfmpegAsync(['-y', '-ss', seekAt, '-i', videoPath, '-frames:v', '1', '-vf', "scale='min(480,iw)':-2", '-q:v', '5', posterPath], 20000);
  } catch {
    try {
      await runFfmpegAsync(['-y', '-i', videoPath, '-frames:v', '1', '-vf', "scale='min(480,iw)':-2", '-q:v', '5', posterPath], 20000);
    } catch {}
  }
  if (fs.existsSync(posterPath) && fs.statSync(posterPath).size > 0) {
    result.posterFile = posterName;
  } else {
    try { if (fs.existsSync(posterPath)) fs.unlinkSync(posterPath); } catch {}
  }
  return result;
}

let __backfillBusy = false;
async function backfillMissingVideoPosters(limit = 40) {
  if (__backfillBusy) return { processed: 0, updated: 0 };
  __backfillBusy = true;
  let processed = 0;
  let updated = 0;
  try {
    const rows = db.prepare(`
      SELECT id, file_path FROM messages
      WHERE deleted_at IS NULL AND view_once = 0 AND file_path IS NOT NULL
        AND file_mime LIKE 'video/%'
        AND (poster_url IS NULL OR poster_url = '')
      ORDER BY id DESC LIMIT ?
    `).all(limit);
    const upd = db.prepare('UPDATE messages SET poster_url = ?, duration_sec = ? WHERE id = ?');
    for (const r of rows) {
      processed++;
      const vp = path.join(MEDIA_DIR, path.basename(r.file_path));
      if (!fs.existsSync(vp)) {
        upd.run('__missing__', 0, r.id);
        continue;
      }
      const meta = await generateVideoPosterAndMeta(vp, `m${r.id}_${path.basename(r.file_path)}`);
      upd.run(meta.posterFile || '__none__', meta.durationSec || 0, r.id);
      if (meta.posterFile) updated++;
    }
  } catch {} finally {
    __backfillBusy = false;
  }
  return { processed, updated };
}

app.post('/api/upload', requireAuth, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const kind = String(req.query.kind || 'media');
  const roomId = String(req.body.roomId || '');
  const caption = String(req.body.caption || '').trim().slice(0, 2000);
  const replyTo = req.body.replyTo ? Number(req.body.replyTo) : null;
  const ttlSec = req.body.ttlSeconds ? Number(req.body.ttlSeconds) : 0;
  const isSpoiler = (req.body.isSpoiler === '1' || req.body.isSpoiler === 'true') ? 1 : 0;
  const isSilent = (req.body.silent === '1' || req.body.silent === 'true') ? 1 : 0;

  if (!isRoomMember(roomId, req.user.id)) {
    fs.unlink(req.file.path, () => {});
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (!canPostInRoom(roomId, req.user)) {
    fs.unlink(req.file.path, () => {});
    return res.status(403).json({ error: 'Announcements channel: only Circle admins can post' });
  }

  let finalPath = req.file.path;
  let finalFilename = req.file.filename;
  let finalMime = req.file.mimetype || 'application/octet-stream';
  let finalOrigName = req.file.originalname || 'file';

  const isVideoFile = finalMime.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(finalOrigName);
  const muteAudio = req.body.muteAudio === '1' || req.body.muteAudio === 'true';
  const rawStart = req.body.trimStart !== undefined ? Number(req.body.trimStart) : NaN;
  const rawEnd = req.body.trimEnd !== undefined ? Number(req.body.trimEnd) : NaN;
  const trimStart = Number.isFinite(rawStart) && rawStart >= 0 ? rawStart : 0;
  const hasEnd = Number.isFinite(rawEnd) && rawEnd > trimStart + 0.1;
  const hasTrim = trimStart > 0.05 || hasEnd;

  if (isVideoFile && (muteAudio || hasTrim)) {
    const dir = path.dirname(finalPath);
    const ext = path.extname(finalFilename).toLowerCase();
    const useWebm = ext === '.webm' && !hasTrim;
    const outExt = useWebm ? '.webm' : '.mp4';
    const baseNoExt = finalFilename.replace(/\.[^.]+$/, '');
    const outFilename = `${baseNoExt}_ed${outExt}`;
    const tmpPath = path.join(dir, outFilename);
    try {
      if (hasTrim) {
        // Fast path: keyframe-accurate input seek + zero-reencode stream copy (~0.5-1.5s)
        const fastArgs = ['-y'];
        if (trimStart > 0) fastArgs.push('-ss', trimStart.toFixed(3));
        fastArgs.push('-i', finalPath);
        if (hasEnd) fastArgs.push('-t', Math.max(0.2, rawEnd - trimStart).toFixed(3));
        fastArgs.push('-c:v', 'copy');
        if (muteAudio) fastArgs.push('-an');
        else fastArgs.push('-c:a', 'copy');
        fastArgs.push('-avoid_negative_ts', 'make_zero', '-map_metadata', '-1');
        if (outExt === '.mp4') fastArgs.push('-movflags', '+faststart');
        fastArgs.push(tmpPath);

        let copiedOk = false;
        try {
          await runFfmpegAsync(fastArgs, 25000);
          copiedOk = fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 0;
        } catch {}

        if (!copiedOk) {
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
          const fbArgs = ['-y'];
          if (trimStart > 0) fbArgs.push('-ss', trimStart.toFixed(3));
          fbArgs.push('-i', finalPath);
          if (hasEnd) fbArgs.push('-t', Math.max(0.2, rawEnd - trimStart).toFixed(3));
          fbArgs.push('-vf', "scale='min(1280,iw)':-2", '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '25', '-pix_fmt', 'yuv420p');
          if (muteAudio) fbArgs.push('-an');
          else fbArgs.push('-c:a', 'aac', '-b:a', '128k');
          fbArgs.push('-movflags', '+faststart', '-map_metadata', '-1', tmpPath);
          await runFfmpegAsync(fbArgs, 120000);
        }
      } else {
        const muteArgs = ['-y', '-i', finalPath, '-c:v', 'copy', '-an', '-map_metadata', '-1'];
        if (outExt === '.mp4') muteArgs.push('-movflags', '+faststart');
        muteArgs.push(tmpPath);
        await runFfmpegAsync(muteArgs, 25000);
      }
      if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 0) {
        try { fs.unlinkSync(finalPath); } catch {}
        finalPath = tmpPath;
        finalFilename = outFilename;
        if (!useWebm) {
          finalMime = 'video/mp4';
          finalOrigName = finalOrigName.replace(/\.[^.]+$/, '') + '.mp4';
        }
      } else {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
      }
    } catch (ffErr) {
      console.error('ffmpeg video edit fallback:', ffErr?.message || ffErr);
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    }
  }

  stripFileMetadata(finalPath, finalMime);
  let cleanSize = req.file.size || 0;
  try { cleanSize = fs.statSync(finalPath).size; } catch {}
  const nowTs = Date.now();
  const isViewOnce = kind === 'view_once' ? 1 : 0;
  const msgType = isViewOnce ? 'view_once' : (kind === 'audio' ? 'audio' : 'media');
  let posterFile = '';
  let durationSec = 0;
  if (isVideoFile && !isViewOnce) {
    const vMeta = await generateVideoPosterAndMeta(finalPath, finalFilename);
    posterFile = vMeta.posterFile;
    durationSec = vMeta.durationSec;
  }
  const info = db.prepare(`
    INSERT INTO messages (room_id, sender_id, type, content, original_content, file_path, file_mime, file_name, file_size, poster_url, duration_sec, view_once, viewed, reply_to, expires_at, ttl_seconds, is_spoiler, silent, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, ?, ?)
  `).run(roomId, req.user.id, msgType, caption, caption, finalFilename, finalMime, finalOrigName, cleanSize, posterFile, durationSec, isViewOnce, replyTo, Math.max(0, ttlSec), isSpoiler, isSilent, nowTs);

  const formatted = formatMessage(db.prepare(`SELECT * FROM messages WHERE id = ?`).get(info.lastInsertRowid));
  io.to(`room:${roomId}`).emit('message:new', formatted);
  if (!isViewOnce && (finalMime.startsWith('image/') || finalMime.startsWith('video/'))) {
    enqueueNsfwScan(info.lastInsertRowid);
  }
  const pushBody = isViewOnce ? 'Sent a View-Once item' : (msgType === 'audio' ? 'Sent a voice message' : (caption || `Sent ${req.file.originalname}`));
  sendPushToRoom(roomId, req.user.id, { title: req.user.display_name, body: pushBody, roomId, silent: !!isSilent }).catch(() => {});
  res.json({ message: formatted });
});

app.get('/api/media/:msgId', requireAuth, (req, res) => {
  const row = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(req.params.msgId));
  if (!row || row.view_once || !row.file_path || row.deleted_at || isExpiredRow(row)) return res.status(404).end();
  if (!isRoomMember(row.room_id, req.user.id)) return res.status(403).end();
  let safePath = path.join(MEDIA_DIR, path.basename(row.file_path));
  if (!fs.existsSync(safePath) && row.type === 'sticker') safePath = path.join(STICKERS_DIR, path.basename(row.file_path));
  if (!fs.existsSync(safePath)) return res.status(404).end();
  const safeName = sanitizeFilename(row.file_name || 'file');
  const rawMime = String(row.file_mime || 'application/octet-stream').toLowerCase().split(';')[0].trim();
  const INLINE_SAFE_MIME = /^(image\/(jpeg|jpg|png|webp|gif|avif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp3|ogg|wav|webm|aac|mp4|flac)|application\/pdf)$/;
  const canInline = req.query.download !== '1' && INLINE_SAFE_MIME.test(rawMime);
  const disp = canInline ? `inline; filename="${safeName}"` : `attachment; filename="${safeName}"`;
  const serveMime = canInline ? rawMime : 'application/octet-stream';
  sendFileRamCached(res, safePath, serveMime, disp);
});

app.get('/api/media/:msgId/poster', requireAuth, (req, res) => {
  const row = db.prepare('SELECT room_id, view_once, poster_url, deleted_at, expires_at FROM messages WHERE id = ?').get(Number(req.params.msgId));
  if (!row || row.view_once || !row.poster_url || row.poster_url.startsWith('__') || row.deleted_at || isExpiredRow(row)) {
    return res.status(404).end();
  }
  if (!isRoomMember(row.room_id, req.user.id)) return res.status(403).end();
  const safePath = path.join(POSTERS_DIR, path.basename(row.poster_url));
  if (!fs.existsSync(safePath)) return res.status(404).end();
  sendFileRamCached(res, safePath, 'image/jpeg', null, { etag: true, req });
});

app.post('/api/view-once/:msgId/open', requireAuth, (req, res) => {
  const row = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(req.params.msgId));
  if (!row || !row.view_once || row.deleted_at || isExpiredRow(row)) return res.status(404).json({ error: 'Not found' });
  if (!isRoomMember(row.room_id, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const voRoom = db.prepare('SELECT type FROM rooms WHERE id = ?').get(row.room_id);
  if (row.sender_id === req.user.id && voRoom?.type !== 'saved') {
    return res.status(403).json({ error: 'Only the recipient can open this 1x View-Once item' });
  }
  if (row.viewed) return res.status(410).json({ error: 'Already opened' });

  // View-Once Text Message
  if (!row.file_path) {
    db.prepare(`UPDATE messages SET viewed = 1, viewed_by = ?, viewed_at = ? WHERE id = ?`).run(req.user.id, Date.now(), row.id);
    const updated = formatMessage(db.prepare(`SELECT * FROM messages WHERE id = ?`).get(row.id));
    io.to(`room:${row.room_id}`).emit('message:updated', updated);
    return res.json({ isText: true, text: row.content || '', mime: 'text/plain' });
  }

  const safePath = path.join(VIEW_ONCE_DIR, path.basename(row.file_path));
  if (!fs.existsSync(safePath)) return res.status(404).json({ error: 'Media missing' });

  db.prepare(`UPDATE messages SET viewed = 1, viewed_by = ?, viewed_at = ? WHERE id = ?`).run(req.user.id, Date.now(), row.id);
  const updated = formatMessage(db.prepare(`SELECT * FROM messages WHERE id = ?`).get(row.id));
  io.to(`room:${row.room_id}`).emit('message:updated', updated);

  const streamToken = crypto.randomBytes(24).toString('hex');
  viewOnceTokens.set(streamToken, { filePath: safePath, mime: row.file_mime || 'application/octet-stream', userId: req.user.id, expiresAt: Date.now() + 90 * 1000 });
  res.json({ streamUrl: `/api/view-once/stream/${streamToken}`, token: streamToken, mime: row.file_mime || 'application/octet-stream', fileName: row.file_name || 'file', caption: row.content || '', isScratch: !!row.is_scratch });
});

app.get('/api/view-once/stream/:token', requireAuth, (req, res) => {
  const entry = viewOnceTokens.get(req.params.token);
  if (!entry || entry.userId !== req.user.id || entry.expiresAt < Date.now()) return res.status(410).end();
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Content-Type', entry.mime);
  res.setHeader('Content-Disposition', 'inline');
  res.sendFile(entry.filePath);
});

app.post('/api/view-once/close/:token', requireAuth, (req, res) => {
  viewOnceTokens.delete(req.params.token);
  res.json({ ok: true });
});

app.post('/api/theme', requireAuth, (req, res) => {
  const theme = req.body && typeof req.body === 'object' ? req.body : {};
  db.prepare(`UPDATE users SET theme_json = ? WHERE id = ?`).run(JSON.stringify(theme), req.user.id);
  io.to(`user:${req.user.id}`).emit('theme:updated', { theme });
  res.json({ ok: true, theme });
});

app.post('/api/theme/wallpaper', requireAuth, (req, res, next) => { req.uploadKind = 'wallpaper'; next(); }, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No wallpaper uploaded' });
  const wallpaperUrl = `/api/theme/wallpaper/${encodeURIComponent(req.file.filename)}`;
  const current = parseJsonSafe(req.user.theme_json, {});
  current.wallpaper = wallpaperUrl;
  db.prepare(`UPDATE users SET theme_json = ? WHERE id = ?`).run(JSON.stringify(current), req.user.id);
  io.to(`user:${req.user.id}`).emit('theme:updated', { theme: current });
  res.json({ ok: true, wallpaperUrl, theme: current });
});

app.get('/api/theme/wallpaper/:filename', requireAuth, (req, res) => {
  const safePath = path.join(THEMES_DIR, path.basename(req.params.filename));
  if (!fs.existsSync(safePath)) return res.status(404).end();
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  const ext = path.extname(safePath).toLowerCase();
  if (['.mp4', '.m4v', '.mov', '.webm'].includes(ext)) {
    const vMime = ext === '.webm' ? 'video/webm' : mimeFromExt(safePath);
    return res.sendFile(safePath, { headers: { 'Content-Type': vMime } });
  }
  sendFileRamCached(res, safePath, mimeFromExt(safePath), null, { etag: true, keepCacheControl: true, req });
});

app.post('/api/push/subscribe', requireAuth, (req, res) => {
  const sub = req.body;
  if (!sub || !sub.endpoint) return res.status(400).json({ error: 'Invalid subscription' });
  db.prepare(`
    INSERT INTO push_subscriptions (endpoint, user_id, sub_json, created_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, sub_json = excluded.sub_json
  `).run(sub.endpoint, req.user.id, JSON.stringify(sub), Date.now());
  res.json({ ok: true });
});

app.get('/api/push/diagnostics', requireAuth, (req, res) => {
  const clientEp = String(req.query.endpoint || '').trim();
  const subs = db.prepare('SELECT endpoint, created_at FROM push_subscriptions WHERE user_id = ?').all(req.user.id);
  const privacy = getUserPrivacy(req.user);
  res.json({
    subCount: subs.length,
    endpointSynced: clientEp ? subs.some((s) => s.endpoint === clientEp) : subs.length > 0,
    panicActive: isUserInPanicCloak(req.user.id),
    discreetPush: !!privacy.discreetPush,
    lastHealth: lastPushHealthByUser.get(req.user.id) || null
  });
});

app.post('/api/push/reset', requireAuth, (req, res) => {
  const ep = String(req.body?.endpoint || '').trim();
  if (ep) db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(req.user.id, ep);
  else db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(req.user.id);
  lastPushHealthByUser.delete(req.user.id);
  res.json({ ok: true });
});

app.post('/api/push/self-test', requireAuth, async (req, res) => {
  const subs = db.prepare('SELECT endpoint, sub_json FROM push_subscriptions WHERE user_id = ?').all(req.user.id);
  if (!subs.length) {
    return res.json({ ok: true, subCount: 0, sent: 0, failed: 0, results: [], panicActive: isUserInPanicCloak(req.user.id) });
  }
  const discreet = !!req.body?.discreet;
  const prefs = getUserPrefs(req.user);
  const unreadCount = Math.max(1, computeUserTotalUnread(req.user.id));
  const payload = discreet
    ? (() => {
        const it = getNextDiscreetHeadline(req.user.id, prefs);
        return {
          title: it.source || 'News Brief',
          body: it.title,
          image: it.image || undefined,
          url: `/?discreet_article=${encodeURIComponent(it.url)}`,
          articleUrl: it.url,
          tag: 'samvaad-self-test',
          unreadCount
        };
      })()
    : {
        title: 'Alira Push Verified ✓',
        body: `Delivered at ${new Date().toLocaleTimeString()}`,
        url: '/',
        tag: 'samvaad-self-test',
        vibrate: [180, 90, 180],
        unreadCount
      };
  const body = JSON.stringify(payload);
  let sent = 0;
  let failed = 0;
  const results = [];
  for (const s of subs) {
    try {
      const r = await webpush.sendNotification(JSON.parse(s.sub_json), body);
      sent++;
      results.push({ code: r?.statusCode || 201, ok: true });
    } catch (err) {
      failed++;
      const code = Number(err?.statusCode || 0);
      if (code === 400 || code === 401 || code === 403 || code === 404 || code === 410) {
        db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(s.endpoint);
      }
      results.push({ code, ok: false, error: err?.body || err?.message || 'Push error' });
    }
  }
  lastPushHealthByUser.set(req.user.id, {
    status: sent > 0 ? 'ok' : 'error',
    code: results[0]?.code || 0,
    detail: sent > 0 ? `Self-test delivered (${sent}/${subs.length})` : (results[0]?.error || 'Delivery failed'),
    at: Date.now()
  });
  res.json({ ok: true, subCount: subs.length, sent, failed, results, panicActive: isUserInPanicCloak(req.user.id) });
});

// ---------- Milestones & Birthday/Anniversary Countdowns ----------
function computeDaysUntil(yyyyMmDd) {
  const m = String(yyyyMmDd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return 999;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let target = new Date(now.getFullYear(), Number(m[2]) - 1, Number(m[3]));
  if (target < today) target = new Date(now.getFullYear() + 1, Number(m[2]) - 1, Number(m[3]));
  return Math.round((target - today) / 86400000);
}

app.get('/api/rooms/:roomId/milestones', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const rows = db.prepare('SELECT * FROM room_milestones WHERE room_id = ?').all(roomId);
  const list = rows.map((r) => ({ ...r, daysLeft: computeDaysUntil(r.event_date) }))
    .sort((a, b) => a.daysLeft - b.daysLeft);
  res.json({ milestones: list });
});

app.post('/api/rooms/:roomId/milestones', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const title = String(req.body.title || '').trim().slice(0, 60);
  const eventDate = String(req.body.eventDate || '').trim();
  const icon = String(req.body.icon || '🎂').slice(0, 6);
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) return res.status(400).json({ error: 'Title and valid date required' });
  db.prepare('INSERT INTO room_milestones (room_id, title, event_date, icon, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(roomId, title, eventDate, icon, req.user.id, Date.now());
  io.to(`room:${roomId}`).emit('milestones:refresh', { roomId });
  res.json({ ok: true });
});

app.delete('/api/rooms/:roomId/milestones/:id', requireAuth, (req, res) => {
  const { roomId, id } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  db.prepare('DELETE FROM room_milestones WHERE id = ? AND room_id = ?').run(Number(id), roomId);
  io.to(`room:${roomId}`).emit('milestones:refresh', { roomId });
  res.json({ ok: true });
});

// ---------- STAGE 4: Expense Splitter, House Info Vault & WebAuthn Biometric Lock ----------
function computeRoomBalances(roomId) {
  const rows = db.prepare('SELECT * FROM expenses WHERE room_id = ? ORDER BY created_at DESC LIMIT 100').all(roomId);
  const usersMap = new Map(db.prepare('SELECT id, display_name FROM users').all().map((u) => [u.id, u.display_name]));
  const net = {};
  const list = rows.map((r) => {
    const split = parseJsonSafe(r.split_between, []);
    if (!r.settled && split.length > 0 && r.amount > 0) {
      const share = r.amount / split.length;
      net[r.paid_by] = (net[r.paid_by] || 0) + r.amount;
      for (const uid of split) net[uid] = (net[uid] || 0) - share;
    }
    const loggerId = r.logged_by || r.paid_by;
    return {
      id: r.id,
      room_id: r.room_id,
      paid_by: r.paid_by,
      paid_by_name: usersMap.get(r.paid_by) || 'User',
      logged_by: loggerId,
      logged_by_name: usersMap.get(loggerId) || 'User',
      title: r.title,
      amount: Number(r.amount),
      split_between: split,
      split_names: split.map((id) => usersMap.get(id) || 'User'),
      settled: !!r.settled,
      created_at: r.created_at
    };
  });
  const debtors = [], creditors = [];
  for (const [uid, val] of Object.entries(net)) {
    const rounded = Math.round(val * 100) / 100;
    if (rounded < -0.5) debtors.push({ uid, name: usersMap.get(uid) || 'User', amt: -rounded });
    else if (rounded > 0.5) creditors.push({ uid, name: usersMap.get(uid) || 'User', amt: rounded });
  }
  debtors.sort((a, b) => b.amt - a.amt);
  creditors.sort((a, b) => b.amt - a.amt);
  const settlements = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].amt, creditors[j].amt);
    settlements.push({ fromId: debtors[i].uid, fromName: debtors[i].name, toId: creditors[j].uid, toName: creditors[j].name, amount: Math.round(pay * 100) / 100 });
    debtors[i].amt -= pay;
    creditors[j].amt -= pay;
    if (debtors[i].amt < 0.5) i++;
    if (creditors[j].amt < 0.5) j++;
  }
  return { expenses: list, settlements };
}

app.get('/api/rooms/:roomId/expenses', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  res.json(computeRoomBalances(roomId));
});

app.post('/api/rooms/:roomId/expenses', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const title = String(req.body.title || '').trim().slice(0, 80);
  const amount = Math.round(Number(req.body.amount || 0) * 100) / 100;
  const paidBy = String(req.body.paidBy || req.user.id);
  const splitBetween = Array.isArray(req.body.splitBetween) ? Array.from(new Set(req.body.splitBetween.map(String))) : [req.user.id];
  if (!title || !(amount > 0) || !splitBetween.length) return res.status(400).json({ error: 'Invalid expense' });
  const nowTs = Date.now();
  db.prepare('INSERT INTO expenses (room_id, paid_by, logged_by, title, amount, split_between, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(roomId, paidBy, req.user.id, title, amount, JSON.stringify(splitBetween), nowTs);
  const payer = db.prepare('SELECT display_name FROM users WHERE id = ?').get(paidBy);
  const perHead = Math.round((amount / splitBetween.length) * 100) / 100;
  const msgTxt = `💸 ${title} • ₹${amount} (Paid by ${payer ? payer.display_name : 'User'}, ₹${perHead}/person)`;
  const mInfo = db.prepare(`INSERT INTO messages (room_id, sender_id, type, content, original_content, created_at) VALUES (?, ?, 'expense', ?, ?, ?)`).run(roomId, req.user.id, msgTxt, msgTxt, nowTs);
  const formatted = formatMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(mInfo.lastInsertRowid));
  io.to(`room:${roomId}`).emit('message:new', formatted);
  io.to(`room:${roomId}`).emit('expenses:refresh', { roomId });
  res.json({ ok: true, ...computeRoomBalances(roomId) });
});

app.post('/api/rooms/:roomId/expenses/:expId/settle', requireAuth, (req, res) => {
  const { roomId, expId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const row = db.prepare('SELECT * FROM expenses WHERE id = ? AND room_id = ?').get(Number(expId), roomId);
  if (!row) return res.status(404).json({ error: 'Not found' });
  const next = row.settled ? 0 : 1;
  db.prepare('UPDATE expenses SET settled = ?, settled_at = ?, settled_by = ? WHERE id = ?').run(next, next ? Date.now() : null, next ? req.user.id : null, row.id);
  io.to(`room:${roomId}`).emit('expenses:refresh', { roomId });
  res.json({ ok: true, ...computeRoomBalances(roomId) });
});

app.post('/api/rooms/:roomId/expenses/settle-all', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  db.prepare('UPDATE expenses SET settled = 1, settled_at = ?, settled_by = ? WHERE room_id = ? AND settled = 0').run(Date.now(), req.user.id, roomId);
  io.to(`room:${roomId}`).emit('expenses:refresh', { roomId });
  res.json({ ok: true, ...computeRoomBalances(roomId) });
});

app.patch('/api/rooms/:roomId/expenses/:expId', requireAuth, (req, res) => {
  const { roomId, expId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const row = db.prepare('SELECT * FROM expenses WHERE id = ? AND room_id = ?').get(Number(expId), roomId);
  if (!row) return res.status(404).json({ error: 'Bill not found' });
  const title = req.body?.title !== undefined ? String(req.body.title).trim().slice(0, 80) : row.title;
  const amount = req.body?.amount !== undefined ? Math.round(Number(req.body.amount || 0) * 100) / 100 : Number(row.amount);
  const paidBy = req.body?.paidBy ? String(req.body.paidBy) : row.paid_by;
  const splitBetween = Array.isArray(req.body?.splitBetween) && req.body.splitBetween.length
    ? Array.from(new Set(req.body.splitBetween.map(String)))
    : parseJsonSafe(row.split_between, [paidBy]);
  if (!title || !(amount > 0) || !splitBetween.length) return res.status(400).json({ error: 'Invalid bill values' });
  db.prepare('UPDATE expenses SET title = ?, amount = ?, paid_by = ?, split_between = ? WHERE id = ? AND room_id = ?')
    .run(title, amount, paidBy, JSON.stringify(splitBetween), row.id, roomId);
  io.to(`room:${roomId}`).emit('expenses:refresh', { roomId });
  res.json({ ok: true, ...computeRoomBalances(roomId) });
});

app.delete('/api/rooms/:roomId/expenses/:expId', requireAuth, (req, res) => {
  const { roomId, expId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const row = db.prepare('SELECT id FROM expenses WHERE id = ? AND room_id = ?').get(Number(expId), roomId);
  if (!row) return res.status(404).json({ error: 'Bill not found' });
  db.prepare('DELETE FROM expenses WHERE id = ? AND room_id = ?').run(row.id, roomId);
  io.to(`room:${roomId}`).emit('expenses:refresh', { roomId });
  res.json({ ok: true, ...computeRoomBalances(roomId) });
});

app.get('/api/rooms/:roomId/house-info', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const notes = db.prepare(`
    SELECT n.*, u.display_name AS updated_by_name
    FROM room_vault_notes n LEFT JOIN users u ON u.id = n.updated_by
    WHERE n.room_id = ? ORDER BY n.category ASC, n.updated_at DESC
  `).all(roomId);
  res.json({ notes: notes.map((n) => ({ ...n, is_secret: !!n.is_secret })) });
});

app.post('/api/rooms/:roomId/house-info', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const category = String(req.body.category || 'General').trim().slice(0, 24);
  const label = String(req.body.label || '').trim().slice(0, 60);
  const value = String(req.body.value || '').trim().slice(0, 500);
  const isSecret = req.body.isSecret ? 1 : 0;
  if (!label || !value) return res.status(400).json({ error: 'Label and value required' });
  db.prepare('INSERT INTO room_vault_notes (room_id, category, label, value, is_secret, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(roomId, category, label, value, isSecret, req.user.id, Date.now());
  io.to(`room:${roomId}`).emit('houseinfo:refresh', { roomId });
  res.json({ ok: true });
});

app.delete('/api/rooms/:roomId/house-info/:noteId', requireAuth, (req, res) => {
  const { roomId, noteId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  db.prepare('DELETE FROM room_vault_notes WHERE id = ? AND room_id = ?').run(Number(noteId), roomId);
  io.to(`room:${roomId}`).emit('houseinfo:refresh', { roomId });
  res.json({ ok: true });
});

// Native WebAuthn Biometric Lock API
const bioChallenges = new Map();
function isWindowsUa(req) {
  return /Windows|Win32|Win64/i.test(String(req.headers['user-agent'] || ''));
}
function getBioRpId(req) {
  const raw = String(req?.headers?.['x-forwarded-host'] || req?.hostname || '').split(',')[0].split(':')[0].trim().toLowerCase();
  let appHost = 'localhost';
  try { appHost = new URL(APP_URL).hostname.toLowerCase(); } catch {}
  if (raw && raw === appHost) return raw;
  return appHost || raw || 'localhost';
}
function getBioExpectedContext(req) {
  const rpId = getBioRpId(req);
  const origins = new Set([`https://${rpId}`]);
  try { const u = new URL(APP_URL); if (u.hostname.toLowerCase() === rpId) origins.add(u.origin); } catch {}
  if (rpId === 'localhost' || rpId === '127.0.0.1') { origins.add(`http://${rpId}`); origins.add(`http://${rpId}:${PORT}`); }
  return { rpId, allowedOrigins: Array.from(origins) };
}
function decodeCborItem(buf, pos = 0, depth = 0) {
  if (depth > 16 || pos >= buf.length) throw new Error('CBOR bounds');
  const ib = buf[pos++], maj = ib >> 5, ai = ib & 0x1f;
  const readLen = () => {
    if (ai < 24) return ai;
    if (ai === 24) { if (pos + 1 > buf.length) throw new Error('CBOR eof'); return buf[pos++]; }
    if (ai === 25) { if (pos + 2 > buf.length) throw new Error('CBOR eof'); const v = buf.readUInt16BE(pos); pos += 2; return v; }
    if (ai === 26) { if (pos + 4 > buf.length) throw new Error('CBOR eof'); const v = buf.readUInt32BE(pos); pos += 4; return v; }
    if (ai === 27) { if (pos + 8 > buf.length) throw new Error('CBOR eof'); const v = buf.readBigUInt64BE(pos); pos += 8; if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('CBOR overflow'); return Number(v); }
    throw new Error('CBOR ai');
  };
  if (maj === 0) return { value: readLen(), offset: pos };
  if (maj === 1) return { value: -1 - readLen(), offset: pos };
  if (maj === 2 || maj === 3) {
    if (ai === 31) {
      const ps = [];
      while (pos < buf.length && buf[pos] !== 0xff) { const sub = decodeCborItem(buf, pos, depth + 1); ps.push(Buffer.isBuffer(sub.value) ? sub.value : Buffer.from(String(sub.value), 'utf8')); pos = sub.offset; }
      if (pos >= buf.length) throw new Error('CBOR break');
      const joined = Buffer.concat(ps);
      return { value: maj === 2 ? joined : joined.toString('utf8'), offset: pos + 1 };
    }
    const len = readLen();
    if (len < 0 || pos + len > buf.length) throw new Error('CBOR slice');
    const sl = Buffer.from(buf.subarray(pos, pos + len));
    return { value: maj === 2 ? sl : sl.toString('utf8'), offset: pos + len };
  }
  if (maj === 4) {
    const arr = [], len = ai === 31 ? -1 : readLen();
    if (len > 128) throw new Error('CBOR arr limit');
    while (ai === 31 ? (pos < buf.length && buf[pos] !== 0xff) : arr.length < len) { if (arr.length >= 128) throw new Error('CBOR arr limit'); const it = decodeCborItem(buf, pos, depth + 1); arr.push(it.value); pos = it.offset; }
    if (ai === 31) { if (pos >= buf.length) throw new Error('CBOR break'); pos++; }
    return { value: arr, offset: pos };
  }
  if (maj === 5) {
    const mp = new Map(), len = ai === 31 ? -1 : readLen(); let cnt = 0;
    if (len > 128) throw new Error('CBOR map limit');
    while (ai === 31 ? (pos < buf.length && buf[pos] !== 0xff) : cnt < len) { if (cnt >= 128) throw new Error('CBOR map limit'); const k = decodeCborItem(buf, pos, depth + 1), v = decodeCborItem(buf, k.offset, depth + 1); mp.set(k.value, v.value); pos = v.offset; cnt++; }
    if (ai === 31) { if (pos >= buf.length) throw new Error('CBOR break'); pos++; }
    return { value: mp, offset: pos };
  }
  if (maj === 6) { readLen(); return decodeCborItem(buf, pos, depth + 1); }
  if (maj === 7) {
    if (ai === 20) return { value: false, offset: pos };
    if (ai === 21) return { value: true, offset: pos };
    if (ai === 22) return { value: null, offset: pos };
    if (ai === 23) return { value: undefined, offset: pos };
    if (ai === 24) { if (pos + 1 > buf.length) throw new Error('CBOR eof'); return { value: buf[pos], offset: pos + 1 }; }
    if (ai === 25) { if (pos + 2 > buf.length) throw new Error('CBOR eof'); return { value: null, offset: pos + 2 }; }
    if (ai === 26) { if (pos + 4 > buf.length) throw new Error('CBOR eof'); return { value: buf.readFloatBE(pos), offset: pos + 4 }; }
    if (ai === 27) { if (pos + 8 > buf.length) throw new Error('CBOR eof'); return { value: buf.readDoubleBE(pos), offset: pos + 8 }; }
    return { value: ai, offset: pos };
  }
  throw new Error('CBOR maj');
}
function coseKeyToJwk(coseMap) {
  if (!(coseMap instanceof Map)) throw new Error('Invalid COSE key');
  const kty = coseMap.get(1), alg = coseMap.get(3);
  if (kty === 2) {
    const spec = { 1: ['P-256', -7, 32], 2: ['P-384', -35, 48], 3: ['P-521', -36, 66] }[coseMap.get(-1)];
    if (!spec) throw new Error('Unsupported EC curve');
    const [crv, expAlg, coordLen] = spec;
    const useAlg = alg !== undefined ? alg : expAlg;
    if (useAlg !== expAlg) throw new Error('EC alg mismatch');
    const x = coseMap.get(-2), y = coseMap.get(-3);
    if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== coordLen || y.length !== coordLen) throw new Error('Invalid EC coords');
    const jwk = { kty: 'EC', crv, x: x.toString('base64url'), y: y.toString('base64url') };
    crypto.createPublicKey({ key: jwk, format: 'jwk' });
    return { jwk, alg: useAlg };
  }
  if (kty === 3) {
    const useAlg = alg !== undefined ? alg : -257;
    if (useAlg !== -257) throw new Error('Unsupported RSA alg');
    const n = coseMap.get(-1), e = coseMap.get(-2);
    if (!Buffer.isBuffer(n) || n.length < 256 || !Buffer.isBuffer(e) || e.length < 1) throw new Error('Invalid RSA key');
    const jwk = { kty: 'RSA', n: n.toString('base64url'), e: e.toString('base64url') };
    crypto.createPublicKey({ key: jwk, format: 'jwk' });
    return { jwk, alg: useAlg };
  }
  if (kty === 1) {
    const useAlg = alg !== undefined ? alg : -8;
    if (useAlg !== -8 || coseMap.get(-1) !== 6) throw new Error('Unsupported OKP key');
    const x = coseMap.get(-2);
    if (!Buffer.isBuffer(x) || x.length !== 32) throw new Error('Invalid OKP key');
    const jwk = { kty: 'OKP', crv: 'Ed25519', x: x.toString('base64url') };
    crypto.createPublicKey({ key: jwk, format: 'jwk' });
    return { jwk, alg: useAlg };
  }
  throw new Error('Unsupported COSE key type');
}
function hashAlgForCose(alg) {
  if (alg === -7 || alg === -257) return 'sha256';
  if (alg === -35) return 'sha384';
  if (alg === -36) return 'sha512';
  if (alg === -8) return null;
  throw new Error('Unsupported COSE alg');
}
function verifyWebAuthnClientData(b64, expectedType, expectedChallenge, allowedOrigins) {
  if (!b64 || typeof b64 !== 'string') throw new Error('Missing clientDataJSON');
  const buf = Buffer.from(b64, 'base64url');
  if (!buf.length) throw new Error('Empty clientDataJSON');
  let obj;
  try { obj = JSON.parse(buf.toString('utf8')); } catch { throw new Error('Invalid clientDataJSON'); }
  if (!obj || obj.type !== expectedType) throw new Error('clientData type mismatch');
  const ca = Buffer.from(String(obj.challenge || ''), 'utf8'), cb = Buffer.from(String(expectedChallenge || ''), 'utf8');
  if (!ca.length || ca.length !== cb.length || !crypto.timingSafeEqual(ca, cb)) throw new Error('Challenge mismatch');
  if (!allowedOrigins.includes(String(obj.origin || ''))) throw new Error('Origin mismatch');
  if (obj.crossOrigin === true) throw new Error('Cross-origin WebAuthn rejected');
  return buf;
}
function parseWebAuthnAuthData(buf, expectedRpId, requireAttested) {
  if (!Buffer.isBuffer(buf) || buf.length < (requireAttested ? 55 : 37)) throw new Error('Invalid authData');
  const expHash = crypto.createHash('sha256').update(expectedRpId, 'utf8').digest();
  if (!crypto.timingSafeEqual(buf.subarray(0, 32), expHash)) throw new Error('rpIdHash mismatch');
  const flags = buf[32];
  if ((flags & 0x01) === 0) throw new Error('User presence required');
  if ((flags & 0x04) === 0) throw new Error('User verification required');
  const signCount = buf.readUInt32BE(33);
  if (!requireAttested) return { flags, signCount };
  if ((flags & 0x40) === 0) throw new Error('Attested credential data missing');
  const credIdLen = buf.readUInt16BE(53);
  if (credIdLen === 0 || credIdLen > 1024 || 55 + credIdLen >= buf.length) throw new Error('Invalid credId length');
  const attestedCredId = buf.subarray(55, 55 + credIdLen);
  const { value: coseMap } = decodeCborItem(buf, 55 + credIdLen);
  return { flags, signCount, attestedCredId, coseMap };
}

function isDesktopUa(req) {
  const ua = String(req.headers['user-agent'] || '');
  if (!ua || /Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return false;
  return /Windows|Win32|Win64|Macintosh|Mac OS X|X11|Linux/i.test(ua);
}
const winKeyFails = new Map();

app.get('/api/biometric/status', requireAuth, (req, res) => {
  const rpId = getBioRpId(req);
  const creds = db.prepare('SELECT id, cred_id, device, created_at FROM bio_locks WHERE user_id = ? AND rp_id = ? AND LENGTH(TRIM(public_key)) > 0 ORDER BY created_at DESC').all(req.user.id, rpId);
  const privacy = getUserPrivacy(req.user);
  const desktopKeyConfigured = !!getAppConfig('win_key_' + req.user.id, '').trim();
  res.json({
    enabled: !!(privacy.biometricLock && creds.length),
    credIds: creds.filter((c) => !String(c.cred_id || "").startsWith("android:")).map((c) => c.cred_id),
    count: creds.length,
    devices: creds.map((c) => ({ id: c.id, device: c.device || 'Unknown Device', created_at: c.created_at })),
    windowsKeyConfigured: desktopKeyConfigured,
    desktopKeyConfigured,
    isWindowsClient: isWindowsUa(req),
    isDesktopClient: isDesktopUa(req)
  });
});

app.post('/api/biometric/challenge', requireAuth, (req, res) => {
  const challenge = crypto.randomBytes(32).toString('base64url');
  const { rpId, allowedOrigins } = getBioExpectedContext(req);
  bioChallenges.set(req.user.id, { challenge, rpId, allowedOrigins, exp: Date.now() + 120000 });
  const creds = db.prepare("SELECT cred_id FROM bio_locks WHERE user_id = ? AND rp_id = ? AND LENGTH(TRIM(public_key)) > 0 AND cred_id NOT LIKE 'android:%'").all(req.user.id, rpId);
  res.json({ challenge, rpId, credIds: creds.map((c) => c.cred_id), user: { id: req.user.id, name: req.user.username, displayName: req.user.display_name } });
});

app.post('/api/biometric/register', requireAuth, (req, res) => {
  const credId = String(req.body?.credId || '').trim();
  const clientDataJSON = String(req.body?.clientDataJSON || '').trim();
  const attestationObject = String(req.body?.attestationObject || '').trim();
  const ch = bioChallenges.get(req.user.id);
  bioChallenges.delete(req.user.id);
  if (!credId || !clientDataJSON || !attestationObject) return res.status(400).json({ error: 'Missing WebAuthn attestation payload' });
  if (!ch || ch.exp < Date.now()) return res.status(400).json({ error: 'Challenge expired' });
  let canonicalCredId, pubJson, coseAlg, signCount;
  try {
    verifyWebAuthnClientData(clientDataJSON, 'webauthn.create', ch.challenge, ch.allowedOrigins);
    const { value: attObj } = decodeCborItem(Buffer.from(attestationObject, 'base64url'), 0);
    if (!(attObj instanceof Map) || !Buffer.isBuffer(attObj.get('authData'))) throw new Error('Invalid attestationObject');
    const parsed = parseWebAuthnAuthData(attObj.get('authData'), ch.rpId, true);
    const reqCredBuf = Buffer.from(credId, 'base64url');
    if (!reqCredBuf.length || reqCredBuf.length !== parsed.attestedCredId.length || !crypto.timingSafeEqual(reqCredBuf, parsed.attestedCredId)) throw new Error('Credential ID mismatch');
    canonicalCredId = parsed.attestedCredId.toString('base64url');
    const cose = coseKeyToJwk(parsed.coseMap);
    pubJson = JSON.stringify(cose.jwk); coseAlg = cose.alg; signCount = parsed.signCount;
  } catch (err) {
    logSecurityAudit(req, req.user, 'biometric_register_fail', err?.message || 'Invalid attestation');
    return res.status(400).json({ error: err?.message || 'Invalid WebAuthn attestation' });
  }
  const now = Date.now();
  const existing = db.prepare('SELECT id FROM bio_locks WHERE user_id = ? AND cred_id = ? AND rp_id = ?').get(req.user.id, canonicalCredId, ch.rpId);
  if (existing) {
    db.prepare('UPDATE bio_locks SET device = ?, public_key = ?, cose_alg = ?, sign_count = ?, last_used_at = ?, created_at = ? WHERE id = ?').run(summarizeDevice(req.headers['user-agent']), pubJson, coseAlg, signCount, now, now, existing.id);
  } else {
    const id = crypto.randomBytes(8).toString('hex');
    db.prepare('INSERT INTO bio_locks (id, user_id, cred_id, device, rp_id, public_key, cose_alg, sign_count, last_used_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, req.user.id, canonicalCredId, summarizeDevice(req.headers['user-agent']), ch.rpId, pubJson, coseAlg, signCount, now, now);
  }
  const cur = getUserPrivacy(req.user); cur.biometricLock = true;
  db.prepare('UPDATE users SET privacy_json = ? WHERE id = ?').run(JSON.stringify(cur), req.user.id);
  logSecurityAudit(req, req.user, 'biometric_register', 'Passkey enrolled (alg=' + coseAlg + ')');
  const creds = db.prepare('SELECT id, device, created_at FROM bio_locks WHERE user_id = ? AND rp_id = ? AND LENGTH(TRIM(public_key)) > 0 ORDER BY created_at DESC').all(req.user.id, ch.rpId);
  res.json({ ok: true, privacy: cur, count: creds.length, devices: creds });
});
app.post('/api/biometric/verify', requireAuth, (req, res) => {
  const credId = String(req.body?.credId || '').trim();
  const signature = String(req.body?.signature || '').trim();
  const authenticatorData = String(req.body?.authenticatorData || '').trim();
  const clientDataJSON = String(req.body?.clientDataJSON || '').trim();
  const ch = bioChallenges.get(req.user.id);
  bioChallenges.delete(req.user.id);
  if (!ch || ch.exp < Date.now() || !credId || !signature || !authenticatorData || !clientDataJSON) {
    logSecurityAudit(req, req.user, 'biometric_fail', 'Challenge or assertion payload missing');
    return res.status(401).json({ error: 'Biometric verification failed' });
  }
  const found = db.prepare('SELECT id, public_key, cose_alg, sign_count FROM bio_locks WHERE user_id = ? AND cred_id = ? AND rp_id = ? AND LENGTH(TRIM(public_key)) > 0').get(req.user.id, credId, ch.rpId);
  if (!found) {
    logSecurityAudit(req, req.user, 'biometric_fail', 'Unrecognized or legacy credential');
    return res.status(401).json({ error: 'Unrecognized biometric key' });
  }
  try {
    const clientDataBuf = verifyWebAuthnClientData(clientDataJSON, 'webauthn.get', ch.challenge, ch.allowedOrigins);
    const authDataBuf = Buffer.from(authenticatorData, 'base64url');
    const sigBuf = Buffer.from(signature, 'base64url');
    if (!sigBuf.length) throw new Error('Empty signature');
    const { signCount } = parseWebAuthnAuthData(authDataBuf, ch.rpId, false);
    const prevCount = Number(found.sign_count || 0);
    if ((prevCount > 0 || signCount > 0) && signCount <= prevCount) throw new Error('Sign counter regression');
    const clientHash = crypto.createHash('sha256').update(clientDataBuf).digest();
    const signedData = Buffer.concat([authDataBuf, clientHash]);
    const pubKey = crypto.createPublicKey({ key: JSON.parse(found.public_key), format: 'jwk' });
    const hashAlg = hashAlgForCose(Number(found.cose_alg));
    if (!crypto.verify(hashAlg, signedData, pubKey, sigBuf)) throw new Error('Signature verification failed');
    db.prepare('UPDATE bio_locks SET sign_count = ?, last_used_at = ? WHERE id = ?').run(signCount, Date.now(), found.id);
  } catch (err) {
    logSecurityAudit(req, req.user, 'biometric_fail', err?.message || 'Crypto verify failed');
    return res.status(401).json({ error: 'Biometric verification failed' });
  }
  clearUserPanicState(req.user.id);
  recentBioVerified.set(req.user.id, Date.now());
  logSecurityAudit(req, req.user, 'biometric_unlock', 'Platform passkey cryptographically verified');
  res.json({ ok: true });
});
app.post("/api/biometric/register-native", requireAuth, (req, res) => {
  try {
    const b = req.body || {};
    const nonce = String(b.nonce || "").trim();
    const pkg = String(b.packageName || "").trim();
    const certSha256 = String(b.certSha256 || "").trim().toLowerCase();
    const keyId = String(b.keyId || "").trim().slice(0, 32);
    const pubB64 = String(b.publicKeySpkiB64 || "").trim();
    const sigB64 = String(b.signatureB64 || "").trim();
    const deviceLabel = String(b.deviceLabel || "Android Device").trim().slice(0, 80);
    const ch = attestChallenges.get(nonce);
    attestChallenges.delete(nonce);
    if (!ch || ch.userId !== req.user.id || ch.expiresAt < Date.now()) {
      return res.status(400).json({ error: "Biometric challenge expired" });
    }
    if (!ALLOWED_ANDROID_PKGS.includes(pkg)) {
      return res.status(403).json({ error: "Disallowed APK package" });
    }
    const allowedRaw = getAppConfig("allowed_apk_cert_sha256", "").trim().toLowerCase();
    if (allowedRaw) {
      const allowedList = allowedRaw.split(/[ ,;]+/).filter(Boolean);
      if (allowedList.length && !allowedList.includes(certSha256)) {
        return res.status(403).json({ error: "Untrusted APK signing certificate" });
      }
    }
    const spkiDer = Buffer.from(pubB64, "base64");
    const sigBuf = Buffer.from(sigB64, "base64");
    const payload = Buffer.from(nonce + "|" + pkg + "|" + certSha256, "utf8");
    const keyObj = crypto.createPublicKey({ key: spkiDer, format: "der", type: "spki" });
    if (!crypto.verify("sha256", payload, keyObj, sigBuf)) {
      return res.status(401).json({ error: "Native biometric key signature invalid" });
    }
    const rpId = getBioRpId(req);
    const credId = "android:" + keyId;
    const label = deviceLabel + (pkg.endsWith(".full") ? " (Alira Full)" : " (Alira Lean)");
    const now = Date.now();
    const existing = db.prepare("SELECT id FROM bio_locks WHERE user_id = ? AND cred_id = ? AND rp_id = ?").get(req.user.id, credId, rpId);
    if (existing) {
      db.prepare("UPDATE bio_locks SET device = ?, public_key = ?, cose_alg = ?, last_used_at = ?, created_at = ? WHERE id = ?")
        .run(label, pubB64, -7, now, now, existing.id);
    } else {
      const id = crypto.randomBytes(8).toString("hex");
      db.prepare("INSERT INTO bio_locks (id, user_id, cred_id, device, rp_id, public_key, cose_alg, sign_count, last_used_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)")
        .run(id, req.user.id, credId, label, rpId, pubB64, -7, now, now);
    }
    const cur = getUserPrivacy(req.user); cur.biometricLock = true;
    db.prepare("UPDATE users SET privacy_json = ? WHERE id = ?").run(JSON.stringify(cur), req.user.id);
    recentBioVerified.set(req.user.id, now);
    logSecurityAudit(req, req.user, "biometric_register", "Native Android keystore biometric enrolled (" + label + ")");
    const creds = db.prepare("SELECT id, device, created_at FROM bio_locks WHERE user_id = ? AND rp_id = ? AND LENGTH(TRIM(public_key)) > 0 ORDER BY created_at DESC").all(req.user.id, rpId);
    res.json({ ok: true, privacy: cur, count: creds.length, devices: creds });
  } catch (err) {
    res.status(400).json({ error: err?.message || "Native biometric registration failed" });
  }
});

app.post("/api/biometric/verify-native", requireAuth, (req, res) => {
  try {
    const b = req.body || {};
    const nonce = String(b.nonce || "").trim();
    const pkg = String(b.packageName || "").trim();
    const certSha256 = String(b.certSha256 || "").trim().toLowerCase();
    const keyId = String(b.keyId || "").trim().slice(0, 32);
    const sigB64 = String(b.signatureB64 || "").trim();
    const ch = attestChallenges.get(nonce);
    attestChallenges.delete(nonce);
    if (!ch || ch.userId !== req.user.id || ch.expiresAt < Date.now()) {
      return res.status(401).json({ error: "Biometric verification expired" });
    }
    const rpId = getBioRpId(req);
    const credId = "android:" + keyId;
    const found = db.prepare("SELECT id, public_key FROM bio_locks WHERE user_id = ? AND cred_id = ? AND rp_id = ? AND LENGTH(TRIM(public_key)) > 0").get(req.user.id, credId, rpId);
    if (!found) return res.status(409).json({ error: "Fingerprint not linked for this app yet.", code: "BIO_KEY_NOT_ENROLLED" });
    const spkiDer = Buffer.from(found.public_key, "base64");
    const sigBuf = Buffer.from(sigB64, "base64");
    const payload = Buffer.from(nonce + "|" + pkg + "|" + certSha256, "utf8");
    const keyObj = crypto.createPublicKey({ key: spkiDer, format: "der", type: "spki" });
    if (!crypto.verify("sha256", payload, keyObj, sigBuf)) {
      return res.status(401).json({ error: "Native biometric signature invalid" });
    }
    db.prepare("UPDATE bio_locks SET last_used_at = ? WHERE id = ?").run(Date.now(), found.id);
    clearUserPanicState(req.user.id);
    recentBioVerified.set(req.user.id, Date.now());
    logSecurityAudit(req, req.user, "biometric_unlock", "Native Android biometric cryptographically verified");
    res.json({ ok: true });
  } catch (err) {
    res.status(401).json({ error: err?.message || "Native biometric verification failed" });
  }
});


app.delete('/api/biometric/device/:lockId', requireAuth, (req, res) => {
  const lockId = String(req.params.lockId || '').trim();
  const rpId = getBioRpId(req);
  db.prepare('DELETE FROM bio_locks WHERE id = ? AND user_id = ?').run(lockId, req.user.id);
  const remaining = db.prepare('SELECT id, device, created_at FROM bio_locks WHERE user_id = ? AND rp_id = ? AND LENGTH(TRIM(public_key)) > 0 ORDER BY created_at DESC').all(req.user.id, rpId);
  const cur = getUserPrivacy(req.user);
  if (remaining.length === 0) {
    cur.biometricLock = false;
    db.prepare('UPDATE users SET privacy_json = ? WHERE id = ?').run(JSON.stringify(cur), req.user.id);
  }
  res.json({ ok: true, count: remaining.length, devices: remaining, privacy: cur });
});
app.delete('/api/biometric', requireAuth, (req, res) => {
  db.prepare('DELETE FROM bio_locks WHERE user_id = ? AND rp_id = ?').run(req.user.id, getBioRpId(req));
  const cur = getUserPrivacy(req.user);
  cur.biometricLock = false;
  db.prepare('UPDATE users SET privacy_json = ? WHERE id = ?').run(JSON.stringify(cur), req.user.id);
  res.json({ ok: true, privacy: cur });
});

function handleSetDesktopKey(req, res) {
  const key = String(req.body?.key || '').trim();
  if (key.length < 6 || key.length > 128) {
    return res.status(400).json({ error: 'Desktop login key must be 6 to 128 characters.' });
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(key, salt, 64).toString('hex');
  setAppConfig(`win_key_${req.user.id}`, `${salt}:${hash}`);
  logSecurityAudit(req, req.user, 'desktop_key_set', 'Desktop fallback login key configured');
  res.json({ ok: true, windowsKeyConfigured: true, desktopKeyConfigured: true });
}

function handleClearDesktopKey(req, res) {
  setAppConfig(`win_key_${req.user.id}`, '');
  logSecurityAudit(req, req.user, 'desktop_key_cleared', 'Desktop fallback login key removed');
  res.json({ ok: true, windowsKeyConfigured: false, desktopKeyConfigured: false });
}

function handleVerifyDesktopKey(req, res) {
  if (!isDesktopUa(req)) {
    logSecurityAudit(req, req.user, 'desktop_key_denied', 'Blocked non-desktop client attempt');
    return res.status(403).json({ error: 'Desktop login key is restricted to desktop browsers.' });
  }
  const now = Date.now();
  const failState = winKeyFails.get(req.user.id) || { count: 0, until: 0 };
  if (failState.until > now) {
    const secs = Math.ceil((failState.until - now) / 1000);
    return res.status(429).json({ error: `Too many attempts. Wait ${secs}s.` });
  }
  const stored = getAppConfig(`win_key_${req.user.id}`, '').trim();
  if (!stored || !stored.includes(':')) {
    return res.status(404).json({ error: 'No Desktop login key configured.' });
  }
  const key = String(req.body?.key || '').trim();
  const [salt, expectedHex] = stored.split(':');
  const actualBuf = crypto.scryptSync(key, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    const nextCount = failState.count + 1;
    winKeyFails.set(req.user.id, {
      count: nextCount,
      until: nextCount >= 5 ? now + 60000 : 0
    });
    logSecurityAudit(req, req.user, 'desktop_key_fail', `Attempt ${nextCount}`);
    return res.status(401).json({ error: 'Invalid Desktop login key.' });
  }
  winKeyFails.delete(req.user.id);
  clearUserPanicState(req.user.id);
  recentBioVerified.set(req.user.id, now);
  logSecurityAudit(req, req.user, 'desktop_key_unlock', 'Desktop fallback key verified');
  res.json({ ok: true });
}

app.post('/api/biometric/windows-key', requireAuth, handleSetDesktopKey);
app.post('/api/biometric/desktop-key', requireAuth, handleSetDesktopKey);
app.delete('/api/biometric/windows-key', requireAuth, handleClearDesktopKey);
app.delete('/api/biometric/desktop-key', requireAuth, handleClearDesktopKey);
app.post('/api/biometric/verify-windows-key', requireAuth, handleVerifyDesktopKey);
app.post('/api/biometric/verify-desktop-key', requireAuth, handleVerifyDesktopKey);

function emitRoomPanicAlert(roomId, user, expiresAt) {
  activePanicRooms.set(roomId, {
    userId: user.id,
    triggeredByName: user.display_name,
    alertPeer: true,
    expiresAt
  });
  const sockPayload = {
    roomId,
    triggeredBy: user.id,
    triggeredByName: user.display_name,
    alertPeer: true,
    expiresAt
  };
  io.to(`room:${roomId}`).emit('room:panic:active', sockPayload);
  const members = db.prepare('SELECT user_id FROM room_members WHERE room_id = ?').all(roomId);
  for (const m of members) {
    if (m.user_id === user.id) continue;
    io.to(`user:${m.user_id}`).emit('room:panic:active', sockPayload);
  }
}

app.post('/api/security/panic', requireAuth, (req, res) => {
  const durationMs = 20 * 60 * 1000;
  const expiresAt = Date.now() + durationMs;
  activePanicUsers.set(req.user.id, expiresAt);
  const skipRoomId = String(req.body?.panicRoomId || '').trim();
  const prefs = getUserPrefs(req.user);
  const globalAlert = !!(req.body?.alertPeerGlobal || prefs.panicAlertPeer);
  const candidateRooms = db.prepare(`
    SELECT r.id, r.type, rm.alert_peer_panic
    FROM room_members rm
    JOIN rooms r ON r.id = rm.room_id
    WHERE rm.user_id = ? AND r.type != 'saved'
  `).all(req.user.id);
  let alerted = 0;
  for (const cr of candidateRooms) {
    if (skipRoomId && cr.id === skipRoomId) continue;
    if (cr.alert_peer_panic || (!skipRoomId && globalAlert && cr.type === 'dm')) {
      emitRoomPanicAlert(cr.id, req.user, expiresAt);
      alerted++;
    }
  }
  logSecurityAudit(req, req.user, 'panic_trigger', `Global panic cloak activated${alerted ? ` (${alerted} rooms alerted)` : ''}`);
  res.json({ ok: true, alerted });
});

app.delete('/api/security/panic', requireAuth, (req, res) => {
  activePanicUsers.delete(req.user.id);
  logSecurityAudit(req, req.user, 'panic_clear', 'Global panic cloak cleared');
  res.json({ ok: true });
});

function clearUserPanicState(userId) {
  activePanicUsers.delete(userId);
  for (const [rid, entry] of activePanicRooms.entries()) {
    if (entry && entry.userId === userId) {
      activePanicRooms.delete(rid);
      io.to(`room:${rid}`).emit('room:panic:cleared', { roomId: rid });
    }
  }
}

app.post('/api/rooms/:roomId/panic', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const memberRow = db.prepare('SELECT alert_peer_panic FROM room_members WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
  const prefs = getUserPrefs(req.user);
  const alertPeer = !!(req.body?.alertPeer || memberRow?.alert_peer_panic || prefs.panicAlertPeer);
  const durationMs = 20 * 60 * 1000;
  const expiresAt = Date.now() + durationMs;
  activePanicUsers.set(req.user.id, expiresAt);
  activePanicRooms.set(roomId, {
    userId: req.user.id,
    triggeredByName: req.user.display_name,
    alertPeer,
    expiresAt
  });
  logSecurityAudit(req, req.user, 'panic_trigger', `Room cover: ${roomId}${alertPeer ? ' (peer alerted)' : ''}`);

  if (alertPeer) {
    emitRoomPanicAlert(roomId, req.user, expiresAt);
  } else {
    io.to(`room:${roomId}`).emit('room:panic:active', {
      roomId,
      triggeredBy: req.user.id,
      triggeredByName: req.user.display_name,
      alertPeer: false,
      expiresAt
    });
  }

  res.json({ ok: true, active: true, alertPeer });
});

app.delete('/api/rooms/:roomId/panic', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  activePanicRooms.delete(roomId);
  activePanicUsers.delete(req.user.id);
  logSecurityAudit(req, req.user, 'panic_clear', `Room cover cleared: ${roomId}`);
  io.to(`room:${roomId}`).emit('room:panic:cleared', { roomId });
  res.json({ ok: true, active: false });
});

// ---------- Admin-Only Push Test & Security Overview ----------
app.post('/api/admin/simulate-p2p-push', requireAuth, requireDevAdmin, async (req, res) => {
  // Simulates a real incoming peer message without creating fake DB user rows
  const simulatedMsg = {
    roomId: 'dm_simulated_test',
    title: 'Test Peer',
    body: 'Peer-to-peer delivery simulation',
    isCall: false
  };
  await sendPushToUser(req.user.id, simulatedMsg);
  res.json({ ok: true, simulated: true });
});

app.post('/api/admin/test-push', requireAuth, requireDevAdmin, async (req, res) => {
  const discreet = !!(req.body && req.body.discreet);
  const subs = db.prepare('SELECT endpoint, sub_json FROM push_subscriptions WHERE user_id = ?').all(req.user.id);
  if (!subs.length) return res.json({ ok: true, sent: 0, failed: 0, subCount: 0 });
  let payload;
  if (discreet) {
    const prefs = getUserPrefs(req.user);
    const item = getNextDiscreetHeadline(req.user.id, prefs);
    payload = {
      title: item.source || 'News Brief',
      body: item.title,
      image: item.image || undefined,
      url: `/?discreet_article=${encodeURIComponent(item.url)}`,
      articleUrl: item.url,
      roomId: '',
      tag: 'news-test'
    };
  } else {
    payload = { title: 'Samvaad Push Test', body: `Verified at ${new Date().toLocaleTimeString()}`, roomId: '', tag: 'sys-test' };
  }
  const body = JSON.stringify(payload);
  let sent = 0;
  let failed = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification(JSON.parse(s.sub_json), body);
      sent++;
    } catch (err) {
      failed++;
      if (err.statusCode === 404 || err.statusCode === 410) {
        db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(s.endpoint);
      }
    }
  }
  res.json({ ok: true, sent, failed, subCount: subs.length });
});

app.get('/api/admin/dev-status', requireAuth, (req, res) => {
  if (!req.user.is_admin) return res.status(403).json({ error: 'Forbidden' });
  const envKey = String(process.env.ADMIN_DEV_KEY || '').trim();
  const dbHash = getAppConfig('admin_dev_key_hash', '').trim();
  const bioCount = db.prepare('SELECT COUNT(*) as c FROM bio_locks WHERE user_id = ? AND rp_id = ? AND LENGTH(TRIM(public_key)) > 0').get(req.user.id, getBioRpId(req)).c;
  res.json({ keyConfigured: !!(envKey || dbHash), biometricRegistered: bioCount > 0 });
});

app.post('/api/admin/dev-unlock', requireAuth, (req, res) => {
  if (!req.user.is_admin) return res.status(403).json({ error: 'Forbidden' });
  const rawKey = String(req.body?.key || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(rawKey) || !/[a-zA-Z]/.test(rawKey) || !/[0-9]/.test(rawKey)) {
    return res.status(400).json({ error: 'AlphaNumeric key required (6+ chars, letters + numbers).' });
  }
  const bioCount = db.prepare('SELECT COUNT(*) as c FROM bio_locks WHERE user_id = ? AND rp_id = ? AND LENGTH(TRIM(public_key)) > 0').get(req.user.id, getBioRpId(req)).c;
  if (bioCount === 0) {
    return res.status(403).json({ error: 'Register Hardware Fingerprint / Passkey in OpSec first.' });
  }
  const bioTs = recentBioVerified.get(req.user.id) || 0;
  if (Date.now() - bioTs > 120000) {
    return res.status(401).json({ error: 'Hardware fingerprint verification expired or missing.' });
  }

  const envKey = String(process.env.ADMIN_DEV_KEY || '').trim();
  const dbHash = getAppConfig('admin_dev_key_hash', '').trim();
  if (!envKey && !dbHash) {
    setAppConfig('admin_dev_key_hash', hashDevKey(rawKey));
    logSecurityAudit(req, req.user, 'admin_dev_setup', 'Initial AlphaNumeric Dev Key configured');
  } else {
    const expectedHash = dbHash || hashDevKey(envKey);
    const providedHash = hashDevKey(rawKey);
    const a = Buffer.from(expectedHash, 'hex');
    const b = Buffer.from(providedHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      logSecurityAudit(req, req.user, 'admin_dev_fail', 'Invalid AlphaNumeric Dev Key');
      return res.status(401).json({ error: 'Invalid AlphaNumeric Dev Key.' });
    }
  }

  const devToken = crypto.randomBytes(24).toString('hex');
  const expiresAt = Date.now() + 2 * 60 * 60 * 1000;
  devAdminTokens.set(devToken, { userId: req.user.id, exp: expiresAt });
  recentBioVerified.delete(req.user.id);
  logSecurityAudit(req, req.user, 'admin_dev_unlock', 'Developer & System Vault unlocked');
  res.json({ ok: true, devToken, expiresAt });
});

app.post('/api/admin/dev-lock', requireAuth, (req, res) => {
  const tok = String(req.headers['x-dev-token'] || req.body?.devToken || '').trim();
  if (tok) devAdminTokens.delete(tok);
  res.json({ ok: true });
});

app.get('/api/admin/vault-overview', requireAuth, requireDevAdmin, (req, res) => {
  const totalMsgs = db.prepare('SELECT COUNT(*) as c FROM messages WHERE deleted_at IS NULL').get().c;
  const media = dirStats(MEDIA_DIR);
  const viewOnce = dirStats(VIEW_ONCE_DIR);
  const themes = dirStats(THEMES_DIR);
  let dbBytes = 0;
  try { dbBytes += fs.statSync(path.join(DATA_DIR, 'samvaad.db')).size; } catch {}
  try { dbBytes += fs.statSync(path.join(DATA_DIR, 'samvaad.db-wal')).size; } catch {}

  const nowMs = Date.now();
  const usersRaw = db.prepare('SELECT id, username, display_name, is_admin, signup_via_invite, last_seen FROM users ORDER BY display_name ASC').all();
  const userStats = usersRaw.map((u) => {
    const sentMsgs = db.prepare('SELECT COUNT(*) as c FROM messages WHERE sender_id = ? AND deleted_at IS NULL').get(u.id).c;
    const receivedMsgs = db.prepare(`
      SELECT COUNT(*) as c FROM messages m
      JOIN room_members rm ON rm.room_id = m.room_id AND rm.user_id = ?
      WHERE m.sender_id != ? AND m.deleted_at IS NULL
    `).get(u.id, u.id).c;
    const mediaRow = db.prepare(`
      SELECT COUNT(*) as c, COALESCE(SUM(file_size), 0) as b
      FROM messages WHERE sender_id = ? AND deleted_at IS NULL AND file_path IS NOT NULL AND view_once = 0
    `).get(u.id);
    const voCount = db.prepare(`
      SELECT COUNT(*) as c FROM messages
      WHERE sender_id = ? AND deleted_at IS NULL AND view_once = 1
    `).get(u.id).c;
    const pushDevices = db.prepare('SELECT COUNT(*) as c FROM push_subscriptions WHERE user_id = ?').get(u.id).c;

    // Deduplicate active & linked clients across live sockets, sessions and attested clients
    const clientSet = new Set();
    const attestedRows = db.prepare('SELECT package_name, device_label FROM device_attestations WHERE user_id = ?').all(u.id);
    for (const ad of attestedRows) {
      const flavor = ad.package_name === ANDROID_APP_ID_FULL ? 'Alira Full' : 'Alira Lean';
      clientSet.add(ad.device_label ? `${flavor} (${ad.device_label})` : flavor);
    }
    const activeSessRows = db.prepare(
      'SELECT user_agent FROM sessions WHERE user_id = ? AND expires_at > ? AND COALESCE(is_duress, 0) = 0'
    ).all(u.id, nowMs);
    for (const sr of activeSessRows) {
      const ua = String(sr.user_agent || '');
      if (/; wv\)|Alira/i.test(ua)) {
        if (!Array.from(clientSet).some((lbl) => lbl.startsWith('Alira'))) clientSet.add('Android App');
      } else {
        clientSet.add(summarizeDevice(ua));
      }
    }
    const sockSet = onlineUsers.get(u.id);
    const onlineSockets = sockSet ? sockSet.size : 0;
    const isOnline = onlineSockets > 0;
    const clientLabels = Array.from(clientSet);
    const activeClientCount = Math.max(isOnline ? 1 : 0, clientLabels.length);

    return {
      id: u.id,
      username: u.username,
      display_name: u.display_name,
      is_admin: !!u.is_admin,
      signup_via_invite: !!u.signup_via_invite,
      last_seen: u.last_seen || 0,
      sentMsgs,
      receivedMsgs,
      mediaCount: mediaRow.c || 0,
      mediaBytes: mediaRow.b || 0,
      viewOnceCount: voCount || 0,
      pushDevices,
      isOnline,
      onlineSockets,
      activeClientCount,
      clientLabels
    };
  });

  const mediaRows = db.prepare(`
    SELECT m.id, m.room_id, r.name as room_name, r.type as room_type,
           m.sender_id, u.display_name as sender_name, u.username as sender_username,
           m.type, m.file_name, m.file_mime, m.file_size, m.file_path, m.view_once, m.viewed, m.created_at
    FROM messages m
    LEFT JOIN users u ON u.id = m.sender_id
    LEFT JOIN rooms r ON r.id = m.room_id
    WHERE m.deleted_at IS NULL AND m.file_path IS NOT NULL
    ORDER BY m.id DESC LIMIT 250
  `).all();

  const mediaItems = mediaRows.map((m) => {
    const base = path.basename(m.file_path);
    const dir = m.view_once ? VIEW_ONCE_DIR : MEDIA_DIR;
    let p = path.join(dir, base);
    if (!fs.existsSync(p) && m.type === 'sticker') p = path.join(STICKERS_DIR, base);
    const exists = fs.existsSync(p);
    let size = Number(m.file_size || 0);
    if (exists && !size) { try { size = fs.statSync(p).size; } catch {} }
    return {
      id: m.id,
      room_id: m.room_id,
      room_name: m.room_name || m.room_id,
      room_type: m.room_type,
      sender_id: m.sender_id,
      sender_name: m.sender_name || m.sender_username || 'User',
      type: m.type,
      file_name: m.file_name || base,
      file_mime: m.file_mime || 'application/octet-stream',
      file_size: size,
      view_once: !!m.view_once,
      viewed: !!m.viewed,
      created_at: m.created_at,
      exists
    };
  }).filter((m) => m.exists);

  // Include room & user wallpapers stored in THEMES_DIR
  const wpOwnerMap = new Map();
  try {
    for (const r of db.prepare("SELECT id, name, type, wallpaper_path FROM rooms WHERE wallpaper_path IS NOT NULL AND wallpaper_path != ''").all()) {
      const wp = String(r.wallpaper_path || '');
      if (wp && !wp.startsWith('live:')) {
        const base = path.basename(wp);
        wpOwnerMap.set(base, { roomName: r.type === 'dm' ? `DM (${r.id.slice(0, 10)})` : (r.name || r.id), senderName: 'Shared Chat Wallpaper' });
      }
    }
    for (const u of db.prepare("SELECT id, username, display_name, theme_json FROM users WHERE theme_json LIKE '%wallpaper%'").all()) {
      const t = parseJsonSafe(u.theme_json, {});
      if (t.wallpaper && !String(t.wallpaper).startsWith('live:')) {
        const base = path.basename(String(t.wallpaper).split('?')[0]);
        if (!wpOwnerMap.has(base)) {
          wpOwnerMap.set(base, { roomName: 'Personal Theme', senderName: u.display_name || u.username || 'User' });
        }
      }
    }
  } catch {}

  const wallpaperItems = [];
  try {
    for (const f of fs.readdirSync(THEMES_DIR)) {
      const fp = path.join(THEMES_DIR, f);
      const st = fs.statSync(fp);
      if (!st.isFile()) continue;
      const meta = wpOwnerMap.get(f) || { roomName: 'Themes Vault', senderName: 'Wallpaper' };
      wallpaperItems.push({
        id: `wp_${f}`,
        isWallpaper: true,
        filename: f,
        room_id: 'themes',
        room_name: meta.roomName,
        room_type: 'wallpaper',
        sender_id: 'wallpaper',
        sender_name: meta.senderName,
        type: 'wallpaper',
        file_name: f,
        file_mime: mimeFromExt(f),
        file_size: st.size,
        view_once: false,
        viewed: false,
        created_at: Math.round(st.mtimeMs),
        exists: true
      });
    }
    wallpaperItems.sort((a, b) => b.created_at - a.created_at);
  } catch {}

  res.json({
    storage: { totalMsgs, media, viewOnce, themes, dbBytes },
    users: userStats,
    mediaItems: [...mediaItems, ...wallpaperItems]
  });
});

app.get('/api/admin/wallpaper/:filename', requireAuth, requireDevAdmin, (req, res) => {
  const base = path.basename(req.params.filename || '');
  const safePath = path.join(THEMES_DIR, base);
  if (!base || !fs.existsSync(safePath)) return res.status(404).end();
  const safeName = sanitizeFilename(base);
  const disp = req.query.download === '1' ? `attachment; filename="${safeName}"` : `inline; filename="${safeName}"`;
  const ext = path.extname(safePath).toLowerCase();
  if (['.mp4', '.m4v', '.mov', '.webm'].includes(ext)) {
    const vMime = ext === '.webm' ? 'video/webm' : mimeFromExt(safePath);
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Content-Type', vMime);
    res.setHeader('Content-Disposition', disp);
    return res.sendFile(safePath);
  }
  sendFileRamCached(res, safePath, mimeFromExt(safePath), disp);
});

app.get('/api/admin/media/:msgId', requireAuth, requireDevAdmin, (req, res) => {
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(req.params.msgId));
  if (!row || !row.file_path) return res.status(404).end();
  const base = path.basename(row.file_path);
  let safePath = path.join(row.view_once ? VIEW_ONCE_DIR : MEDIA_DIR, base);
  if (!fs.existsSync(safePath) && row.type === 'sticker') safePath = path.join(STICKERS_DIR, base);
  if (!fs.existsSync(safePath)) return res.status(404).end();
  const safeName = sanitizeFilename(row.file_name || base);
  const disp = req.query.download === '1' ? `attachment; filename="${safeName}"` : `inline; filename="${safeName}"`;
  sendFileRamCached(res, safePath, row.file_mime || 'application/octet-stream', disp);
});

app.get('/api/admin/dev-config', requireAuth, requireDevAdmin, (req, res) => {
  const eng = getAppConfig('chalchitra_engine', 'jellyfin').toLowerCase();
  res.json({
    chalchitraEngine: ['jellyfin', 'emby', 'plex'].includes(eng) ? eng : 'jellyfin',
    chalchitraUrl: getAppConfig('chalchitra_url', process.env.JELLYFIN_URL || ''),
    hasChalchitraKey: !!(getAppConfig('chalchitra_key', process.env.JELLYFIN_API_KEY || '')),
    hasTenorKey: !!(getAppConfig('tenor_api_key', TENOR_API_KEY)),
    hasGiphyKey: !!(getAppConfig('giphy_api_key', GIPHY_API_KEY)),
    allowedApkCertSha256: getAppConfig("allowed_apk_cert_sha256", "")
  });
});

app.post('/api/admin/dev-config', requireAuth, requireDevAdmin, (req, res) => {
  const b = req.body || {};
  if (b.chalchitraEngine !== undefined && ['jellyfin', 'emby', 'plex'].includes(String(b.chalchitraEngine).toLowerCase())) {
    setAppConfig('chalchitra_engine', String(b.chalchitraEngine).toLowerCase());
    __chalUserIdCache = '';
  }
  if (b.chalchitraUrl !== undefined) setAppConfig('chalchitra_url', String(b.chalchitraUrl).trim().replace(/\/$/, ''));
  if (b.chalchitraKey !== undefined && String(b.chalchitraKey).trim()) setAppConfig('chalchitra_key', String(b.chalchitraKey).trim());
  if (b.tenorApiKey !== undefined) setAppConfig('tenor_api_key', String(b.tenorApiKey).trim());
  if (b.giphyApiKey !== undefined) setAppConfig('giphy_api_key', String(b.giphyApiKey).trim());
  if (b.allowedApkCertSha256 !== undefined) setAppConfig("allowed_apk_cert_sha256", String(b.allowedApkCertSha256).trim().toLowerCase());
  if (b.newDevKey) {
    const nk = String(b.newDevKey).trim();
    if (!/^[a-zA-Z0-9_-]{6,64}$/.test(nk) || !/[a-zA-Z]/.test(nk) || !/[0-9]/.test(nk)) {
      return res.status(400).json({ error: 'New Dev Key must be 6+ chars with letters & numbers.' });
    }
    setAppConfig('admin_dev_key_hash', hashDevKey(nk));
    logSecurityAudit(req, req.user, 'admin_dev_key_rotate', 'AlphaNumeric Dev Key rotated');
  }
  res.json({ ok: true });
});

app.get('/api/admin/security-overview', requireAuth, requireDevAdmin, (req, res) => {
  const logs = db.prepare('SELECT id, user_id, username, event_type, detail, ip, user_agent, created_at FROM security_audit_logs ORDER BY id DESC LIMIT 40').all();
  const pushSubs = db.prepare(`
    SELECT u.id as user_id, u.username, u.display_name, COUNT(ps.endpoint) as sub_count
    FROM users u LEFT JOIN push_subscriptions ps ON ps.user_id = u.id
    GROUP BY u.id ORDER BY u.display_name ASC
  `).all();
  res.json({
    logs,
    pushSubs,
    panicCloakCount: activePanicUsers.size,
    allowedApkCertSha256: getAppConfig("allowed_apk_cert_sha256", ""),
    attestedDevices: db.prepare("SELECT d.id, d.user_id, u.username, u.display_name, d.package_name, d.version_name, d.cert_sha256, d.key_id, d.device_label, d.last_verified_at FROM device_attestations d LEFT JOIN users u ON u.id = d.user_id ORDER BY d.last_verified_at DESC LIMIT 40").all(),
    nonAdminParity: [
      { feature: 'Settings -> Admin Tab', adminOnly: true },
      { feature: 'Test Push & Audit Logs', adminOnly: true },
      { feature: 'Test Mic & Cam (AV Self-Test)', adminOnly: true },
      { feature: 'Arcade AI Pool Config', adminOnly: true },
      { feature: 'Vault Media Bytes & Beta/Safety Admin Controls', adminOnly: true },
      { feature: 'Profile, Alt Avatars, Theme, Notifications, OpSec, Sessions', adminOnly: false }
    ]
  });
});

// === [MODULE: STAGE N-1D ROUTES] ===
app.get('/api/n1d/rooms/:roomId/bucket', requireAuth, (req, res) => {
  if (!isRoomMember(req.params.roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const items = db.prepare('SELECT * FROM n1d_bucket_list WHERE room_id = ? ORDER BY done ASC, id DESC').all(req.params.roomId);
  res.json({ items: items.map((x) => ({ ...x, done: !!x.done })) });
});
app.post('/api/n1d/rooms/:roomId/bucket', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const item = String((req.body && req.body.item) || '').trim().slice(0, 140);
  if (!item) return res.status(400).json({ error: 'Item required' });
  db.prepare('INSERT INTO n1d_bucket_list (room_id, item, done, added_by, created_at) VALUES (?, ?, 0, ?, ?)').run(roomId, item, req.user.display_name, Date.now());
  io.to(`room:${roomId}`).emit('n1d:bucket:refresh', { roomId });
  res.json({ ok: true });
});
app.post('/api/n1d/rooms/:roomId/bucket/:id/toggle', requireAuth, (req, res) => {
  const { roomId, id } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const r = db.prepare('SELECT done FROM n1d_bucket_list WHERE id = ? AND room_id = ?').get(Number(id), roomId);
  if (r) db.prepare('UPDATE n1d_bucket_list SET done = ? WHERE id = ?').run(r.done ? 0 : 1, Number(id));
  io.to(`room:${roomId}`).emit('n1d:bucket:refresh', { roomId });
  res.json({ ok: true });
});
app.delete('/api/n1d/rooms/:roomId/bucket/:id', requireAuth, (req, res) => {
  if (!isRoomMember(req.params.roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  db.prepare('DELETE FROM n1d_bucket_list WHERE id = ? AND room_id = ?').run(Number(req.params.id), req.params.roomId);
  io.to(`room:${req.params.roomId}`).emit('n1d:bucket:refresh', { roomId: req.params.roomId });
  res.json({ ok: true });
});

app.get('/api/n1d/sticker-sounds', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT sticker_key, sound_file FROM n1d_sticker_sounds').all();
  const sounds = {};
  for (const r of rows) sounds[r.sticker_key] = `/api/n1d/sticker-sound/${encodeURIComponent(r.sound_file)}`;
  res.json({ sounds });
});
app.post('/api/n1d/sticker-sound', requireAuth, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No audio uploaded' });
  const key = String((req.body && req.body.stickerKey) || '').trim().slice(0, 120);
  if (!key) { fs.unlink(req.file.path, () => {}); return res.status(400).json({ error: 'Missing stickerKey' }); }
  const destName = path.basename(req.file.path);
  const destPath = path.join(STICKER_SOUNDS_DIR, destName);
  try { fs.renameSync(req.file.path, destPath); } catch { fs.copyFileSync(req.file.path, destPath); fs.unlink(req.file.path, () => {}); }
  db.prepare('INSERT OR REPLACE INTO n1d_sticker_sounds (sticker_key, sound_file, uploaded_by, created_at) VALUES (?, ?, ?, ?)').run(key, destName, req.user.id, Date.now());
  for (const s of io.sockets.sockets.values()) if (!s.isDuress) s.emit('n1d:sticker-sounds:refresh');
  res.json({ ok: true, url: `/api/n1d/sticker-sound/${encodeURIComponent(destName)}` });
});
app.get('/api/n1d/sticker-sound/:filename', requireAuth, (req, res) => {
  const p = path.join(STICKER_SOUNDS_DIR, path.basename(req.params.filename));
  if (!fs.existsSync(p)) return res.status(404).end();
  sendFileRamCached(res, p, mimeFromExt(p));
});

app.post('/api/n1d/wish/:msgId/redeem', requireAuth, (req, res) => {
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(req.params.msgId));
  if (!row || !isRoomMember(row.room_id, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  db.prepare('UPDATE messages SET wish_redeemed = 1 WHERE id = ?').run(row.id);
  const fm = formatMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(row.id));
  io.to(`room:${row.room_id}`).emit('message:updated', fm);
  res.json({ ok: true });
});

const __n1dTodDecks = {
  romantic: [
    'Truth: What tiny gesture from me makes your heart skip a beat every single time?',
    'Truth: What is your favorite memory of us alone together that you still replay in your head?',
    'Dare: Send a 5-second voice note describing what you love most about me right now.',
    'Truth: When did you first realize you had fallen hard for me?',
    'Dare: Plan our next surprise late-night date in 1 sentence right now.',
    'Truth: Which photo of us together is your absolute favorite and why?',
    'Dare: Type a sweet compliment you have been holding back all week.',
    'Truth: What is one place in the world you want to wake up next to me in?',
    'Dare: Send a heart-melting nickname for me that you have never used before.',
    'Truth: What song immediately reminds you of me the moment it plays?'
  ],
  flirty: [
    'Truth: What outfit of mine drives you completely crazy every time I wear it?',
    'Dare: Send a teasing 1x View-Once selfie right now with your boldest look.',
    'Truth: What is the very first thing you want to do the moment we are alone next?',
    'Dare: Whisper something teasing in a 4-second voice note right now.',
    'Truth: Where is the most daring place you have ever thought about kissing me?',
    'Dare: Describe your ideal slow-burn evening with me using only 5 words.',
    'Truth: Which part of my body or smile catches your eye first every time?',
    'Dare: Send a Decoder-Ring Cipher message containing a bold compliment only I can decode.',
    'Truth: What is something flirty you wanted to say earlier today but held back?',
    'Dare: Rate our chemistry out of 10 and explain the hottest moment we have shared.'
  ],
  afterdark: [
    'After Dark Truth: What is a romantic or sensual fantasy with me you have never confessed out loud?',
    'After Dark Dare: Describe in detail how you want our next private night together to start.',
    'After Dark Truth: What is your biggest turn-on when we are close together?',
    'After Dark Dare: Issue a bold private wish you want me to fulfill the very next time we meet.',
    'After Dark Truth: Slow & sensual or spontaneous & intense — which mood are you craving tonight?',
    'After Dark Dare: Send a 1x View-Once secret text confessing what is on your mind right now.',
    'After Dark Truth: What is the boldest thing you wish I would whisper in your ear?',
    'After Dark Dare: Tell me one surprise you want to try together on our next getaway.',
    'After Dark Truth: Lights dim, music playing — set the exact scene for our ideal midnight together.',
    'After Dark Dare: Confess the last time you had a wild daydream about me in the middle of the day.'
  ]
};
const __n1dCouplesTrivia = [
  { q: 'Couples Chemistry: Which kind of surprise date wins every single time?', opts: ['Midnight long drive & chai', 'Candlelight rooftop dinner', 'Spontaneous weekend getaway', 'Cozy movie night in'], ans: 0, cat: '❤️ Couples & Chemistry' },
  { q: 'Romance Check: What is the most underrated romantic gesture?', opts: ['Forehead kiss out of nowhere', 'Remembering tiny details', 'Unexpected late-night voice note', 'Holding hands in public'], ans: 1, cat: '❤️ Couples & Chemistry' },
  { q: 'After Dark Mood: What instantly sets the best romantic vibe?', opts: ['Dim warm lighting & lo-fi', 'Rain outside & cozy blanket', 'Slow dancing with no music', 'Long eye contact & teasing'], ans: 0, cat: '❤️ Couples & Chemistry' },
  { q: 'Partner Instinct: What makes a secret message feel the most thrilling?', opts: ['A 1x View-Once surprise', 'A whispered voice note', 'A bold midnight confession', 'A coded cipher message'], ans: 2, cat: '❤️ Couples & Chemistry' },
  { q: 'Love Language Duel: Which hits harder after a long busy day?', opts: ['A tight 30-second hug', 'Hearing "I miss you" unexpectedly', 'A surprise favorite snack', 'Uninterrupted pillow talk'], ans: 3, cat: '❤️ Couples & Chemistry' },
  { q: 'Dream Escape: Pick the ultimate couples hideaway!', opts: ['Misty hill-station cabin', 'Private beach villa at sunset', 'Starlit desert glamping', 'Penthouse city night view'], ans: 1, cat: '❤️ Couples & Chemistry' },
  { q: 'Bold Bet: What is the best Golden Wish Ticket reward?', opts: ['Full-body shoulder massage', 'No-excuses midnight ice cream run', 'Winner picks everything on next date', 'A handwritten love letter'], ans: 2, cat: '❤️ Couples & Chemistry' }
];
const __n1dTriviaBank = __n1dCouplesTrivia;
const __n1dTodState = new Map();
const __n1dTriviaState = new Map();

// ---------- ChalChitra (Jellyfin / Emby / Plex) Authenticated Server Proxy ----------
function getChalchitraCfg() {
  try {
    const rows = db.prepare("SELECT key, value FROM app_config WHERE key IN ('chalchitra_engine', 'chalchitra_url', 'chalchitra_key')").all();
    const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const eng = String(m.chalchitra_engine || 'jellyfin').toLowerCase();
    return {
      engine: ['jellyfin', 'emby', 'plex'].includes(eng) ? eng : 'jellyfin',
      url: String(m.chalchitra_url || process.env.JELLYFIN_URL || '').replace(/\/$/, ''),
      apiKey: String(m.chalchitra_key || process.env.JELLYFIN_API_KEY || '').trim()
    };
  } catch { return { engine: 'jellyfin', url: '', apiKey: '' }; }
}

app.get('/api/n1d/chalchitra/config', requireAuth, (req, res) => {
  const c = getChalchitraCfg();
  res.json({ configured: !!(c.url && c.apiKey), engine: c.engine, isAdmin: !!req.user.is_admin });
});

let __chalUserIdCache = '';
function chalHeaders(apiKey, extra = {}, engine = 'jellyfin') {
  if (engine === 'plex') {
    return Object.assign({
      'X-Plex-Token': apiKey,
      'Accept': 'application/json',
      'X-Plex-Product': 'Samvaad',
      'X-Plex-Client-Identifier': 'samvaad-nas'
    }, extra);
  }
  return Object.assign({
    'Authorization': `MediaBrowser Client="Samvaad", Device="Server", DeviceId="samvaad-nas", Version="3.0", Token="${apiKey}"`,
    'X-Emby-Token': apiKey
  }, extra);
}

// CORS-Free Multi-Frame YouTube Scene Proxy for Progress-Synced Ambilight
app.get('/api/n1d/watch/yt-thumb/:videoId', requireAuth, async (req, res) => {
  const vid = String(req.params.videoId || '').trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(vid)) return res.status(400).end();
  const rawFrame = String(req.query.frame || 'hqdefault').replace(/[^a-zA-Z0-9]/g, '');
  const frame = ['hqdefault', 'mqdefault', '1', '2', '3'].includes(rawFrame) ? rawFrame : 'hqdefault';
  const cacheKey = `yt:${vid}:${frame}`;
  const cached = chalPosterCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.setHeader('Content-Type', cached.mime);
    res.setHeader('Cache-Control', 'private, max-age=1800');
    return res.end(cached.buf);
  }
  const candidates = frame === 'hqdefault' ? ['hqdefault.jpg', 'mqdefault.jpg'] : [`${frame}.jpg`, 'hqdefault.jpg'];
  for (const q of candidates) {
    try {
      const up = await fetch(`https://i.ytimg.com/vi/${vid}/${q}`, { signal: AbortSignal.timeout(5000) });
      if (!up.ok) continue;
      const mime = up.headers.get('content-type') || 'image/jpeg';
      const buf = Buffer.from(await up.arrayBuffer());
      while (chalPosterBytes + buf.length > CHAL_POSTER_CACHE_MAX && chalPosterCache.size > 0) {
        const oldK = chalPosterCache.keys().next().value;
        chalPosterBytes -= chalPosterCache.get(oldK).buf.length;
        chalPosterCache.delete(oldK);
      }
      chalPosterCache.set(cacheKey, { buf, mime, etag: `"yt-${vid}-${frame}"`, expiresAt: Date.now() + 30 * 60 * 1000 });
      chalPosterBytes += buf.length;
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'private, max-age=1800');
      return res.end(buf);
    } catch {}
  }
  res.status(404).end();
});

function findDirectMp4Source(item) {
  const list = Array.isArray(item?.MediaSources) ? item.MediaSources : [];
  for (const ms of list) {
    if (!/\b(mp4|m4v|mov|webm)\b/i.test(String(ms.Container || ''))) continue;
    const streams = Array.isArray(ms.MediaStreams) ? ms.MediaStreams : [];
    const vid = streams.find((s) => s.Type === 'Video');
    const aud = streams.find((s) => s.Type === 'Audio');
    const vOk = vid && /^h264$/i.test(String(vid.Codec || '')) && (!vid.Width || vid.Width <= 1920);
    const aOk = !aud || /^(aac|mp3|opus)$/i.test(String(aud.Codec || ''));
    if (vOk && aOk && ms.Id) return ms.Id;
  }
  return '';
}

function findBestDirectSource(item) {
  const preferred = findDirectMp4Source(item);
  if (preferred) return preferred;
  const list = Array.isArray(item?.MediaSources) ? item.MediaSources : [];
  if (list.length && list[0]?.Id) return list[0].Id;
  return item?.Id ? String(item.Id) : '';
}

async function resolveChalUserId(url, apiKey) {
  if (__chalUserIdCache) return __chalUserIdCache;
  try {
    const r = await fetch(`${url}/Users`, { headers: chalHeaders(apiKey), signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      const users = await r.json();
      if (Array.isArray(users) && users.length && users[0].Id) {
        __chalUserIdCache = users[0].Id;
        return __chalUserIdCache;
      }
    }
  } catch {}
  return '';
}

app.post('/api/n1d/chalchitra/progress', requireAuth, (req, res) => {
  const roomId = String((req.body && req.body.roomId) || '');
  const itemId = String((req.body && req.body.itemId) || '');
  const posSec = Math.max(0, Math.floor(Number((req.body && req.body.posSec) || 0)));
  if (!roomId || !itemId || !isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  db.prepare('INSERT OR REPLACE INTO chalchitra_progress (room_id, item_id, pos_sec, updated_at) VALUES (?, ?, ?, ?)').run(roomId, itemId, posSec, Date.now());
  res.json({ ok: true });
});

app.get('/api/n1d/chalchitra/search', requireAuth, async (req, res) => {
  const c = getChalchitraCfg();
  if (!c.url || !c.apiKey) return res.json({ configured: false, engine: c.engine, items: [] });
  const q = String(req.query.q || '').trim().slice(0, 80);
  const kind = req.query.kind === 'shows' ? 'shows' : 'movies';
  const roomId = String(req.query.roomId || '');
  const progMap = new Map(roomId ? db.prepare('SELECT item_id, pos_sec FROM chalchitra_progress WHERE room_id = ?').all(roomId).map((p) => [p.item_id, p.pos_sec]) : []);

  try {
    if (c.engine === 'plex') {
      const secRes = await fetch(`${c.url}/library/sections`, { headers: chalHeaders(c.apiKey, {}, 'plex'), signal: AbortSignal.timeout(7000) });
      if (!secRes.ok) return res.json({ configured: true, engine: 'plex', items: [], error: `Plex HTTP ${secRes.status}` });
      const secData = await secRes.json();
      const targetType = kind === 'shows' ? 'show' : 'movie';
      const dirs = (secData?.MediaContainer?.Directory || []).filter((d) => d.type === targetType);
      const collected = [];
      for (const dir of dirs.slice(0, 4)) {
        const ep = q
          ? `${c.url}/library/sections/${encodeURIComponent(dir.key)}/search?type=${kind === 'shows' ? 2 : 1}&query=${encodeURIComponent(q)}`
          : `${c.url}/library/sections/${encodeURIComponent(dir.key)}/all?X-Plex-Container-Start=0&X-Plex-Container-Size=30`;
        const r = await fetch(ep, { headers: chalHeaders(c.apiKey, {}, 'plex'), signal: AbortSignal.timeout(7000) });
        if (r.ok) {
          const jd = await r.json();
          collected.push(...(jd?.MediaContainer?.Metadata || []));
        }
      }
      const items = collected.slice(0, 36).map((it) => {
        const rk = String(it.ratingKey);
        const eid = encodeURIComponent(rk);
        const isPlayable = it.type !== 'show';
        return {
          id: rk,
          name: it.title,
          year: it.year || '',
          isSeries: it.type === 'show',
          directPlay: isPlayable,
          durationSec: it.duration ? Math.round(it.duration / 1000) : 0,
          resumeSec: progMap.get(rk) || 0,
          poster: `/api/n1d/chalchitra/img/${eid}`,
          streamUrl: `/api/n1d/chalchitra/stream/${eid}`,
          hlsUrl: isPlayable ? `/api/n1d/chalchitra/hls/${eid}/main.m3u8` : ''
        };
      });
      return res.json({ configured: true, engine: 'plex', items });
    }

    const uid = await resolveChalUserId(c.url, c.apiKey);
    const qs = new URLSearchParams({
      Recursive: 'true',
      IncludeItemTypes: kind === 'shows' ? 'Series' : 'Movie,Video',
      IsMissing: 'false',
      IsVirtualUnaired: 'false',
      Limit: '30',
      SortBy: q ? 'SortName' : 'DateCreated',
      SortOrder: q ? 'Ascending' : 'Descending',
      Fields: 'ProductionYear,RunTimeTicks,MediaSources'
    });
    if (q) qs.set('SearchTerm', q);
    const endpoint = uid ? `${c.url}/Users/${encodeURIComponent(uid)}/Items?${qs.toString()}` : `${c.url}/Items?${qs.toString()}`;
    const r = await fetch(endpoint, { headers: chalHeaders(c.apiKey, {}, c.engine), signal: AbortSignal.timeout(8000) });
    if (!r.ok) return res.json({ configured: true, engine: c.engine, items: [], error: `ChalChitra HTTP ${r.status}` });
    const d = await r.json();
    const items = (d.Items || []).map((it) => {
      const directId = findBestDirectSource(it);
      const eid = encodeURIComponent(it.Id);
      return {
        id: it.Id,
        name: it.Name,
        year: it.ProductionYear || '',
        isSeries: it.Type === 'Series',
        directPlay: !!directId,
        durationSec: it.RunTimeTicks ? Math.round(it.RunTimeTicks / 10000000) : 0,
        resumeSec: progMap.get(it.Id) || 0,
        poster: `/api/n1d/chalchitra/img/${eid}`,
        streamUrl: directId ? `/api/n1d/chalchitra/stream/${eid}?directId=${encodeURIComponent(directId)}` : `/api/n1d/chalchitra/stream/${eid}`,
        hlsUrl: `/api/n1d/chalchitra/hls/${eid}/main.m3u8`
      };
    });
    res.json({ configured: true, engine: c.engine, items });
  } catch (e) {
    res.json({ configured: true, engine: c.engine, items: [], error: 'Could not reach ChalChitra: ' + (e && e.message ? e.message : 'network error') });
  }
});

app.get('/api/n1d/chalchitra/episodes/:seriesId', requireAuth, async (req, res) => {
  const c = getChalchitraCfg();
  if (!c.url || !c.apiKey) return res.json({ items: [] });
  const roomId = String(req.query.roomId || '');
  const progMap = new Map(roomId ? db.prepare('SELECT item_id, pos_sec FROM chalchitra_progress WHERE room_id = ?').all(roomId).map((p) => [p.item_id, p.pos_sec]) : []);
  try {
    if (c.engine === 'plex') {
      const sr = await fetch(`${c.url}/library/metadata/${encodeURIComponent(req.params.seriesId)}/allLeaves`, {
        headers: chalHeaders(c.apiKey, {}, 'plex'), signal: AbortSignal.timeout(8000)
      });
      if (!sr.ok) return res.json({ items: [] });
      const sd = await sr.json();
      const items = (sd?.MediaContainer?.Metadata || []).map((ep) => {
        const rk = String(ep.ratingKey);
        const eid = encodeURIComponent(rk);
        return {
          id: rk,
          name: `S${ep.parentIndex || 1}E${ep.index || 1} • ${ep.title}`,
          directPlay: true,
          durationSec: ep.duration ? Math.round(ep.duration / 1000) : 0,
          resumeSec: progMap.get(rk) || 0,
          streamUrl: `/api/n1d/chalchitra/stream/${eid}`,
          hlsUrl: `/api/n1d/chalchitra/hls/${eid}/main.m3u8`
        };
      });
      return res.json({ items });
    }

    const uid = await resolveChalUserId(c.url, c.apiKey);
    const qs = new URLSearchParams({
      ParentId: String(req.params.seriesId),
      Recursive: 'true',
      IncludeItemTypes: 'Episode',
      IsMissing: 'false',
      IsVirtualUnaired: 'false',
      Limit: '60',
      SortBy: 'ParentIndexNumber,IndexNumber',
      SortOrder: 'Ascending',
      Fields: 'RunTimeTicks,MediaSources'
    });
    const endpoint = uid ? `${c.url}/Users/${encodeURIComponent(uid)}/Items?${qs.toString()}` : `${c.url}/Items?${qs.toString()}`;
    const r = await fetch(endpoint, { headers: chalHeaders(c.apiKey, {}, c.engine), signal: AbortSignal.timeout(8000) });
    if (!r.ok) return res.json({ items: [] });
    const d = await r.json();
    const items = (d.Items || []).map((ep) => {
      const directId = findBestDirectSource(ep);
      const eid = encodeURIComponent(ep.Id);
      return {
        id: ep.Id,
        name: `S${ep.ParentIndexNumber || 1}E${ep.IndexNumber || 1} • ${ep.Name}`,
        directPlay: !!directId,
        durationSec: ep.RunTimeTicks ? Math.round(ep.RunTimeTicks / 10000000) : 0,
        resumeSec: progMap.get(ep.Id) || 0,
        streamUrl: directId ? `/api/n1d/chalchitra/stream/${eid}?directId=${encodeURIComponent(directId)}` : `/api/n1d/chalchitra/stream/${eid}`,
        hlsUrl: `/api/n1d/chalchitra/hls/${eid}/main.m3u8`
      };
    });
    res.json({ items });
  } catch { res.json({ items: [] }); }
});

app.get('/api/n1d/chalchitra/img/:itemId', requireAuth, async (req, res) => {
  const c = getChalchitraCfg();
  if (!c.url || !c.apiKey) return res.status(404).end();
  const cacheKey = String(req.params.itemId || '');
  const cached = chalPosterCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    chalPosterCache.delete(cacheKey);
    chalPosterCache.set(cacheKey, cached);
    res.setHeader('ETag', cached.etag);
    res.setHeader('Cache-Control', 'private, max-age=900, must-revalidate');
    if (req.headers['if-none-match'] === cached.etag) return res.status(304).end();
    res.setHeader('Content-Type', cached.mime);
    res.setHeader('Content-Length', cached.buf.length);
    return res.end(cached.buf);
  }
  try {
    const imgUrl = c.engine === 'plex'
      ? `${c.url}/library/metadata/${encodeURIComponent(req.params.itemId)}/thumb?X-Plex-Token=${encodeURIComponent(c.apiKey)}`
      : `${c.url}/Items/${encodeURIComponent(req.params.itemId)}/Images/Primary?maxWidth=260&quality=80&api_key=${encodeURIComponent(c.apiKey)}`;
    const r = await fetch(imgUrl, {
      headers: chalHeaders(c.apiKey, {}, c.engine), signal: AbortSignal.timeout(6000)
    });
    if (!r.ok) return res.status(404).end();
    const mime = r.headers.get('content-type') || 'image/jpeg';
    const buf = Buffer.from(await r.arrayBuffer());
    const etag = `"chal-${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16)}"`;
    while (chalPosterBytes + buf.length > CHAL_POSTER_CACHE_MAX && chalPosterCache.size > 0) {
      const oldK = chalPosterCache.keys().next().value;
      chalPosterBytes -= chalPosterCache.get(oldK).buf.length;
      chalPosterCache.delete(oldK);
    }
    chalPosterCache.set(cacheKey, { buf, mime, etag, expiresAt: Date.now() + 15 * 60 * 1000 });
    chalPosterBytes += buf.length;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, max-age=900, must-revalidate');
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', buf.length);
    return res.end(buf);
  } catch { res.status(404).end(); }
});


// ---------- ChalChitra Native HLS Proxy (Full Duration + Instant Scrubbing in Fullscreen!) ----------
app.get('/api/n1d/chalchitra/hls/:itemId/main.m3u8', requireAuth, async (req, res) => {
  const c = getChalchitraCfg();
  if (!c.url || !c.apiKey) return res.status(404).end();
  const itemId = encodeURIComponent(req.params.itemId);
  const psid = String(req.query.psid || crypto.randomBytes(8).toString('hex')).replace(/[^a-zA-Z0-9_-]/g, '');
  const qMode = String(req.query.q || 'native').toLowerCase();
  const isNative = qMode !== '720' && qMode !== '480';
  try {
    if (c.engine === 'plex') {
      const pqs = new URLSearchParams({
        path: `/library/metadata/${req.params.itemId}`,
        protocol: 'hls',
        directPlay: isNative ? '1' : '0',
        directStream: '1',
        session: psid,
        'X-Plex-Token': c.apiKey,
        'X-Plex-Client-Identifier': 'samvaad-nas',
        'X-Plex-Product': 'Samvaad'
      });
      if (!isNative) {
        pqs.set('videoResolution', qMode === '480' ? '854x480' : '1280x720');
        pqs.set('maxVideoBitrate', qMode === '480' ? '1200' : '2200');
      }
      const upPlex = await fetch(`${c.url}/video/:/transcode/universal/start.m3u8?${pqs.toString()}`, {
        headers: chalHeaders(c.apiKey, {}, 'plex'), signal: AbortSignal.timeout(25000)
      });
      if (!upPlex.ok) return res.status(upPlex.status).end();
      let pm3u8 = await upPlex.text();
      pm3u8 = pm3u8.split(/\r?\n/).map((line) => {
        const tr = line.trim();
        if (!tr || tr.startsWith('#')) return line;
        const abs = tr.startsWith('/') ? tr : `/video/:/transcode/universal/${tr}`;
        return `/api/n1d/chalchitra/hls-seg/${itemId}?p=${encodeURIComponent(abs)}`;
      }).join('\n');
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(pm3u8);
    }
    const qs = new URLSearchParams({
      DeviceId: 'samvaad-hls',
      MediaSourceId: req.params.itemId,
      SegmentContainer: 'ts',
      MinSegments: '1',
      PlaySessionId: psid,
      api_key: c.apiKey
    });
    if (isNative) {
      qs.set('AllowVideoStreamCopy', 'true');
      qs.set('AllowAudioStreamCopy', 'true');
      qs.set('CopyTimestamps', 'true');
    } else {
      qs.set('VideoCodec', 'h264');
      qs.set('AudioCodec', 'aac');
      qs.set('AudioChannels', '2');
      qs.set('TranscodingMaxAudioChannels', '2');
      qs.set('MaxWidth', qMode === '480' ? '854' : '1280');
      qs.set('VideoBitrate', qMode === '480' ? '1200000' : '2200000');
      qs.set('AudioBitrate', '192000');
      qs.set('BreakOnNonKeyFrames', 'true');
    }
    const up = await fetch(`${c.url}/Videos/${itemId}/main.m3u8?${qs.toString()}`, {
      headers: chalHeaders(c.apiKey),
      signal: AbortSignal.timeout(25000)
    });
    if (!up.ok) return res.status(up.status).end();
    let m3u8 = await up.text();
    // Rewrite every segment / sub-playlist line cleanly to proxy through Samvaad
    m3u8 = m3u8.split(/\r?\n/).map((line) => {
      const tr = line.trim();
      if (!tr || tr.startsWith('#')) return line;
      return `/api/n1d/chalchitra/hls-seg/${itemId}?p=${encodeURIComponent(tr)}`;
    }).join('\n');
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-store');
    res.send(m3u8);
  } catch { res.status(502).end(); }
});

app.get('/api/n1d/chalchitra/hls-seg/:itemId', requireAuth, async (req, res) => {
  const c = getChalchitraCfg();
  if (!c.url || !c.apiKey) return res.status(404).end();
  const itemId = encodeURIComponent(req.params.itemId);
  const rel = String(req.query.p || '').trim();
  if (!rel || rel.includes('..')) return res.status(400).end();
  try {
    const targetUrl = /^https?:\/\//i.test(rel)
      ? rel
      : (rel.startsWith('/') ? `${c.url}${rel}` : `${c.url}/Videos/${itemId}/${rel}`);
    const sep = targetUrl.includes('?') ? '&' : '?';
    const tokParam = c.engine === 'plex' ? `X-Plex-Token=${encodeURIComponent(c.apiKey)}` : `api_key=${encodeURIComponent(c.apiKey)}`;
    const finalUrl = (targetUrl.includes('api_key=') || targetUrl.includes('X-Plex-Token=')) ? targetUrl : `${targetUrl}${sep}${tokParam}`;
    const up = await fetch(finalUrl, { headers: chalHeaders(c.apiKey, {}, c.engine), signal: AbortSignal.timeout(55000) });
    if (!up.ok) return res.status(up.status).end();
    const ct = up.headers.get('content-type') || (rel.includes('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t');
    res.setHeader('Content-Type', ct);
    if (rel.includes('.m3u8')) {
      let sub = await up.text();
      sub = sub.split(/\r?\n/).map((line) => {
        const tr = line.trim();
        if (!tr || tr.startsWith('#')) return line;
        const nextP = (c.engine === 'plex' && !tr.startsWith('/') && !/^https?:\/\//i.test(tr) && rel.includes('/'))
          ? `${rel.slice(0, rel.lastIndexOf('/') + 1)}${tr}`
          : tr;
        return `/api/n1d/chalchitra/hls-seg/${itemId}?p=${encodeURIComponent(nextP)}`;
      }).join('\n');
      return res.send(sub);
    }
    if (!up.body) return res.end();
    const { Readable } = require('stream');
    Readable.fromWeb(up.body).pipe(res);
  } catch { res.status(502).end(); }
});

// Instant-Seek H.264 + AAC Stream via Jellyfin StartTimeTicks!
app.get('/api/n1d/chalchitra/stream/:itemId', requireAuth, async (req, res) => {
  const c = getChalchitraCfg();
  if (!c.url || !c.apiKey) return res.status(404).end();
  try {
    const startSec = Math.max(0, Math.floor(Number(req.query.startSec || 0)));
    const directId = String(req.query.directId || '').trim();
    const qMode = String(req.query.q || 'native').toLowerCase();
    const wantDirect = qMode !== '720' && qMode !== '480';
    const extra = req.headers.range ? { Range: req.headers.range } : {};
    if (c.engine === 'plex') {
      const mr = await fetch(`${c.url}/library/metadata/${encodeURIComponent(req.params.itemId)}`, {
        headers: chalHeaders(c.apiKey, {}, 'plex'), signal: AbortSignal.timeout(6000)
      });
      if (!mr.ok) return res.status(mr.status).end();
      const md = await mr.json();
      const partKey = md?.MediaContainer?.Metadata?.[0]?.Media?.[0]?.Part?.[0]?.key || '';
      if (!partKey) return res.status(404).end();
      const upPlex = await fetch(`${c.url}${partKey}?X-Plex-Token=${encodeURIComponent(c.apiKey)}`, {
        headers: chalHeaders(c.apiKey, extra, 'plex')
      });
      res.status(upPlex.status);
      res.setHeader('Content-Type', upPlex.headers.get('content-type') || 'video/mp4');
      ['content-length', 'content-range', 'accept-ranges'].forEach((h) => {
        const v = upPlex.headers.get(h);
        if (v) res.setHeader(h, v);
      });
      if (!upPlex.body) return res.end();
      const { Readable } = require('stream');
      return Readable.fromWeb(upPlex.body).pipe(res);
    }
    if (wantDirect) {
      const msid = directId || req.params.itemId;
      const upDir = await fetch(`${c.url}/Videos/${encodeURIComponent(req.params.itemId)}/stream?Static=true&MediaSourceId=${encodeURIComponent(msid)}&api_key=${encodeURIComponent(c.apiKey)}`, {
        headers: chalHeaders(c.apiKey, extra)
      });
      res.status(upDir.status);
      res.setHeader('Content-Type', upDir.headers.get('content-type') || 'video/mp4');
      ['content-length', 'content-range', 'accept-ranges'].forEach((h) => {
        const v = upDir.headers.get(h);
        if (v) res.setHeader(h, v);
      });
      if (!upDir.body) return res.end();
      const { Readable } = require('stream');
      return Readable.fromWeb(upDir.body).pipe(res);
    }
    const qs = new URLSearchParams({
      Container: 'mp4',
      VideoCodec: 'h264',
      AudioCodec: 'aac',
      AudioChannels: '2',
      TranscodingMaxAudioChannels: '2',
      MaxWidth: qMode === '480' ? '854' : '1280',
      VideoBitrate: qMode === '480' ? '1200000' : '2200000',
      AudioBitrate: '160000',
      api_key: c.apiKey
    });
    if (startSec > 0) qs.set('StartTimeTicks', String(startSec * 10000000));
    const up = await fetch(`${c.url}/Videos/${encodeURIComponent(req.params.itemId)}/stream.mp4?${qs.toString()}`, {
      headers: chalHeaders(c.apiKey, extra)
    });
    res.status(up.status);
    res.setHeader('Content-Type', up.headers.get('content-type') || 'video/mp4');
    ['content-length', 'content-range', 'accept-ranges'].forEach((h) => {
      const v = up.headers.get(h);
      if (v) res.setHeader(h, v);
    });
    if (!up.body) return res.end();
    const { Readable } = require('stream');
    Readable.fromWeb(up.body).pipe(res);
  } catch { res.status(502).end(); }
});

const __extraCouplesTod = [
  'Truth: What is the boldest thought about me that crossed your mind at the worst possible time today?',
  'Dare: Send a 1x View-Once photo of what you are wearing right now with a teasing caption.',
  'Truth: Which exact touch from me melts your focus faster than anything else?',
  'Dare: Record a 6-second low-voice whisper telling me what you want to do next time we are alone.',
  'Truth: What is a romantic getaway fantasy you want us to actually book this year?',
  'Dare: Send a Decoder-Ring Cipher confessing a secret desire only I can decode.',
  'Truth: Morning cuddles or midnight mischief — which version of me do you crave more?',
  'Dare: Pick a song right now that matches your exact mood for tonight and send the name.',
  'Truth: What is one thing I did once that turned you on way more than I realized?',
  'Dare: Describe our ideal slow-burn private evening in 3 bold bullet points.',
  'Truth: If we had a private hotel room right now with zero phones for 12 hours, what happens in hour 1?',
  'Dare: Give me a brand-new secret code-emoji meaning only the two of us know.',
  'Truth: What is the most unforgettable kiss we have ever shared and why?',
  'Dare: Write a 2-line dare that I have to fulfill the very next time we meet in person.',
  'Truth: Which scent, look, or expression of mine makes it impossible for you to behave?',
  'Dare: Send a 1x View-Once secret text with something you are too shy to say out loud.',
  'Truth: Do you prefer when I take full charge or when you lead the pace?',
  'Dare: Draw something playful or teasing on the live Finger-Trace canvas right now!',
  'Truth: What is one unspoken wish you hope I surprise you with soon?',
  'Dare: Tell me honestly what you were daydreaming about the last time you smiled at your phone.',
  'Truth: If we could pause time for 2 hours right this second, where would we be and what would we be doing?',
  'Dare: Send your boldest 3-word invitation for our next night together.',
  'Truth: What is a subtle sign you give when you are secretly in the mood?',
  'Dare: Rate our last private moment together out of 10 and tell me how to make the next one an 11.',
  'Truth: What is the cheekiest compliment you have ever wanted to give me?',
  'Dare: Send a 4-second voice note calling me your favorite pet name in your softest voice.',
  'Truth: Which memory of us still gives you butterflies or goosebumps?',
  'Dare: Pick one thing from our Secret Bucket List that we MUST check off next month.',
  'Truth: What is something spontaneous and slightly reckless you want to try with me?',
  'Dare: Confess one tiny habit of mine that you find irresistibly attractive.'
];

const __extraCouplesBet = [
  { q: 'Couples Instinct: What secretly wins brownie points fastest?', opts: ['Unexpected back hug', 'Late-night teasing text', 'Planning the whole date', 'Stealing a quick kiss'], ans: 0 },
  { q: 'After Dark Pick: Ideal setting for an unforgettable night in?', opts: ['Warm dim lamps & rain', 'Candlelight & slow playlist', 'Balcony view & midnight breeze', 'Zero lights, just whispers'], ans: 1 },
  { q: 'Chemistry Check: Which playful move works every time?', opts: ['Holding eye contact 5 sec longer', 'Soft whisper near the ear', 'Playful collar/hand pull', 'Unexpected flirty voice note'], ans: 1 },
  { q: 'Weekend Escape: Where should our next secret getaway be?', opts: ['Private pool villa', 'Foggy mountain cabin', 'Secluded beach cottage', 'Luxury city staycation'], ans: 0 },
  { q: 'Midnight Craving: Best post-midnight ritual together?', opts: ['Long drive with windows down', 'Cooking Maggi at 2 AM', 'Pillow talk & confessions', 'Watch Together under one blanket'], ans: 2 },
  { q: 'Flirt Meter: What builds the best tension all day?', opts: ['A 1x View-Once morning tease', 'A coded cipher at work', 'A 3-second whispered voice note', 'All of the above'], ans: 3 },
  { q: 'Secret Bet: Best Golden Wish Ticket prize?', opts: ['30-minute relaxing massage', 'No-rules date night pick', 'Breakfast in bed + cuddles', '1 bold dare redeemed anytime'], ans: 3 },
  { q: 'First Move: Who usually breaks first and starts teasing?', opts: ['Always me', 'Definitely you', '50/50 chaos', 'Whoever sends a look first'], ans: 3 },
  { q: 'Mood Setter: What instantly shifts the vibe from cute to bold?', opts: ['A sudden voice drop', 'Closing the distance slowly', 'A teasing smile & silence', 'Turning the lights way down'], ans: 1 },
  { q: 'Love Language: Which surprise hits deepest?', opts: ['Remembering a tiny wish', 'Showing up unexpectedly', 'Long tight embrace', 'A midnight confession text'], ans: 0 },
  { q: 'Date Night Rule: Pick the ultimate non-negotiable!', opts: ['Phones on silent', 'Dress to impress each other', 'Dessert shared from 1 plate', 'Slow walk back hand-in-hand'], ans: 0 },
  { q: 'Spontaneous Move: 10 PM free night — what is the call?', opts: ['Ice cream + long drive', 'Private terrace stargazing', 'Cozy movie marathon', 'Truth or Dare After Dark'], ans: 3 },
  { q: 'Bold Question: What makes a secret between two people addictive?', opts: ['Knowing nobody else knows', 'Inside jokes in crowded rooms', 'Silent eye-contact signals', 'Every single one of these'], ans: 3 }
];

function hashPrompt(txt) {
  return crypto.createHash('sha1').update(String(txt || '').trim().toLowerCase()).digest('hex').slice(0, 16);
}

let __aiRefillBusy = { tod: false, trivia: false };
function seedLocalPoolOnce() {
  try {
    const ins = db.prepare('INSERT OR IGNORE INTO n1d_ai_pool (game_type, prompt_hash, payload_json, created_at) VALUES (?, ?, ?, ?)');
    const now = Date.now();
    const allTod = [...(__n1dTodDecks.romantic || []), ...(__n1dTodDecks.flirty || []), ...(__n1dTodDecks.afterdark || []), ...__extraCouplesTod];
    for (const p of allTod) ins.run('tod', hashPrompt(p), JSON.stringify({ prompt: p }), now);
    const allTriv = [...(__n1dCouplesTrivia || []), ...__extraCouplesBet];
    for (const q of allTriv) ins.run('trivia', hashPrompt(q.q), JSON.stringify(q), now);
  } catch {}
}
seedLocalPoolOnce();

function drawUniqueForRoom(roomId, gameType, count = 1) {
  let rows = db.prepare(`
    SELECT p.prompt_hash, p.payload_json FROM n1d_ai_pool p
    WHERE p.game_type = ? AND NOT EXISTS (
      SELECT 1 FROM n1d_used_prompts u WHERE u.room_id = ? AND u.game_type = ? AND u.prompt_hash = p.prompt_hash
    )
    ORDER BY RANDOM() LIMIT ?
  `).all(gameType, roomId, gameType, count);

  // If a chat literally exhausted every single prompt & AI is offline, gracefully reset ONLY this room's history
  if (rows.length < count) {
    db.prepare('DELETE FROM n1d_used_prompts WHERE room_id = ? AND game_type = ?').run(roomId, gameType);
    rows = db.prepare('SELECT prompt_hash, payload_json FROM n1d_ai_pool WHERE game_type = ? ORDER BY RANDOM() LIMIT ?').all(gameType, count);
  }

  const mark = db.prepare('INSERT OR IGNORE INTO n1d_used_prompts (room_id, game_type, prompt_hash, used_at) VALUES (?, ?, ?, ?)');
  const now = Date.now();
  for (const r of rows) mark.run(roomId, gameType, r.prompt_hash, now);

  return rows.map((r) => parseJsonSafe(r.payload_json, null)).filter(Boolean);
}

async function fetchLiveTrivia(roomId) {
  const picked = drawUniqueForRoom(String(roomId || 'general'), 'trivia', 5);
  return picked.length ? picked : __n1dCouplesTrivia.slice(0, 5);
}

async function fetchLiveTodPrompt(roomId) {
  const picked = drawUniqueForRoom(String(roomId || 'general'), 'tod', 1);
  return (picked[0] && picked[0].prompt) || 'Truth: What is on your mind right now?';
}

// === [END MODULE: STAGE N-1D ROUTES] ===
// ---------- In-App Zero-Duplicate Chat History Importer (WhatsApp, Telegram, Google Chat) ----------
const pendingImports = new Map(); // importId -> { userId, roomId, dir, isZip, formatLabel, parsedMsgs, fileIndex, createdAt }
const pendingServerImports = new Map(); // importId -> { userId, dir, serverName, channels, fileIndex, createdAt }
const importJobs = new Map(); // jobId -> { id, userId, kind, title, status, totalMessages, processedMessages, mediaTotal, mediaDone, importedCount, skippedDuplicates, channelsCreated, pct, error, createdAt, finishedAt }
const importUpload = multer({ dest: IMPORT_TMP_DIR, limits: { fileSize: 500 * 1024 * 1024 } });

function emitImportJob(job) {
  if (!job) return;
  io.to(`user:${job.userId}`).emit('import:progress', { ...job });
}

function resolveSenderMapPlaceholders(ownerId, senderMap, participantsList, targetRoomIds = [], targetSpaceId = '', isPrivate = false) {
  const resolved = {};
  const createdPlaceholders = [];
  const insContact = db.prepare('INSERT OR IGNORE INTO user_contacts (owner_id, contact_id, created_at) VALUES (?, ?, ?)');
  const insRoomMem = db.prepare("INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, role, is_private) VALUES (?, ?, 0, 'member', ?)");
  const insSpaceMem = db.prepare("INSERT OR IGNORE INTO space_members (space_id, user_id, role, is_private, joined_at) VALUES (?, ?, 'member', ?, ?)");
  const nowTs = Date.now();

  for (const [senderName, mappedVal] of Object.entries(senderMap || {})) {
    if (!mappedVal || mappedVal === '__skip__') {
      resolved[senderName] = '__skip__';
      continue;
    }
    if (mappedVal === '__new_placeholder__') {
      const ph = createPlaceholderUserFor(ownerId, senderName);
      createdPlaceholders.push(ph);
      resolved[senderName] = ph.id;
      insContact.run(ownerId, ph.id, nowTs);
      if (targetSpaceId) insSpaceMem.run(targetSpaceId, ph.id, isPrivate ? 1 : 0, nowTs);
      for (const rid of targetRoomIds) insRoomMem.run(rid, ph.id, isPrivate ? 1 : 0);
    } else {
      resolved[senderName] = mappedVal;
    }
  }
  return { resolved, createdPlaceholders };
}

setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, rec] of pendingImports.entries()) {
    if (rec.createdAt < cutoff) {
      pendingImports.delete(id);
      try { fs.rmSync(rec.dir, { recursive: true, force: true }); } catch {}
    }
  }
  for (const [id, rec] of pendingServerImports.entries()) {
    if (rec.createdAt < cutoff) {
      pendingServerImports.delete(id);
      try { fs.rmSync(rec.dir, { recursive: true, force: true }); } catch {}
    }
  }
  for (const [jid, job] of importJobs.entries()) {
    if (job.status !== 'running' && (job.finishedAt || job.createdAt) < cutoff) {
      importJobs.delete(jid);
    }
  }
}, 5 * 60 * 1000);

function extractZipSafeAsync(zipPath, destDir) {
  const py = [
    'import os, sys, zipfile',
    'zp, dd = sys.argv[1], os.path.realpath(sys.argv[2])',
    'with zipfile.ZipFile(zp, "r") as zf:',
    '  for m in zf.infolist():',
    '    if m.is_dir(): continue',
    '    norm = m.filename.replace(chr(92), "/").lstrip("/")',
    '    if ".." in norm.split("/"): continue',
    '    target = os.path.realpath(os.path.join(dd, norm))',
    '    if not (target == dd or target.startswith(dd + os.sep)): continue',
    '    os.makedirs(os.path.dirname(target), exist_ok=True)',
    '    with zf.open(m, "r") as src, open(target, "wb") as dst:',
    '      while True:',
    '        chunk = src.read(65536)',
    '        if not chunk: break',
    '        dst.write(chunk)'
  ].join('\n');
  return new Promise((resolve, reject) => {
    execFile('python3', ['-c', py, zipPath, destDir], { timeout: 300000, maxBuffer: 4 * 1024 * 1024 }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function indexExtractedFiles(rootDir) {
  const byRel = new Map();
  const byBase = new Map();
  function walk(cur, relPrefix) {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(full, rel);
      else if (ent.isFile()) {
        byRel.set(rel.toLowerCase(), full);
        const low = ent.name.toLowerCase();
        if (!byBase.has(low)) byBase.set(low, full);
      }
    }
  }
  walk(rootDir, '');
  return { byRel, byBase };
}

function parseWaDate(dateStr, timeStr) {
  const dParts = dateStr.trim().split(/[\/.-]/).map(Number);
  if (dParts.length !== 3) return 0;
  let [a, b, y] = dParts;
  if (y < 100) y += 2000;
  let day = a, mon = b;
  if (b > 12) { mon = a; day = b; }
  const tm = timeStr.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(am|pm))?$/i);
  if (!tm) return 0;
  let hh = Number(tm[1]), mm = Number(tm[2]), ss = Number(tm[3] || 0);
  const ap = (tm[4] || '').toLowerCase();
  if (ap === 'pm' && hh < 12) hh += 12;
  if (ap === 'am' && hh === 12) hh = 0;
  const dt = new Date(y, mon - 1, day, hh, mm, ss);
  return Number.isNaN(dt.getTime()) ? 0 : dt.getTime();
}

function parseWhatsAppTxt(rawText) {
  const cleaned = String(rawText || '').replace(/^\uFEFF/, '').replace(/[\u200e\u200f\u202f]/g, ' ');
  const lines = cleaned.split(/\r?\n/);
  const reBracket = /^\[(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}),\s*(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?)\]\s*([^:]+?):\s*(.*)$/i;
  const reDash = /^(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}),\s*(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?)\s*-\s*([^:]+?):\s*(.*)$/i;
  const reSys = /^(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}),\s*(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?)\s*-\s*(.+)$/i;

  const msgs = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(reBracket) || line.match(reDash);
    if (m) {
      if (cur) msgs.push(cur);
      const ts = parseWaDate(m[1], m[2]);
      cur = { sender: m[3].trim(), ts: ts || Date.now(), text: m[4] || '', attachmentRef: '' };
    } else if (line.match(reSys)) {
      if (cur) { msgs.push(cur); cur = null; }
    } else if (cur) {
      cur.text = cur.text ? `${cur.text}\n${line}` : line;
    }
  }
  if (cur) msgs.push(cur);

  for (const msg of msgs) {
    const txt = msg.text.trim();
    const att1 = txt.match(/<attached:\s*([^>]+)>/i);
    const att2 = txt.match(/^(.+\.(?:jpg|jpeg|png|webp|gif|mp4|mov|m4v|webm|opus|ogg|mp3|m4a|wav|aac|pdf|docx?|xlsx?|zip))\s*\(file attached\)$/i);
    if (att1) {
      msg.attachmentRef = att1[1].trim();
      msg.text = txt.replace(att1[0], '').trim();
    } else if (att2) {
      msg.attachmentRef = att2[1].trim();
      msg.text = '';
    } else if (/^<media omitted>$/i.test(txt)) {
      msg.text = '[Media omitted]';
    }
  }
  return msgs.filter((x) => x.sender && (x.text || x.attachmentRef));
}

function flattenTgText(t) {
  if (typeof t === 'string') return t;
  if (!Array.isArray(t)) return '';
  return t.map((part) => (typeof part === 'string' ? part : (part?.text || ''))).join('');
}

function parseTelegramJson(obj) {
  const list = Array.isArray(obj?.messages) ? obj.messages : (Array.isArray(obj) ? obj : []);
  const out = [];
  for (const m of list) {
    if (!m || m.type !== 'message') continue;
    const sender = String(m.from || m.actor || '').trim();
    if (!sender) continue;
    const ts = m.date_unixtime ? Number(m.date_unixtime) * 1000 : (m.date ? new Date(m.date).getTime() : 0);
    const text = flattenTgText(m.text).trim();
    const attachmentRef = String(m.photo || m.file || '').trim();
    if (!text && !attachmentRef) continue;
    out.push({ sender, ts: Number.isFinite(ts) && ts > 0 ? ts : Date.now(), text, attachmentRef });
  }
  return out;
}

function parseGoogleChatJson(obj) {
  const list = Array.isArray(obj?.messages) ? obj.messages : [];
  const out = [];
  for (const m of list) {
    const sender = String(m?.creator?.name || m?.creator?.email || '').trim();
    if (!sender) continue;
    const ts = m.created_date ? new Date(m.created_date).getTime() : Date.now();
    const text = String(m.text || '').trim();
    const att = Array.isArray(m.attached_files) && m.attached_files[0] ? (m.attached_files[0].export_name || m.attached_files[0].original_name || '') : '';
    if (!text && !att) continue;
    out.push({ sender, ts: Number.isFinite(ts) && ts > 0 ? ts : Date.now(), text, attachmentRef: String(att || '').trim() });
  }
  return out;
}

function parseDiscordJson(obj) {
  // 1. DiscordChatExporter JSON ({ guild, channel, messages: [...] })
  if (obj && !Array.isArray(obj) && Array.isArray(obj.messages)) {
    const out = [];
    for (const m of obj.messages) {
      if (!m || !m.author) continue;
      const sender = String(m.author.nickname || m.author.name || m.author.username || '').trim();
      if (!sender) continue;
      const ts = m.timestamp ? new Date(m.timestamp).getTime() : Date.now();
      const safeTs = Number.isFinite(ts) && ts > 0 ? ts : Date.now();
      const text = String(m.content || '').trim();
      const atts = Array.isArray(m.attachments) ? m.attachments : [];
      const stickers = Array.isArray(m.stickers) ? m.stickers : [];
      if (atts.length > 0) {
        atts.forEach((a, idx) => {
          const ref = String((a.url && !/^https?:/i.test(a.url) ? a.url : '') || a.fileName || a.url || '').trim();
          out.push({ sender, ts: safeTs, text: idx === 0 ? text : '', attachmentRef: ref });
        });
      } else if (stickers.length > 0) {
        const stName = stickers[0]?.name ? `[Sticker: ${stickers[0].name}]` : '[Sticker]';
        out.push({ sender, ts: safeTs, text: text || stName, attachmentRef: String(stickers[0]?.sourceUrl || '') });
      } else if (text) {
        out.push({ sender, ts: safeTs, text, attachmentRef: '' });
      }
    }
    const chName = obj.channel?.name ? String(obj.channel.name) : '';
    const gName = obj.guild?.name ? String(obj.guild.name) : '';
    const label = gName && chName ? `Discord (${gName} #${chName})` : (chName ? `Discord (${chName})` : 'Discord Export');
    return { parsedMsgs: out, label };
  }

  // 2. Official Discord GDPR Data Package (array of { ID, Timestamp, Contents, Attachments })
  if (Array.isArray(obj)) {
    const out = [];
    for (const m of obj) {
      if (!m || m.Contents === undefined) continue;
      const ts = m.Timestamp ? new Date(m.Timestamp).getTime() : Date.now();
      const safeTs = Number.isFinite(ts) && ts > 0 ? ts : Date.now();
      const text = String(m.Contents || '').trim();
      const att = String(m.Attachments || '').trim();
      if (!text && !att) continue;
      out.push({ sender: 'My Discord Messages', ts: safeTs, text: text || att, attachmentRef: att && !/^https?:/i.test(att) ? att : '' });
    }
    return { parsedMsgs: out, label: 'Discord GDPR Package' };
  }
  return { parsedMsgs: [], label: 'Discord' };
}

function classifyAndParseJsonObj(obj, isZip) {
  if (Array.isArray(obj) && obj.some((x) => x && x.Contents !== undefined && x.Timestamp !== undefined)) {
    const d = parseDiscordJson(obj);
    return { parsedMsgs: d.parsedMsgs, formatLabel: isZip ? `${d.label} (.zip)` : d.label };
  }
  if (obj && Array.isArray(obj.messages)) {
    const isDiscord = !!(obj.channel || obj.guild || obj.messages.some((x) => x && x.author && x.timestamp));
    if (isDiscord) {
      const d = parseDiscordJson(obj);
      return { parsedMsgs: d.parsedMsgs, formatLabel: isZip ? `${d.label} (.zip)` : d.label };
    }
    if (obj.messages.some((x) => x?.type === 'message' || x?.from)) {
      return { parsedMsgs: parseTelegramJson(obj), formatLabel: isZip ? 'Telegram Export (.zip)' : 'Telegram JSON' };
    }
  }
  return { parsedMsgs: parseGoogleChatJson(obj), formatLabel: isZip ? 'Google Chat Export (.zip)' : 'Google Chat JSON' };
}

async function parseChatExportSource(filePath, origName, extractDir) {
  const ext = path.extname(origName || filePath).toLowerCase();
  let isZip = ext === '.zip';
  let fileIndex = { byRel: new Map(), byBase: new Map() };
  let parsedMsgs = [];
  let formatLabel = 'Unknown';

  if (isZip) {
    await extractZipSafeAsync(filePath, extractDir);
    fileIndex = indexExtractedFiles(extractDir);
    let jsonCandidate = fileIndex.byBase.get('result.json') || fileIndex.byBase.get('messages.json');
    if (!jsonCandidate) {
      for (const [b, full] of fileIndex.byBase.entries()) {
        if (b.endsWith('.json') && b !== 'channel.json') { jsonCandidate = full; break; }
      }
    }
    let txtCandidate = fileIndex.byBase.get('_chat.txt');
    if (!txtCandidate) {
      for (const [b, full] of fileIndex.byBase.entries()) {
        if (b.endsWith('.txt')) { txtCandidate = full; break; }
      }
    }
    if (jsonCandidate) {
      const obj = JSON.parse(fs.readFileSync(jsonCandidate, 'utf8'));
      const res = classifyAndParseJsonObj(obj, true);
      parsedMsgs = res.parsedMsgs;
      formatLabel = res.formatLabel;
    } else if (txtCandidate) {
      parsedMsgs = parseWhatsAppTxt(fs.readFileSync(txtCandidate, 'utf8'));
      formatLabel = 'WhatsApp Export (.zip)';
    }
  } else if (ext === '.json') {
    const obj = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const res = classifyAndParseJsonObj(obj, false);
    parsedMsgs = res.parsedMsgs;
    formatLabel = res.formatLabel;
  } else {
    parsedMsgs = parseWhatsAppTxt(fs.readFileSync(filePath, 'utf8'));
    formatLabel = 'WhatsApp Text (.txt)';
  }

  return { isZip, formatLabel, parsedMsgs, fileIndex };
}

app.post('/api/rooms/:roomId/import/preview', requireAuth, importUpload.single('file'), async (req, res) => {
  const { roomId } = req.params;
  if (!req.file) return res.status(400).json({ error: 'No export file uploaded' });
  if (!isRoomMember(roomId, req.user.id)) {
    try { fs.unlinkSync(req.file.path); } catch {}
    return res.status(403).json({ error: 'Forbidden' });
  }
  const importId = crypto.randomBytes(12).toString('hex');
  const workDir = path.join(IMPORT_TMP_DIR, importId);
  fs.mkdirSync(workDir, { recursive: true });
  try {
    const { isZip, formatLabel, parsedMsgs, fileIndex } = await parseChatExportSource(req.file.path, req.file.originalname, workDir);
    try { fs.unlinkSync(req.file.path); } catch {}
    if (!parsedMsgs.length) {
      fs.rmSync(workDir, { recursive: true, force: true });
      return res.status(400).json({ error: 'No recognizable messages found in export.' });
    }
    const counts = new Map();
    let mediaCount = 0;
    for (const m of parsedMsgs) {
      counts.set(m.sender, (counts.get(m.sender) || 0) + 1);
      if (m.attachmentRef) mediaCount++;
    }
    pendingImports.set(importId, {
      userId: req.user.id,
      roomId,
      dir: workDir,
      isZip,
      formatLabel,
      parsedMsgs,
      fileIndex,
      createdAt: Date.now()
    });
    res.json({
      importId,
      isZip,
      formatLabel,
      totalMessages: parsedMsgs.length,
      mediaCount,
      participants: Array.from(counts.entries()).map(([name, count]) => ({ name, count }))
    });
  } catch (err) {
    try { fs.unlinkSync(req.file.path); } catch {}
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    res.status(400).json({ error: err?.message || 'Failed to parse archive' });
  }
});

async function runImportItemsChunked(job, batches, { includeMedia, fileIndex, senderMap }) {
  const insStmt = db.prepare(`
    INSERT OR IGNORE INTO messages (
      room_id, sender_id, type, content, original_content,
      file_path, file_mime, file_name, file_size,
      view_once, viewed, source_hash, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
  `);
  const checkHashStmt = db.prepare('SELECT 1 FROM messages WHERE source_hash = ?');
  let lastEmitTs = 0;

  try {
    for (const batch of batches) {
      const roomId = batch.roomId;
      const validMembers = new Set(
        db.prepare('SELECT user_id FROM room_members WHERE room_id = ?').all(roomId).map((r) => r.user_id)
      );
      const bucketSeq = new Map();
      const msgs = batch.msgs || [];
      const CHUNK = 45;

      for (let i = 0; i < msgs.length; i += CHUNK) {
        const slice = msgs.slice(i, i + CHUNK);
        const runTx = db.transaction(() => {
          for (const m of slice) {
            job.processedMessages += 1;
            const mappedUid = senderMap[m.sender];
            if (!mappedUid || mappedUid === '__skip__' || !validMembers.has(mappedUid)) continue;

            const bucketKey = `${m.sender}|${m.ts}|${m.text}|${m.attachmentRef}`;
            const occIdx = bucketSeq.get(bucketKey) || 0;
            bucketSeq.set(bucketKey, occIdx + 1);

            const sourceHash = crypto
              .createHash('sha256')
              .update(`${roomId}|${bucketKey}|${occIdx}`)
              .digest('hex');

            if (checkHashStmt.get(sourceHash)) {
              job.skippedDuplicates += 1;
              continue;
            }

            let filePath = null, fileMime = null, fileName = null, fileSize = 0, msgType = 'text';
            if (includeMedia && m.attachmentRef) {
              const refLow = m.attachmentRef.replace(/\\/g, '/').toLowerCase();
              const baseLow = path.basename(refLow);
              const foundPath = fileIndex.byRel.get(refLow) || fileIndex.byBase.get(baseLow);
              if (foundPath && fs.existsSync(foundPath)) {
                const origBase = sanitizeFilename(path.basename(m.attachmentRef));
                const vaultFile = `imp_${sourceHash.slice(0, 16)}_${origBase}`;
                const destPath = path.join(MEDIA_DIR, vaultFile);
                if (!fs.existsSync(destPath)) {
                  fs.copyFileSync(foundPath, destPath);
                  const mm = mimeFromExt(origBase);
                  if (mm.startsWith('image/')) stripFileMetadata(destPath, mm);
                }
                filePath = vaultFile;
                fileName = path.basename(m.attachmentRef).slice(0, 120);
                fileMime = mimeFromExt(origBase);
                try { fileSize = fs.statSync(destPath).size; } catch {}
                msgType = fileMime.startsWith('audio/') ? 'audio' : 'media';
                job.mediaImported += 1;
              }
            }

            const content = m.text || (msgType === 'text' && m.attachmentRef ? `[Attachment: ${path.basename(m.attachmentRef)}]` : '');
            const r = insStmt.run(
              roomId,
              mappedUid,
              msgType,
              content.slice(0, 8000),
              content.slice(0, 8000),
              filePath,
              fileMime,
              fileName,
              fileSize,
              sourceHash,
              m.ts
            );
            if (r.changes > 0) job.importedCount += 1;
            else job.skippedDuplicates += 1;
          }
        });
        runTx();

        job.pct = job.totalMessages > 0 ? Math.min(99, Math.round((job.processedMessages / job.totalMessages) * 100)) : 99;
        const now = Date.now();
        if (now - lastEmitTs >= 140) {
          lastEmitTs = now;
          emitImportJob(job);
        }
        await new Promise((r) => setImmediate(r));
      }

      const maxImp = db.prepare('SELECT MAX(id) AS mid, MAX(created_at) AS mts FROM messages WHERE room_id = ? AND source_hash IS NOT NULL').get(roomId);
      if (maxImp && maxImp.mts) {
        db.prepare('UPDATE room_members SET last_read_ts = MAX(last_read_ts, ?), last_read_id = MAX(last_read_id, ?) WHERE room_id = ?')
          .run(Number(maxImp.mts), Number(maxImp.mid || 0), roomId);
      }
      io.to(`room:${roomId}`).emit('rooms:refresh');
    }

    if (job.mediaImported > 0) backfillMissingVideoPosters(100).catch(() => {});
    job.status = 'done';
    job.pct = 100;
    job.finishedAt = Date.now();
    io.to(`user:${job.userId}`).emit('rooms:refresh');
    emitImportJob(job);
  } catch (err) {
    job.status = 'error';
    job.error = err?.message || 'Background import failed';
    job.finishedAt = Date.now();
    emitImportJob(job);
  }
}

app.get('/api/import/jobs', requireAuth, (req, res) => {
  const list = Array.from(importJobs.values())
    .filter((j) => j.userId === req.user.id)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 10);
  res.json({ jobs: list });
});

app.post('/api/rooms/:roomId/import/commit', requireAuth, (req, res) => {
  const { roomId } = req.params;
  const importId = String(req.body?.importId || '').trim();
  const rawSenderMap = req.body?.senderMap && typeof req.body.senderMap === 'object' ? req.body.senderMap : {};
  const includeMedia = req.body?.includeMedia !== false;
  const rec = pendingImports.get(importId);
  if (!rec || rec.userId !== req.user.id || rec.roomId !== roomId) {
    return res.status(404).json({ error: 'Import session expired or not found' });
  }
  pendingImports.delete(importId);

  const isPriv = isUserRoomPrivate(roomId, req.user.id);
  const { resolved: senderMap } = resolveSenderMapPlaceholders(req.user.id, rawSenderMap, [], [roomId], '', isPriv);

  const jobId = `imp_${crypto.randomBytes(8).toString('hex')}`;
  const roomRow = db.prepare('SELECT name, type FROM rooms WHERE id = ?').get(roomId);
  const job = {
    id: jobId,
    userId: req.user.id,
    kind: 'room',
    roomId,
    title: rec.formatLabel || roomRow?.name || 'Chat Import',
    status: 'running',
    totalMessages: rec.parsedMsgs.length,
    processedMessages: 0,
    mediaImported: 0,
    importedCount: 0,
    skippedDuplicates: 0,
    channelsCreated: 0,
    pct: 0,
    error: '',
    createdAt: Date.now(),
    finishedAt: 0
  };
  importJobs.set(jobId, job);
  emitImportJob(job);
  res.json({ ok: true, jobId, job });

  runImportItemsChunked(job, [{ roomId, msgs: rec.parsedMsgs }], {
    includeMedia,
    fileIndex: rec.fileIndex,
    senderMap
  }).finally(() => {
    try { fs.rmSync(rec.dir, { recursive: true, force: true }); } catch {}
  });
});

app.post('/api/import/server/preview', requireAuth, importUpload.array('files', 100), async (req, res) => {
  const files = Array.isArray(req.files) ? req.files : [];
  if (!files.length) return res.status(400).json({ error: 'No Discord export files uploaded' });

  const importId = crypto.randomBytes(12).toString('hex');
  const workDir = path.join(IMPORT_TMP_DIR, importId);
  fs.mkdirSync(workDir, { recursive: true });

  try {
    const jsonFiles = [];
    let fileIndex = { byRel: new Map(), byBase: new Map() };

    if (files.length === 1 && path.extname(files[0].originalname || '').toLowerCase() === '.zip') {
      await extractZipSafeAsync(files[0].path, workDir);
      fileIndex = indexExtractedFiles(workDir);
      for (const [rel, full] of fileIndex.byRel.entries()) {
        const bn = path.basename(rel);
        if (bn.endsWith('.json') && bn !== 'channel.json' && bn !== 'user.json' && bn !== 'index.json') {
          jsonFiles.push(full);
        }
      }
    } else {
      for (const f of files) {
        const bn = sanitizeFilename(f.originalname || 'channel.json');
        const dst = path.join(workDir, bn);
        fs.renameSync(f.path, dst);
        if (bn.toLowerCase().endsWith('.json')) jsonFiles.push(dst);
      }
      fileIndex = indexExtractedFiles(workDir);
    }

    for (const f of files) {
      try { if (fs.existsSync(f.path)) fs.unlinkSync(f.path); } catch {}
    }

    const channels = [];
    const counts = new Map();
    let totalMessages = 0;
    let mediaCount = 0;
    let serverName = '';

    for (const jf of jsonFiles) {
      let obj = null;
      try { obj = JSON.parse(fs.readFileSync(jf, 'utf8')); } catch { continue; }
      if (!obj || Array.isArray(obj) || !Array.isArray(obj.messages)) continue;
      if (!obj.channel && !obj.guild && !obj.messages.some((m) => m && m.author)) continue;

      const parsed = parseDiscordJson(obj);
      if (!parsed.parsedMsgs.length && !obj.channel?.name) continue;
      if (!serverName && obj.guild?.name) serverName = String(obj.guild.name).trim().slice(0, 40);

      const chName = String(obj.channel?.name || path.basename(jf, '.json')).trim().replace(/^#/, '').slice(0, 36) || 'general';
      const category = String(obj.channel?.category || 'Text Channels').trim().slice(0, 32) || 'Text Channels';
      let chMedia = 0;
      for (const m of parsed.parsedMsgs) {
        counts.set(m.sender, (counts.get(m.sender) || 0) + 1);
        if (m.attachmentRef) { chMedia++; mediaCount++; }
      }
      totalMessages += parsed.parsedMsgs.length;
      channels.push({
        key: `ch_${channels.length}`,
        name: chName,
        category,
        parsedMsgs: parsed.parsedMsgs,
        msgCount: parsed.parsedMsgs.length,
        mediaCount: chMedia
      });
    }

    if (!channels.length) {
      fs.rmSync(workDir, { recursive: true, force: true });
      return res.status(400).json({ error: 'No Discord channel JSON exports found.' });
    }

    pendingServerImports.set(importId, {
      userId: req.user.id,
      dir: workDir,
      serverName: serverName || 'Imported Discord Server',
      channels,
      fileIndex,
      createdAt: Date.now()
    });

    res.json({
      importId,
      serverName: serverName || 'Imported Discord Server',
      totalMessages,
      mediaCount,
      channels: channels.map((c) => ({ key: c.key, name: c.name, category: c.category, msgCount: c.msgCount, mediaCount: c.mediaCount })),
      participants: Array.from(counts.entries()).map(([name, count]) => ({ name, count }))
    });
  } catch (err) {
    for (const f of files) { try { if (fs.existsSync(f.path)) fs.unlinkSync(f.path); } catch {} }
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    res.status(400).json({ error: err?.message || 'Failed to parse Discord server archive' });
  }
});

app.post('/api/import/server/commit', requireAuth, (req, res) => {
  const importId = String(req.body?.importId || '').trim();
  const rec = pendingServerImports.get(importId);
  if (!rec || rec.userId !== req.user.id) {
    return res.status(404).json({ error: 'Discord server import session expired' });
  }
  pendingServerImports.delete(importId);

  const targetMode = req.body?.targetMode === 'existing' ? 'existing' : 'new';
  const rawSenderMap = req.body?.senderMap && typeof req.body.senderMap === 'object' ? req.body.senderMap : {};
  const includeMedia = req.body?.includeMedia !== false;
  const isPrivate = !!(req.body?.isPrivate && hasPrivateVaultUnlocked(req));
  const nowTs = Date.now();

  let spaceId = '';
  let spaceName = '';

  if (targetMode === 'existing') {
    spaceId = String(req.body?.spaceId || '').trim();
    if (!spaceId || !isSpaceAdmin(spaceId, req.user)) {
      try { fs.rmSync(rec.dir, { recursive: true, force: true }); } catch {}
      return res.status(403).json({ error: 'Circle admin role required to import into existing Circle' });
    }
    const sp = db.prepare('SELECT name FROM spaces WHERE id = ?').get(spaceId);
    spaceName = sp?.name || rec.serverName;
  } else {
    spaceId = `spc_${crypto.randomBytes(8).toString('hex')}`;
    spaceName = String(req.body?.spaceName || rec.serverName || 'Imported Server').trim().slice(0, 40);
    const icon = String(req.body?.spaceIcon || '🌀').trim().slice(0, 8) || '🌀';
    db.prepare('INSERT INTO spaces (id, name, icon, owner_id, created_at, private_origin) VALUES (?, ?, ?, ?, ?, ?)')
      .run(spaceId, spaceName, icon, req.user.id, nowTs, isPrivate ? 1 : 0);
    db.prepare('INSERT OR IGNORE INTO space_members (space_id, user_id, role, is_private, joined_at) VALUES (?, ?, ?, ?, ?)')
      .run(spaceId, req.user.id, 'admin', isPrivate ? 1 : 0, nowTs);
  }

  // Ensure all mapped real users are members of the Circle
  const mappedRealUids = Array.from(new Set(Object.values(rawSenderMap).filter((v) => v && v !== '__skip__' && v !== '__new_placeholder__')));
  const spacePriv = isUserSpacePrivate(spaceId, req.user.id) || isPrivate ? 1 : 0;
  for (const uid of mappedRealUids) {
    if (db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid)) {
      db.prepare("INSERT OR IGNORE INTO space_members (space_id, user_id, role, is_private, joined_at) VALUES (?, ?, 'member', ?, ?)")
        .run(spaceId, uid, spacePriv, nowTs);
    }
  }

  // Create or match channels retaining exact channel names & categories
  const existingCh = db.prepare('SELECT id, name, position FROM rooms WHERE space_id = ?').all(spaceId);
  let nextPos = existingCh.reduce((mx, c) => Math.max(mx, Number(c.position || 0)), -1) + 1;
  const existingByName = new Map(existingCh.map((c) => [String(c.name || '').toLowerCase(), c.id]));
  const createdChannelIds = [];
  const batches = [];
  let channelsCreated = 0;

  for (const ch of rec.channels) {
    let chId = existingByName.get(ch.name.toLowerCase()) || '';
    if (!chId) {
      chId = `ch_${crypto.randomBytes(8).toString('hex')}`;
      db.prepare(`
        INSERT INTO rooms (id, name, type, created_by, created_at, space_id, channel_type, channel_mode, category, position, allowed_members_json)
        VALUES (?, ?, 'group', ?, ?, ?, 'text', 'standard', ?, ?, '[]')
      `).run(chId, ch.name, req.user.id, nowTs, spaceId, ch.category || 'Text Channels', nextPos++);
      existingByName.set(ch.name.toLowerCase(), chId);
      channelsCreated++;
    }
    syncChannelMembers(spaceId, chId, 'standard', []);
    if (spacePriv) {
      db.prepare('UPDATE room_members SET is_private = 1 WHERE room_id = ? AND user_id = ?').run(chId, req.user.id);
    }
    for (const sm of db.prepare('SELECT user_id, is_private FROM space_members WHERE space_id = ?').all(spaceId)) {
      joinUserSocketsToRoom(sm.user_id, chId, !!sm.is_private);
    }
    createdChannelIds.push(chId);
    batches.push({ roomId: chId, msgs: ch.parsedMsgs });
  }

  const { resolved: senderMap } = resolveSenderMapPlaceholders(req.user.id, rawSenderMap, [], createdChannelIds, spaceId, !!spacePriv);
  io.to(`user:${req.user.id}`).emit('rooms:refresh');

  const totalMessages = batches.reduce((acc, b) => acc + b.msgs.length, 0);
  const jobId = `srv_${crypto.randomBytes(8).toString('hex')}`;
  const job = {
    id: jobId,
    userId: req.user.id,
    kind: 'server',
    spaceId,
    title: `${spaceName} (${batches.length} channels)`,
    status: 'running',
    totalMessages,
    processedMessages: 0,
    mediaImported: 0,
    importedCount: 0,
    skippedDuplicates: 0,
    channelsCreated,
    pct: 0,
    error: '',
    createdAt: Date.now(),
    finishedAt: 0
  };
  importJobs.set(jobId, job);
  emitImportJob(job);
  res.json({ ok: true, jobId, job, spaceId, channelsCreated });

  runImportItemsChunked(job, batches, {
    includeMedia,
    fileIndex: rec.fileIndex,
    senderMap
  }).finally(() => {
    try { fs.rmSync(rec.dir, { recursive: true, force: true }); } catch {}
  });
});

// ---------- Track 6: Privacy-Proxied Link Previews (SSRF-Hardened) ----------
const dnsPromises = require('dns').promises;
const net = require('net');
const linkPreviewCache = new Map();

function isPrivateIpAddress(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    if (p[0] === 10 || p[0] === 127 || p[0] === 0) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    if (p[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    if (low === '::1' || low === '::' || low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80:') || low.startsWith('::ffff:')) {
      if (low.startsWith('::ffff:')) return isPrivateIpAddress(low.slice(7));
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || '')); } catch { throw new Error('Invalid URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Unsupported scheme');
  const host = u.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.ts.net')) {
    throw new Error('Blocked internal host');
  }
  if (net.isIP(host)) {
    if (isPrivateIpAddress(host)) throw new Error('Blocked private IP');
    return u.toString();
  }
  const addrs = await dnsPromises.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw Object.assign(new Error('Unreachable host'), { isUnreachable: true });
  if (addrs.some((a) => isPrivateIpAddress(a.address))) {
    throw new Error('Blocked destination');
  }
  return u.toString();
}

async function safeProxyFetch(rawUrl, maxBytes = 512 * 1024, acceptHeader = 'text/html,application/xhtml+xml') {
  let cur = await assertSafePublicUrl(rawUrl);
  for (let i = 0; i < 3; i++) {
    const r = await fetch(cur, {
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LinkPreviewBot/1.0)', Accept: acceptHeader },
      signal: AbortSignal.timeout(4500)
    });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      cur = await assertSafePublicUrl(new URL(r.headers.get('location'), cur).toString());
      continue;
    }
    if (!r.ok) throw new Error(`Upstream ${r.status}`);
    const reader = r.body?.getReader?.();
    if (!reader) {
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > maxBytes) throw new Error('Too large');
      return { buf, contentType: r.headers.get('content-type') || '', finalUrl: cur };
    }
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        chunks.push(value.slice(0, maxBytes - (total - value.byteLength)));
        try { reader.cancel(); } catch {}
        break;
      }
      chunks.push(value);
    }
    return { buf: Buffer.concat(chunks), contentType: r.headers.get('content-type') || '', finalUrl: cur };
  }
  throw new Error('Too many redirects');
}

function extractOgMeta(html, baseUrl) {
  const decodeEnt = (str) => String(str || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(d+);/g, (_, n) => String.fromCharCode(Number(n)));
  const getMeta = (keys) => {
    for (const k of keys) {
      const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]+content=["']([^"']+)["']`, 'i');
      const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${k}["']`, 'i');
      const m = html.match(re1) || html.match(re2);
      if (m && m[1]) return decodeEnt(m[1].trim());
    }
    return '';
  };
  let title = getMeta(['og:title', 'twitter:title']);
  if (!title) {
    const tm = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (tm && tm[1]) title = decodeEnt(tm[1].replace(/\s+/g, ' ').trim());
  }
  const description = getMeta(['og:description', 'twitter:description', 'description']).slice(0, 220);
  const siteName = getMeta(['og:site_name']) || new URL(baseUrl).hostname.replace(/^www\./i, '');
  let image = getMeta(['og:image', 'twitter:image', 'twitter:image:src']);
  if (image) {
    try { image = new URL(image, baseUrl).toString(); } catch { image = ''; }
  }
  return {
    url: baseUrl,
    domain: new URL(baseUrl).hostname.replace(/^www\./i, ''),
    siteName: siteName.slice(0, 60),
    title: title.slice(0, 140),
    description,
    imageUrl: image ? `/api/links/image?url=${encodeURIComponent(image)}` : ''
  };
}

app.get('/api/links/preview', requireAuth, async (req, res) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!rawUrl) return res.status(400).json({ error: 'Missing url' });
  const hit = linkPreviewCache.get(rawUrl);
  if (hit && hit.exp > Date.now()) return res.json(hit.data);
  try {
    const { buf, contentType, finalUrl } = await safeProxyFetch(rawUrl, 384 * 1024);
    if (!contentType.toLowerCase().includes('text/html') && !contentType.toLowerCase().includes('application/xhtml')) {
      const domain = new URL(finalUrl).hostname.replace(/^www\./i, '');
      const minimal = { url: finalUrl, domain, siteName: domain, title: domain, description: '', imageUrl: '' };
      return res.json(minimal);
    }
    const meta = extractOgMeta(buf.toString('utf8'), finalUrl);
    if (linkPreviewCache.size > 300) linkPreviewCache.delete(linkPreviewCache.keys().next().value);
    linkPreviewCache.set(rawUrl, { data: meta, exp: Date.now() + 6 * 3600 * 1000 });
    res.json(meta);
  } catch (err) {
    const msg = String(err?.message || '');
    if (/^(Invalid URL|Unsupported scheme|Blocked )/.test(msg)) return res.status(400).json({ error: msg });
    let domain = '';
    try { domain = new URL(rawUrl).hostname.replace(/^www\./i, ''); } catch {}
    const fallback = { unavailable: true, url: rawUrl, domain, siteName: domain, title: '', description: '', imageUrl: '' };
    if (linkPreviewCache.size > 300) linkPreviewCache.delete(linkPreviewCache.keys().next().value);
    linkPreviewCache.set(rawUrl, { data: fallback, exp: Date.now() + 5 * 60 * 1000 });
    res.json(fallback);
  }
});

app.get('/api/links/image', requireAuth, async (req, res) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!rawUrl) return res.status(400).end();
  try {
    const { buf, contentType } = await safeProxyFetch(rawUrl, 2 * 1024 * 1024, 'image/*');
    const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
    if (!mime.startsWith('image/')) return res.status(415).end();
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(buf);
  } catch {
    res.status(404).end();
  }
});

// ---------- Track 6: Scheduled Messages ----------
app.get('/api/rooms/:roomId/scheduled', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const items = db.prepare(`
    SELECT * FROM scheduled_messages
    WHERE room_id = ? AND sender_id = ? AND status = 'pending'
    ORDER BY scheduled_for ASC LIMIT 50
  `).all(roomId, req.user.id);
  res.json({ scheduled: items.map((it) => ({ ...it, is_spoiler: !!it.is_spoiler, silent: !!it.silent })) });
});

app.post('/api/rooms/:roomId/schedule', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  if (!canPostInRoom(roomId, req.user)) return res.status(403).json({ error: 'Announcements channel: only Circle admins can post' });
  const content = String(req.body?.content || '').trim().slice(0, 8000);
  const scheduledFor = Number(req.body?.scheduledFor || 0);
  const nowTs = Date.now();
  if (!content) return res.status(400).json({ error: 'Message content required' });
  if (!Number.isFinite(scheduledFor) || scheduledFor < nowTs + 15000) {
    return res.status(400).json({ error: 'Pick a time at least 15 seconds in the future' });
  }
  const room = db.prepare('SELECT type FROM rooms WHERE id = ?').get(roomId);
  const mentions = room?.type === 'group' ? resolveGroupMentions(roomId, content, req.body?.mentions) : [];
  const info = db.prepare(`
    INSERT INTO scheduled_messages (room_id, sender_id, type, content, reply_to, ttl_seconds, is_spoiler, silent, mentions_json, scheduled_for, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(
    roomId,
    req.user.id,
    req.body?.msgType === 'ping' ? 'ping' : 'text',
    content,
    req.body?.replyTo ? Number(req.body.replyTo) : null,
    Math.max(0, Number(req.body?.ttlSeconds || 0)),
    req.body?.isSpoiler ? 1 : 0,
    req.body?.silent ? 1 : 0,
    JSON.stringify(mentions),
    scheduledFor,
    nowTs
  );
  io.to(`user:${req.user.id}`).emit('scheduled:refresh', { roomId });
  res.json({ ok: true, id: info.lastInsertRowid });
});

app.delete('/api/rooms/:roomId/scheduled/:schedId', requireAuth, (req, res) => {
  const { roomId, schedId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  db.prepare("DELETE FROM scheduled_messages WHERE id = ? AND room_id = ? AND sender_id = ? AND status = 'pending'")
    .run(Number(schedId), roomId, req.user.id);
  io.to(`user:${req.user.id}`).emit('scheduled:refresh', { roomId });
  res.json({ ok: true });
});

// ---------- Track 6: Group-Only In-Chat Polls ----------
app.post('/api/rooms/:roomId/polls', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  if (!canPostInRoom(roomId, req.user)) return res.status(403).json({ error: 'Announcements channel: only Circle admins can post' });
  const room = db.prepare('SELECT type FROM rooms WHERE id = ?').get(roomId);
  if (!room || room.type !== 'group') {
    return res.status(400).json({ error: 'Polls are strictly available in group & Circle chats.' });
  }
  const question = String(req.body?.question || '').trim().slice(0, 180);
  const rawOpts = Array.isArray(req.body?.options) ? req.body.options : [];
  const options = rawOpts.map((o) => String(o || '').trim().slice(0, 80)).filter(Boolean).slice(0, 8);
  if (!question || options.length < 2) {
    return res.status(400).json({ error: 'Question and at least 2 options required' });
  }
  const allowMultiple = req.body?.allowMultiple ? 1 : 0;
  const nowTs = Date.now();
  const pInfo = db.prepare('INSERT INTO polls (room_id, creator_id, question, options_json, allow_multiple, closed, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
    .run(roomId, req.user.id, question, JSON.stringify(options), allowMultiple, nowTs);
  const pollId = pInfo.lastInsertRowid;
  const payloadStr = JSON.stringify({ pollId, question });
  const mInfo = db.prepare(`
    INSERT INTO messages (room_id, sender_id, type, content, original_content, created_at)
    VALUES (?, ?, 'poll', ?, ?, ?)
  `).run(roomId, req.user.id, payloadStr, payloadStr, nowTs);
  db.prepare('UPDATE polls SET message_id = ? WHERE id = ?').run(mInfo.lastInsertRowid, pollId);

  const formatted = formatMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(mInfo.lastInsertRowid), req.user.id);
  io.to(`room:${roomId}`).emit('message:new', formatted);
  sendPushToRoom(roomId, req.user.id, { title: req.user.display_name, body: `📊 Poll: ${question}`, roomId }).catch(() => {});
  res.json({ ok: true, message: formatted });
});

app.post('/api/rooms/:roomId/polls/:pollId/vote', requireAuth, (req, res) => {
  const { roomId, pollId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const p = db.prepare('SELECT * FROM polls WHERE id = ? AND room_id = ?').get(Number(pollId), roomId);
  if (!p) return res.status(404).json({ error: 'Poll not found' });
  if (p.closed) return res.status(400).json({ error: 'Poll is closed' });
  const options = parseJsonSafe(p.options_json, []);
  const idx = Number(req.body?.optionIdx);
  if (!Number.isInteger(idx) || idx < 0 || idx >= options.length) return res.status(400).json({ error: 'Invalid option' });

  const exists = db.prepare('SELECT 1 FROM poll_votes WHERE poll_id = ? AND user_id = ? AND option_idx = ?').get(p.id, req.user.id, idx);
  if (p.allow_multiple) {
    if (exists) db.prepare('DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ? AND option_idx = ?').run(p.id, req.user.id, idx);
    else db.prepare('INSERT INTO poll_votes (poll_id, user_id, option_idx, created_at) VALUES (?, ?, ?, ?)').run(p.id, req.user.id, idx, Date.now());
  } else {
    db.prepare('DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ?').run(p.id, req.user.id);
    if (!exists) db.prepare('INSERT INTO poll_votes (poll_id, user_id, option_idx, created_at) VALUES (?, ?, ?, ?)').run(p.id, req.user.id, idx, Date.now());
  }

  if (p.message_id) {
    const msgRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(p.message_id);
    if (msgRow) {
      const basePoll = getFormattedPoll(p.id, null);
      const members = db.prepare('SELECT user_id FROM room_members WHERE room_id = ?').all(roomId);
      for (const m of members) {
        const fm = formatMessage(msgRow, m.user_id);
        io.to(`user:${m.user_id}`).emit('message:updated', fm);
      }
      return res.json({ ok: true, poll: getFormattedPoll(p.id, req.user.id), summary: basePoll });
    }
  }
  res.json({ ok: true, poll: getFormattedPoll(p.id, req.user.id) });
});

app.post('/api/rooms/:roomId/polls/:pollId/close', requireAuth, (req, res) => {
  const { roomId, pollId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const p = db.prepare('SELECT * FROM polls WHERE id = ? AND room_id = ?').get(Number(pollId), roomId);
  if (!p) return res.status(404).json({ error: 'Poll not found' });
  const member = db.prepare('SELECT role FROM room_members WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
  if (p.creator_id !== req.user.id && member?.role !== 'admin' && !req.user.is_admin) {
    return res.status(403).json({ error: 'Only poll creator or group admin can close' });
  }
  db.prepare('UPDATE polls SET closed = 1 WHERE id = ?').run(p.id);
  if (p.message_id) {
    const msgRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(p.message_id);
    if (msgRow) {
      const members = db.prepare('SELECT user_id FROM room_members WHERE room_id = ?').all(roomId);
      for (const m of members) io.to(`user:${m.user_id}`).emit('message:updated', formatMessage(msgRow, m.user_id));
    }
  }
  res.json({ ok: true });
});

// ---------- Track 6: Group Management API ----------
function isGroupAdmin(roomId, user) {
  const room = db.prepare('SELECT type, created_by FROM rooms WHERE id = ?').get(roomId);
  if (!room || room.type !== 'group') return false;
  if (user.is_admin || room.created_by === user.id) return true;
  const rm = db.prepare('SELECT role FROM room_members WHERE room_id = ? AND user_id = ?').get(roomId, user.id);
  return rm?.role === 'admin';
}

app.post('/api/rooms/:roomId/group', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const room = db.prepare('SELECT type FROM rooms WHERE id = ?').get(roomId);
  if (!room || room.type !== 'group') return res.status(400).json({ error: 'Not a group chat' });
  if (!isGroupAdmin(roomId, req.user)) return res.status(403).json({ error: 'Admin role required' });
  const name = String(req.body?.name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: 'Group name required' });
  db.prepare('UPDATE rooms SET name = ? WHERE id = ?').run(name, roomId);
  io.to(`room:${roomId}`).emit('rooms:refresh');
  res.json({ ok: true, name });
});

app.post('/api/rooms/:roomId/members/add', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isGroupAdmin(roomId, req.user)) return res.status(403).json({ error: 'Group admin role required' });
  const userIds = Array.isArray(req.body?.userIds) ? req.body.userIds.map(String) : [];
  if (!userIds.length) return res.status(400).json({ error: 'Select at least one contact' });
  const visSet = getVisibleUserIdsFor(req.user);
  if (visSet && userIds.some((uid) => !visSet.has(uid))) {
    return res.status(403).json({ error: 'You can only add contacts to groups' });
  }
  const ins = db.prepare("INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, role) VALUES (?, ?, 0, 'member')");
  let added = 0;
  for (const uid of userIds) {
    if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid)) continue;
    const r = ins.run(roomId, uid);
    if (r.changes > 0) {
      added++;
      io.to(`user:${uid}`).emit('rooms:refresh');
    }
  }
  io.to(`room:${roomId}`).emit('rooms:refresh');
  res.json({ ok: true, added });
});

app.post('/api/rooms/:roomId/members/remove', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isGroupAdmin(roomId, req.user)) return res.status(403).json({ error: 'Group admin role required' });
  const targetId = String(req.body?.userId || '').trim();
  if (!targetId || targetId === req.user.id) return res.status(400).json({ error: 'Invalid target member' });
  db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?').run(roomId, targetId);
  io.to(`user:${targetId}`).emit('rooms:refresh');
  io.to(`room:${roomId}`).emit('rooms:refresh');
  res.json({ ok: true });
});

app.post('/api/rooms/:roomId/members/role', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isGroupAdmin(roomId, req.user)) return res.status(403).json({ error: 'Group admin role required' });
  const targetId = String(req.body?.userId || '').trim();
  const role = req.body?.role === 'admin' ? 'admin' : 'member';
  if (!targetId) return res.status(400).json({ error: 'Missing userId' });
  db.prepare('UPDATE room_members SET role = ? WHERE room_id = ? AND user_id = ?').run(role, roomId, targetId);
  io.to(`room:${roomId}`).emit('rooms:refresh');
  res.json({ ok: true });
});

app.post('/api/rooms/:roomId/leave', requireAuth, (req, res) => {
  const { roomId } = req.params;
  if (!isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const room = db.prepare('SELECT type, space_id FROM rooms WHERE id = ?').get(roomId);
  if (!room || room.type !== 'group') return res.status(400).json({ error: 'Can only leave group chats' });
  if (room.space_id) return res.status(400).json({ error: 'Leave this Circle from Circle Settings instead.' });
  db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?').run(roomId, req.user.id);
  const remaining = db.prepare('SELECT user_id, role FROM room_members WHERE room_id = ?').all(roomId);
  if (remaining.length > 0 && !remaining.some((m) => m.role === 'admin')) {
    db.prepare("UPDATE room_members SET role = 'admin' WHERE room_id = ? AND user_id = ?").run(roomId, remaining[0].user_id);
  }
  io.to(`user:${req.user.id}`).emit('rooms:refresh');
  io.to(`room:${roomId}`).emit('rooms:refresh');
  res.json({ ok: true });
});

// ---------- Stage 5A: Circles (Spaces & Channels) API ----------
function emitSpaceRefresh(spaceId) {
  try {
    const members = db.prepare('SELECT user_id FROM space_members WHERE space_id = ?').all(spaceId);
    for (const m of members) {
      io.to(`user:${m.user_id}`).emit('rooms:refresh');
    }
  } catch {}
}

function joinUserSocketsToRoom(userId, roomId, requireUnlockedVault = false) {
  try {
    for (const s of io.sockets.sockets.values()) {
      if (s.user && s.user.id === userId && !s.isDuress) {
        if (requireUnlockedVault && !verifyPrivateTokenForUser(userId, s.privateToken)) continue;
        s.join(`room:${roomId}`);
      }
    }
  } catch {}
}

function leaveUserSocketsFromRoom(userId, roomId) {
  try {
    for (const s of io.sockets.sockets.values()) {
      if (s.user && s.user.id === userId) s.leave(`room:${roomId}`);
    }
  } catch {}
}

app.post('/api/spaces', requireAuth, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 40);
  const icon = String(req.body?.icon || '🌀').trim().slice(0, 8) || '🌀';
  const memberIds = Array.isArray(req.body?.memberIds) ? req.body.memberIds.map(String) : [];
  const includeAnnouncements = req.body?.includeAnnouncements !== false;
  const includeVoice = req.body?.includeVoice !== false;
  const isPrivateOrigin = !!(req.body?.isPrivate && hasPrivateVaultUnlocked(req));
  if (!name) return res.status(400).json({ error: 'Circle name is required' });

  const visSet = getVisibleUserIdsFor(req.user);
  if (visSet && memberIds.some((uid) => !visSet.has(uid))) {
    return res.status(403).json({ error: 'You can only add contacts to Circles' });
  }

  const nowTs = Date.now();
  const spaceId = `spc_${crypto.randomBytes(8).toString('hex')}`;
  const allMembers = Array.from(new Set([req.user.id, ...memberIds])).filter((uid) =>
    !!db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid)
  );

  db.prepare('INSERT INTO spaces (id, name, icon, owner_id, created_at, private_origin) VALUES (?, ?, ?, ?, ?, ?)')
    .run(spaceId, name, icon, req.user.id, nowTs, isPrivateOrigin ? 1 : 0);

  const insSpaceMem = db.prepare('INSERT OR IGNORE INTO space_members (space_id, user_id, role, is_private, joined_at) VALUES (?, ?, ?, ?, ?)');
  for (const uid of allMembers) {
    insSpaceMem.run(spaceId, uid, uid === req.user.id ? 'admin' : 'member', isPrivateOrigin ? 1 : 0, nowTs);
  }

  const defaultChannels = [
    { name: 'general', type: 'text', mode: 'standard', category: 'Text Channels', pos: 0 }
  ];
  if (includeAnnouncements) {
    defaultChannels.push({ name: 'announcements', type: 'text', mode: 'announcement', category: 'Text Channels', pos: 1 });
  }
  if (includeVoice) {
    defaultChannels.push({ name: 'Voice Lounge', type: 'voice', mode: 'standard', category: 'Voice Lounges', pos: 2 });
  }

  const insRoom = db.prepare(`
    INSERT INTO rooms (id, name, type, created_by, created_at, space_id, channel_type, channel_mode, category, position, allowed_members_json)
    VALUES (?, ?, 'group', ?, ?, ?, ?, ?, ?, ?, '[]')
  `);
  const insRoomMem = db.prepare('INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, role, is_private) VALUES (?, ?, 0, ?, ?)');

  const createdChannels = [];
  for (const ch of defaultChannels) {
    const chId = `ch_${crypto.randomBytes(8).toString('hex')}`;
    insRoom.run(chId, ch.name, req.user.id, nowTs, spaceId, ch.type, ch.mode, ch.category, ch.pos);
    for (const uid of allMembers) {
      insRoomMem.run(chId, uid, uid === req.user.id ? 'admin' : 'member', isPrivateOrigin ? 1 : 0);
      joinUserSocketsToRoom(uid, chId, isPrivateOrigin);
    }
    createdChannels.push({ id: chId, name: ch.name, channel_type: ch.type, channel_mode: ch.mode });
  }

  emitSpaceRefresh(spaceId);
  res.json({ ok: true, spaceId, channels: createdChannels });
});

app.patch('/api/spaces/:spaceId', requireAuth, (req, res) => {
  const { spaceId } = req.params;
  if (!isSpaceAdmin(spaceId, req.user)) return res.status(403).json({ error: 'Circle admin role required' });
  const sp = db.prepare('SELECT * FROM spaces WHERE id = ?').get(spaceId);
  if (!sp) return res.status(404).json({ error: 'Circle not found' });
  const name = req.body?.name !== undefined ? String(req.body.name).trim().slice(0, 40) : sp.name;
  const icon = req.body?.icon !== undefined ? (String(req.body.icon).trim().slice(0, 8) || sp.icon) : sp.icon;
  if (!name) return res.status(400).json({ error: 'Circle name required' });
  db.prepare('UPDATE spaces SET name = ?, icon = ? WHERE id = ?').run(name, icon, spaceId);
  emitSpaceRefresh(spaceId);
  res.json({ ok: true, name, icon });
});

app.post('/api/spaces/:spaceId/members/add', requireAuth, (req, res) => {
  const { spaceId } = req.params;
  if (!isSpaceAdmin(spaceId, req.user)) return res.status(403).json({ error: 'Circle admin role required' });
  const userIds = Array.isArray(req.body?.userIds) ? req.body.userIds.map(String) : [];
  if (!userIds.length) return res.status(400).json({ error: 'Select at least one contact' });
  const visSet = getVisibleUserIdsFor(req.user);
  if (visSet && userIds.some((uid) => !visSet.has(uid))) {
    return res.status(403).json({ error: 'You can only add contacts to Circles' });
  }
  const nowTs = Date.now();
  const spRow = db.prepare('SELECT private_origin FROM spaces WHERE id = ?').get(spaceId);
  const invPriv = spRow?.private_origin ? 1 : 0;
  const ins = db.prepare("INSERT OR IGNORE INTO space_members (space_id, user_id, role, is_private, joined_at) VALUES (?, ?, 'member', ?, ?)");
  let added = 0;
  for (const uid of userIds) {
    if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid)) continue;
    const r = ins.run(spaceId, uid, invPriv, nowTs);
    if (r.changes > 0) added++;
  }
  const channels = db.prepare('SELECT id, channel_mode, allowed_members_json FROM rooms WHERE space_id = ?').all(spaceId);
  for (const ch of channels) {
    syncChannelMembers(spaceId, ch.id, ch.channel_mode || 'standard', parseJsonSafe(ch.allowed_members_json, []));
    for (const uid of userIds) {
      if (isRoomMember(ch.id, uid)) joinUserSocketsToRoom(uid, ch.id, !!invPriv);
    }
  }
  emitSpaceRefresh(spaceId);
  res.json({ ok: true, added });
});

app.post('/api/spaces/:spaceId/members/remove', requireAuth, (req, res) => {
  const { spaceId } = req.params;
  if (!isSpaceAdmin(spaceId, req.user)) return res.status(403).json({ error: 'Circle admin role required' });
  const sp = db.prepare('SELECT owner_id FROM spaces WHERE id = ?').get(spaceId);
  const targetId = String(req.body?.userId || '').trim();
  if (!sp || !targetId || targetId === sp.owner_id || targetId === req.user.id) {
    return res.status(400).json({ error: 'Cannot remove Circle owner or self' });
  }
  const channels = db.prepare('SELECT id FROM rooms WHERE space_id = ?').all(spaceId);
  for (const ch of channels) {
    db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?').run(ch.id, targetId);
    leaveUserSocketsFromRoom(targetId, ch.id);
  }
  const oldProf = db.prepare('SELECT profile_avatar_path, profile_banner_path FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, targetId);
  db.prepare('DELETE FROM space_members WHERE space_id = ? AND user_id = ?').run(spaceId, targetId);
  if (oldProf?.profile_avatar_path) removeAvatarFileIfUnused(oldProf.profile_avatar_path);
  if (oldProf?.profile_banner_path) removeAvatarFileIfUnused(oldProf.profile_banner_path);
  io.to(`user:${targetId}`).emit('rooms:refresh');
  emitSpaceRefresh(spaceId);
  res.json({ ok: true });
});

app.post('/api/spaces/:spaceId/members/role', requireAuth, (req, res) => {
  const { spaceId } = req.params;
  if (!isSpaceAdmin(spaceId, req.user)) return res.status(403).json({ error: 'Circle admin role required' });
  const sp = db.prepare('SELECT owner_id FROM spaces WHERE id = ?').get(spaceId);
  const targetId = String(req.body?.userId || '').trim();
  const role = req.body?.role === 'admin' ? 'admin' : 'member';
  if (!sp || !targetId || targetId === sp.owner_id) return res.status(400).json({ error: 'Invalid target member' });
  db.prepare('UPDATE space_members SET role = ? WHERE space_id = ? AND user_id = ?').run(role, spaceId, targetId);
  const channels = db.prepare('SELECT id, channel_mode, allowed_members_json FROM rooms WHERE space_id = ?').all(spaceId);
  for (const ch of channels) {
    db.prepare('UPDATE room_members SET role = ? WHERE room_id = ? AND user_id = ?').run(role, ch.id, targetId);
    syncChannelMembers(spaceId, ch.id, ch.channel_mode || 'standard', parseJsonSafe(ch.allowed_members_json, []));
  }
  emitSpaceRefresh(spaceId);
  res.json({ ok: true });
});
app.post('/api/spaces/:spaceId/members/reassign', requireAuth, (req, res) => {
  const { spaceId } = req.params;
  if (!isSpaceAdmin(spaceId, req.user)) return res.status(403).json({ error: 'Circle admin role required' });
  const sp = db.prepare('SELECT id, owner_id, private_origin FROM spaces WHERE id = ?').get(spaceId);
  if (!sp) return res.status(404).json({ error: 'Circle not found' });
  const body = req.body || {};
  const sourceUserId = String(body.sourceUserId || '').trim();
  const mode = String(body.mode || 'user').trim();
  const cleanName = String(body.displayName || '').trim().slice(0, 50);
  if (!sourceUserId) return res.status(400).json({ error: 'Missing source member' });
  const sourceUser = db.prepare('SELECT id, username, display_name, is_placeholder FROM users WHERE id = ?').get(sourceUserId);
  const sourceSm = db.prepare('SELECT is_private, role, profile_name, profile_bio, profile_avatar_path, profile_banner_path FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, sourceUserId);
  if (!sourceUser || !sourceSm) return res.status(404).json({ error: 'Member not found in Circle' });
  if (!sourceUser.is_placeholder && sp.owner_id !== req.user.id) {
    return res.status(403).json({ error: 'Only Circle founder/owner can reassign a non-blank member' });
  }
  if (mode === 'rename_blank') {
    if (!sourceUser.is_placeholder || !cleanName) return res.status(400).json({ error: 'Enter a valid label for blank member' });
    db.prepare('UPDATE users SET display_name = ? WHERE id = ? AND is_placeholder = 1').run(cleanName, sourceUserId);
    emitSpaceRefresh(spaceId);
    return res.json({ ok: true, mode, spaceId, sourceUserId, display_name: cleanName });
  }
  let preResolvedTarget = null;
  if (mode === 'user') {
    const identifier = String(body.targetIdentifier || '').trim().replace(/^@/, '');
    if (!identifier) return res.status(400).json({ error: 'Select a user or enter @username / ID' });
    preResolvedTarget = db.prepare('SELECT id, username, display_name, is_placeholder FROM users WHERE lower(username) = lower(?) OR id = ?').get(identifier, identifier);
    if (!preResolvedTarget) return res.status(404).json({ error: 'Target user not found' });
    if (preResolvedTarget.id === sourceUserId) return res.status(400).json({ error: 'Source and target user are the same' });
  } else if (mode === 'new_blank') {
    if (!cleanName) return res.status(400).json({ error: 'Enter a label for the new blank profile' });
  } else {
    return res.status(400).json({ error: 'Invalid mode' });
  }
  const keepSource = sourceUserId === sp.owner_id ? true : Boolean(body.keepSource);
  const invPriv = !!(sp.private_origin || sourceSm.is_private);
  let targetUser = preResolvedTarget;
  let deletedPlaceholder = false;
  let movedMessages = 0;
  let ovFilesToCheck = [];
  let channelIds = [];
  const tx = db.transaction(() => {
    const nowTs = Date.now();
    if (mode === 'new_blank') {
      targetUser = createPlaceholderUserFor(req.user.id, cleanName);
    }
    const channels = db.prepare('SELECT id, channel_mode, allowed_members_json, created_by FROM rooms WHERE space_id = ?').all(spaceId);
    channelIds = channels.map((c) => c.id);
    const nextAllowedMap = new Map();
    if (channelIds.length > 0) {
      const ph = channelIds.map(() => '?').join(',');
      movedMessages = db.prepare(`UPDATE messages SET sender_id = ? WHERE sender_id = ? AND room_id IN (${ph})`).run(targetUser.id, sourceUserId, ...channelIds).changes;
      db.prepare(`UPDATE OR IGNORE reactions SET user_id = ? WHERE user_id = ? AND message_id IN (SELECT id FROM messages WHERE room_id IN (${ph}))`).run(targetUser.id, sourceUserId, ...channelIds);
      db.prepare(`DELETE FROM reactions WHERE user_id = ? AND message_id IN (SELECT id FROM messages WHERE room_id IN (${ph}))`).run(sourceUserId, ...channelIds);
      db.prepare(`UPDATE polls SET creator_id = ? WHERE creator_id = ? AND room_id IN (${ph})`).run(targetUser.id, sourceUserId, ...channelIds);
      db.prepare(`UPDATE OR IGNORE poll_votes SET user_id = ? WHERE user_id = ? AND poll_id IN (SELECT id FROM polls WHERE room_id IN (${ph}))`).run(targetUser.id, sourceUserId, ...channelIds);
      db.prepare(`DELETE FROM poll_votes WHERE user_id = ? AND poll_id IN (SELECT id FROM polls WHERE room_id IN (${ph}))`).run(sourceUserId, ...channelIds);
      db.prepare(`UPDATE expenses SET paid_by = ? WHERE paid_by = ? AND room_id IN (${ph})`).run(targetUser.id, sourceUserId, ...channelIds);
      db.prepare(`UPDATE expenses SET logged_by = ? WHERE logged_by = ? AND room_id IN (${ph})`).run(targetUser.id, sourceUserId, ...channelIds);
      db.prepare(`UPDATE expenses SET settled_by = ? WHERE settled_by = ? AND room_id IN (${ph})`).run(targetUser.id, sourceUserId, ...channelIds);
      const expenses = db.prepare(`SELECT id, split_between FROM expenses WHERE room_id IN (${ph})`).all(...channelIds);
      for (const ex of expenses) {
        try {
          const sb = parseJsonSafe(ex.split_between, []);
          if (Array.isArray(sb) && sb.includes(sourceUserId)) {
            const nextSb = Array.from(new Set([...(keepSource ? sb : sb.filter((x) => x !== sourceUserId)), targetUser.id]));
            db.prepare('UPDATE expenses SET split_between = ? WHERE id = ?').run(JSON.stringify(nextSb), ex.id);
          }
        } catch {}
      }
      db.prepare(`UPDATE room_milestones SET created_by = ? WHERE created_by = ? AND room_id IN (${ph})`).run(targetUser.id, sourceUserId, ...channelIds);
      db.prepare(`UPDATE room_vault_notes SET updated_by = ? WHERE updated_by = ? AND room_id IN (${ph})`).run(targetUser.id, sourceUserId, ...channelIds);
      db.prepare(`UPDATE scheduled_messages SET sender_id = ? WHERE sender_id = ? AND room_id IN (${ph})`).run(targetUser.id, sourceUserId, ...channelIds);
      db.prepare(`UPDATE call_logs SET caller_id = ? WHERE caller_id = ? AND room_id IN (${ph})`).run(targetUser.id, sourceUserId, ...channelIds);
      db.prepare(`UPDATE call_logs SET callee_id = ? WHERE callee_id = ? AND room_id IN (${ph})`).run(targetUser.id, sourceUserId, ...channelIds);
      db.prepare(`UPDATE rooms SET created_by = ? WHERE created_by = ? AND id IN (${ph})`).run(targetUser.id, sourceUserId, ...channelIds);
      for (const ch of channels) {
        const arr = parseJsonSafe(ch.allowed_members_json, []);
        let nextArr = Array.isArray(arr) ? arr : [];
        if (nextArr.includes(sourceUserId)) {
          nextArr = Array.from(new Set([...(keepSource ? nextArr : nextArr.filter((x) => x !== sourceUserId)), targetUser.id]));
          db.prepare('UPDATE rooms SET allowed_members_json = ? WHERE id = ?').run(JSON.stringify(nextArr), ch.id);
        }
        nextAllowedMap.set(ch.id, nextArr);
      }
    }
    const safeSpaceRole = (!targetUser.is_placeholder && sourceSm.role === 'admin') ? 'admin' : 'member';
    db.prepare('INSERT OR IGNORE INTO space_members (space_id, user_id, role, is_private, joined_at) VALUES (?, ?, ?, ?, ?)')
      .run(spaceId, targetUser.id, safeSpaceRole, invPriv ? 1 : 0, nowTs);
    const tgtSm = db.prepare('SELECT profile_name, profile_bio, profile_avatar_path, profile_banner_path FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, targetUser.id);
    if (tgtSm) {
      const nName = tgtSm.profile_name || sourceSm.profile_name || '';
      const nBio = tgtSm.profile_bio || sourceSm.profile_bio || '';
      const nAv = tgtSm.profile_avatar_path || sourceSm.profile_avatar_path || '';
      const nBn = tgtSm.profile_banner_path || sourceSm.profile_banner_path || '';
      db.prepare('UPDATE space_members SET profile_name = ?, profile_bio = ?, profile_avatar_path = ?, profile_banner_path = ? WHERE space_id = ? AND user_id = ?').run(nName, nBio, nAv, nBn, spaceId, targetUser.id);
    }
    if (!keepSource) {
      if (sourceSm.profile_avatar_path) ovFilesToCheck.push(sourceSm.profile_avatar_path);
      if (sourceSm.profile_banner_path) ovFilesToCheck.push(sourceSm.profile_banner_path);
      db.prepare('DELETE FROM space_members WHERE space_id = ? AND user_id = ?').run(spaceId, sourceUserId);
    }
    for (const ch of channels) {
      const rm = db.prepare('SELECT is_private, role FROM room_members WHERE room_id = ? AND user_id = ?').get(ch.id, sourceUserId);
      if (rm) {
        const safeRmRole = (!targetUser.is_placeholder && rm.role === 'admin') ? 'admin' : 'member';
        db.prepare('INSERT OR IGNORE INTO room_members (room_id, user_id, last_read_id, role, is_private) VALUES (?, ?, 0, ?, ?)')
          .run(ch.id, targetUser.id, safeRmRole, (invPriv || rm.is_private) ? 1 : 0);
        if (!keepSource) {
          db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?').run(ch.id, sourceUserId);
        }
      }
      syncChannelMembers(spaceId, ch.id, ch.channel_mode || 'standard', nextAllowedMap.get(ch.id) || []);
    }
    if (targetUser.id !== req.user.id) {
      db.prepare('INSERT OR IGNORE INTO user_contacts (owner_id, contact_id, created_at) VALUES (?, ?, ?)').run(req.user.id, targetUser.id, nowTs);
    }
    if (!keepSource && !!sourceUser.is_placeholder) {
      const refs = db.prepare(
        'SELECT count(*) AS c FROM space_members WHERE user_id = ? ' +
        'UNION ALL SELECT count(*) FROM room_members WHERE user_id = ? ' +
        'UNION ALL SELECT count(*) FROM messages WHERE sender_id = ? ' +
        'UNION ALL SELECT count(*) FROM expenses WHERE paid_by = ? OR logged_by = ? OR settled_by = ? ' +
        'UNION ALL SELECT count(*) FROM room_milestones WHERE created_by = ? ' +
        'UNION ALL SELECT count(*) FROM room_vault_notes WHERE updated_by = ? ' +
        'UNION ALL SELECT count(*) FROM scheduled_messages WHERE sender_id = ? ' +
        'UNION ALL SELECT count(*) FROM call_logs WHERE caller_id = ? OR callee_id = ? ' +
        'UNION ALL SELECT count(*) FROM polls WHERE creator_id = ? ' +
        'UNION ALL SELECT count(*) FROM reactions WHERE user_id = ? ' +
        'UNION ALL SELECT count(*) FROM poll_votes WHERE user_id = ?'
      ).all(
        sourceUserId, sourceUserId, sourceUserId,
        sourceUserId, sourceUserId, sourceUserId,
        sourceUserId, sourceUserId, sourceUserId,
        sourceUserId, sourceUserId,
        sourceUserId, sourceUserId, sourceUserId
      ).reduce((a, b) => a + b.c, 0);
      if (refs === 0) {
        db.prepare('DELETE FROM user_contacts WHERE contact_id = ?').run(sourceUserId);
        const ovs = db.prepare('SELECT avatar_path FROM user_avatar_overrides WHERE owner_id = ? OR viewer_id = ?').all(sourceUserId, sourceUserId);
        ovFilesToCheck = ovs.map((o) => o.avatar_path);
        db.prepare('DELETE FROM user_avatar_overrides WHERE owner_id = ? OR viewer_id = ?').run(sourceUserId, sourceUserId);
        db.prepare('DELETE FROM users WHERE id = ? AND is_placeholder = 1').run(sourceUserId);
        deletedPlaceholder = true;
      }
    }
  });
  tx();
  for (const fp of ovFilesToCheck) removeAvatarFileIfUnused(fp);
  for (const cid of channelIds) {
    if (isRoomMember(cid, targetUser.id)) joinUserSocketsToRoom(targetUser.id, cid, invPriv);
    if (!keepSource) leaveUserSocketsFromRoom(sourceUserId, cid);
  }
  io.to(`user:${targetUser.id}`).to(`user:${sourceUserId}`).emit('rooms:refresh');
  emitSpaceRefresh(spaceId);
  res.json({
    ok: true,
    mode,
    spaceId,
    sourceUserId,
    targetUser: {
      id: targetUser.id,
      username: targetUser.username,
      display_name: targetUser.display_name,
      is_placeholder: !!targetUser.is_placeholder
    },
    keptSource: keepSource,
    deletedPlaceholder,
    movedMessages
  });
});

function resolveSpaceProfileTarget(req, res) {
  const { spaceId } = req.params;
  const sp = db.prepare('SELECT id, owner_id FROM spaces WHERE id = ?').get(spaceId);
  if (!sp) { res.status(404).json({ error: 'Circle not found' }); return null; }
  const targetId = String((req.body && req.body.userId) || (req.query && req.query.userId) || req.user.id).trim();
  const sm = db.prepare('SELECT user_id, role, profile_name, profile_bio, profile_avatar_path, profile_banner_path FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, targetId);
  if (!sm) { res.status(404).json({ error: 'Member not found in Circle' }); return null; }
  const tu = db.prepare('SELECT id, is_placeholder FROM users WHERE id = ?').get(targetId);
  if (!tu) { res.status(404).json({ error: 'User not found' }); return null; }
  const canEdit = targetId === req.user.id || (isSpaceAdmin(spaceId, req.user) && (!!tu.is_placeholder || req.user.is_admin || sp.owner_id === req.user.id));
  if (!canEdit) { res.status(403).json({ error: 'Forbidden' }); return null; }
  return { spaceId, sp, targetId, sm, tu };
}

function isSafeProfileImage(file) {
  if (!file) return false;
  const okMime = String(file.mimetype || '').startsWith('image/');
  const okExt = /\.(png|jpe?g|webp|gif)$/i.test(file.originalname || file.filename || '');
  return okMime && okExt && Number(file.size || 0) <= 15 * 1024 * 1024;
}

app.post('/api/spaces/:spaceId/profile', requireAuth, (req, res) => {
  const ctx = resolveSpaceProfileTarget(req, res);
  if (!ctx) return;
  const body = req.body || {};
  const pName = body.profile_name !== undefined ? String(body.profile_name).trim().slice(0, 50) : (ctx.sm.profile_name || '');
  const pBio = body.profile_bio !== undefined ? String(body.profile_bio).trim().slice(0, 140) : (ctx.sm.profile_bio || '');
  db.prepare('UPDATE space_members SET profile_name = ?, profile_bio = ? WHERE space_id = ? AND user_id = ?').run(pName, pBio, ctx.spaceId, ctx.targetId);
  emitSpaceRefresh(ctx.spaceId);
  res.json({ ok: true, userId: ctx.targetId, profile_name: pName, profile_bio: pBio });
});

app.post('/api/spaces/:spaceId/profile/avatar', requireAuth, (req, res, next) => { req.uploadKind = 'avatar'; next(); }, upload.single('file'), (req, res) => {
  if (!isSafeProfileImage(req.file)) { if (req.file) { try { fs.unlinkSync(req.file.path); } catch {} } return res.status(400).json({ error: 'Upload a valid image (PNG/JPG/WEBP/GIF, max 15 MB)' }); }
  const ctx = resolveSpaceProfileTarget(req, res);
  if (!ctx) { try { fs.unlinkSync(req.file.path); } catch {} return; }
  const prev = ctx.sm.profile_avatar_path;
  db.prepare('UPDATE space_members SET profile_avatar_path = ? WHERE space_id = ? AND user_id = ?').run(req.file.filename, ctx.spaceId, ctx.targetId);
  if (prev && prev !== req.file.filename) removeAvatarFileIfUnused(prev);
  emitSpaceRefresh(ctx.spaceId);
  res.json({ ok: true, userId: ctx.targetId, profile_avatar_url: `/api/avatars/${encodeURIComponent(req.file.filename)}` });
});

app.delete('/api/spaces/:spaceId/profile/avatar', requireAuth, (req, res) => {
  const ctx = resolveSpaceProfileTarget(req, res);
  if (!ctx) return;
  const prev = ctx.sm.profile_avatar_path;
  db.prepare("UPDATE space_members SET profile_avatar_path = '' WHERE space_id = ? AND user_id = ?").run(ctx.spaceId, ctx.targetId);
  if (prev) removeAvatarFileIfUnused(prev);
  emitSpaceRefresh(ctx.spaceId);
  res.json({ ok: true, userId: ctx.targetId });
});

app.post('/api/spaces/:spaceId/profile/banner', requireAuth, (req, res, next) => { req.uploadKind = 'avatar'; next(); }, upload.single('file'), (req, res) => {
  if (!isSafeProfileImage(req.file)) { if (req.file) { try { fs.unlinkSync(req.file.path); } catch {} } return res.status(400).json({ error: 'Upload a valid image (PNG/JPG/WEBP/GIF, max 15 MB)' }); }
  const ctx = resolveSpaceProfileTarget(req, res);
  if (!ctx) { try { fs.unlinkSync(req.file.path); } catch {} return; }
  const prev = ctx.sm.profile_banner_path;
  db.prepare('UPDATE space_members SET profile_banner_path = ? WHERE space_id = ? AND user_id = ?').run(req.file.filename, ctx.spaceId, ctx.targetId);
  if (prev && prev !== req.file.filename) removeAvatarFileIfUnused(prev);
  emitSpaceRefresh(ctx.spaceId);
  res.json({ ok: true, userId: ctx.targetId, profile_banner_url: `/api/avatars/${encodeURIComponent(req.file.filename)}` });
});

app.delete('/api/spaces/:spaceId/profile/banner', requireAuth, (req, res) => {
  const ctx = resolveSpaceProfileTarget(req, res);
  if (!ctx) return;
  const prev = ctx.sm.profile_banner_path;
  db.prepare("UPDATE space_members SET profile_banner_path = '' WHERE space_id = ? AND user_id = ?").run(ctx.spaceId, ctx.targetId);
  if (prev) removeAvatarFileIfUnused(prev);
  emitSpaceRefresh(ctx.spaceId);
  res.json({ ok: true, userId: ctx.targetId });
});

app.post('/api/spaces/:spaceId/leave', requireAuth, (req, res) => {
  const { spaceId } = req.params;
  const sm = db.prepare('SELECT role FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, req.user.id);
  if (!sm) return res.status(403).json({ error: 'Not a member of this Circle' });
  const channels = db.prepare('SELECT id FROM rooms WHERE space_id = ?').all(spaceId);
  for (const ch of channels) {
    db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?').run(ch.id, req.user.id);
    leaveUserSocketsFromRoom(req.user.id, ch.id);
  }
  db.prepare('DELETE FROM space_members WHERE space_id = ? AND user_id = ?').run(spaceId, req.user.id);
  const sp = db.prepare('SELECT owner_id FROM spaces WHERE id = ?').get(spaceId);
  const remaining = db.prepare('SELECT user_id, role FROM space_members WHERE space_id = ? ORDER BY joined_at ASC').all(spaceId);
  if (remaining.length === 0) {
    for (const ch of channels) db.prepare('DELETE FROM rooms WHERE id = ?').run(ch.id);
    db.prepare('DELETE FROM spaces WHERE id = ?').run(spaceId);
  } else if (sp && sp.owner_id === req.user.id) {
    const nextOwner = remaining.find((m) => m.role === 'admin') || remaining[0];
    db.prepare('UPDATE spaces SET owner_id = ? WHERE id = ?').run(nextOwner.user_id, spaceId);
    db.prepare("UPDATE space_members SET role = 'admin' WHERE space_id = ? AND user_id = ?").run(spaceId, nextOwner.user_id);
  }
  io.to(`user:${req.user.id}`).emit('rooms:refresh');
  emitSpaceRefresh(spaceId);
  res.json({ ok: true });
});

app.delete('/api/spaces/:spaceId', requireAuth, (req, res) => {
  const { spaceId } = req.params;
  const sp = db.prepare('SELECT owner_id FROM spaces WHERE id = ?').get(spaceId);
  if (!sp) return res.status(404).json({ error: 'Circle not found' });
  if (sp.owner_id !== req.user.id) {
    return res.status(403).json({ error: 'Only Circle owner can delete this Circle' });
  }
  const members = db.prepare('SELECT user_id FROM space_members WHERE space_id = ?').all(spaceId);
  const channels = db.prepare('SELECT id FROM rooms WHERE space_id = ?').all(spaceId);
  for (const ch of channels) {
    for (const m of members) leaveUserSocketsFromRoom(m.user_id, ch.id);
    db.prepare('DELETE FROM room_members WHERE room_id = ?').run(ch.id);
    db.prepare('DELETE FROM rooms WHERE id = ?').run(ch.id);
  }
  db.prepare('DELETE FROM space_members WHERE space_id = ?').run(spaceId);
  db.prepare('DELETE FROM spaces WHERE id = ?').run(spaceId);
  for (const m of members) io.to(`user:${m.user_id}`).emit('rooms:refresh');
  res.json({ ok: true });
});

app.post('/api/spaces/:spaceId/channels', requireAuth, (req, res) => {
  const { spaceId } = req.params;
  if (!isSpaceAdmin(spaceId, req.user)) return res.status(403).json({ error: 'Circle admin role required' });
  const rawName = String(req.body?.name || '').trim().replace(/^#/, '').slice(0, 36);
  const channelType = req.body?.channelType === 'voice' ? 'voice' : 'text';
  const channelMode = ['standard', 'announcement', 'restricted'].includes(req.body?.channelMode)
    ? req.body.channelMode
    : 'standard';
  const category = String(req.body?.category || (channelType === 'voice' ? 'Voice Lounges' : 'Text Channels')).trim().slice(0, 32);
  const allowedIds = Array.isArray(req.body?.allowedMemberIds) ? req.body.allowedMemberIds.map(String) : [];
  if (!rawName) return res.status(400).json({ error: 'Channel name required' });

  const maxPosRow = db.prepare('SELECT MAX(position) AS mp FROM rooms WHERE space_id = ?').get(spaceId);
  const pos = Number(maxPosRow?.mp ?? -1) + 1;
  const chId = `ch_${crypto.randomBytes(8).toString('hex')}`;
  db.prepare(`
    INSERT INTO rooms (id, name, type, created_by, created_at, space_id, channel_type, channel_mode, category, position, allowed_members_json)
    VALUES (?, ?, 'group', ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(chId, rawName, req.user.id, Date.now(), spaceId, channelType, channelMode, category, pos, JSON.stringify(allowedIds));

  syncChannelMembers(spaceId, chId, channelMode, allowedIds);
  const members = db.prepare('SELECT user_id FROM room_members WHERE room_id = ?').all(chId);
  for (const m of members) joinUserSocketsToRoom(m.user_id, chId);
  emitSpaceRefresh(spaceId);
  res.json({ ok: true, channelId: chId });
});

app.patch('/api/spaces/:spaceId/channels/:roomId', requireAuth, (req, res) => {
  const { spaceId, roomId } = req.params;
  if (!isSpaceAdmin(spaceId, req.user)) return res.status(403).json({ error: 'Circle admin role required' });
  const ch = db.prepare('SELECT * FROM rooms WHERE id = ? AND space_id = ?').get(roomId, spaceId);
  if (!ch) return res.status(404).json({ error: 'Channel not found' });

  const name = req.body?.name !== undefined ? String(req.body.name).trim().replace(/^#/, '').slice(0, 36) : ch.name;
  const channelMode = ['standard', 'announcement', 'restricted'].includes(req.body?.channelMode)
    ? req.body.channelMode
    : (ch.channel_mode || 'standard');
  const category = req.body?.category !== undefined ? String(req.body.category).trim().slice(0, 32) : (ch.category || 'Channels');
  const position = req.body?.position !== undefined ? Number(req.body.position) : Number(ch.position || 0);
  const allowedIds = Array.isArray(req.body?.allowedMemberIds)
    ? req.body.allowedMemberIds.map(String)
    : parseJsonSafe(ch.allowed_members_json, []);

  if (!name) return res.status(400).json({ error: 'Channel name required' });

  db.prepare(`
    UPDATE rooms SET name = ?, channel_mode = ?, category = ?, position = ?, allowed_members_json = ?
    WHERE id = ? AND space_id = ?
  `).run(name, channelMode, category, position, JSON.stringify(allowedIds), roomId, spaceId);

  syncChannelMembers(spaceId, roomId, channelMode, allowedIds);
  const allSpaceMembers = db.prepare('SELECT user_id FROM space_members WHERE space_id = ?').all(spaceId);
  for (const sm of allSpaceMembers) {
    if (isRoomMember(roomId, sm.user_id)) joinUserSocketsToRoom(sm.user_id, roomId);
    else leaveUserSocketsFromRoom(sm.user_id, roomId);
  }
  emitSpaceRefresh(spaceId);
  res.json({ ok: true });
});

app.delete('/api/spaces/:spaceId/channels/:roomId', requireAuth, (req, res) => {
  const { spaceId, roomId } = req.params;
  if (!isSpaceAdmin(spaceId, req.user)) return res.status(403).json({ error: 'Circle admin role required' });
  const ch = db.prepare('SELECT id FROM rooms WHERE id = ? AND space_id = ?').get(roomId, spaceId);
  if (!ch) return res.status(404).json({ error: 'Channel not found' });
  const allSpaceMembers = db.prepare('SELECT user_id FROM space_members WHERE space_id = ?').all(spaceId);
  for (const sm of allSpaceMembers) leaveUserSocketsFromRoom(sm.user_id, roomId);
  db.prepare('DELETE FROM room_members WHERE room_id = ?').run(roomId);
  db.prepare('DELETE FROM rooms WHERE id = ? AND space_id = ?').run(roomId, spaceId);
  emitSpaceRefresh(spaceId);
  res.json({ ok: true });
});

// ---------- Stage 5B: Stealth Private Vault API (Zero Audit Log Trace) ----------
function requirePrivateVault(req, res, next) {
  if (!hasPrivateVaultUnlocked(req)) {
    return res.status(401).json({ error: 'Vault sealed' });
  }
  next();
}

app.get('/api/vault/status', requireAuth, (req, res) => {
  const row = db.prepare('SELECT private_vault_hash FROM users WHERE id = ?').get(req.user.id);
  const bioCount = db.prepare('SELECT COUNT(*) AS c FROM bio_locks WHERE user_id = ? AND rp_id = ? AND LENGTH(TRIM(public_key)) > 0').get(req.user.id, getBioRpId(req)).c;
  const desktopKeyConfigured = !!getAppConfig(`win_key_${req.user.id}`, '').trim();
  res.json({
    configured: !!(row && row.private_vault_hash),
    biometricCount: bioCount,
    desktopKeyConfigured
  });
});

app.post('/api/vault/setup', requireAuth, (req, res) => {
  const row = db.prepare('SELECT private_vault_hash FROM users WHERE id = ?').get(req.user.id);
  if (row && row.private_vault_hash) {
    return res.status(409).json({ error: 'Already configured' });
  }
  const kw = String(req.body?.keyword || '');
  if (!isValidPrivateKeyword(kw)) {
    return res.status(400).json({ error: 'Keyword must be 8+ chars with a letter, number, and symbol.' });
  }
  db.prepare('UPDATE users SET private_vault_hash = ? WHERE id = ?').run(hashPrivateKeyword(kw), req.user.id);
  const token = crypto.randomBytes(24).toString('hex');
  privateVaultTokens.set(token, { userId: req.user.id, sid: req.sessionToken, exp: Date.now() + 30 * 60 * 1000 });
  res.json({ ok: true, token });
});

app.post('/api/vault/reset', requireAuth, (req, res) => {
  const bioTs = recentBioVerified.get(req.user.id) || 0;
  if (Date.now() - bioTs > 120000) {
    return res.status(401).json({ error: 'Biometric or Desktop Key verification required.' });
  }
  const kw = String(req.body?.keyword || '');
  if (!isValidPrivateKeyword(kw)) {
    return res.status(400).json({ error: 'Keyword must be 8+ chars with a letter, number, and symbol.' });
  }
  recentBioVerified.delete(req.user.id);
  db.prepare('UPDATE users SET private_vault_hash = ? WHERE id = ?').run(hashPrivateKeyword(kw), req.user.id);
  const token = crypto.randomBytes(24).toString('hex');
  privateVaultTokens.set(token, { userId: req.user.id, sid: req.sessionToken, exp: Date.now() + 30 * 60 * 1000 });
  res.json({ ok: true, token });
});

app.post('/api/vault/change', requireAuth, requirePrivateVault, (req, res) => {
  const kw = String(req.body?.keyword || '');
  if (!isValidPrivateKeyword(kw)) {
    return res.status(400).json({ error: 'Keyword must be 8+ chars with a letter, number, and symbol.' });
  }
  db.prepare('UPDATE users SET private_vault_hash = ? WHERE id = ?').run(hashPrivateKeyword(kw), req.user.id);
  res.json({ ok: true });
});

app.post('/api/vault/unlock', requireAuth, (req, res) => {
  const now = Date.now();
  const fail = privateUnlockFails.get(req.user.id) || { count: 0, until: 0 };
  if (fail.until > now) {
    return res.json({ ok: false });
  }
  const row = db.prepare('SELECT private_vault_hash FROM users WHERE id = ?').get(req.user.id);
  const kw = String(req.body?.keyword || '');
  if (!row || !row.private_vault_hash || !verifyPrivateKeyword(kw, row.private_vault_hash)) {
    const nextCount = fail.count + 1;
    privateUnlockFails.set(req.user.id, { count: nextCount, until: nextCount >= 5 ? now + 60000 : 0 });
    return res.json({ ok: false });
  }
  privateUnlockFails.delete(req.user.id);
  const token = crypto.randomBytes(24).toString('hex');
  privateVaultTokens.set(token, { userId: req.user.id, sid: req.sessionToken, exp: now + 30 * 60 * 1000 });
  res.json({ ok: true, token });
});

app.post('/api/vault/seal', requireAuth, (req, res) => {
  const tok = getPrivateTokenFromReq(req);
  if (tok) privateVaultTokens.delete(tok);
  revokeUserPrivateTokens(req.user.id, req.sessionToken);
  res.json({ ok: true });
});

app.get('/api/vault/bootstrap', requireAuth, requirePrivateVault, (req, res) => {
  const { rooms, spaces } = buildRoomsAndSpacesForUser(req.user, { privateOnly: true });
  res.json({ rooms, spaces });
});

app.post('/api/vault/move', requireAuth, requirePrivateVault, (req, res) => {
  const kind = req.body?.kind === 'space' ? 'space' : 'room';
  const targetId = String(req.body?.id || '').trim();
  const isPrivate = req.body?.isPrivate ? 1 : 0;
  if (!targetId) return res.status(400).json({ error: 'Missing target id' });

  if (kind === 'space') {
    const sm = db.prepare('SELECT 1 FROM space_members WHERE space_id = ? AND user_id = ?').get(targetId, req.user.id);
    if (!sm) return res.status(403).json({ error: 'Forbidden' });
    db.prepare('UPDATE space_members SET is_private = ? WHERE space_id = ? AND user_id = ?').run(isPrivate, targetId, req.user.id);
    const channels = db.prepare('SELECT id FROM rooms WHERE space_id = ?').all(targetId);
    for (const ch of channels) {
      db.prepare('UPDATE room_members SET is_private = ? WHERE room_id = ? AND user_id = ?').run(isPrivate, ch.id, req.user.id);
      if (isPrivate) joinUserSocketsToRoom(req.user.id, ch.id, true);
      else joinUserSocketsToRoom(req.user.id, ch.id, false);
    }
  } else {
    const r = db.prepare('SELECT id, type, space_id FROM rooms WHERE id = ?').get(targetId);
    if (!r || !isRoomMember(targetId, req.user.id)) return res.status(403).json({ error: 'Forbidden' });
    if (r.type === 'saved') return res.status(400).json({ error: 'Saved Messages cannot be moved' });
    if (r.space_id) return res.status(400).json({ error: 'Move the parent Circle instead' });
    db.prepare('UPDATE room_members SET is_private = ? WHERE room_id = ? AND user_id = ?').run(isPrivate, targetId, req.user.id);
    if (isPrivate) joinUserSocketsToRoom(req.user.id, targetId, true);
    else joinUserSocketsToRoom(req.user.id, targetId, false);
  }

  io.to(`user:${req.user.id}`).emit('rooms:refresh');
  res.json({ ok: true, isPrivate: !!isPrivate });
});

// ---------- Stage 5C: Metadata-Only Admin Rooms & Purge ----------
function verifyAdminDevKeyRaw(rawKey) {
  const key = String(rawKey || '').trim();
  if (!key) return false;
  const envKey = String(process.env.ADMIN_DEV_KEY || '').trim();
  const dbHash = getAppConfig('admin_dev_key_hash', '').trim();
  const expectedHash = dbHash || (envKey ? hashDevKey(envKey) : '');
  if (!expectedHash) return false;
  const providedHash = hashDevKey(key);
  const a = Buffer.from(expectedHash, 'hex');
  const b = Buffer.from(providedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function computeRoomDiskBytes(roomId) {
  const row = db.prepare('SELECT COALESCE(SUM(file_size), 0) AS bytes FROM messages WHERE room_id = ? AND file_path IS NOT NULL').get(roomId);
  return Number(row?.bytes || 0);
}

function purgeRoomCore(roomId) {
  const mediaFiles = db.prepare('SELECT file_path, poster_url, view_once, type FROM messages WHERE room_id = ? AND file_path IS NOT NULL').all(roomId);
  const roomRow = db.prepare('SELECT wallpaper_path FROM rooms WHERE id = ?').get(roomId);
  const memberIds = db.prepare('SELECT user_id FROM room_members WHERE room_id = ?').all(roomId).map((r) => r.user_id);

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM poll_votes WHERE poll_id IN (SELECT id FROM polls WHERE room_id = ?)').run(roomId);
    db.prepare('DELETE FROM polls WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE room_id = ?)').run(roomId);
    db.prepare('DELETE FROM scheduled_messages WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM expenses WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM room_vault_notes WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM room_milestones WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM room_memory_labels WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM room_memory_hidden WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM n1d_bucket_list WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM n1d_room_auras WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM n1d_used_prompts WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM chalchitra_progress WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM call_logs WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM messages WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM room_members WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM rooms WHERE id = ?').run(roomId);
  });
  tx();

  for (const mf of mediaFiles) {
    const base = path.basename(String(mf.file_path || ''));
    if (!base) continue;
    const stillUsed = db.prepare('SELECT 1 FROM messages WHERE file_path = ? LIMIT 1').get(mf.file_path);
    if (!stillUsed) {
      const targetDir = mf.view_once ? VIEW_ONCE_DIR : MEDIA_DIR;
      try { const p = path.join(targetDir, base); if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
    }
    if (mf.poster_url && !String(mf.poster_url).startsWith('__')) {
      try { const pp = path.join(POSTERS_DIR, path.basename(mf.poster_url)); if (fs.existsSync(pp)) fs.unlinkSync(pp); } catch {}
    }
  }
  if (roomRow?.wallpaper_path && !String(roomRow.wallpaper_path).startsWith('live:')) {
    const wpBase = path.basename(String(roomRow.wallpaper_path));
    const stillWp = db.prepare('SELECT 1 FROM rooms WHERE wallpaper_path = ? LIMIT 1').get(roomRow.wallpaper_path);
    if (!stillWp) {
      try { const p = path.join(THEMES_DIR, wpBase); if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
    }
  }

  activePanicRooms.delete(roomId);
  roomGames.delete(roomId);
  roomWatchState.delete(roomId);
  if (typeof voiceLoungeRooms !== 'undefined') voiceLoungeRooms.delete(roomId);
  for (const uid of memberIds) {
    leaveUserSocketsFromRoom(uid, roomId);
    io.to(`user:${uid}`).emit('rooms:refresh');
  }
}

app.get('/api/admin/rooms', requireAuth, requireDevAdmin, (req, res) => {
  const standaloneRows = db.prepare(`
    SELECT r.id, r.name, r.type, r.created_at
    FROM rooms r
    WHERE (r.space_id IS NULL OR r.space_id = '')
    ORDER BY r.created_at DESC
  `).all();

  const rooms = standaloneRows.map((r) => {
    const members = db.prepare(`
      SELECT u.display_name, u.username
      FROM room_members rm JOIN users u ON u.id = rm.user_id
      WHERE rm.room_id = ?
    `).all(r.id);
    const msgCount = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE room_id = ?').get(r.id).c;
    const bytes = computeRoomDiskBytes(r.id);
    const label = r.type === 'dm'
      ? `DM · ${members.map((m) => m.display_name || m.username).join(' ↔ ') || r.id}`
      : r.type === 'saved'
      ? `Saved · ${members[0]?.display_name || r.id}`
      : r.name;
    return {
      id: r.id,
      name: label,
      type: r.type,
      memberCount: members.length,
      msgCount,
      bytes,
      createdAt: r.created_at
    };
  });

  const spaceRows = db.prepare('SELECT * FROM spaces ORDER BY created_at DESC').all();
  const spaces = spaceRows.map((sp) => {
    const memberCount = db.prepare('SELECT COUNT(*) AS c FROM space_members WHERE space_id = ?').get(sp.id).c;
    const owner = db.prepare('SELECT display_name, username FROM users WHERE id = ?').get(sp.owner_id);
    const chRows = db.prepare('SELECT id, name, channel_type, channel_mode FROM rooms WHERE space_id = ? ORDER BY position ASC').all(sp.id);
    let msgCount = 0;
    let bytes = 0;
    const channels = chRows.map((ch) => {
      const mc = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE room_id = ?').get(ch.id).c;
      const b = computeRoomDiskBytes(ch.id);
      msgCount += mc;
      bytes += b;
      return { id: ch.id, name: ch.name, channel_type: ch.channel_type || 'text', channel_mode: ch.channel_mode || 'standard', msgCount: mc, bytes: b };
    });
    return {
      id: sp.id,
      name: sp.name,
      icon: sp.icon || '🌀',
      ownerName: owner?.display_name || owner?.username || 'User',
      memberCount,
      channelCount: channels.length,
      msgCount,
      bytes,
      createdAt: sp.created_at,
      channels
    };
  });

  res.json({ rooms, spaces });
});

app.post('/api/admin/rooms/:roomId/purge', requireAuth, requireDevAdmin, (req, res) => {
  const { roomId } = req.params;
  if (String(req.body?.confirmText || '').trim() !== 'DELETE') {
    return res.status(400).json({ error: 'Type DELETE exactly to confirm room purge.' });
  }
  if (!verifyAdminDevKeyRaw(req.body?.adminKey)) {
    logSecurityAudit(req, req.user, 'admin_purge_denied', `Invalid key for room ${roomId}`);
    return res.status(403).json({ error: 'Invalid AlphaNumeric Developer Key.' });
  }
  const room = db.prepare('SELECT id, name, type, space_id FROM rooms WHERE id = ?').get(roomId);
  if (!room) return res.status(404).json({ error: 'Room not found' });
  if (room.type === 'saved') return res.status(400).json({ error: 'Personal Saved Messages vaults cannot be purged.' });
  purgeRoomCore(roomId);
  logSecurityAudit(req, req.user, 'admin_purge_room', `Purged ${room.type} ${room.name} (${roomId})`);
  res.json({ ok: true });
});

app.post('/api/admin/spaces/:spaceId/purge', requireAuth, requireDevAdmin, (req, res) => {
  const { spaceId } = req.params;
  if (String(req.body?.confirmText || '').trim() !== 'DELETE') {
    return res.status(400).json({ error: 'Type DELETE exactly to confirm Circle purge.' });
  }
  if (!verifyAdminDevKeyRaw(req.body?.adminKey)) {
    logSecurityAudit(req, req.user, 'admin_purge_denied', `Invalid key for Circle ${spaceId}`);
    return res.status(403).json({ error: 'Invalid AlphaNumeric Developer Key.' });
  }
  const sp = db.prepare('SELECT id, name FROM spaces WHERE id = ?').get(spaceId);
  if (!sp) return res.status(404).json({ error: 'Circle not found' });
  const members = db.prepare('SELECT user_id FROM space_members WHERE space_id = ?').all(spaceId).map((r) => r.user_id);
  const channels = db.prepare('SELECT id FROM rooms WHERE space_id = ?').all(spaceId);
  for (const ch of channels) purgeRoomCore(ch.id);
  db.prepare('DELETE FROM space_members WHERE space_id = ?').run(spaceId);
  db.prepare('DELETE FROM spaces WHERE id = ?').run(spaceId);
  for (const uid of members) io.to(`user:${uid}`).emit('rooms:refresh');
  logSecurityAudit(req, req.user, 'admin_purge_space', `Purged Circle ${sp.name} (${spaceId})`);
  res.json({ ok: true });
});


// ---------- Server-Side NSFW Media Guard (Alira-full + Alira-lean + Web, New & Old Media) ----------
const NSFW_MODEL_PATH = process.env.NSFW_MODEL_PATH || '/app/models/nsfw.tflite';
let _nsfwProc = null;
let _nsfwReqSeq = 0;
let _nsfwBuf = '';
const _nsfwPending = new Map();
const _nsfwQueue = [];
let _nsfwRunning = false;

function ensureNsfwWorker() {
  if (_nsfwProc && !_nsfwProc.killed) return _nsfwProc;
  if (!fs.existsSync(NSFW_MODEL_PATH) || !fs.existsSync(path.join(__dirname, 'nsfw-worker.py'))) return null;
  try {
    const proc = spawn('python3', [path.join(__dirname, 'nsfw-worker.py')], {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...process.env, NSFW_MODEL_PATH }
    });
    _nsfwBuf = '';
    proc.stdout.on('data', (chunk) => {
      _nsfwBuf += chunk.toString('utf8');
      let nl;
      while ((nl = _nsfwBuf.indexOf('\n')) >= 0) {
        const line = _nsfwBuf.slice(0, nl).trim();
        _nsfwBuf = _nsfwBuf.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          const fn = _nsfwPending.get(msg.id);
          if (fn) { _nsfwPending.delete(msg.id); fn(msg); }
        } catch {}
      }
    });
    proc.on('exit', () => {
      _nsfwProc = null;
      for (const [, fn] of _nsfwPending) { try { fn({ ok: false, sensitive: false }); } catch {} }
      _nsfwPending.clear();
    });
    _nsfwProc = proc;
    return proc;
  } catch {
    return null;
  }
}

function classifyFileNsfw(filePath, kind) {
  return new Promise((resolve) => {
    const proc = ensureNsfwWorker();
    if (!proc) return resolve({ ok: false, sensitive: false });
    const id = ++_nsfwReqSeq;
    const timer = setTimeout(() => {
      if (_nsfwPending.has(id)) {
        _nsfwPending.delete(id);
        resolve({ ok: false, sensitive: false });
      }
    }, kind === 'video' ? 45000 : 18000);
    _nsfwPending.set(id, (res) => { clearTimeout(timer); resolve(res); });
    try {
      proc.stdin.write(JSON.stringify({ id, path: filePath, kind }) + '\n');
    } catch {
      clearTimeout(timer);
      _nsfwPending.delete(id);
      resolve({ ok: false, sensitive: false });
    }
  });
}

function enqueueNsfwScan(msgId) {
  const idNum = Number(msgId);
  if (!Number.isInteger(idNum) || idNum <= 0) return;
  if (_nsfwQueue.includes(idNum)) return;
  _nsfwQueue.push(idNum);
  drainNsfwQueue().catch(() => {});
}

async function drainNsfwQueue() {
  if (_nsfwRunning) return;
  _nsfwRunning = true;
  try {
    while (_nsfwQueue.length > 0) {
      const idNum = _nsfwQueue.shift();
      try {
        const row = db.prepare('SELECT id, room_id, type, file_path, file_mime, view_once, deleted_at, nsfw_checked FROM messages WHERE id = ?').get(idNum);
        if (!row || row.deleted_at || row.view_once || !row.file_path || row.nsfw_checked) continue;
        const mime = String(row.file_mime || '').toLowerCase();
        const isImg = mime.startsWith('image/') && mime !== 'image/svg+xml';
        const isVid = mime.startsWith('video/');
        if (!isImg && !isVid) {
          db.prepare('UPDATE messages SET nsfw_checked = 1 WHERE id = ?').run(row.id);
          continue;
        }
        const safePath = path.join(MEDIA_DIR, path.basename(row.file_path));
        if (!fs.existsSync(safePath)) {
          db.prepare('UPDATE messages SET nsfw_checked = 1 WHERE id = ?').run(row.id);
          continue;
        }
        const res = await classifyFileNsfw(safePath, isVid ? 'video' : 'image');
        if (res && res.ok) {
          const flag = res.sensitive ? 1 : 0;
          db.prepare('UPDATE messages SET nsfw_flag = ?, nsfw_checked = 1 WHERE id = ?').run(flag, row.id);
          if (flag === 1) {
            const updated = db.prepare('SELECT * FROM messages WHERE id = ?').get(row.id);
            if (updated) io.to(`room:${row.room_id}`).emit('message:updated', formatMessage(updated));
          }
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
  } finally {
    _nsfwRunning = false;
  }
}

async function backfillUncheckedNsfwMedia(limit = 200) {
  if (!fs.existsSync(NSFW_MODEL_PATH)) return { queued: 0, modelReady: false };
  const rows = db.prepare(`
    SELECT id FROM messages
    WHERE deleted_at IS NULL AND COALESCE(view_once, 0) = 0
      AND file_path IS NOT NULL AND file_path != ''
      AND COALESCE(nsfw_checked, 0) = 0
      AND (file_mime LIKE 'image/%' OR file_mime LIKE 'video/%')
    ORDER BY id DESC LIMIT ?
  `).all(Math.max(1, Math.min(1000, Number(limit) || 200)));
  for (const r of rows) _nsfwQueue.push(r.id);
  drainNsfwQueue().catch(() => {});
  return { queued: rows.length, modelReady: true };
}

app.post('/api/admin/backfill-nsfw', requireAuth, requireDevAdmin, async (req, res) => {
  const r = await backfillUncheckedNsfwMedia(req.body?.limit || 500);
  res.json({ ok: true, ...r });
});

setTimeout(() => { backfillUncheckedNsfwMedia(250).catch(() => {}); }, 20000);

app.post('/api/admin/backfill-video-posters', requireAuth, requireDevAdmin, async (req, res) => {
  const r = await backfillMissingVideoPosters(120);
  res.json({ ok: true, ...r });
});

setTimeout(() => { backfillMissingVideoPosters(60).catch(() => {}); }, 4000);

// === [ANCHOR:SERVER_ROUTES] ===
// ---------- HTTP + Socket.IO ----------
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e7 });

io.use((socket, next) => {
  const cookies = parseCookies(socket.handshake.headers.cookie);
  const user = getSessionUser(cookies.samvaad_sid);
  if (!user) return next(new Error('Unauthorized'));
  socket.user = user;
  socket.isDuress = !!(user && user._is_duress);
  next();
});

function broadcastOnline() {
  const onlineIds = Array.from(onlineUsers.keys());
  for (const s of io.sockets.sockets.values()) {
    if (!s.user || s.isDuress) continue;
    if (s.user.is_admin) {
      s.emit('presence:update', onlineIds);
    } else {
      const vis = getVisibleUserIdsFor(s.user);
      s.emit('presence:update', onlineIds.filter((id) => vis.has(id)));
    }
  }
}

// Disappearing message sweeper + Scheduled message delivery loop
setInterval(() => {
  const nowTs = Date.now();
  const expired = db.prepare(`SELECT * FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ? AND expired_notified = 0`).all(nowTs);
  if (expired.length) {
    const mark = db.prepare(`UPDATE messages SET expired_notified = 1 WHERE id = ?`);
    for (const row of expired) {
      mark.run(row.id);
      io.to(`room:${row.room_id}`).emit('message:updated', formatMessage(row));
    }
  }

  try {
    const due = db.prepare("SELECT * FROM scheduled_messages WHERE status = 'pending' AND scheduled_for <= ? ORDER BY scheduled_for ASC LIMIT 30").all(nowTs);
    if (due.length) {
      const markSent = db.prepare("UPDATE scheduled_messages SET status = 'sent' WHERE id = ?");
      const insMsg = db.prepare(`
        INSERT INTO messages (room_id, sender_id, type, content, original_content, view_once, viewed, reply_to, expires_at, ttl_seconds, is_spoiler, silent, mentions_json, created_at)
        VALUES (?, ?, ?, ?, ?, 0, 0, ?, NULL, ?, ?, ?, ?, ?)
      `);
      for (const job of due) {
        markSent.run(job.id);
        if (!isRoomMember(job.room_id, job.sender_id)) continue;
        const sender = db.prepare('SELECT id, display_name FROM users WHERE id = ?').get(job.sender_id);
        const info = insMsg.run(
          job.room_id,
          job.sender_id,
          job.type || 'text',
          job.content,
          job.content,
          job.reply_to || null,
          Number(job.ttl_seconds || 0),
          job.is_spoiler ? 1 : 0,
          job.silent ? 1 : 0,
          job.mentions_json || '[]',
          nowTs
        );
        const formatted = formatMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid));
        io.to(`room:${job.room_id}`).emit('message:new', formatted);
        io.to(`user:${job.sender_id}`).emit('scheduled:refresh', { roomId: job.room_id });
        const mentions = parseJsonSafe(job.mentions_json, []);
        sendPushToRoom(
          job.room_id,
          job.sender_id,
          { title: sender ? sender.display_name : 'Samvaad', body: job.is_spoiler ? 'Sent a spoiler message' : String(job.content || '').slice(0, 120), roomId: job.room_id, silent: !!job.silent },
          mentions
        ).catch(() => {});
      }
    }
  } catch (e) { console.error('Scheduled loop error:', e); }
}, 10000);

// Track active call log IDs per pair
const roomGames = new Map();
const SNAKES_MAP = { 27: 5, 40: 3, 43: 18, 54: 31, 66: 45, 76: 58, 89: 53, 99: 41 };
const LADDERS_MAP = { 4: 25, 13: 46, 33: 49, 42: 63, 50: 69, 62: 81, 74: 92 };
const LUDO_STARTS = [0, 9, 18, 27];
const LUDO_SAFE = new Set([0, 6, 9, 15, 18, 24, 27, 33]);
const PLAYER_COLORS = ['#f59e0b', '#38bdf8', '#10b981', '#f43f5e'];

function createGameState(roomId, gameType, hostUser, vsBot) {
  const players = [{ id: hostUser.id, name: hostUser.display_name, color: PLAYER_COLORS[0], isBot: false }];
  if (vsBot) players.push({ id: '__bot__', name: 'Samvaad Bot', color: PLAYER_COLORS[1], isBot: true });
  const base = { roomId, gameType, players, turnIdx: 0, winner: null, lastRoll: null, log: `${hostUser.display_name} started ${gameType === 'ttt' ? 'Tic-Tac-Toe' : (gameType === 'snakes' ? 'Snakes & Ladders' : 'Ludo')}!`, updatedAt: Date.now() };
  if (gameType === 'ttt') return { ...base, board: Array(9).fill(null) };
  if (gameType === 'snakes') {
    const pos = {}; players.forEach((p) => { pos[p.id] = 1; });
    return { ...base, pos, snakes: SNAKES_MAP, ladders: LADDERS_MAP };
  }
  const tokens = {};
  players.forEach((p) => { tokens[p.id] = [-1, -1]; }); // -1=base, 0..27=track steps, 28..31=home stretch, 32=finished
  return { ...base, tokens, pendingRoll: null };
}

function checkTttWin(b) {
  const lines = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
  for (const [a, c, d] of lines) if (b[a] && b[a] === b[c] && b[a] === b[d]) return b[a];
  return b.every(Boolean) ? 'DRAW' : null;
}

function ludoGlobalIdx(pIdx, step) {
  if (step < 0 || step >= 35) return -1;
  return (LUDO_STARTS[pIdx % 4] + step) % 36;
}

function runBotTurnIfNeeded(roomId) {
  const g = roomGames.get(roomId);
  if (!g || g.winner) return;
  const cur = g.players[g.turnIdx];
  if (!cur || !cur.isBot) return;
  setTimeout(() => {
    const curG = roomGames.get(roomId);
    if (!curG || curG.winner || curG.players[curG.turnIdx]?.id !== '__bot__') return;
    if (curG.gameType === 'ttt') {
      const empty = curG.board.map((v, i) => v === null ? i : -1).filter((i) => i >= 0);
      if (empty.length) applyGameAction(curG, '__bot__', { cell: empty[Math.floor(Math.random() * empty.length)] });
    } else if (curG.gameType === 'snakes') {
      applyGameAction(curG, '__bot__', { type: 'roll' });
    } else if (curG.gameType === 'ludo') {
      if (!curG.pendingRoll) {
        applyGameAction(curG, '__bot__', { type: 'roll' });
        if (curG.pendingRoll && !curG.winner && curG.players[curG.turnIdx]?.id === '__bot__') {
          const toks = curG.tokens['__bot__'] || [-1, -1];
          const movable = toks.map((st, idx) => ((st === -1 && curG.pendingRoll === 6) || (st >= 0 && st + curG.pendingRoll <= 38)) ? idx : -1).filter((x) => x >= 0);
          if (movable.length) applyGameAction(curG, '__bot__', { type: 'move', tokenIdx: movable[0] });
        }
      }
    }
    io.to(`room:${roomId}`).emit('game:state', curG);
    runBotTurnIfNeeded(roomId);
  }, 650);
}

function applyGameAction(g, actorId, action) {
  if (!g || g.winner) return false;
  const cur = g.players[g.turnIdx];
  if (!cur || cur.id !== actorId) return false;

  if (g.gameType === 'ttt') {
    const idx = Number(action.cell);
    if (g.players.length < 2 || idx < 0 || idx > 8 || g.board[idx] !== null) return false;
    const sym = g.turnIdx === 0 ? 'X' : 'O';
    g.board[idx] = sym;
    const w = checkTttWin(g.board);
    if (w === 'DRAW') { g.winner = 'DRAW'; g.log = "It's a Draw! 🤝"; }
    else if (w) { g.winner = cur.name; g.log = `🏆 ${cur.name} wins Tic-Tac-Toe!`; }
    else { g.turnIdx = (g.turnIdx + 1) % g.players.length; g.log = `${g.players[g.turnIdx].name}'s turn`; }
    g.updatedAt = Date.now();
    return true;
  }

  if (g.gameType === 'snakes') {
    const roll = 1 + Math.floor(Math.random() * 6);
    g.lastRoll = roll;
    let p = g.pos[cur.id] || 1;
    let msg = `${cur.name} rolled ${roll}`;
    if (p + roll <= 100) {
      p += roll;
      if (g.ladders[p]) { msg += ` & climbed ladder ${p}→${g.ladders[p]}! 🪜`; p = g.ladders[p]; }
      else if (g.snakes[p]) { msg += ` & hit snake ${p}→${g.snakes[p]}! 🐍`; p = g.snakes[p]; }
      g.pos[cur.id] = p;
    } else {
      msg += ` (needs exact ${100 - p})`;
    }
    if (p >= 100) { g.winner = cur.name; g.log = `🏆 ${cur.name} reached 100 and WON!`; }
    else {
      if (roll !== 6) g.turnIdx = (g.turnIdx + 1) % g.players.length;
      else msg += ' • Bonus turn!';
      g.log = msg;
    }
    g.updatedAt = Date.now();
    return true;
  }

  if (g.gameType === 'ludo') {
    const toks = g.tokens[cur.id];
    if (action.type === 'roll') {
      if (g.pendingRoll) return false;
      const roll = 1 + Math.floor(Math.random() * 6);
      g.lastRoll = roll;
      const canMove = toks.some((st) => (st === -1 && roll === 6) || (st >= 0 && st < 38 && st + roll <= 38));
      if (!canMove) {
        g.pendingRoll = null;
        g.turnIdx = (g.turnIdx + 1) % g.players.length;
        g.log = `${cur.name} rolled ${roll} (no moves) → ${g.players[g.turnIdx].name}'s turn`;
      } else {
        g.pendingRoll = roll;
        g.log = `${cur.name} rolled ${roll} — tap a highlighted token!`;
      }
      g.updatedAt = Date.now();
      return true;
    }
    if (action.type === 'move' && g.pendingRoll) {
      const ti = Number(action.tokenIdx);
      if (ti !== 0 && ti !== 1) return false;
      const roll = g.pendingRoll;
      const st = toks[ti];
      let nextSt = st;
      if (st === -1 && roll === 6) nextSt = 0;
      else if (st >= 0 && st < 38 && st + roll <= 38) nextSt = st + roll;
      else return false;
      toks[ti] = nextSt;
      g.pendingRoll = null;
      let captured = false;
      if (nextSt >= 0 && nextSt < 35) {
        const gIdx = ludoGlobalIdx(g.turnIdx, nextSt);
        if (!LUDO_SAFE.has(gIdx)) {
          g.players.forEach((op, oi) => {
            if (oi === g.turnIdx) return;
            const oToks = g.tokens[op.id];
            oToks.forEach((ost, oti) => {
              if (ost >= 0 && ost < 35 && ludoGlobalIdx(oi, ost) === gIdx) { oToks[oti] = -1; captured = true; }
            });
          });
        }
      }
      if (toks.every((x) => x === 38)) {
        g.winner = cur.name;
        g.log = `🏆 ${cur.name} brought all tokens Home and WON Ludo!`;
      } else {
        const bonus = roll === 6 || captured || nextSt === 38;
        if (!bonus) g.turnIdx = (g.turnIdx + 1) % g.players.length;
        g.log = captured ? `💥 ${cur.name} captured a token! Bonus roll!` : (bonus ? `🎲 ${cur.name} gets a bonus roll!` : `${g.players[g.turnIdx].name}'s turn`);
      }
      g.updatedAt = Date.now();
      return true;
    }
  }
  return false;
}

const activeCalls = new Map(); // sorted pair key -> { callId, acceptedAt, callerId, calleeId, callerName, callerAvatar, roomId, callType, startedAt }

io.on('connection', (socket) => {
  const user = socket.user;
  if (socket.isDuress) {
    socket._appVisible = false;
    socket.emit("presence:update", []);
    socket.on("app:visibility", () => {});
    return;
  }
  if (!onlineUsers.has(user.id)) onlineUsers.set(user.id, new Set());
  onlineUsers.get(user.id).add(socket.id);
  db.prepare(`UPDATE users SET last_seen = ? WHERE id = ?`).run(Date.now(), user.id);

  socket._appVisible = true;
  socket.join(`user:${user.id}`);
  socket.on('app:visibility', ({ visible } = {}) => { socket._appVisible = !!visible; });
  for (const r of db.prepare(`SELECT room_id FROM room_members WHERE user_id = ?`).all(user.id)) {
    if (isRoomMember(r.room_id, user.id) && !isUserRoomPrivate(r.room_id, user.id)) {
      socket.join(`room:${r.room_id}`);
    }
  }
  broadcastOnline();

  const watchSnapshot = {};
  for (const r of db.prepare('SELECT room_id FROM room_members WHERE user_id = ?').all(user.id)) {
    const st = getRoomWatchSnapshot(r.room_id);
    if (st.active) watchSnapshot[r.room_id] = st;
  }
  socket.emit('n1d:watch:presence:all', watchSnapshot);

  const nowWake = Date.now();
  for (const [pk, ac] of activeCalls.entries()) {
    if (!ac.acceptedAt && ac.calleeId === user.id) {
      if (nowWake - Number(ac.startedAt || 0) < 45000) {
        socket.emit('call:incoming', {
          fromUserId: ac.callerId,
          fromName: ac.callerName,
          fromAvatar: ac.callerAvatar || null,
          roomId: ac.roomId || null,
          callType: ac.callType || 'audio'
        });
      } else {
        activeCalls.delete(pk);
      }
    }
  }

  socket.on('room:join', (roomId) => {
    const rid = String(roomId);
    if (!isRoomMember(rid, user.id)) return;
    if (isUserRoomPrivate(rid, user.id) && !verifyPrivateTokenForUser(user.id, socket.privateToken)) return;
    socket.join(`room:${rid}`);
  });

  socket.on('message:send', ({ roomId, content, replyTo, ttlSeconds, isSpoiler, msgType, viewOnce, silent, mentions }, cb) => {
    const mType = msgType === 'ping' ? 'ping' : (msgType === 'wish' ? 'wish' : (msgType === 'location' ? 'location' : 'text'));
    const text = String(content || '').trim().slice(0, 8000);
    if (!text || !isRoomMember(String(roomId), user.id)) return cb && cb({ error: 'Invalid' });
    if (!canPostInRoom(String(roomId), user)) return cb && cb({ error: 'Announcements channel: only Circle admins can post' });
    const nowTs = Date.now();
    const ttl = Math.max(0, Number(ttlSeconds || 0));
    const isVo = (viewOnce && mType === 'text') ? 1 : 0;
    const isSilent = silent ? 1 : 0;
    const room = db.prepare('SELECT type FROM rooms WHERE id = ?').get(String(roomId));
    const resolvedMentions = room?.type === 'group' ? resolveGroupMentions(String(roomId), text, mentions) : [];

    const info = db.prepare(`
      INSERT INTO messages (room_id, sender_id, type, content, original_content, view_once, viewed, reply_to, expires_at, ttl_seconds, is_spoiler, silent, mentions_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, ?, ?, ?)
    `).run(roomId, user.id, mType, text, text, isVo, replyTo ? Number(replyTo) : null, ttl, isSpoiler ? 1 : 0, isSilent, JSON.stringify(resolvedMentions), nowTs);

    const formatted = formatMessage(db.prepare(`SELECT * FROM messages WHERE id = ?`).get(info.lastInsertRowid));
    io.to(`room:${roomId}`).emit('message:new', formatted);
    const pushPreview = mType === 'wish' ? '🎫 Sent a Golden Wish voucher' : (mType === 'location' ? '📍 Shared a Safe Location Check-In' : (isVo ? 'Sent a 1x View-Once message' : (isSpoiler ? 'Sent a spoiler message' : text.slice(0, 120))));
    sendPushToRoom(roomId, user.id, { title: user.display_name, body: pushPreview, roomId, silent: !!isSilent }, resolvedMentions).catch(() => {});
    if (cb) cb({ ok: true, message: formatted });
  });

  socket.on('message:edit', ({ messageId, content }) => {
    const text = String(content || '').trim().slice(0, 8000);
    const msg = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(messageId));
    if (!msg || !text || msg.sender_id !== user.id || msg.deleted_at || msg.view_once) return;
    const history = parseJsonSafe(msg.edit_history, []);
    history.push({ prev: msg.content, editedAt: Date.now() });
    db.prepare(`UPDATE messages SET content = ?, edit_history = ?, edited_at = ? WHERE id = ?`)
      .run(text, JSON.stringify(history), Date.now(), msg.id);
    io.to(`room:${msg.room_id}`).emit('message:updated', formatMessage(db.prepare(`SELECT * FROM messages WHERE id = ?`).get(msg.id)));
  });

  socket.on('message:delete', ({ messageId }) => {
    const msg = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(messageId));
    if (!msg || !isRoomMember(msg.room_id, user.id)) return;
    if (msg.sender_id !== user.id && !user.is_admin) return;
    db.prepare(`UPDATE messages SET deleted_at = ?, deleted_by = ?, pinned = 0 WHERE id = ?`).run(Date.now(), user.id, msg.id);
    io.to(`room:${msg.room_id}`).emit('message:updated', formatMessage(db.prepare(`SELECT * FROM messages WHERE id = ?`).get(msg.id)));
  });

  socket.on('message:pin', ({ messageId }) => {
    const msg = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(messageId));
    if (!msg || !isRoomMember(msg.room_id, user.id) || msg.deleted_at || msg.view_once) return;
    const nextPin = msg.pinned ? 0 : 1;
    db.prepare(`UPDATE messages SET pinned = ?, pinned_by = ?, pinned_at = ? WHERE id = ?`)
      .run(nextPin, nextPin ? user.id : null, nextPin ? Date.now() : null, msg.id);
    io.to(`room:${msg.room_id}`).emit('message:updated', formatMessage(db.prepare(`SELECT * FROM messages WHERE id = ?`).get(msg.id)));
  });

  socket.on('message:react', ({ messageId, emoji }) => {
    const msg = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(messageId));
    if (!msg || !isRoomMember(msg.room_id, user.id) || msg.deleted_at) return;
    const cleanEmoji = String(emoji || '').slice(0, 8);
    if (!cleanEmoji) return;
    const exists = db.prepare(`SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?`).get(msg.id, user.id, cleanEmoji);
    if (exists) db.prepare(`DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?`).run(msg.id, user.id, cleanEmoji);
    else db.prepare(`INSERT INTO reactions (message_id, user_id, emoji) VALUES (?, ?, ?)`).run(msg.id, user.id, cleanEmoji);
    io.to(`room:${msg.room_id}`).emit('message:updated', formatMessage(msg));
  });

  socket.on('room:read', ({ roomId, lastMessageId }) => {
    const mid = Number(lastMessageId || 0);
    if (!mid || !isRoomMember(String(roomId), user.id)) return;
    const freshUser = db.prepare(`SELECT privacy_json FROM users WHERE id = ?`).get(user.id);
    const readMsg = db.prepare('SELECT created_at FROM messages WHERE id = ? AND room_id = ?').get(mid, roomId);
    const readTs = readMsg ? Number(readMsg.created_at || 0) : 0;
    db.prepare(`UPDATE room_members SET last_read_id = MAX(last_read_id, ?), last_read_ts = MAX(last_read_ts, ?) WHERE room_id = ? AND user_id = ?`).run(mid, readTs, roomId, user.id);

    // Start Seen + Time disappearing timers for messages just seen by a recipient
    const nowTs = Date.now();
    const pendingTtl = db.prepare(`
      SELECT id, ttl_seconds FROM messages
      WHERE room_id = ? AND id <= ? AND sender_id != ? AND ttl_seconds > 0 AND expires_at IS NULL AND deleted_at IS NULL
    `).all(roomId, mid, user.id);
    if (pendingTtl.length) {
      const updExp = db.prepare('UPDATE messages SET expires_at = ? WHERE id = ?');
      for (const row of pendingTtl) {
        updExp.run(nowTs + row.ttl_seconds * 1000, row.id);
        const fm = formatMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(row.id));
        io.to(`room:${roomId}`).emit('message:updated', fm);
      }
    }

    if (getUserPrivacy(freshUser).readReceipts) {
      socket.to(`room:${roomId}`).emit('room:read:update', { roomId, userId: user.id, displayName: user.display_name, lastReadId: mid });
    }
  });

  socket.on('typing', ({ roomId, isTyping }) => {
    if (!isRoomMember(String(roomId), user.id)) return;
    socket.to(`room:${roomId}`).emit('typing', { roomId, userId: user.id, name: user.display_name, isTyping: !!isTyping });
  });

  // ---------- WebRTC Call Signaling + Metadata Log (Audio/Video NEVER Stored) ----------
  socket.on('call:invite', ({ toUserId, roomId, callType }) => {
    const cType = callType === 'video' ? 'video' : 'audio';
    const pairKey = [user.id, toUserId].sort().join(':');
    const startedAt = Date.now();
    const callerAvatar = avatarUrlFor(user, toUserId);
    const info = db.prepare(`INSERT INTO call_logs (room_id, caller_id, callee_id, call_type, status, started_at) VALUES (?, ?, ?, ?, 'missed', ?)`)
      .run(roomId || null, user.id, toUserId, cType, startedAt);
    activeCalls.set(pairKey, {
      callId: info.lastInsertRowid,
      acceptedAt: null,
      callerId: user.id,
      calleeId: toUserId,
      callerName: user.display_name,
      callerAvatar,
      roomId: roomId || null,
      callType: cType,
      startedAt
    });

    io.to(`user:${toUserId}`).emit('call:incoming', {
      fromUserId: user.id,
      fromName: user.display_name,
      fromAvatar: callerAvatar,
      roomId,
      callType: cType
    });
    io.to(`user:${user.id}`).to(`user:${toUserId}`).emit('calls:refresh');
    sendPushToUser(toUserId, {
      title: `Incoming ${cType === 'video' ? 'Video' : 'Voice'} Call`,
      body: `${user.display_name} is calling you on Samvaad`,
      roomId: roomId || '',
      isCall: true,
      callType: cType,
      callerId: user.id,
      callerName: user.display_name,
      tag: `samvaad-call-${user.id}`,
      vibrate: [300, 150, 300, 150, 400]
    }).catch(() => {});
  });

  socket.on('call:accept', ({ toUserId }) => {
    const pairKey = [user.id, toUserId].sort().join(':');
    const active = activeCalls.get(pairKey);
    if (active) {
      active.acceptedAt = Date.now();
      db.prepare(`UPDATE call_logs SET status = 'completed' WHERE id = ?`).run(active.callId);
    }
    io.to(`user:${toUserId}`).emit('call:accepted', { fromUserId: user.id, fromName: user.display_name });
    io.to(`user:${user.id}`).to(`user:${toUserId}`).emit('calls:refresh');
  });

  socket.on('call:reject', ({ toUserId }) => {
    const pairKey = [user.id, toUserId].sort().join(':');
    const active = activeCalls.get(pairKey);
    if (active) {
      db.prepare(`UPDATE call_logs SET status = 'declined', ended_at = ? WHERE id = ?`).run(Date.now(), active.callId);
      activeCalls.delete(pairKey);
    }
    io.to(`user:${toUserId}`).emit('call:rejected', { fromUserId: user.id });
    io.to(`user:${user.id}`).to(`user:${toUserId}`).emit('calls:refresh');
  });

  socket.on('call:end', ({ toUserId }) => {
    const pairKey = [user.id, toUserId].sort().join(':');
    const active = activeCalls.get(pairKey);
    if (active) {
      const endTs = Date.now();
      const dur = active.acceptedAt ? Math.max(1, Math.round((endTs - active.acceptedAt) / 1000)) : 0;
      db.prepare(`UPDATE call_logs SET ended_at = ?, duration_sec = ? WHERE id = ?`).run(endTs, dur, active.callId);
      activeCalls.delete(pairKey);
    }
    io.to(`user:${toUserId}`).emit('call:ended', { fromUserId: user.id });
    io.to(`user:${user.id}`).to(`user:${toUserId}`).emit('calls:refresh');
  });

  // ---------- STAGE 4: Board Game Socket Handlers ----------
  socket.on('game:sync', ({ roomId }) => {
    if (!isRoomMember(String(roomId), user.id)) return;
    socket.emit('game:state', roomGames.get(String(roomId)) || null);
  });
  socket.on('game:start', ({ roomId, gameType, vsBot }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id)) return;
    const gt = ['ttt', 'snakes', 'ludo'].includes(gameType) ? gameType : 'ttt';
    const g = createGameState(rid, gt, user, !!vsBot);
    roomGames.set(rid, g);
    io.to(`room:${rid}`).emit('game:state', g);
    const label = gt === 'ttt' ? 'Tic-Tac-Toe' : (gt === 'snakes' ? 'Snakes & Ladders' : 'Ludo');
    const txt = `🎲 ${user.display_name} started ${label}${vsBot ? ' (vs Bot)' : ' — Tap to Join!'}`;
    const mInfo = db.prepare(`INSERT INTO messages (room_id, sender_id, type, content, original_content, created_at) VALUES (?, ?, 'game', ?, ?, ?)`).run(rid, user.id, txt, txt, Date.now());
    io.to(`room:${rid}`).emit('message:new', formatMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(mInfo.lastInsertRowid)));
  });
  socket.on('game:join', ({ roomId }) => {
    const rid = String(roomId || '');
    const g = roomGames.get(rid);
    if (!g || g.winner || !isRoomMember(rid, user.id)) return;
    if (g.players.some((p) => p.id === user.id)) return socket.emit('game:state', g);
    const maxP = g.gameType === 'ttt' ? 2 : 4;
    if (g.players.length >= maxP) return;
    g.players.push({ id: user.id, name: user.display_name, color: PLAYER_COLORS[g.players.length % 4], isBot: false });
    if (g.gameType === 'snakes') g.pos[user.id] = 1;
    if (g.gameType === 'ludo') g.tokens[user.id] = [-1, -1];
    g.log = `${user.display_name} joined! ${g.players[g.turnIdx].name}'s turn`;
    io.to(`room:${rid}`).emit('game:state', g);
  });
  socket.on('game:action', ({ roomId, action }) => {
    const rid = String(roomId || '');
    const g = roomGames.get(rid);
    if (!g || !isRoomMember(rid, user.id)) return;
    if (applyGameAction(g, user.id, action || {})) {
      io.to(`room:${rid}`).emit('game:state', g);
      runBotTurnIfNeeded(rid);
    }
  });
  socket.on('game:end', ({ roomId }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id)) return;
    roomGames.delete(rid);
    io.to(`room:${rid}`).emit('game:state', null);
  });

  socket.on('call:signal', ({ toUserId, data }) => {
    io.to(`user:${toUserId}`).emit('call:signal', { fromUserId: user.id, data });
  });

    // === [MODULE: STAGE N-1C SOCKETS] ===
  if (!global.__n1cCodeEmojiMap) global.__n1cCodeEmojiMap = new Map();
  const isDmRoom = (rid) => { const r = db.prepare("SELECT type FROM rooms WHERE id = ?").get(rid); return !!(r && r.type === "dm"); };
  socket.on('n1c:codeemoji', ({ roomId, emoji, meaning }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id) || !isDmRoom(rid)) return;
    const em = String(emoji || '').trim().slice(0, 12);
    const mn = em ? String(meaning || '').trim().slice(0, 48) : '';
    if (!global.__n1cCodeEmojiMap.has(rid)) global.__n1cCodeEmojiMap.set(rid, new Map());
    const rm = global.__n1cCodeEmojiMap.get(rid);
    if (em) rm.set(user.id, { emoji: em, meaning: mn, fromId: user.id, fromName: user.display_name, ts: Date.now() });
    else rm.delete(user.id);
    io.to(`room:${rid}`).emit('n1c:codeemoji', { roomId: rid, emoji: em, meaning: mn, fromId: user.id, fromName: user.display_name });
  });

  socket.on('n1c:codeemoji:get', ({ roomId }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id) || !isDmRoom(rid)) return;
    const rm = global.__n1cCodeEmojiMap.get(rid);
    const items = rm ? Array.from(rm.values()) : [];
    socket.emit('n1c:codeemoji:state', { roomId: rid, items });
  });

  socket.on('n1c:trace', ({ roomId, stroke }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id) || !isDmRoom(rid) || !stroke) return;
    socket.to(`room:${rid}`).emit('n1c:trace', { roomId: rid, stroke, fromId: user.id });
  });

  socket.on('n1c:haptic', ({ roomId, pattern, label }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id)) return;
    const safePat = Array.isArray(pattern) ? pattern.slice(0, 12).map((n) => Math.min(800, Math.max(20, Number(n) || 60))) : [120, 80, 120];
    const safeLbl = String(label || 'Pulse').slice(0, 24);
    const payload = { roomId: rid, pattern: safePat, label: safeLbl, fromId: user.id, fromName: user.display_name };
    try {
      const members = db.prepare('SELECT user_id FROM room_members WHERE room_id = ?').all(rid);
      for (const m of members) {
        if (m.user_id === user.id) continue;
        io.to(`user:${m.user_id}`).emit('n1c:haptic', payload);
        let hasVisibleApp = false;
        const sids = onlineUsers.get(m.user_id);
        if (sids) {
          for (const sid of sids) {
            if (io.sockets.sockets.get(sid)?._appVisible) { hasVisibleApp = true; break; }
          }
        }
        if (!hasVisibleApp) {
          sendPushToUser(m.user_id, { kind: "haptic", pattern: safePat,
            title: `📳 ${user.display_name}`,
            body: safeLbl,
            vibrate: safePat,
            roomId: rid,
            tag: 'samvaad-haptic',
            url: '/'
          }).catch(() => {});
        }
      }
    } catch {}
  });

  socket.on('n1c:callfx', ({ toUserId, sound }) => {
    if (!toUserId) return;
    io.to(`user:${String(toUserId)}`).emit('n1c:callfx', { fromName: user.display_name, sound: String(sound || '').slice(0, 20) });
  });
  // === [END MODULE: STAGE N-1C SOCKETS] ===
    // === [MODULE: STAGE N-1D SOCKETS] ===
  function addRoomWatcher(rid) {
    const st = ensureWatchRoom(rid);
    const hadUser = Array.from(st.watchers.values()).some((w) => w.userId === user.id);
    st.watchers.set(socket.id, { userId: user.id, name: user.display_name });
    return !hadUser;
  }

  function removeRoomWatcher(rid) {
    const st = roomWatchState.get(rid);
    if (!st || !st.watchers.has(socket.id)) return false;
    st.watchers.delete(socket.id);
    const stillHere = Array.from(st.watchers.values()).some((w) => w.userId === user.id);
    if (st.watchers.size === 0) {
      st.session = null;
      st.queue = [];
    }
    return !stillHere;
  }

  socket.on('n1d:watch:join', ({ roomId }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id)) return;
    const newlyJoined = addRoomWatcher(rid);
    const snap = getRoomWatchSnapshot(rid);
    io.to(`room:${rid}`).emit('n1d:watch:presence', snap);
    if (newlyJoined) {
      io.to(`room:${rid}`).emit('n1d:watch:whisper', { roomId: rid, type: 'join', userId: user.id, name: user.display_name });
    }
  });

  socket.on('n1d:watch:leave', ({ roomId }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id)) return;
    const leftAll = removeRoomWatcher(rid);
    if (leftAll) {
      io.to(`room:${rid}`).emit('n1d:watch:whisper', { roomId: rid, type: 'leave', userId: user.id, name: user.display_name });
    }
    io.to(`room:${rid}`).emit('n1d:watch:presence', getRoomWatchSnapshot(rid));
  });

  socket.on('n1d:watch:stop', ({ roomId }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id)) return;
    const st = roomWatchState.get(rid);
    if (st) {
      st.session = null;
      st.queue = [];
      st.watchers.clear();
    }
    io.to(`room:${rid}`).emit('n1d:watch:presence', getRoomWatchSnapshot(rid));
  });

  socket.on('n1d:watch:queue', ({ roomId, action, item, index }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id)) return;
    const st = ensureWatchRoom(rid);
    if (action === 'add' && item && item.source) {
      const exists = st.queue.some((q) => q.kind === item.kind && ((item.itemId && q.itemId === item.itemId) || q.source === item.source));
      if (!exists && st.queue.length < 30) st.queue.push({ ...item, qId: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}` });
    } else if (action === 'remove') {
      const idx = Number(index);
      if (idx >= 0 && idx < st.queue.length) st.queue.splice(idx, 1);
    } else if (action === 'clear') {
      st.queue = [];
    } else if (action === 'next' && st.queue.length > 0) {
      const nextIt = st.queue.shift();
      st.session = {
        kind: nextIt.kind,
        source: nextIt.source,
        itemId: nextIt.itemId || '',
        hlsUrl: nextIt.hlsUrl || '',
        durationSec: Number(nextIt.durationSec || 0),
        title: nextIt.title || 'Watch Together',
        time: Number(nextIt.startSec || 0),
        paused: false,
        updatedAt: Date.now()
      };
      io.to(`room:${rid}`).emit('n1d:watch', { roomId: rid, payload: st.session, fromName: user.display_name, forceSwitch: true });
    }
    io.to(`room:${rid}`).emit('n1d:watch:presence', getRoomWatchSnapshot(rid));
  });

  socket.on('n1d:watch', ({ roomId, payload }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id) || !payload) return;
    const st = ensureWatchRoom(rid);
    const newlyJoined = addRoomWatcher(rid);
    st.session = {
      kind: payload.kind,
      source: payload.source,
      itemId: payload.itemId || '',
      hlsUrl: payload.hlsUrl || '',
      durationSec: Number(payload.durationSec || 0),
      title: payload.title || 'Watch Together',
      time: Number(payload.time || 0),
      paused: !!payload.paused,
      updatedAt: Date.now()
    };
    socket.to(`room:${rid}`).emit('n1d:watch', { roomId: rid, payload, fromName: user.display_name });
    io.to(`room:${rid}`).emit('n1d:watch:presence', getRoomWatchSnapshot(rid));
    if (newlyJoined) {
      io.to(`room:${rid}`).emit('n1d:watch:whisper', { roomId: rid, type: 'join', userId: user.id, name: user.display_name });
    }
  });

  socket.on('n1d:tod:draw', async ({ roomId, tier, customPrompt }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id)) return;
    const t = __n1dTodDecks[tier] ? tier : 'flirty';
    const promptTxt = customPrompt ? String(customPrompt).trim().slice(0, 260) : await fetchLiveTodPrompt(rid);
    const st = { roomId: rid, tier: t, prompt: promptTxt, drawer: user.display_name, answers: [] };
    __n1dTodState.set(rid, st);
    io.to(`room:${rid}`).emit('n1d:tod:state', st);
  });
  socket.on('n1d:tod:answer', ({ roomId, text }) => {
    const rid = String(roomId || '');
    const st = __n1dTodState.get(rid);
    if (!st || !isRoomMember(rid, user.id)) return;
    const clean = String(text || '').trim().slice(0, 300);
    if (!clean) return;
    st.answers.push({ by: user.display_name, text: clean });
    io.to(`room:${rid}`).emit('n1d:tod:state', st);
  });
  socket.on('n1d:tod:purge', ({ roomId }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id)) return;
    __n1dTodState.delete(rid);
    io.to(`room:${rid}`).emit('n1d:tod:state', null);
  });

  socket.on('n1d:trivia:start', async ({ roomId, category, vsBot }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id)) return;
    const picked = await fetchLiveTrivia(rid);
    const players = { [user.id]: user.display_name };
    const scores = { [user.id]: 0 };
    if (vsBot) { players['__bot__'] = 'Samvaad Bot'; scores['__bot__'] = 0; }
    const st = { roomId: rid, round: 0, questions: picked, scores, players, vsBot: !!vsBot, answeredThisRound: {}, winnerId: null, winnerName: null };
    __n1dTriviaState.set(rid, st);
    io.to(`room:${rid}`).emit('n1d:trivia:state', st);
  });
  socket.on('n1d:trivia:answer', ({ roomId, optIdx }) => {
    const rid = String(roomId || '');
    const st = __n1dTriviaState.get(rid);
    if (!st || st.winnerId || !isRoomMember(rid, user.id)) return;
    st.players[user.id] = user.display_name;
    if (st.scores[user.id] === undefined) st.scores[user.id] = 0;
    if (st.answeredThisRound[user.id] !== undefined) return;
    const q = st.questions[st.round];
    st.answeredThisRound[user.id] = Number(optIdx);
    if (Number(optIdx) === q.ans) st.scores[user.id] += 1;
    // If vsBot enabled, bot immediately picks an answer!
    if (st.vsBot && st.answeredThisRound['__bot__'] === undefined) {
      const botPick = Math.random() < 0.55 ? q.ans : Math.floor(Math.random() * q.opts.length);
      st.answeredThisRound['__bot__'] = botPick;
      if (botPick === q.ans) st.scores['__bot__'] = (st.scores['__bot__'] || 0) + 1;
    }
    const mCnt = db.prepare('SELECT COUNT(*) as c FROM room_members WHERE room_id = ?').get(rid).c;
    const need = st.vsBot ? 2 : Math.min(2, Math.max(1, mCnt));
    const pIds = Object.keys(st.players);
    if (Object.keys(st.answeredThisRound).length >= Math.max(need, pIds.length)) {
      if (st.round + 1 >= st.questions.length) {
        let bestId = pIds[0], best = -1;
        for (const pid of pIds) if (st.scores[pid] > best) { best = st.scores[pid]; bestId = pid; }
        st.winnerId = bestId;
        st.winnerName = st.players[bestId];
      } else {
        st.round += 1;
        st.answeredThisRound = {};
      }
    }
    io.to(`room:${rid}`).emit('n1d:trivia:state', st);
  });
  socket.on('n1d:trivia:wish', ({ roomId, wishText }) => {
    const rid = String(roomId || '');
    if (!isRoomMember(rid, user.id)) return;
    const txt = String(wishText || '').trim().slice(0, 200);
    if (!txt) return;
    const info = db.prepare("INSERT INTO messages (room_id, sender_id, type, content, original_content, created_at) VALUES (?, ?, 'wish', ?, ?, ?)").run(rid, user.id, txt, txt, Date.now());
    io.to(`room:${rid}`).emit('message:new', formatMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid)));
    __n1dTriviaState.delete(rid);
    io.to(`room:${rid}`).emit('n1d:trivia:state', null);
  });
  // === [END MODULE: STAGE N-1D SOCKETS] ===
    // Real-time Co-Presence: triggers glowing pulse when 2+ users have the same chat open simultaneously!
  const broadcastRoomCoPresence = (rid) => {
    if (!rid) return;
    const vm = __roomViewers.get(rid);
    const uniq = new Map();
    if (vm) for (const v of vm.values()) uniq.set(v.userId, v.name);
    io.to(`room:${rid}`).emit('n1c:copresence', { roomId: rid, active: uniq.size >= 2, count: uniq.size, names: Array.from(uniq.values()) });
  };
  socket.on('n1c:viewing', ({ roomId }) => {
    const prev = socket._viewingRoomId;
    if (prev && prev !== roomId && __roomViewers.has(prev)) {
      __roomViewers.get(prev).delete(socket.id);
      broadcastRoomCoPresence(prev);
    }
    const next = roomId && isRoomMember(String(roomId), user.id) ? String(roomId) : null;
    socket._viewingRoomId = next;
    if (next) {
      if (!__roomViewers.has(next)) __roomViewers.set(next, new Map());
      __roomViewers.get(next).set(socket.id, { userId: user.id, name: user.display_name });
      broadcastRoomCoPresence(next);
    }
  });
  // === [STAGE 5A: VOICE LOUNGE SOCKETS] ===
  function removeSocketFromLounge(rid) {
    const map = voiceLoungeRooms.get(rid);
    if (!map || !map.has(socket.id)) return;
    map.delete(socket.id);
    const stillHere = Array.from(map.values()).some((p) => p.userId === user.id);
    if (map.size === 0) voiceLoungeRooms.delete(rid);
    if (!stillHere) {
      for (const peerSockEntry of (map ? map.keys() : [])) {
        io.to(peerSockEntry).emit('lounge:peer-left', { roomId: rid, userId: user.id });
      }
    }
    broadcastVoiceLoungeState(rid);
  }

  socket.on('lounge:join', ({ roomId, muted }, cb) => {
    const rid = String(roomId || '');
    const room = db.prepare('SELECT id, space_id, channel_type FROM rooms WHERE id = ?').get(rid);
    if (!room || room.channel_type !== 'voice' || !isRoomMember(rid, user.id)) {
      return cb && cb({ error: 'Voice Lounge unavailable' });
    }
    for (const existingRid of Array.from(voiceLoungeRooms.keys())) {
      if (existingRid !== rid && voiceLoungeRooms.get(existingRid)?.has(socket.id)) {
        removeSocketFromLounge(existingRid);
      }
    }
    if (!voiceLoungeRooms.has(rid)) voiceLoungeRooms.set(rid, new Map());
    const map = voiceLoungeRooms.get(rid);
    const prevPeers = getVoiceLoungeParticipants(rid).filter((p) => p.userId !== user.id);
    map.set(socket.id, {
      userId: user.id,
      displayName: user.display_name,
      avatarUrl: avatarUrlFor(user),
      muted: !!muted,
      joinedAt: Date.now()
    });
    broadcastVoiceLoungeState(rid);
    if (cb) cb({ ok: true, peers: prevPeers });
  });

  socket.on('lounge:mute', ({ roomId, muted }) => {
    const rid = String(roomId || '');
    const map = voiceLoungeRooms.get(rid);
    if (!map || !map.has(socket.id)) return;
    const entry = map.get(socket.id);
    entry.muted = !!muted;
    broadcastVoiceLoungeState(rid);
  });

  socket.on('lounge:signal', ({ roomId, toUserId, data }) => {
    const rid = String(roomId || '');
    const targetId = String(toUserId || '');
    if (!rid || !targetId || !data) return;
    if (!isRoomMember(rid, user.id) || !isRoomMember(rid, targetId)) return;
    io.to(`user:${targetId}`).emit('lounge:signal', {
      roomId: rid,
      fromUserId: user.id,
      fromName: user.display_name,
      fromAvatar: avatarUrlFor(user, targetId),
      data
    });
  });

  socket.on('lounge:leave', ({ roomId }) => {
    const rid = String(roomId || '');
    if (rid) {
      removeSocketFromLounge(rid);
    } else {
      for (const existingRid of Array.from(voiceLoungeRooms.keys())) {
        if (voiceLoungeRooms.get(existingRid)?.has(socket.id)) removeSocketFromLounge(existingRid);
      }
    }
  });

  socket.on('vault:unlock', ({ token }) => {
    const tok = String(token || '').trim();
    if (!verifyPrivateTokenForUser(user.id, tok)) return;
    socket.privateToken = tok;
    for (const r of db.prepare('SELECT room_id FROM room_members WHERE user_id = ?').all(user.id)) {
      if (isRoomMember(r.room_id, user.id) && isUserRoomPrivate(r.room_id, user.id)) {
        socket.join(`room:${r.room_id}`);
      }
    }
  });

  socket.on('vault:seal', () => {
    const tok = socket.privateToken;
    socket.privateToken = '';
    if (tok) privateVaultTokens.delete(tok);
    for (const rName of Array.from(socket.rooms)) {
      if (rName.startsWith('room:')) {
        const rid = rName.slice(5);
        if (isUserRoomPrivate(rid, user.id)) socket.leave(rName);
      }
    }
  });

  // === [ANCHOR:SERVER_SOCKETS] ===
  socket.on('disconnect', () => {
    for (const rid of Array.from(voiceLoungeRooms.keys())) {
      if (voiceLoungeRooms.get(rid)?.has(socket.id)) removeSocketFromLounge(rid);
    }
    for (const [rid, st] of roomWatchState.entries()) {
      if (st.watchers.has(socket.id)) {
        st.watchers.delete(socket.id);
        const stillHere = Array.from(st.watchers.values()).some((w) => w.userId === user.id);
        if (st.watchers.size === 0) {
          st.session = null;
          st.queue = [];
        }
        if (!stillHere) {
          io.to(`room:${rid}`).emit('n1d:watch:whisper', { roomId: rid, type: 'leave', userId: user.id, name: user.display_name });
        }
        io.to(`room:${rid}`).emit('n1d:watch:presence', getRoomWatchSnapshot(rid));
      }
    }
    const prev = socket._viewingRoomId;
    if (prev && __roomViewers.has(prev)) {
      __roomViewers.get(prev).delete(socket.id);
      broadcastRoomCoPresence(prev);
    }
    const set = onlineUsers.get(user.id);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) onlineUsers.delete(user.id);
    }
    const nowTs = Date.now();
    db.prepare(`UPDATE users SET last_seen = ? WHERE id = ?`).run(nowTs, user.id);
    if (!onlineUsers.has(user.id)) {
      const freshU = db.prepare(`SELECT privacy_json FROM users WHERE id = ?`).get(user.id);
      const showLs = freshU ? getUserPrivacy(freshU).showLastSeen : true;
      for (const s of io.sockets.sockets.values()) {
        if (!s.user || s.isDuress) continue;
        if (s.user.is_admin) {
          s.emit('presence:lastseen', { userId: user.id, last_seen: showLs ? nowTs : 0 });
        } else {
          const vis = getVisibleUserIdsFor(s.user);
          if (vis.has(user.id)) s.emit('presence:lastseen', { userId: user.id, last_seen: showLs ? nowTs : 0 });
        }
      }
    }
    broadcastOnline();
  });
});


// === [WATCH PARTY RAM TRACKER] ===
const roomWatchState = new Map(); // roomId -> { session, watchers: Map<socketId, { userId, name }>, queue: [] }
function ensureWatchRoom(rid) {
  if (!roomWatchState.has(rid)) {
    roomWatchState.set(rid, { session: null, watchers: new Map(), queue: [] });
  }
  return roomWatchState.get(rid);
}
function getRoomWatchSnapshot(rid) {
  const st = roomWatchState.get(rid);
  if (!st) return { roomId: rid, active: false, count: 0, watchers: [], session: null, queue: [] };
  const uniq = new Map();
  for (const w of st.watchers.values()) uniq.set(w.userId, w.name);
  const sess = st.session
    ? {
        ...st.session,
        liveTime: st.session.paused
          ? st.session.time
          : Math.max(0, (st.session.time || 0) + (Date.now() - (st.session.updatedAt || Date.now())) / 1000)
      }
    : null;
  return {
    roomId: rid,
    active: !!(sess && uniq.size > 0),
    count: uniq.size,
    watchers: Array.from(uniq.entries()).map(([id, name]) => ({ id, name })),
    session: sess,
    queue: st.queue || []
  };
}

// === [CO-PRESENCE RAM TRACKER] ===
const __roomViewers = new Map(); // roomId -> Map<socketId, { userId, name }>
// === [END CO-PRESENCE RAM TRACKER] ===

// === [VOICE LOUNGE RAM TRACKER] ===
const voiceLoungeRooms = new Map(); // roomId -> Map<socketId, { userId, displayName, avatarUrl, muted, joinedAt }>

function getVoiceLoungeParticipants(rid) {
  const map = voiceLoungeRooms.get(rid);
  if (!map) return [];
  const byUser = new Map();
  for (const p of map.values()) {
    byUser.set(p.userId, p);
  }
  return Array.from(byUser.values());
}

function getVoiceLoungeSnapshotForUser(userId) {
  const snap = {};
  for (const rid of voiceLoungeRooms.keys()) {
    if (isRoomMember(rid, userId)) {
      const list = getVoiceLoungeParticipants(rid);
      if (list.length > 0) snap[rid] = list;
    }
  }
  return snap;
}

function broadcastVoiceLoungeState(rid) {
  try {
    const room = db.prepare('SELECT space_id FROM rooms WHERE id = ?').get(rid);
    const participants = getVoiceLoungeParticipants(rid);
    const payload = { roomId: rid, spaceId: room?.space_id || '', participants };
    if (room?.space_id) {
      const members = db.prepare('SELECT user_id FROM space_members WHERE space_id = ?').all(room.space_id);
      for (const m of members) {
        if (isRoomMember(rid, m.user_id)) io.to(`user:${m.user_id}`).emit('space:voice:state', payload);
      }
    } else {
      io.to(`room:${rid}`).emit('space:voice:state', payload);
    }
  } catch {}
}
// ---------- Device Attestation ----------

app.post("/api/device/attest/challenge", requireAuth, (req, res) => {
  const nonce = crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  for (const [k, v] of attestChallenges.entries()) {
    if (v.expiresAt < now) attestChallenges.delete(k);
  }
  attestChallenges.set(nonce, { userId: req.user.id, expiresAt: now + 120000 });
  res.json({ nonce });
});

app.post("/api/device/attest/verify", requireAuth, (req, res) => {
  try {
    const b = req.body || {};
    const nonce = String(b.nonce || "").trim();
    const pkg = String(b.packageName || "").trim();
    const versionName = String(b.versionName || "").trim().slice(0, 32);
    const certSha256 = String(b.certSha256 || "").trim().toLowerCase();
    const keyId = String(b.keyId || "").trim().slice(0, 32);
    const pubB64 = String(b.publicKeySpkiB64 || "").trim();
    const sigB64 = String(b.signatureB64 || "").trim();
    const deviceLabel = String(b.deviceLabel || "").trim().slice(0, 120);
    const ch = attestChallenges.get(nonce);
    attestChallenges.delete(nonce);
    if (!ch || ch.userId !== req.user.id || ch.expiresAt < Date.now()) {
      return res.status(400).json({ error: "Attestation challenge expired" });
    }
    if (!ALLOWED_ANDROID_PKGS.includes(pkg)) {
      logSecurityAudit(req, req.user, "device_attest_fail", "Disallowed package " + pkg);
      return res.status(403).json({ error: "Disallowed APK package" });
    }
    const allowedRaw = getAppConfig("allowed_apk_cert_sha256", "").trim().toLowerCase();
    if (allowedRaw) {
      const allowedList = allowedRaw.split(/[ ,;]+/).filter(Boolean);
      if (allowedList.length && !allowedList.includes(certSha256)) {
        logSecurityAudit(req, req.user, "device_attest_fail", "Untrusted APK cert " + certSha256.slice(0, 16));
        return res.status(403).json({ error: "Untrusted APK signing certificate" });
      }
    }
    if (!pubB64 || !sigB64 || !keyId) return res.status(400).json({ error: "Missing attestation signature" });
    const spkiDer = Buffer.from(pubB64, "base64");
    const sigBuf = Buffer.from(sigB64, "base64");
    const payload = Buffer.from(nonce + "|" + pkg + "|" + certSha256, "utf8");
    const keyObj = crypto.createPublicKey({ key: spkiDer, format: "der", type: "spki" });
    const ok = crypto.verify("sha256", payload, keyObj, sigBuf);
    if (!ok) {
      logSecurityAudit(req, req.user, "device_attest_fail", "Invalid ECDSA signature");
      return res.status(401).json({ error: "Device attestation signature invalid" });
    }
    const id = req.user.id + ":" + keyId;
    const now = Date.now();
    db.prepare("INSERT INTO device_attestations (id, user_id, key_id, package_name, version_name, cert_sha256, public_key_spki, device_label, last_verified_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET package_name = excluded.package_name, version_name = excluded.version_name, cert_sha256 = excluded.cert_sha256, public_key_spki = excluded.public_key_spki, device_label = excluded.device_label, last_verified_at = excluded.last_verified_at")
      .run(id, req.user.id, keyId, pkg, versionName, certSha256, pubB64, deviceLabel, now, now);
    logSecurityAudit(req, req.user, "device_attest_ok", pkg + " " + versionName + " (" + deviceLabel + ")");
    res.json({ ok: true, id, verifiedAt: now });
  } catch (err) {
    res.status(400).json({ error: err?.message || "Attestation error" });
  }
});

app.get("/api/public/site-config", (req, res) => {
  const stats = getBetaStats();
  let latestVersion = "v3.4.42";
  let latestBuildCode = 159;
  try {
    const vFile = path.join(MOBILE_APK_DIR, "version.json");
    if (fs.existsSync(vFile)) {
      const meta = JSON.parse(fs.readFileSync(vFile, "utf8"));
      if (meta?.latestVersion) latestVersion = String(meta.latestVersion);
      if (meta?.latestBuildCode) latestBuildCode = Number(meta.latestBuildCode);
    }
  } catch {}
  res.setHeader("Cache-Control", "no-store");
  res.json({
    betaMode: stats.betaMode,
    betaCap: stats.betaCap,
    spotsRemaining: stats.spotsRemaining,
    registrationOpen: stats.registrationOpen,
    latestVersion,
    latestBuildCode
  });
});

const signupOtpStore = new Map();
const signupOtpIpRate = new Map();
let _signupMailer = null;
function getSignupMailer() {
  if (_signupMailer) return _signupMailer;
  const nodemailer = require("nodemailer");
  _signupMailer = nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port: Number(process.env.SMTP_PORT || 587),
    secure: false,
    auth: { user: process.env.SMTP_USER || "", pass: process.env.SMTP_PASS || "" }
  });
  return _signupMailer;
}

app.post("/api/public/signup/request-otp", async (req, res) => {
  try {
    const b = req.body || {};
    const email = String(b.email || "").trim().toLowerCase().slice(0, 160);
    const inviteCode = String(b.inviteCode || "").trim().toUpperCase().slice(0, 40);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "Enter a valid email address." });
    }
    if (b.consentAccepted !== true) {
      return res.status(400).json({ error: "Please review and accept the Private Beta disclosure before continuing." });
    }
    const now = Date.now();
    const ip = String(req.headers["x-forwarded-for"] || req.ip || "unknown").split(",")[0].trim();
    const ipRec = signupOtpIpRate.get(ip) || { count: 0, resetAt: now + 900000 };
    if (now > ipRec.resetAt) { ipRec.count = 0; ipRec.resetAt = now + 900000; }
    if (ipRec.count >= 8) return res.status(429).json({ error: "Too many requests. Try again in 15 minutes." });

    const existing = signupOtpStore.get(email);
    if (existing && now - existing.lastSent < 60000) {
      return res.status(429).json({ error: "Please wait 60 seconds before requesting another code." });
    }

    const stats = getBetaStats();
    if (!stats.registrationOpen) {
      const inv = db.prepare(`
        SELECT id FROM beta_invites
        WHERE revoked = 0 AND used_at = 0 AND (expires_at = 0 OR expires_at > ?)
          AND ((code != '' AND UPPER(code) = ?) OR (email != '' AND LOWER(email) = ?))
        LIMIT 1
      `).get(now, inviteCode, email);
      if (!inv) {
        return res.status(403).json({ error: "Private Beta is currently invite-only. Enter a valid invite code." });
      }
    }

    if (!process.env.SMTP_USER || !process.env.SMTP_PASS || !process.env.KAVACH_API_KEY) {
      return res.status(503).json({ error: "Signup verification service is not configured." });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const hash = crypto.createHash("sha256").update(otp).digest("hex");
    signupOtpStore.set(email, { hash, expiresAt: now + 600000, attempts: 0, lastSent: now, inviteCode });
    ipRec.count += 1;
    signupOtpIpRate.set(ip, ipRec);
    for (const [k, v] of signupOtpStore) { if (now > v.expiresAt) signupOtpStore.delete(k); }

    await getSignupMailer().sendMail({
      from: '"Alira Beta" <' + (process.env.SMTP_FROM || process.env.SMTP_USER) + '>',
      to: email,
      subject: otp + " is your Alira verification code",
      text: "Your Alira Private Beta verification code is: " + otp + "\n\nThis code expires in 10 minutes. If you did not request this, ignore this email."
    });
    return res.json({ ok: true, ttlSec: 600 });
  } catch (err) {
    console.error("signup request-otp error:", err.message || err);
    return res.status(500).json({ error: "Could not send verification code. Please try again." });
  }
});

app.post("/api/public/signup/verify-otp", async (req, res) => {
  try {
    const b = req.body || {};
    const email = String(b.email || "").trim().toLowerCase().slice(0, 160);
    const otp = String(b.otp || "").replace(/\D/g, "").slice(0, 6);
    const rec = signupOtpStore.get(email);
    if (!rec || Date.now() > rec.expiresAt) {
      signupOtpStore.delete(email);
      return res.status(400).json({ error: "Code expired or not found. Request a new code." });
    }
    if (rec.attempts >= 5) {
      signupOtpStore.delete(email);
      return res.status(429).json({ error: "Too many failed attempts. Request a new code." });
    }
    rec.attempts += 1;
    const givenHash = crypto.createHash("sha256").update(otp).digest("hex");
    const match = otp.length === 6 && crypto.timingSafeEqual(Buffer.from(givenHash, "hex"), Buffer.from(rec.hash, "hex"));
    if (!match) {
      return res.status(400).json({ error: "Invalid verification code." });
    }
    signupOtpStore.delete(email);

    const kRes = await fetch("http://pocket-id:1411/api/signup-tokens", {
      method: "POST",
      headers: { "X-API-Key": process.env.KAVACH_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ usageLimit: 1, ttl: "15m" })
    });
    if (!kRes.ok) {
      console.error("Kavach signup-token error:", kRes.status);
      return res.status(502).json({ error: "Could not initialize passkey signup. Try again." });
    }
    const kData = await kRes.json();
    if (!kData || !kData.token) {
      return res.status(502).json({ error: "Invalid token response from identity server." });
    }
    const redirectUrl = OIDC_ISSUER + "/signup?token=" + encodeURIComponent(kData.token);
    return res.json({ ok: true, redirectUrl });
  } catch (err) {
    console.error("signup verify-otp error:", err.message || err);
    return res.status(500).json({ error: "Verification failed. Please try again." });
  }
});

app.get("/api/admin/beta-config", requireAuth, requireDevAdmin, (req, res) => {
  const stats = getBetaStats();
  const invites = db.prepare(`
    SELECT i.*, u.username AS used_username, u.display_name AS used_display_name
    FROM beta_invites i
    LEFT JOIN users u ON u.id = i.used_by
    WHERE i.revoked = 0
    ORDER BY i.created_at DESC LIMIT 100
  `).all();
  res.json({ ...stats, invites });
});

app.put("/api/admin/beta-config", requireAuth, requireDevAdmin, (req, res) => {
  const b = req.body || {};
  if (b.betaMode !== undefined) {
    const mode = String(b.betaMode).trim().toLowerCase();
    if (!["open", "invite_only"].includes(mode)) {
      return res.status(400).json({ error: "betaMode must be open or invite_only" });
    }
    setAppConfig("beta_mode", mode);
  }
  if (b.betaCap !== undefined) {
    const cap = Number(b.betaCap);
    if (!Number.isFinite(cap) || cap < 0 || cap > 100000) {
      return res.status(400).json({ error: "betaCap must be between 0 and 100000" });
    }
    setAppConfig("beta_cap", String(Math.floor(cap)));
  }
  logSecurityAudit(req, req.user, "admin_beta_config", `mode=${getAppConfig("beta_mode", "open")} cap=${getAppConfig("beta_cap", "50")}`);
  res.json({ ok: true, ...getBetaStats() });
});

app.post("/api/admin/beta-invites", requireAuth, requireDevAdmin, (req, res) => {
  const b = req.body || {};
  const email = String(b.email || "").trim().slice(0, 160);
  const username = String(b.username || "").trim().replace(/^@/, "").slice(0, 80);
  const note = String(b.note || "").trim().slice(0, 140);
  const expDays = Number(b.expiresDays || 0);
  const now = Date.now();
  const expiresAt = Number.isFinite(expDays) && expDays > 0 ? now + Math.floor(expDays) * 86400000 : 0;
  const id = crypto.randomUUID();
  const code = "ALIRA-" + crypto.randomBytes(4).toString("hex").toUpperCase();
  db.prepare(`
    INSERT INTO beta_invites (id, code, email, username, note, created_by, used_by, used_at, revoked, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, '', 0, 0, ?, ?)
  `).run(id, code, email, username, note, req.user.id, expiresAt, now);
  logSecurityAudit(req, req.user, "admin_beta_invite_create", username || email || code);
  const invite = db.prepare("SELECT * FROM beta_invites WHERE id = ?").get(id);
  res.json({ ok: true, invite, inviteUrl: `${APP_URL}/auth/login?invite=${encodeURIComponent(code)}` });
});

app.delete("/api/admin/beta-invites/:id", requireAuth, requireDevAdmin, (req, res) => {
  const id = String(req.params.id || "").trim();
  const row = db.prepare("SELECT id, code FROM beta_invites WHERE id = ?").get(id);
  if (!row) return res.status(404).json({ error: "Invite not found" });
  db.prepare("UPDATE beta_invites SET revoked = 1 WHERE id = ?").run(id);
  logSecurityAudit(req, req.user, "admin_beta_invite_revoke", row.code);
  res.json({ ok: true });
});

app.get("/api/mobile/version", (req, res) => {
  try {
    const vFile = path.join(MOBILE_APK_DIR, "version.json");
    if (!fs.existsSync(vFile)) {
      return res.json({ latestVersion: "v3.4.30", latestBuildCode: 0, minBuildCode: 0, mandatory: false, flavors: {} });
    }
    const data = JSON.parse(fs.readFileSync(vFile, "utf8"));
    res.setHeader("Cache-Control", "no-store");
    return res.json(data);
  } catch {
    return res.json({ latestVersion: "v3.4.30", latestBuildCode: 0, minBuildCode: 0, mandatory: false, flavors: {} });
  }
});

app.get("/api/mobile/apk/:flavor", (req, res) => {
  try {
    const flavor = String(req.params.flavor || "").toLowerCase();
    if (flavor !== "full" && flavor !== "lean") return res.status(404).send("Not found");
    const vFile = path.join(MOBILE_APK_DIR, "version.json");
    if (!fs.existsSync(vFile)) return res.status(404).send("No APK release published");
    const meta = JSON.parse(fs.readFileSync(vFile, "utf8"));
    const info = meta?.flavors?.[flavor];
    if (!info || !info.file) return res.status(404).send("Flavor APK not found");
    const safeName = path.basename(String(info.file));
    const apkPath = path.join(MOBILE_APK_DIR, safeName);
    if (!fs.existsSync(apkPath)) return res.status(404).send("APK file missing");
    const st = fs.statSync(apkPath);
    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Disposition", "attachment; filename=" + JSON.stringify(safeName));
    res.setHeader("Content-Length", String(st.size));
    res.setHeader("Cache-Control", "no-store");
    fs.createReadStream(apkPath).pipe(res);
  } catch {
    res.status(500).send("APK stream failed");
  }
});

app.get("/auth/pending-status", (req, res) => {
  const pt = String(req.cookies?.samvaad_pw_pending || "").trim();
  const pe = pt ? pendingPassphraseLogins.get(pt) : null;
  res.json({ required: !!(pe && pe.expiresAt >= Date.now()) });
});

app.post("/auth/passphrase/verify", (req, res) => {
  const pt = String(req.cookies?.samvaad_pw_pending || "").trim();
  const pe = pt ? pendingPassphraseLogins.get(pt) : null;
  if (!pe || pe.expiresAt < Date.now()) {
    res.clearCookie("samvaad_pw_pending");
    return res.status(401).json({ error: "Session expired. Sign in again." });
  }
  const pw = String(req.body?.passphrase || "").trim();
  const loginHash = getAppConfig("login_pw_" + pe.userId, "").trim();
  const duressHash = getAppConfig("duress_pw_" + pe.userId, "").trim();
  let isDuress = -1;
  if (verifySecretPass(pw, loginHash)) isDuress = 0;
  else if (duressHash && verifySecretPass(pw, duressHash)) isDuress = 1;
  if (isDuress < 0) {
    pe.fails = (pe.fails || 0) + 1;
    if (pe.fails >= 5) {
      pendingPassphraseLogins.delete(pt);
      res.clearCookie("samvaad_pw_pending");
      return res.status(401).json({ error: "Too many attempts. Sign in again." });
    }
    return res.status(401).json({ error: "Incorrect passphrase." });
  }
  pendingPassphraseLogins.delete(pt);
  res.clearCookie("samvaad_pw_pending");
  const ts = Date.now();
  const sessionToken = crypto.randomBytes(32).toString("hex");
  const expiresAt = ts + 30 * 24 * 60 * 60 * 1000;
  db.prepare("INSERT INTO sessions (token, user_id, user_agent, created_at, last_active, expires_at, is_duress) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(sessionToken, pe.userId, pe.ua || "", ts, ts, expiresAt, isDuress);
  logSecurityAudit(req, { id: pe.userId, username: pe.username }, isDuress ? "duress_login" : "passphrase_unlock", isDuress ? "Alternate session issued" : "Passphrase verified");
  res.cookie("samvaad_sid", sessionToken, { httpOnly: true, secure: COOKIE_SECURE, sameSite: "lax", maxAge: 30 * 24 * 60 * 60 * 1000 });
  return res.json({ ok: true });
});

app.get("/api/security/passphrases", requireAuth, (req, res) => {
  if (req.isDuress) return res.json({ hasLoginPassphrase: false, hasDuressPassphrase: false });
  res.json({
    hasLoginPassphrase: !!getAppConfig("login_pw_" + req.user.id, "").trim(),
    hasDuressPassphrase: !!getAppConfig("duress_pw_" + req.user.id, "").trim()
  });
});

app.post("/api/security/passphrases", requireAuth, (req, res) => {
  if (req.isDuress) return res.status(403).json({ error: "Forbidden" });
  const kind = String(req.body?.kind || "").trim();
  const pw = String(req.body?.passphrase || "").trim();
  if (!["login", "duress"].includes(kind)) return res.status(400).json({ error: "Invalid type" });
  if (pw.length < 6 || pw.length > 128) return res.status(400).json({ error: "Passphrase must be 6 to 128 characters." });
  if (kind === "duress") {
    const loginHash = getAppConfig("login_pw_" + req.user.id, "").trim();
    if (!loginHash) return res.status(400).json({ error: "Set a primary sign-in passphrase first." });
    if (verifySecretPass(pw, loginHash)) return res.status(400).json({ error: "Decoy passphrase must differ from primary." });
    setAppConfig("duress_pw_" + req.user.id, hashSecretPass(pw));
  } else {
    const duressHash = getAppConfig("duress_pw_" + req.user.id, "").trim();
    if (duressHash && verifySecretPass(pw, duressHash)) return res.status(400).json({ error: "Primary passphrase must differ from decoy." });
    setAppConfig("login_pw_" + req.user.id, hashSecretPass(pw));
  }
  logSecurityAudit(req, req.user, "passphrase_set", kind + " passphrase updated");
  res.json({ ok: true });
});

app.delete("/api/security/passphrases/:kind", requireAuth, (req, res) => {
  if (req.isDuress) return res.status(403).json({ error: "Forbidden" });
  const kind = String(req.params.kind || "").trim();
  if (kind === "login") {
    setAppConfig("login_pw_" + req.user.id, "");
    setAppConfig("duress_pw_" + req.user.id, "");
  } else if (kind === "duress") {
    setAppConfig("duress_pw_" + req.user.id, "");
  } else {
    return res.status(400).json({ error: "Invalid type" });
  }
  res.json({ ok: true });
});
// === [ALIRA ROOT SPA FALLBACK] ===
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  if (req.path.startsWith('/api') || req.path.startsWith('/auth') || req.path.startsWith('/uploads') || req.path.startsWith('/vault') || req.path.startsWith('/socket.io')) return next();
  if (req.accepts('html')) {
    res.setHeader('Cache-Control', 'no-cache, private');
    return res.sendFile(path.join(v3DistDir, 'index.html'));
  }
  return next();
});
// === [ANCHOR:SERVER_INIT] ===
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Alira listening on port ${PORT} (${APP_URL})`);
});
