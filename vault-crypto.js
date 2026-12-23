/**
 * Zero-Knowledge E2EE Client for Cloudflare D1 Personal Vault (Web Crypto API)
 *
 * - Contains ZERO secrets, ZERO tokens, ZERO passwords, ZERO Gist IDs.
 * - Derives two independent 256-bit keys from Master Password via PBKDF2-SHA256 (100,000 iters):
 *   1. authVerifier = PBKDF2(password, "vault-auth-v1:" + encSalt) -> sent to Worker for login
 *   2. encKey       = PBKDF2(password, "vault-enc-v1:"  + encSalt) -> NEVER leaves browser!
 * - Encrypts/decrypts all Vault records client-side with AES-256-GCM + fresh 96-bit random IV.
 * - Chunked Base64 conversion avoids call-stack overflow on Safari / iOS with large JSON payloads.
 */
(function (root) {
  'use strict';

  const DEFAULT_API_URL = 'https://my-vault-api.phamtranhuy.workers.dev';
  const SESSION_STORAGE_KEY = 'cf_vault_session_v1';
  const API_URL_STORAGE_KEY = 'cf_vault_api_url_v1';
  const ALLOWED_KEYS = ['checklist_data.json', 'gym_data.json', 'sheets_data.json', 'tunnel_status.json'];
  const DEFAULT_ITERS = 100000;

  const SENSITIVE_CACHE_KEYS = [
    'my_checklist_data_v1',
    'my_checklist_deleted_ids_v1',
    'my_sheets_data_v1',
    'my_sheets_dirty_v1',
    'my_checklist_sheets_v1',
    'my_checklist_sheets_data_v1',
    'my_checklist_sheets_dirty_v1',
    'pcl_gym_data_v1',
    'pcl_gym_dirty_v1',
    'my_checklist_gym_dirty_v1',
    'my_checklist_cloud_config',
    'my_checklist_tunnel_status',
    'fb_auto_tasks_cache',
    'fb_auto_tasks_outbox',
    'my_checklist_backup',
    'remote_auth_pin',
    'mobile_remote_pin',
    'remote_auth_token',
    'mobile_remote_token'
  ];

  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder();

  let memorySession = null;
  let memoryCryptoKey = null;

  function getSubtle() {
    const c = (typeof globalThis !== 'undefined' && globalThis.crypto) || (typeof window !== 'undefined' && window.crypto);
    if (!c || !c.subtle) {
      throw new Error('Trình duyệt không hỗ trợ Web Crypto API (cần chạy qua HTTPS).');
    }
    return c;
  }

  function bytesToHex(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let out = '';
    for (let i = 0; i < arr.length; i++) {
      out += arr[i].toString(16).padStart(2, '0');
    }
    return out;
  }

  function bytesToBase64(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (typeof Buffer !== 'undefined' && typeof btoa === 'undefined') {
      return Buffer.from(arr).toString('base64');
    }
    const chunkSize = 0x8000;
    const chunks = [];
    for (let i = 0; i < arr.length; i += chunkSize) {
      chunks.push(String.fromCharCode.apply(null, arr.subarray(i, i + chunkSize)));
    }
    return btoa(chunks.join(''));
  }

  function base64ToBytes(b64) {
    if (typeof Buffer !== 'undefined' && typeof atob === 'undefined') {
      return new Uint8Array(Buffer.from(b64, 'base64'));
    }
    const bin = atob(b64);
    const len = bin.length;
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function randomHex(numBytes) {
    const c = getSubtle();
    const buf = new Uint8Array(numBytes);
    c.getRandomValues(buf);
    return bytesToHex(buf);
  }

  function detectDeviceLabel() {
    try {
      const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
      if (/iPhone/i.test(ua)) return 'iPhone (Safari/PWA)';
      if (/iPad/i.test(ua)) return 'iPad (Safari/PWA)';
      if (/Android/i.test(ua)) return 'Android (Chrome/PWA)';
      if (/Windows/i.test(ua)) return 'Windows Browser';
      if (/Macintosh/i.test(ua)) return 'Mac Browser';
    } catch (_) {}
    return 'Web Browser';
  }

  function getApiUrl() {
    try {
      if (typeof localStorage !== 'undefined') {
        const saved = (localStorage.getItem(API_URL_STORAGE_KEY) || '').trim();
        if (saved && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(saved)) {
          return saved.replace(/\/+$/, '');
        }
      }
    } catch (_) {}
    return DEFAULT_API_URL;
  }

  function setApiUrl(url) {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    if (!clean) {
      try { localStorage.removeItem(API_URL_STORAGE_KEY); } catch (_) {}
      return DEFAULT_API_URL;
    }
    if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(clean)) {
      throw new Error('URL Vault API phải bắt đầu bằng https://');
    }
    try { localStorage.setItem(API_URL_STORAGE_KEY, clean); } catch (_) {}
    return clean;
  }

  function readStoredSession() {
    if (memorySession && memorySession.token && memorySession.encKeyJwk) {
      if (!memorySession.expiresAt || memorySession.expiresAt > Date.now()) {
        return memorySession;
      }
      clearSession();
      return null;
    }
    const stores = [];
    try { if (typeof sessionStorage !== 'undefined') stores.push(sessionStorage); } catch (_) {}
    try { if (typeof localStorage !== 'undefined') stores.push(localStorage); } catch (_) {}

    for (const store of stores) {
      try {
        const raw = store.getItem(SESSION_STORAGE_KEY);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.token && parsed.encKeyJwk) {
          if (parsed.expiresAt && Number(parsed.expiresAt) <= Date.now()) {
            store.removeItem(SESSION_STORAGE_KEY);
            continue;
          }
          memorySession = parsed;
          return parsed;
        }
      } catch (_) {}
    }
    return null;
  }

  function persistSession(sess, rememberDevice) {
    memorySession = sess;
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(SESSION_STORAGE_KEY);
      if (typeof localStorage !== 'undefined') localStorage.removeItem(SESSION_STORAGE_KEY);
      const serialized = JSON.stringify(sess);
      if (rememberDevice && typeof localStorage !== 'undefined') {
        localStorage.setItem(SESSION_STORAGE_KEY, serialized);
      } else if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(SESSION_STORAGE_KEY, serialized);
      }
    } catch (_) {}
  }

  function clearSession() {
    memorySession = null;
    memoryCryptoKey = null;
    try { if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(SESSION_STORAGE_KEY); } catch (_) {}
    try { if (typeof localStorage !== 'undefined') localStorage.removeItem(SESSION_STORAGE_KEY); } catch (_) {}
  }

  function wipeLocalSensitiveCaches() {
    clearSession();
    try {
      if (typeof localStorage !== 'undefined') {
        for (const k of SENSITIVE_CACHE_KEYS) {
          localStorage.removeItem(k);
        }
      }
    } catch (_) {}
  }

  function isUnlocked() {
    return Boolean(readStoredSession());
  }

  function getSessionMeta() {
    const s = readStoredSession();
    if (!s) {
      return { unlocked: false, apiUrl: getApiUrl(), remember: false, deviceLabel: '', expiresAt: null };
    }
    return {
      unlocked: true,
      apiUrl: s.apiUrl || getApiUrl(),
      remember: Boolean(s.remember),
      deviceLabel: s.deviceLabel || '',
      expiresAt: s.expiresAt || null,
      pbkdf2Iters: s.pbkdf2Iters || DEFAULT_ITERS
    };
  }

  async function deriveKeys(password, encSalt, iterations) {
    const iters = Math.max(DEFAULT_ITERS, Number(iterations) || DEFAULT_ITERS);
    const saltLower = String(encSalt || '').trim().toLowerCase();
    const c = getSubtle();
    const baseKey = await c.subtle.importKey(
      'raw',
      textEncoder.encode(String(password || '')),
      'PBKDF2',
      false,
      ['deriveBits', 'deriveKey']
    );

    const authBits = await c.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: textEncoder.encode('vault-auth-v1:' + saltLower),
        iterations: iters,
        hash: 'SHA-256'
      },
      baseKey,
      256
    );
    const authVerifierHex = bytesToHex(new Uint8Array(authBits));

    const encKey = await c.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: textEncoder.encode('vault-enc-v1:' + saltLower),
        iterations: iters,
        hash: 'SHA-256'
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt']
    );
    const encKeyJwk = await c.subtle.exportKey('jwk', encKey);
    return { authVerifierHex, encKey, encKeyJwk, pbkdf2Iters: iters };
  }

  async function getActiveCryptoKey() {
    if (memoryCryptoKey) return memoryCryptoKey;
    const sess = readStoredSession();
    if (!sess || !sess.encKeyJwk) {
      const err = new Error('Vault đang khóa. Vui lòng nhập mật khẩu để mở khóa.');
      err.status = 401;
      throw err;
    }
    const c = getSubtle();
    memoryCryptoKey = await c.subtle.importKey(
      'jwk',
      sess.encKeyJwk,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    return memoryCryptoKey;
  }

  async function encryptEnvelope(obj, encKey, iterations) {
    const c = getSubtle();
    const iv = new Uint8Array(12);
    c.getRandomValues(iv);
    const plainBytes = textEncoder.encode(JSON.stringify(obj));
    const ctBuf = await c.subtle.encrypt({ name: 'AES-GCM', iv }, encKey, plainBytes);
    return JSON.stringify({
      v: 1,
      alg: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA256',
      iter: Math.max(DEFAULT_ITERS, Number(iterations) || DEFAULT_ITERS),
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(ctBuf))
    });
  }

  async function decryptEnvelope(payloadStr, encKey) {
    if (typeof payloadStr !== 'string' || !payloadStr.trim()) return null;
    const env = JSON.parse(payloadStr);
    if (!env || env.v !== 1 || env.alg !== 'AES-256-GCM' || !env.iv || !env.ct) {
      throw new Error('Gói dữ liệu không đúng định dạng AES-256-GCM.');
    }
    const c = getSubtle();
    const iv = base64ToBytes(env.iv);
    const ct = base64ToBytes(env.ct);
    const plainBuf = await c.subtle.decrypt({ name: 'AES-GCM', iv }, encKey, ct);
    return JSON.parse(textDecoder.decode(plainBuf));
  }

  async function apiFetch(path, options = {}) {
    const sess = readStoredSession();
    const baseUrl = (options.apiUrl || (sess && sess.apiUrl) || getApiUrl()).replace(/\/+$/, '');
    const headers = Object.assign({ Accept: 'application/json' }, options.headers || {});
    if (options.requireAuth !== false) {
      if (!sess || !sess.token) {
        const err = new Error('Chưa đăng nhập Vault.');
        err.status = 401;
        throw err;
      }
      headers.Authorization = 'Bearer ' + sess.token;
    }
    const fetchOpts = {
      method: options.method || 'GET',
      headers,
      cache: 'no-store'
    };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      fetchOpts.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }
    // Browsers enforce a hard 64KB cap on fetch keepalive bodies (throws TypeError if exceeded)
    if (options.keepalive && (!fetchOpts.body || fetchOpts.body.length <= 60000)) {
      fetchOpts.keepalive = true;
    }
    if (options.signal) fetchOpts.signal = options.signal;

    const res = await fetch(baseUrl + path, fetchOpts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || ('Vault API HTTP ' + res.status));
      err.status = res.status;
      err.code = data.code || '';
      err.remainingAttempts = data.remainingAttempts;
      err.retryAfterSeconds = data.retryAfterSeconds;
      if (res.status === 401 && options.requireAuth !== false) {
        clearSession();
      }
      throw err;
    }
    return data;
  }

  async function login(password, opts = {}) {
    const cleanPwd = String(password || '');
    if (!cleanPwd) throw new Error('Vui lòng nhập Mật khẩu Vault.');
    const apiUrl = getApiUrl();
    const rememberDevice = opts.rememberDevice !== false;
    const deviceLabel = String(opts.deviceLabel || detectDeviceLabel()).slice(0, 80);

    const params = await apiFetch('/api/auth/params', { requireAuth: false, apiUrl });
    if (!params.initialized || !params.encSalt) {
      throw new Error('Vault trên Cloudflare chưa được khởi tạo.');
    }

    const derived = await deriveKeys(cleanPwd, params.encSalt, params.pbkdf2Iters || DEFAULT_ITERS);
    const loginRes = await apiFetch('/api/auth/login', {
      method: 'POST',
      requireAuth: false,
      apiUrl,
      body: {
        authVerifier: derived.authVerifierHex,
        deviceLabel
      }
    });

    const sessionObj = {
      apiUrl,
      token: loginRes.token,
      expiresAt: loginRes.expiresAt,
      encSalt: loginRes.encSalt || params.encSalt,
      pbkdf2Iters: loginRes.pbkdf2Iters || derived.pbkdf2Iters,
      encKeyJwk: derived.encKeyJwk,
      deviceLabel,
      remember: rememberDevice
    };
    memoryCryptoKey = derived.encKey;
    persistSession(sessionObj, rememberDevice);
    return getSessionMeta();
  }

  async function verifySession() {
    if (!isUnlocked()) return false;
    try {
      await apiFetch('/api/auth/verify', { method: 'POST', body: {} });
      return true;
    } catch (err) {
      if (err && err.status === 401) return false;
      // Offline / transient error: keep current unlocked session
      return isUnlocked();
    }
  }

  async function fetchAllDecrypted(opts = {}) {
    const encKey = await getActiveCryptoKey();
    const res = await apiFetch('/api/vault?_t=' + Date.now(), { signal: opts.signal });
    const items = (res && res.items) || {};

    const decryptWarnings = [];
    let primaryAttempted = 0;
    let primarySucceeded = 0;

    const tryDecKey = async (k, isPrimary) => {
      if (!items[k] || !items[k].payload) return null;
      if (isPrimary) primaryAttempted++;
      try {
        const val = await decryptEnvelope(items[k].payload, encKey);
        if (isPrimary) primarySucceeded++;
        return val;
      } catch (err) {
        decryptWarnings.push(k);
        console.warn('[VaultClient] Bỏ qua bản ghi lỗi giải mã:', k, err && err.message ? err.message : err);
        return null;
      }
    };

    const [checklistData, gymData, sheetsData, tunnelStatus] = await Promise.all([
      tryDecKey('checklist_data.json', true),
      tryDecKey('gym_data.json', true),
      tryDecKey('sheets_data.json', true),
      tryDecKey('tunnel_status.json', false)
    ]);

    // Only treat as fatal key mismatch if ALL present primary records failed decryption
    if (primaryAttempted > 0 && primarySucceeded === 0) {
      const err = new Error('Không thể giải mã dữ liệu Vault (khóa phiên không khớp — hãy khóa và đăng nhập lại).');
      err.code = 'DECRYPT_FAILED';
      throw err;
    }

    return {
      checklistData,
      gymData,
      sheetsData,
      tunnelStatus,
      decryptWarnings,
      serverTime: res.serverTime || Date.now()
    };
  }

  async function fetchSingleDecrypted(key, opts = {}) {
    if (!ALLOWED_KEYS.includes(key)) throw new Error('Key không hợp lệ: ' + key);
    const encKey = await getActiveCryptoKey();
    const res = await apiFetch('/api/vault/' + encodeURIComponent(key) + '?_t=' + Date.now(), { signal: opts.signal });
    if (!res || !res.item || !res.item.payload) return null;
    return decryptEnvelope(res.item.payload, encKey);
  }

  async function putEncryptedFiles(filesObj, opts = {}) {
    const sess = readStoredSession();
    const encKey = await getActiveCryptoKey();
    const iters = (sess && sess.pbkdf2Iters) || DEFAULT_ITERS;
    const now = Date.now();
    const items = {};

    for (const key of Object.keys(filesObj || {})) {
      if (!ALLOWED_KEYS.includes(key)) continue;
      const val = filesObj[key];
      if (val === null || val === undefined) continue;
      const payload = await encryptEnvelope(val, encKey, iters);
      items[key] = {
        payload,
        updatedAt: Number(val && val.updatedAt) || now
      };
    }

    if (Object.keys(items).length === 0) return { ok: true, savedKeys: [] };
    return apiFetch('/api/vault', {
      method: 'PUT',
      body: { items },
      keepalive: Boolean(opts && opts.keepalive)
    });
  }

  async function listSessions() {
    const res = await apiFetch('/api/auth/sessions');
    return Array.isArray(res.sessions) ? res.sessions : [];
  }

  async function logout() {
    try {
      if (readStoredSession()) {
        await apiFetch('/api/auth/logout', { method: 'POST', body: {} });
      }
    } catch (_) {}
    wipeLocalSensitiveCaches();
  }

  async function logoutAllDevices(keepCurrent = false) {
    await apiFetch('/api/auth/logout-all', {
      method: 'POST',
      body: { keepCurrent: Boolean(keepCurrent) }
    });
    if (!keepCurrent) {
      wipeLocalSensitiveCaches();
    }
  }

  async function changePassword(currentPassword, newPassword) {
    const curStr = String(currentPassword || '');
    const newStr = String(newPassword || '');
    if (!curStr) throw new Error('Vui lòng nhập mật khẩu hiện tại.');
    if (newStr.length < 10) throw new Error('Mật khẩu mới phải dài tối thiểu 10 ký tự.');

    const sess = readStoredSession();
    if (!sess || !sess.encSalt) throw new Error('Vault đang khóa.');
    const iters = sess.pbkdf2Iters || DEFAULT_ITERS;

    const oldDerived = await deriveKeys(curStr, sess.encSalt, iters);
    const newEncSalt = randomHex(32);
    const newDerived = await deriveKeys(newStr, newEncSalt, iters);

    // Fetch & decrypt every record using oldDerived.encKey (also proves current password unlocks ciphertext!)
    const rawRes = await apiFetch('/api/vault');
    const items = (rawRes && rawRes.items) || {};
    const reencryptedItems = {};
    const now = Date.now();

    for (const k of ALLOWED_KEYS) {
      if (!items[k] || !items[k].payload) continue;
      let plainObj;
      try {
        plainObj = await decryptEnvelope(items[k].payload, oldDerived.encKey);
      } catch (_) {
        if (k === 'tunnel_status.json') continue;
        throw new Error('Mật khẩu hiện tại không đúng (không thể giải mã dữ liệu).');
      }
      reencryptedItems[k] = {
        payload: await encryptEnvelope(plainObj, newDerived.encKey, iters),
        updatedAt: Number(items[k].updatedAt) || now
      };
    }

    await apiFetch('/api/auth/change-password', {
      method: 'POST',
      body: {
        currentAuthVerifier: oldDerived.authVerifierHex,
        newAuthVerifier: newDerived.authVerifierHex,
        newEncSalt,
        reencryptedItems
      }
    });

    // Update current device session key without logging user out of this device
    memoryCryptoKey = newDerived.encKey;
    persistSession(
      Object.assign({}, sess, {
        encSalt: newEncSalt,
        pbkdf2Iters: iters,
        encKeyJwk: newDerived.encKeyJwk
      }),
      Boolean(sess.remember)
    );
    return { ok: true, updatedAt: now };
  }

  // =========================================================================
  // LAYER-2 INDEPENDENT SHEET VAULT E2EE (RAM-only non-extractable key!)
  // Encrypts sheets_data.json inside an inner AES-256-GCM envelope with its
  // own PBKDF2-SHA256 (150k iters) password. Neither the password nor the key
  // is EVER stored in GitHub, Cloudflare, localStorage, or sessionStorage.
  // =========================================================================
  const SHEET_VAULT_ITERS = 150000;

  function isSheetVaultEnvelope(obj) {
    return Boolean(
      obj &&
      typeof obj === 'object' &&
      obj.__sheetVaultV2 === true &&
      obj.alg === 'AES-256-GCM' &&
      typeof obj.salt === 'string' &&
      obj.salt.length >= 16 &&
      typeof obj.iv === 'string' &&
      typeof obj.ct === 'string'
    );
  }

  async function deriveSheetKey(sheetPassword, saltHex, iterations) {
    const pwdStr = String(sheetPassword || '');
    if (!pwdStr) throw new Error('Vui lòng nhập mật khẩu Lớp 2 cho Bảng Tính.');
    const iters = Math.max(SHEET_VAULT_ITERS, Number(iterations) || SHEET_VAULT_ITERS);
    const saltLower = String(saltHex || '').trim().toLowerCase();
    const c = getSubtle();
    const baseKey = await c.subtle.importKey(
      'raw',
      textEncoder.encode(pwdStr),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    // extractable = false -> key CANNOT be exported from WebCrypto RAM!
    return c.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: textEncoder.encode('sheet-vault-v2:' + saltLower),
        iterations: iters,
        hash: 'SHA-256'
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptSheetVault(plainSheetsObj, sheetKey, saltHex, iterations) {
    const iters = Math.max(SHEET_VAULT_ITERS, Number(iterations) || SHEET_VAULT_ITERS);
    const c = getSubtle();
    const iv = new Uint8Array(12);
    c.getRandomValues(iv);
    const updatedAt = Number(plainSheetsObj && plainSheetsObj.updatedAt) || Date.now();
    const cleanObj = Object.assign({}, plainSheetsObj, { updatedAt });
    const plainBytes = textEncoder.encode(JSON.stringify(cleanObj));
    const ctBuf = await c.subtle.encrypt({ name: 'AES-GCM', iv }, sheetKey, plainBytes);
    return {
      __sheetVaultV2: true,
      v: 2,
      alg: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA256',
      iter: iters,
      salt: String(saltHex || '').trim().toLowerCase(),
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(ctBuf)),
      sheetCount: Array.isArray(cleanObj.sheets) ? cleanObj.sheets.length : 0,
      updatedAt
    };
  }

  async function decryptSheetVault(envelope, passwordOrKey) {
    if (!isSheetVaultEnvelope(envelope)) {
      throw new Error('Gói dữ liệu Sheet Lớp 2 không hợp lệ.');
    }
    const iters = Math.max(SHEET_VAULT_ITERS, Number(envelope.iter) || SHEET_VAULT_ITERS);
    const key = typeof passwordOrKey === 'string'
      ? await deriveSheetKey(passwordOrKey, envelope.salt, iters)
      : passwordOrKey;
    if (!key) throw new Error('Thiếu khóa giải mã Sheet Lớp 2.');
    const c = getSubtle();
    const iv = base64ToBytes(envelope.iv);
    const ct = base64ToBytes(envelope.ct);
    const plainBuf = await c.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    const data = JSON.parse(textDecoder.decode(plainBuf));
    return { data, key, salt: envelope.salt, iter: iters };
  }

  async function createSheetVault(plainSheetsObj, newSheetPassword) {
    const pwdStr = String(newSheetPassword || '');
    if (pwdStr.length < 6) {
      throw new Error('Mật khẩu Lớp 2 phải dài tối thiểu 6 ký tự (nên từ 10 ký tự trở lên).');
    }
    const salt = randomHex(32);
    const iter = SHEET_VAULT_ITERS;
    const key = await deriveSheetKey(pwdStr, salt, iter);
    const envelope = await encryptSheetVault(plainSheetsObj, key, salt, iter);
    return { envelope, key, salt, iter };
  }

  const VaultClient = {
    DEFAULT_API_URL,
    ALLOWED_KEYS,
    getApiUrl,
    setApiUrl,
    isUnlocked,
    getSessionMeta,
    deriveKeys,
    encryptEnvelope,
    decryptEnvelope,
    isSheetVaultEnvelope,
    deriveSheetKey,
    encryptSheetVault,
    decryptSheetVault,
    createSheetVault,
    login,
    verifySession,
    fetchAllDecrypted,
    fetchSingleDecrypted,
    putEncryptedFiles,
    listSessions,
    logout,
    logoutAllDevices,
    changePassword,
    clearSession,
    wipeLocalSensitiveCaches
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = VaultClient;
  }
  if (root) {
    root.VaultClient = VaultClient;
  }
})(typeof window !== 'undefined' ? window : globalThis);
