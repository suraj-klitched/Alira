// Zero-Cache REST Client for Samvaad V3 (credentials: include, cache: no-store)

let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

export async function apiFetch(path, { method = 'GET', body, headers = {}, isForm = false, skipAuthLogout = false } = {}) {
  const opts = {
    method,
    credentials: 'include',
    cache: 'no-store',
    headers: { ...headers }
  };

  if (body !== undefined) {
    if (isForm) {
      opts.body = body;
    } else {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
  }

  const res = await fetch(path, opts);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if (res.status === 401) {
    const isSessionDead = !skipAuthLogout && (!data || typeof data !== 'object' || data.error === 'Unauthorized');
    if (isSessionDead && unauthorizedHandler) unauthorizedHandler();
    const msg = (data && typeof data === 'object' && data.error) ? data.error : 'Unauthorized';
    const err = new Error(msg);
    err.status = 401;
    err.data = data;
    if (data && typeof data === 'object' && data.code) err.code = data.code;
    throw err;
  }

  if (!res.ok) {
    const msg = (data && typeof data === 'object' && data.error) ? data.error : `HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    if (data && typeof data === 'object' && data.code) err.code = data.code;
    throw err;
  }
  return data;
}

export const api = {
  bootstrap: () => apiFetch('/api/bootstrap'),
  logout: () => apiFetch('/auth/logout', { method: 'POST' }),
  logoutAll: () => apiFetch('/auth/logout-all', { method: 'POST' }),

  getMessages: (roomId, params = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    const q = qs.toString();
    return apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/messages${q ? `?${q}` : ''}`);
  },
  searchMessages: (roomId, q) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/search?q=${encodeURIComponent(q)}`),
  getPinned: (roomId) => apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/pinned`),
  getShared: (roomId) => apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/shared`),
  createDm: (targetUserId, isPrivate = false, privateToken = '') =>
    apiFetch('/api/rooms/dm', {
      method: 'POST',
      headers: privateToken ? { 'x-private-token': privateToken } : {},
      body: { targetUserId, isPrivate }
    }),
  createGroup: (name, memberIds) => apiFetch('/api/rooms/group', { method: 'POST', body: { name, memberIds } }),
  updateRoomSettings: (roomId, body) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/settings`, { method: 'POST', body }),
  uploadRoomWallpaper: (roomId, file) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/wallpaper`, { method: 'POST', body: fd, isForm: true });
  },
  markRoomUnread: (roomId) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/unread`, { method: 'POST' }),

  bulkDelete: (roomId, messageIds) =>
    apiFetch('/api/messages/bulk-delete', { method: 'POST', body: { roomId, messageIds } }),
  forwardMessage: (msgId, targetRoomId) =>
    apiFetch(`/api/messages/${encodeURIComponent(msgId)}/forward`, { method: 'POST', body: { targetRoomId } }),
  getMessageInfo: (msgId) => apiFetch(`/api/messages/${encodeURIComponent(msgId)}/info`),

  uploadMedia: (formData, kind = 'media') =>
    apiFetch(`/api/upload?kind=${encodeURIComponent(kind)}`, { method: 'POST', body: formData, isForm: true }),
  uploadMediaProgress: (formData, kind = 'media', onProgress) => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/upload?kind=${encodeURIComponent(kind)}`);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0 && onProgress) {
          onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
        }
      };
      xhr.upload.onload = () => onProgress?.(100);
      xhr.onload = () => {
        if (xhr.status === 401) {
          if (unauthorizedHandler) unauthorizedHandler();
          const err = new Error('Unauthorized');
          err.status = 401;
          return reject(err);
        }
        let data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data?.error || `HTTP ${xhr.status}`));
      };
      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.send(formData);
    });
  },
  openViewOnce: (msgId) => apiFetch(`/api/view-once/${encodeURIComponent(msgId)}/open`, { method: 'POST' }),
  closeViewOnce: (token) => apiFetch(`/api/view-once/close/${encodeURIComponent(token)}`, { method: 'POST' }),

  getStickers: () => apiFetch('/api/stickers'),
  uploadSticker: (formData) => apiFetch('/api/stickers/upload', { method: 'POST', body: formData, isForm: true }),
  saveStickerFromMessage: (msgId) =>
    apiFetch(`/api/stickers/save-from-message/${encodeURIComponent(msgId)}`, { method: 'POST' }),
  deleteSticker: (filename) =>
    apiFetch(`/api/stickers/${encodeURIComponent(filename)}`, { method: 'DELETE' }),
  sendSticker: ({ roomId, filename, pack, source, msgId, replyTo, ttlSeconds }) =>
    apiFetch('/api/stickers/send', {
      method: 'POST',
      body: { roomId, filename, pack, source, msgId, replyTo, ttlSeconds }
    }),

  searchGifs: (q) => apiFetch(`/api/gifs/search?q=${encodeURIComponent(q || '')}`),
  sendGif: ({ roomId, url, title, source, msgId, replyTo, ttlSeconds }) =>
    apiFetch('/api/gifs/send', {
      method: 'POST',
      body: { roomId, url, title, source, msgId, replyTo, ttlSeconds }
    }),

  updateProfile: (body) => apiFetch('/api/profile', { method: 'POST', body }),
  updatePrivacy: (body) => apiFetch('/api/privacy', { method: 'POST', body }),
  updateTheme: (body) => apiFetch('/api/theme', { method: 'POST', body }),
  getSessions: () => apiFetch('/api/sessions'),
  revokeSession: (sid) => apiFetch(`/api/sessions/${encodeURIComponent(sid)}`, { method: 'DELETE' }),
  getStats: () => apiFetch('/api/stats'),
  getDevStatus: () => apiFetch('/api/admin/dev-status'),
  unlockDevMode: (key) => apiFetch('/api/admin/dev-unlock', { method: 'POST', body: { key } }),
  lockDevMode: (devToken) => apiFetch('/api/admin/dev-lock', { method: 'POST', headers: devToken ? { 'x-dev-token': devToken } : {}, body: { devToken } }),
  getAdminVaultOverview: (devToken) => apiFetch('/api/admin/vault-overview', { headers: { 'x-dev-token': devToken } }),
  backfillVideoPosters: (devToken) => apiFetch('/api/admin/backfill-video-posters', { method: 'POST', headers: { 'x-dev-token': devToken } }),
  getAdminDevConfig: (devToken) => apiFetch('/api/admin/dev-config', { headers: { 'x-dev-token': devToken } }),
  saveAdminDevConfig: (devToken, body) => apiFetch('/api/admin/dev-config', { method: 'POST', headers: { 'x-dev-token': devToken }, body }),
  getSecurityOverview: (devToken) => apiFetch('/api/admin/security-overview', { headers: devToken ? { 'x-dev-token': devToken } : {} }),
  getAdminRooms: (devToken) => apiFetch('/api/admin/rooms', { headers: { 'x-dev-token': devToken } }),
  purgeAdminRoom: (devToken, roomId, confirmText, adminKey) =>
    apiFetch(`/api/admin/rooms/${encodeURIComponent(roomId)}/purge`, {
      method: 'POST',
      headers: { 'x-dev-token': devToken },
      body: { confirmText, adminKey }
    }),
  purgeAdminSpace: (devToken, spaceId, confirmText, adminKey) =>
    apiFetch(`/api/admin/spaces/${encodeURIComponent(spaceId)}/purge`, {
      method: 'POST',
      headers: { 'x-dev-token': devToken },
      body: { confirmText, adminKey }
    }),
  getCalls: (privateToken = '') =>
    apiFetch('/api/calls', privateToken ? { headers: { 'x-private-token': privateToken } } : {}),
  subscribePush: (sub) => apiFetch('/api/push/subscribe', { method: 'POST', body: sub }),
  getPushDiagnostics: (endpoint = '') =>
    apiFetch(`/api/push/diagnostics${endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : ''}`),
  resetPushSubs: (endpoint = '') => apiFetch('/api/push/reset', { method: 'POST', body: { endpoint } }),
  selfTestPush: (discreet = false) => apiFetch('/api/push/self-test', { method: 'POST', body: { discreet } }),

  getExpenses: (roomId) => apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/expenses`),
  addExpense: (roomId, body) => apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/expenses`, { method: 'POST', body }),
  settleExpense: (roomId, expId) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/expenses/${encodeURIComponent(expId)}/settle`, { method: 'POST' }),
  settleAllExpenses: (roomId) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/expenses/settle-all`, { method: 'POST' }),
  updateExpense: (roomId, expId, body) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/expenses/${encodeURIComponent(expId)}`, { method: 'PATCH', body }),
  deleteExpense: (roomId, expId) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/expenses/${encodeURIComponent(expId)}`, { method: 'DELETE' }),

  getHouseInfo: (roomId) => apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/house-info`),
  addHouseInfo: (roomId, body) => apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/house-info`, { method: 'POST', body }),
  deleteHouseInfo: (roomId, noteId) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/house-info/${encodeURIComponent(noteId)}`, { method: 'DELETE' }),

  getMilestones: (roomId) => apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/milestones`),
  addMilestone: (roomId, body) => apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/milestones`, { method: 'POST', body }),
  deleteMilestone: (roomId, id) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/milestones/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getBucket: (roomId) => apiFetch(`/api/n1d/rooms/${encodeURIComponent(roomId)}/bucket`),
  addBucket: (roomId, item) => apiFetch(`/api/n1d/rooms/${encodeURIComponent(roomId)}/bucket`, { method: 'POST', body: { item } }),
  toggleBucket: (roomId, id) =>
    apiFetch(`/api/n1d/rooms/${encodeURIComponent(roomId)}/bucket/${encodeURIComponent(id)}/toggle`, { method: 'POST' }),
  deleteBucket: (roomId, id) =>
    apiFetch(`/api/n1d/rooms/${encodeURIComponent(roomId)}/bucket/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  redeemWish: (msgId) => apiFetch(`/api/n1d/wish/${encodeURIComponent(msgId)}/redeem`, { method: 'POST' }),

  getBiometricStatus: () => apiFetch('/api/biometric/status'),
  deleteBiometricDevice: (id) => apiFetch(`/api/biometric/device/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  saveDesktopKey: (key) => apiFetch('/api/biometric/desktop-key', { method: 'POST', body: { key } }),
  clearDesktopKey: () => apiFetch('/api/biometric/desktop-key', { method: 'DELETE' }),
  getOpsecConfig: () => apiFetch('/api/n1b/config'),
  saveOpsecConfig: (body) => apiFetch('/api/n1b/config', { method: 'POST', body }),
  getChalChitraConfig: () => apiFetch('/api/n1d/chalchitra/config'),
  saveChalChitraConfig: (url, apiKey) =>
    apiFetch('/api/n1d/chalchitra/config', { method: 'POST', body: { url, apiKey } }),
  searchChalChitra: (q = '', kind = 'movies', roomId = '') =>
    apiFetch(`/api/n1d/chalchitra/search?kind=${encodeURIComponent(kind)}&roomId=${encodeURIComponent(roomId)}&q=${encodeURIComponent(q)}`),
  getChalChitraEpisodes: (seriesId, roomId = '') =>
    apiFetch(`/api/n1d/chalchitra/episodes/${encodeURIComponent(seriesId)}?roomId=${encodeURIComponent(roomId)}`),
  saveChalChitraProgress: (roomId, itemId, posSec) =>
    apiFetch('/api/n1d/chalchitra/progress', { method: 'POST', body: { roomId, itemId, posSec } }),
  getAiStatus: () => apiFetch('/api/n1d/ai/status'),
  saveAiConfig: (body) => apiFetch('/api/n1d/ai/config', { method: 'POST', body }),
  pingAi: () => apiFetch('/api/n1d/ai/ping', { method: 'POST' }),
  refillAi: (gameType) => apiFetch('/api/n1d/ai/refill', { method: 'POST', body: { gameType } }),
  previewChatImport: (roomId, file, onProgress) => {
    const fd = new FormData();
    fd.append('file', file);
    if (!onProgress) {
      return apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/import/preview`, { method: 'POST', body: fd, isForm: true });
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/rooms/${encodeURIComponent(roomId)}/import/preview`);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
        }
      };
      xhr.upload.onload = () => onProgress(100);
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data?.error || `HTTP ${xhr.status}`));
      };
      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.send(fd);
    });
  },
  commitChatImport: (roomId, body) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/import/commit`, { method: 'POST', body }),
  previewDiscordServerImport: (files, onProgress) => {
    const fd = new FormData();
    for (const f of Array.from(files || [])) fd.append('files', f);
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/import/server/preview');
      xhr.withCredentials = true;
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0 && onProgress) {
          onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
        }
      };
      xhr.upload.onload = () => onProgress?.(100);
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data?.error || `HTTP ${xhr.status}`));
      };
      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.send(fd);
    });
  },
  commitDiscordServerImport: (body, privateToken = '') =>
    apiFetch('/api/import/server/commit', {
      method: 'POST',
      headers: privateToken ? { 'x-private-token': privateToken } : {},
      body
    }),
  getImportJobs: () => apiFetch('/api/import/jobs'),
  createPlaceholderContact: (displayName, createDm = true, isPrivate = false, privateToken = '') =>
    apiFetch('/api/contacts/placeholder', {
      method: 'POST',
      headers: privateToken ? { 'x-private-token': privateToken } : {},
      body: { displayName, createDm, isPrivate }
    }),
  attachPlaceholderContact: (placeholderId, identifier) =>
    apiFetch(`/api/contacts/placeholder/${encodeURIComponent(placeholderId)}/attach`, {
      method: 'POST',
      body: { identifier }
    }),

  getStickerSounds: () => apiFetch('/api/n1d/sticker-sounds'),
  attachStickerSound: (formData) =>
    apiFetch('/api/n1d/sticker-sound', { method: 'POST', body: formData, isForm: true }),
  getLinkPreview: (url) =>
    apiFetch(`/api/links/preview?url=${encodeURIComponent(url)}`),

  getScheduledMessages: (roomId) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/scheduled`),
  scheduleMessage: (roomId, body) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/schedule`, { method: 'POST', body }),
  cancelScheduledMessage: (roomId, schedId) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/scheduled/${encodeURIComponent(schedId)}`, { method: 'DELETE' }),

  createPoll: (roomId, body) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/polls`, { method: 'POST', body }),
  votePoll: (roomId, pollId, optionIdx) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/polls/${encodeURIComponent(pollId)}/vote`, { method: 'POST', body: { optionIdx } }),
  closePoll: (roomId, pollId) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/polls/${encodeURIComponent(pollId)}/close`, { method: 'POST' }),

  updateGroupName: (roomId, name) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/group`, { method: 'POST', body: { name } }),
  addGroupMembers: (roomId, userIds) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/members/add`, { method: 'POST', body: { userIds } }),
  removeGroupMember: (roomId, userId) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/members/remove`, { method: 'POST', body: { userId } }),
  setGroupMemberRole: (roomId, userId, role) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/members/role`, { method: 'POST', body: { userId, role } }),
  leaveGroup: (roomId) =>
    apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/leave`, { method: 'POST' }),

  createSpace: (body, privateToken = '') =>
    apiFetch('/api/spaces', {
      method: 'POST',
      headers: privateToken ? { 'x-private-token': privateToken } : {},
      body
    }),
  updateSpace: (spaceId, body) =>
    apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}`, { method: 'PATCH', body }),
  deleteSpace: (spaceId) =>
    apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}`, { method: 'DELETE' }),
  leaveSpace: (spaceId) =>
    apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/leave`, { method: 'POST' }),
  addSpaceMembers: (spaceId, userIds) =>
    apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/members/add`, { method: 'POST', body: { userIds } }),
  removeSpaceMember: (spaceId, userId) =>
    apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/members/remove`, { method: 'POST', body: { userId } }),
  setSpaceMemberRole: (spaceId, userId, role) =>
    apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/members/role`, { method: 'POST', body: { userId, role } }),
  reassignSpaceMember: (spaceId, body) =>
    apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/members/reassign`, { method: 'POST', body }),
  saveSpaceProfile: (spaceId, body) =>
    apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/profile`, { method: 'POST', body }),
  uploadSpaceAvatar: (spaceId, file, userId = '') => {
    const fd = new FormData();
    fd.append('file', file);
    if (userId) fd.append('userId', userId);
    const qs = userId ? `?userId=${encodeURIComponent(userId)}` : '';
    return apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/profile/avatar${qs}`, { method: 'POST', body: fd, isForm: true });
  },
  deleteSpaceAvatar: (spaceId, userId = '') => {
    const qs = userId ? `?userId=${encodeURIComponent(userId)}` : '';
    return apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/profile/avatar${qs}`, { method: 'DELETE' });
  },
  uploadProfileBanner: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiFetch('/api/profile/banner', { method: 'POST', body: fd, isForm: true });
  },
  deleteProfileBanner: () => apiFetch('/api/profile/banner', { method: 'DELETE' }),
  uploadSpaceBanner: (spaceId, file, userId = '') => {
    const fd = new FormData();
    fd.append('file', file);
    if (userId) fd.append('userId', userId);
    const qs = userId ? `?userId=${encodeURIComponent(userId)}` : '';
    return apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/profile/banner${qs}`, { method: 'POST', body: fd, isForm: true });
  },
  deleteSpaceBanner: (spaceId, userId = '') => {
    const qs = userId ? `?userId=${encodeURIComponent(userId)}` : '';
    return apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/profile/banner${qs}`, { method: 'DELETE' });
  },
  createChannel: (spaceId, body) =>
    apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/channels`, { method: 'POST', body }),
  updateChannel: (spaceId, roomId, body) =>
    apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/channels/${encodeURIComponent(roomId)}`, { method: 'PATCH', body }),
  deleteChannel: (spaceId, roomId) =>
    apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/channels/${encodeURIComponent(roomId)}`, { method: 'DELETE' }),

  getVaultStatus: () => apiFetch('/api/vault/status'),
  setupVault: (keyword) => apiFetch('/api/vault/setup', { method: 'POST', body: { keyword } }),
  resetVault: (keyword) => apiFetch('/api/vault/reset', { method: 'POST', body: { keyword } }),
  changeVaultKeyword: (keyword, privateToken) =>
    apiFetch('/api/vault/change', {
      method: 'POST',
      headers: { 'x-private-token': privateToken },
      body: { keyword }
    }),
  unlockVault: (keyword) => apiFetch('/api/vault/unlock', { method: 'POST', body: { keyword } }),
  sealVault: (privateToken) =>
    apiFetch('/api/vault/seal', {
      method: 'POST',
      headers: privateToken ? { 'x-private-token': privateToken } : {}
    }),
  getVaultBootstrap: (privateToken) =>
    apiFetch('/api/vault/bootstrap', { headers: { 'x-private-token': privateToken } }),
  moveToVault: (kind, id, isPrivate, privateToken) =>
    apiFetch("/api/vault/move", {
      method: "POST",
      headers: { "x-private-token": privateToken },
      body: { kind, id, isPrivate }
    }),
  getMobileVersion: () => apiFetch("/api/mobile/version"),
  getAdminBetaConfig: (devToken) =>
    apiFetch("/api/admin/beta-config", { headers: { "x-dev-token": devToken } }),
  saveAdminBetaConfig: (devToken, body) =>
    apiFetch("/api/admin/beta-config", { method: "PUT", headers: { "x-dev-token": devToken }, body }),
  createAdminBetaInvite: (devToken, body) =>
    apiFetch("/api/admin/beta-invites", { method: "POST", headers: { "x-dev-token": devToken }, body }),
  revokeAdminBetaInvite: (devToken, id) =>
    apiFetch("/api/admin/beta-invites/" + encodeURIComponent(id), { method: "DELETE", headers: { "x-dev-token": devToken } }),
  getPassphraseStatus: () => apiFetch("/api/security/passphrases"),
  savePassphrase: (kind, passphrase) => apiFetch("/api/security/passphrases", { method: "POST", body: { kind, passphrase } }),
  clearPassphrase: (kind) => apiFetch("/api/security/passphrases/" + encodeURIComponent(kind), { method: "DELETE" })
};
