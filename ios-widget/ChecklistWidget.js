// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: teal; icon-glyph: check-square;

/**
 * Checklist Cá Nhân & Gym — iPhone Widget + Shortcut Nhắc Nhở (Zero-Knowledge E2EE)
 *
 * Bảo mật:
 * - ZERO secret / ZERO mật khẩu / ZERO token trong mã nguồn.
 * - Khóa giải mã (encKey 256-bit) & session token chỉ lưu trong iOS Keychain phần cứng.
 * - CHỈ tải `checklist_data.json` và `gym_data.json` — TUYỆT ĐỐI KHÔNG tải `sheets_data.json`.
 * - Giải mã AES-256-GCM thuần JavaScript (nhanh < 5ms, tốn rất ít RAM cho iOS WidgetKit).
 * - Bộ nhớ đệm offline (khi mất mạng) cũng CHỈ lưu bản mã hóa AES-256-GCM, không lưu văn bản thô.
 *
 * Tham số tùy chọn (Parameter khi sửa Widget hoặc trong Apple Shortcuts):
 * - (để trống) / "all" : Việc chưa làm hôm nay + Buổi Gym hôm nay + số việc quá hạn
 * - "tasks"            : Chỉ việc cá nhân chưa xong (kèm việc quá hạn nếu hôm nay rỗng)
 * - "gym"              : Chỉ lịch tập Gym hôm nay & số hiệp còn lại (hợp xếp Smart Stack)
 * - "overdue"          : Chỉ các việc quá hạn chưa hoàn thành
 * - "notify"           : (Shortcuts) Tóm tắt việc + Gym hôm nay (trả RỖNG nếu đã xong 100%)
 * - "notify_gym"       : (Shortcuts) Chỉ nhắc buổi tập Gym hôm nay (trả RỖNG nếu tập xong/nghỉ)
 * - "notify_all"       : (Shortcuts) Nhắc cả việc quá hạn ngay cả khi hôm nay đã xong
 * - "needs_refresh"    : (Shortcuts Automation Khi đóng Safari) Trả "1" nếu vừa mở web từ Widget & có tick mới
 */

const DEFAULT_API_URL = 'https://my-vault-api.phamtranhuy.workers.dev';
const CHECKLIST_WEB_URL = 'https://tranhii00.github.io/my-checklist/';
const KEYCHAIN_KEY = 'cf_vault_widget_session_v1';
const CACHE_CHECKLIST_FILE = 'cf_vault_widget_checklist_enc_v1.json';
const CACHE_GYM_FILE = 'cf_vault_widget_gym_enc_v1.json';
const CACHE_META_FILE = 'cf_vault_widget_meta_v1.json';
const CACHE_LAUNCH_FILE = 'cf_vault_widget_launch_v1.json';
const WIDGET_THEME_FILE = 'cf_vault_widget_theme_v1.txt';
const REQUEST_TIMEOUT_SEC = 9;
const REFRESH_INTERVAL_MIN = 5;
const WIDGET_LAUNCH_WINDOW_MS = 60 * 60 * 1000; // 60 phút (đủ cho cả buổi tập Gym)

// Lịch Gym mặc định khớp 100% với my-checklist-web/gym-data.js
const GYM_PLAN_DAY_MAP = {
  lpp_6: {
    1: 'legs_a',
    2: 'push_a',
    3: 'pull_a',
    4: 'legs_b',
    5: 'push_b',
    6: 'pull_b',
    0: 'rest_sunday'
  },
  ppl_ul_5: {
    1: 'legs_a',
    2: 'push_a',
    3: 'pull_a',
    4: 'rest_midweek',
    5: 'ul_lower',
    6: 'ul_upper',
    0: 'rest_sunday'
  }
};

const REST_GROUP_IDS = new Set(['rest_sunday', 'rest_midweek']);

const VN_DAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

// ============================================================================
// 1. PURE-JS ENCODING HELPERS (Không phụ thuộc TextEncoder / atob / Buffer)
// ============================================================================
function utf8Encode(str) {
  const s = String(str || '');
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let cp = s.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  return new Uint8Array(out);
}

function utf8Decode(bytes) {
  const len = bytes.length;
  const chunks = [];
  let acc = '';
  let i = 0;
  while (i < len) {
    const b0 = bytes[i++];
    let cp;
    if (b0 < 0x80) {
      cp = b0;
    } else if ((b0 & 0xe0) === 0xc0 && i < len) {
      cp = ((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f);
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < len) {
      cp = ((b0 & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < len) {
      cp =
        ((b0 & 0x07) << 18) |
        ((bytes[i++] & 0x3f) << 12) |
        ((bytes[i++] & 0x3f) << 6) |
        (bytes[i++] & 0x3f);
    } else {
      cp = 0xfffd;
    }
    if (cp <= 0xffff) {
      acc += String.fromCharCode(cp);
    } else {
      cp -= 0x10000;
      acc += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
    if (acc.length >= 4096) {
      chunks.push(acc);
      acc = '';
    }
  }
  if (acc) chunks.push(acc);
  return chunks.join('');
}

const B64_LOOKUP = (() => {
  const lut = new Int8Array(128).fill(-1);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < chars.length; i++) lut[chars.charCodeAt(i)] = i;
  lut['-'.charCodeAt(0)] = 62;
  lut['_'.charCodeAt(0)] = 63;
  return lut;
})();

function base64Decode(b64Str) {
  const clean = String(b64Str || '').replace(/[\r\n\s=]+/g, '');
  const len = clean.length;
  const outLen = (len * 3) >> 2;
  const out = new Uint8Array(outLen);
  let p = 0;
  let i = 0;
  while (i < len) {
    const c0 = i < len ? B64_LOOKUP[clean.charCodeAt(i++) & 0x7f] : 0;
    const c1 = i < len ? B64_LOOKUP[clean.charCodeAt(i++) & 0x7f] : 0;
    const c2 = i < len ? B64_LOOKUP[clean.charCodeAt(i++) & 0x7f] : -1;
    const c3 = i < len ? B64_LOOKUP[clean.charCodeAt(i++) & 0x7f] : -1;
    if (c0 < 0 || c1 < 0) throw new Error('Base64 không hợp lệ');
    out[p++] = (c0 << 2) | (c1 >> 4);
    if (c2 >= 0 && p < outLen) out[p++] = ((c1 & 0x0f) << 4) | (c2 >> 2);
    if (c3 >= 0 && p < outLen) out[p++] = ((c2 & 0x03) << 6) | c3;
  }
  return p === outLen ? out : out.subarray(0, p);
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
  }
  return out;
}

function hexToBytes(hex) {
  const clean = String(hex || '').trim();
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error('Hex không hợp lệ');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// ============================================================================
// 2. PURE-JS SHA-256 + FAST PBKDF2-SHA256 (FIPS 180-4 / RFC 2898)
//    Chỉ chạy 1 lần duy nhất khi đăng nhập trong app — KHÔNG chạy trên Widget!
// ============================================================================
const SHA256_K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

const SHA256_INIT = new Int32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
]);

function sha256Compress(state, block, off, W) {
  for (let i = 0; i < 16; i++) {
    const j = off + (i << 2);
    W[i] = (block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3];
  }
  for (let i = 16; i < 64; i++) {
    const x = W[i - 15];
    const y = W[i - 2];
    const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
    const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
    W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
  }
  let a = state[0], b = state[1], c = state[2], d = state[3];
  let e = state[4], f = state[5], g = state[6], h = state[7];
  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const t1 = (h + S1 + ch + SHA256_K[i] + W[i]) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const t2 = (S0 + maj) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0;
    d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  state[0] = (state[0] + a) | 0;
  state[1] = (state[1] + b) | 0;
  state[2] = (state[2] + c) | 0;
  state[3] = (state[3] + d) | 0;
  state[4] = (state[4] + e) | 0;
  state[5] = (state[5] + f) | 0;
  state[6] = (state[6] + g) | 0;
  state[7] = (state[7] + h) | 0;
}

function sha256FromState(initState, prefixBytes, msgBytes, W) {
  const state = new Int32Array(initState);
  const mLen = msgBytes.length;
  const fullBlocks = mLen - (mLen % 64);
  for (let off = 0; off < fullBlocks; off += 64) {
    sha256Compress(state, msgBytes, off, W);
  }
  const rem = mLen - fullBlocks;
  const padLen = rem < 56 ? 64 : 128;
  const pad = new Uint8Array(padLen);
  pad.set(msgBytes.subarray(fullBlocks), 0);
  pad[rem] = 0x80;
  const totalBytes = prefixBytes + mLen;
  const bitHi = Math.floor(totalBytes / 0x20000000);
  const bitLo = (totalBytes << 3) >>> 0;
  pad[padLen - 8] = (bitHi >>> 24) & 0xff;
  pad[padLen - 7] = (bitHi >>> 16) & 0xff;
  pad[padLen - 6] = (bitHi >>> 8) & 0xff;
  pad[padLen - 5] = bitHi & 0xff;
  pad[padLen - 4] = (bitLo >>> 24) & 0xff;
  pad[padLen - 3] = (bitLo >>> 16) & 0xff;
  pad[padLen - 2] = (bitLo >>> 8) & 0xff;
  pad[padLen - 1] = bitLo & 0xff;
  sha256Compress(state, pad, 0, W);
  if (padLen === 128) sha256Compress(state, pad, 64, W);
  return state;
}

function stateToBytes(state, out) {
  for (let i = 0; i < 8; i++) {
    const v = state[i];
    const j = i << 2;
    out[j] = (v >>> 24) & 0xff;
    out[j + 1] = (v >>> 16) & 0xff;
    out[j + 2] = (v >>> 8) & 0xff;
    out[j + 3] = v & 0xff;
  }
}

function pbkdf2Sha256_32(passwordBytes, saltBytes, iterations) {
  const W = new Int32Array(64);
  const keyBlock = new Uint8Array(64);
  if (passwordBytes.length > 64) {
    const h = sha256FromState(SHA256_INIT, 0, passwordBytes, W);
    stateToBytes(h, keyBlock);
  } else {
    keyBlock.set(passwordBytes, 0);
  }

  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    ipad[i] = keyBlock[i] ^ 0x36;
    opad[i] = keyBlock[i] ^ 0x5c;
  }

  // Precompute SHA-256 states after ipad/opad (RFC 2104 — tăng tốc gấp 2 lần!)
  const ipadState = new Int32Array(SHA256_INIT);
  sha256Compress(ipadState, ipad, 0, W);
  const opadState = new Int32Array(SHA256_INIT);
  sha256Compress(opadState, opad, 0, W);

  // U_1 = HMAC(key, salt || 0x00000001)
  const saltBlk = new Uint8Array(saltBytes.length + 4);
  saltBlk.set(saltBytes, 0);
  saltBlk[saltBytes.length + 3] = 1;

  // Fixed 64-byte padded block for 32-byte messages: (64 + 32) * 8 = 768 = 0x0300 bits
  const buf64 = new Uint8Array(64);
  buf64[32] = 0x80;
  buf64[62] = 0x03;
  buf64[63] = 0x00;

  const work = new Int32Array(8);
  const acc = new Int32Array(8);

  const inner1 = sha256FromState(ipadState, 64, saltBlk, W);
  stateToBytes(inner1, buf64);
  work.set(opadState);
  sha256Compress(work, buf64, 0, W);
  acc.set(work);

  // U_2 .. U_iterations (0 heap allocations inside loop)
  const ip0 = ipadState[0], ip1 = ipadState[1], ip2 = ipadState[2], ip3 = ipadState[3];
  const ip4 = ipadState[4], ip5 = ipadState[5], ip6 = ipadState[6], ip7 = ipadState[7];
  const op0 = opadState[0], op1 = opadState[1], op2 = opadState[2], op3 = opadState[3];
  const op4 = opadState[4], op5 = opadState[5], op6 = opadState[6], op7 = opadState[7];

  for (let iter = 1; iter < iterations; iter++) {
    stateToBytes(work, buf64);
    work[0] = ip0; work[1] = ip1; work[2] = ip2; work[3] = ip3;
    work[4] = ip4; work[5] = ip5; work[6] = ip6; work[7] = ip7;
    sha256Compress(work, buf64, 0, W);

    stateToBytes(work, buf64);
    work[0] = op0; work[1] = op1; work[2] = op2; work[3] = op3;
    work[4] = op4; work[5] = op5; work[6] = op6; work[7] = op7;
    sha256Compress(work, buf64, 0, W);

    acc[0] ^= work[0]; acc[1] ^= work[1]; acc[2] ^= work[2]; acc[3] ^= work[3];
    acc[4] ^= work[4]; acc[5] ^= work[5]; acc[6] ^= work[6]; acc[7] ^= work[7];
  }

  const out = new Uint8Array(32);
  stateToBytes(acc, out);
  return out;
}

function deriveVaultKeysPureJs(password, encSalt, iterations) {
  const iters = Math.max(100000, Number(iterations) || 100000);
  const saltLower = String(encSalt || '').trim().toLowerCase();
  const pwdBytes = utf8Encode(String(password || ''));
  const authBytes = pbkdf2Sha256_32(pwdBytes, utf8Encode('vault-auth-v1:' + saltLower), iters);
  const encBytes = pbkdf2Sha256_32(pwdBytes, utf8Encode('vault-enc-v1:' + saltLower), iters);
  return {
    authVerifierHex: bytesToHex(authBytes),
    encKeyHex: bytesToHex(encBytes),
    pbkdf2Iters: iters
  };
}

// ============================================================================
// 3. PURE-JS AES-256-GCM DECRYPT (FIPS 197 + NIST SP 800-38D)
//    Chạy trực tiếp trên Widget (< 5ms, xác thực tag 128-bit constant-time)
// ============================================================================
const AES_SBOX = (() => {
  const sbox = new Uint8Array(256);
  const rotl8 = (x, s) => ((x << s) | (x >>> (8 - s))) & 0xff;
  let p = 1, q = 1;
  do {
    p = (p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0)) & 0xff;
    q ^= q << 1;
    q ^= q << 2;
    q ^= q << 4;
    q ^= q & 0x80 ? 0x09 : 0;
    q &= 0xff;
    sbox[p] = q ^ rotl8(q, 1) ^ rotl8(q, 2) ^ rotl8(q, 3) ^ rotl8(q, 4) ^ 0x63;
  } while (p !== 1);
  sbox[0] = 0x63;
  return sbox;
})();

const AES_RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40];

function aes256ExpandKey(key32) {
  if (!(key32 instanceof Uint8Array) || key32.length !== 32) {
    throw new Error('Khóa AES-256 phải đúng 32 bytes');
  }
  const rk = new Uint32Array(60);
  for (let i = 0; i < 8; i++) {
    const j = i << 2;
    rk[i] = ((key32[j] << 24) | (key32[j + 1] << 16) | (key32[j + 2] << 8) | key32[j + 3]) >>> 0;
  }
  for (let i = 8; i < 60; i++) {
    let t = rk[i - 1];
    if ((i & 7) === 0) {
      t = (
        (AES_SBOX[(t >>> 16) & 0xff] << 24) |
        (AES_SBOX[(t >>> 8) & 0xff] << 16) |
        (AES_SBOX[t & 0xff] << 8) |
        AES_SBOX[(t >>> 24) & 0xff]
      ) ^ (AES_RCON[(i >> 3) - 1] << 24);
    } else if ((i & 7) === 4) {
      t =
        (AES_SBOX[(t >>> 24) & 0xff] << 24) |
        (AES_SBOX[(t >>> 16) & 0xff] << 16) |
        (AES_SBOX[(t >>> 8) & 0xff] << 8) |
        AES_SBOX[t & 0xff];
    }
    rk[i] = (rk[i - 8] ^ t) >>> 0;
  }
  return rk;
}

function xtime(a) {
  return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;
}

function aes256EncryptBlock(rk, inp, out) {
  const s = new Uint8Array(16);
  for (let c = 0; c < 4; c++) {
    const w = rk[c];
    const j = c << 2;
    s[j] = inp[j] ^ ((w >>> 24) & 0xff);
    s[j + 1] = inp[j + 1] ^ ((w >>> 16) & 0xff);
    s[j + 2] = inp[j + 2] ^ ((w >>> 8) & 0xff);
    s[j + 3] = inp[j + 3] ^ (w & 0xff);
  }
  const t = new Uint8Array(16);
  for (let r = 1; r <= 14; r++) {
    // SubBytes + ShiftRows
    t[0] = AES_SBOX[s[0]];   t[1] = AES_SBOX[s[5]];   t[2] = AES_SBOX[s[10]];  t[3] = AES_SBOX[s[15]];
    t[4] = AES_SBOX[s[4]];   t[5] = AES_SBOX[s[9]];   t[6] = AES_SBOX[s[14]];  t[7] = AES_SBOX[s[3]];
    t[8] = AES_SBOX[s[8]];   t[9] = AES_SBOX[s[13]];  t[10] = AES_SBOX[s[2]];  t[11] = AES_SBOX[s[7]];
    t[12] = AES_SBOX[s[12]]; t[13] = AES_SBOX[s[1]];  t[14] = AES_SBOX[s[6]];  t[15] = AES_SBOX[s[11]];

    const base = r << 2;
    if (r < 14) {
      // MixColumns + AddRoundKey
      for (let c = 0; c < 4; c++) {
        const j = c << 2;
        const a0 = t[j], a1 = t[j + 1], a2 = t[j + 2], a3 = t[j + 3];
        const xr = a0 ^ a1 ^ a2 ^ a3;
        const w = rk[base + c];
        s[j] = a0 ^ xr ^ xtime(a0 ^ a1) ^ ((w >>> 24) & 0xff);
        s[j + 1] = a1 ^ xr ^ xtime(a1 ^ a2) ^ ((w >>> 16) & 0xff);
        s[j + 2] = a2 ^ xr ^ xtime(a2 ^ a3) ^ ((w >>> 8) & 0xff);
        s[j + 3] = a3 ^ xr ^ xtime(a3 ^ a0) ^ (w & 0xff);
      }
    } else {
      // Final round AddRoundKey
      for (let c = 0; c < 4; c++) {
        const j = c << 2;
        const w = rk[base + c];
        out[j] = t[j] ^ ((w >>> 24) & 0xff);
        out[j + 1] = t[j + 1] ^ ((w >>> 16) & 0xff);
        out[j + 2] = t[j + 2] ^ ((w >>> 8) & 0xff);
        out[j + 3] = t[j + 3] ^ (w & 0xff);
      }
    }
  }
}

function ghashMul(xWords, hWords) {
  let z0 = 0, z1 = 0, z2 = 0, z3 = 0;
  let v0 = hWords[0], v1 = hWords[1], v2 = hWords[2], v3 = hWords[3];
  for (let wi = 0; wi < 4; wi++) {
    const xw = xWords[wi];
    for (let bit = 31; bit >= 0; bit--) {
      if ((xw >>> bit) & 1) {
        z0 ^= v0; z1 ^= v1; z2 ^= v2; z3 ^= v3;
      }
      const lsb = v3 & 1;
      v3 = ((v3 >>> 1) | (v2 << 31)) >>> 0;
      v2 = ((v2 >>> 1) | (v1 << 31)) >>> 0;
      v1 = ((v1 >>> 1) | (v0 << 31)) >>> 0;
      v0 = (v0 >>> 1) >>> 0;
      if (lsb) v0 = (v0 ^ 0xe1000000) >>> 0;
    }
  }
  xWords[0] = z0 >>> 0;
  xWords[1] = z1 >>> 0;
  xWords[2] = z2 >>> 0;
  xWords[3] = z3 >>> 0;
}

function bytes16ToWords(b, off, w) {
  w[0] = ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0;
  w[1] = ((b[off + 4] << 24) | (b[off + 5] << 16) | (b[off + 6] << 8) | b[off + 7]) >>> 0;
  w[2] = ((b[off + 8] << 24) | (b[off + 9] << 16) | (b[off + 10] << 8) | b[off + 11]) >>> 0;
  w[3] = ((b[off + 12] << 24) | (b[off + 13] << 16) | (b[off + 14] << 8) | b[off + 15]) >>> 0;
}

function decryptVaultEnvelopePureJs(payloadStr, encKeyHex) {
  if (!payloadStr || typeof payloadStr !== 'string') return null;
  const env = JSON.parse(payloadStr);
  if (!env || env.v !== 1 || env.alg !== 'AES-256-GCM' || !env.iv || !env.ct) {
    throw new Error('Gói dữ liệu không đúng định dạng AES-256-GCM');
  }
  const iv = base64Decode(env.iv);
  if (iv.length !== 12) throw new Error('IV phải đúng 12 bytes (96-bit)');
  const combined = base64Decode(env.ct);
  if (combined.length < 16) throw new Error('Ciphertext không hợp lệ');

  const cLen = combined.length - 16;
  const ciphertext = combined.subarray(0, cLen);
  const authTag = combined.subarray(cLen);

  const rk = aes256ExpandKey(hexToBytes(encKeyHex));

  // H = AES_K(0^128)
  const zero = new Uint8Array(16);
  const hBytes = new Uint8Array(16);
  aes256EncryptBlock(rk, zero, hBytes);
  const hWords = new Uint32Array(4);
  bytes16ToWords(hBytes, 0, hWords);

  // GHASH(H, AAD=[], C)
  const sWords = new Uint32Array(4);
  const tmpBlk = new Uint8Array(16);
  const tmpWords = new Uint32Array(4);
  const fullLen = cLen - (cLen % 16);
  for (let off = 0; off < fullLen; off += 16) {
    bytes16ToWords(ciphertext, off, tmpWords);
    sWords[0] ^= tmpWords[0];
    sWords[1] ^= tmpWords[1];
    sWords[2] ^= tmpWords[2];
    sWords[3] ^= tmpWords[3];
    ghashMul(sWords, hWords);
  }
  if (fullLen < cLen) {
    tmpBlk.fill(0);
    tmpBlk.set(ciphertext.subarray(fullLen), 0);
    bytes16ToWords(tmpBlk, 0, tmpWords);
    sWords[0] ^= tmpWords[0];
    sWords[1] ^= tmpWords[1];
    sWords[2] ^= tmpWords[2];
    sWords[3] ^= tmpWords[3];
    ghashMul(sWords, hWords);
  }

  // Length block: bitlen(AAD)=0 || bitlen(C)
  const cBitHi = Math.floor(cLen / 0x20000000) >>> 0;
  const cBitLo = (cLen << 3) >>> 0;
  sWords[2] ^= cBitHi;
  sWords[3] ^= cBitLo;
  ghashMul(sWords, hWords);

  // J0 = iv || 0x00000001
  const ctr = new Uint8Array(16);
  ctr.set(iv, 0);
  ctr[15] = 1;
  const tagMask = new Uint8Array(16);
  aes256EncryptBlock(rk, ctr, tagMask);

  // Constant-time 16-byte tag verification
  let diff = 0;
  for (let wi = 0; wi < 4; wi++) {
    const sw = sWords[wi];
    const j = wi << 2;
    diff |= ((sw >>> 24) & 0xff) ^ tagMask[j] ^ authTag[j];
    diff |= ((sw >>> 16) & 0xff) ^ tagMask[j + 1] ^ authTag[j + 1];
    diff |= ((sw >>> 8) & 0xff) ^ tagMask[j + 2] ^ authTag[j + 2];
    diff |= (sw & 0xff) ^ tagMask[j + 3] ^ authTag[j + 3];
  }
  if (diff !== 0) {
    throw new Error('Giải mã AES-256-GCM thất bại (sai khóa hoặc mật khẩu Vault đã đổi).');
  }

  // AES-CTR decrypt starting from counter = 2
  const plain = new Uint8Array(cLen);
  const ks = new Uint8Array(16);
  let counter = 2;
  for (let off = 0; off < cLen; off += 16) {
    ctr[12] = (counter >>> 24) & 0xff;
    ctr[13] = (counter >>> 16) & 0xff;
    ctr[14] = (counter >>> 8) & 0xff;
    ctr[15] = counter & 0xff;
    counter = (counter + 1) >>> 0;
    aes256EncryptBlock(rk, ctr, ks);
    const n = Math.min(16, cLen - off);
    for (let k = 0; k < n; k++) {
      plain[off + k] = ciphertext[off + k] ^ ks[k];
    }
  }

  return JSON.parse(utf8Decode(plain));
}

// ============================================================================
// 4. DATE & DAILY PENDING SUMMARY AGGREGATOR (Lọc đúng cái CHƯA LÀM)
// ============================================================================
function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function formatLocalIsoDate(d) {
  const dt = d || new Date();
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

function parseLocalIsoDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return new Date();
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function formatShortVnDate(iso) {
  const d = parseLocalIsoDate(iso);
  return `${VN_DAYS[d.getDay()]}, ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
}

function formatDayMonth(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}` : String(iso || '');
}

function formatTimeHHMM(ts) {
  const d = ts ? new Date(ts) : new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function priorityRank(p) {
  if (p === 'high') return 0;
  if (p === 'medium') return 1;
  return 2;
}

function shortenExerciseTitle(name) {
  let s = String(name || '').trim();
  // Keep short distinguishing variant after "/" inside parentheses (e.g. "(4-Stack / Thanh ngang)" -> "· Thanh ngang")
  s = s.replace(/\s*\(([^)]+)\)/g, (_, inner) => {
    const clean = String(inner || '').trim();
    if (!clean) return '';
    if (clean.includes('/')) {
      const parts = clean.split('/').map((p) => p.trim()).filter(Boolean);
      const last = parts[parts.length - 1] || '';
      const shortLast = last.replace(/^Tay cầm\s+/i, '').trim();
      return shortLast && shortLast.length <= 16 ? ` · ${shortLast}` : '';
    }
    return clean.length <= 14 ? ` (${clean})` : '';
  });
  return s
    .replace(/\s+Machine\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// Mức tạ gần nhất TRƯỚC hôm nay của từng bài: { exerciseId: kg }
function collectLastWeights(rawTasks, gymObj, today) {
  const best = {};
  const consider = (exId, rawKg, rawDate) => {
    const kg = Number(rawKg);
    const date = String(rawDate || '').slice(0, 10);
    if (!exId || !(kg > 0) || !date || date >= today) return;
    if (!best[exId] || date >= best[exId].date) best[exId] = { kg, date };
  };
  const logs = (gymObj && gymObj.dailyLogs) || {};
  for (const date of Object.keys(logs)) {
    const weights = (logs[date] && logs[date].weights) || {};
    for (const exId of Object.keys(weights)) consider(exId, weights[exId], date);
  }
  for (const t of rawTasks) {
    if (t && t.gymExerciseId) consider(t.gymExerciseId, t.gymWeightKg, t.date || t.dateKey);
  }
  return best;
}

// Dữ liệu cũ có chỗ ghi mã bài "push_a_1", có chỗ "ex_push_a_1"
function exerciseIdVariants(exId) {
  const id = String(exId || '');
  return id.startsWith('ex_') ? [id, id.slice(3)] : [id, `ex_${id}`];
}

function computeDailySummary(checklistObj, gymObj, todayStr) {
  const today = todayStr || formatLocalIsoDate(new Date());
  const todayDateObj = parseLocalIsoDate(today);
  const dow = todayDateObj.getDay();

  const deletedSet = new Set(Array.isArray(checklistObj?.deletedIds) ? checklistObj.deletedIds : []);
  const rawTasks = Array.isArray(checklistObj?.tasks) ? checklistObj.tasks : [];

  const pendingNormal = [];
  const todayGymTasks = [];
  const overdueTasks = [];
  let doneNormalCount = 0;

  for (const t of rawTasks) {
    if (!t || !t.title || deletedSet.has(t.id)) continue;
    const dk = String(t.date || t.dateKey || t.dueDate || '').slice(0, 10);
    const isGym = t.gymType === 'exercise';
    const isDone = Boolean(t.completed);

    if (dk === today) {
      if (isGym) {
        todayGymTasks.push(t);
      } else if (isDone) {
        doneNormalCount++;
      } else {
        pendingNormal.push({
          id: t.id,
          title: String(t.title).trim(),
          time: String(t.time || t.dueTime || '').trim(),
          priority: t.priority || 'medium',
          isGym: false,
          dateKey: dk
        });
      }
    } else if (dk && dk < today && !isDone && !isGym) {
      overdueTasks.push({
        id: t.id,
        title: String(t.title).trim(),
        dateKey: dk,
        isGym: false,
        priority: t.priority || 'medium'
      });
    }
  }

  pendingNormal.sort((a, b) => {
    if (a.time && !b.time) return -1;
    if (!a.time && b.time) return 1;
    if (a.time && b.time && a.time !== b.time) return a.time.localeCompare(b.time);
    return priorityRank(a.priority) - priorityRank(b.priority);
  });

  // Sort overdue newest-first, normal tasks ahead of old unlogged gym rows
  overdueTasks.sort((a, b) => {
    if (a.isGym !== b.isGym) return a.isGym ? 1 : -1;
    return b.dateKey.localeCompare(a.dateKey);
  });

  // Resolve today's Gym workout (KHÔNG đếm trùng với todayGymTasks!)
  const dailyLog = gymObj?.dailyLogs?.[today] || null;
  const gymCleared = Boolean(dailyLog && dailyLog.clearedWorkout);
  const groups = Array.isArray(gymObj?.workoutGroups) ? gymObj.workoutGroups : [];
  const activeMode = gymObj?.activePlanMode && GYM_PLAN_DAY_MAP[gymObj.activePlanMode]
    ? gymObj.activePlanMode
    : 'lpp_6';
  const defaultGroupId = GYM_PLAN_DAY_MAP[activeMode][dow] || 'rest_sunday';
  const targetGroupId =
    (todayGymTasks[0] && todayGymTasks[0].gymGroupId) ||
    (dailyLog && dailyLog.workoutGroupId) ||
    defaultGroupId;
  const groupObj = groups.find((g) => g.id === targetGroupId) || null;

  let gymGroupName =
    (todayGymTasks[0] && todayGymTasks[0].gymGroupName) ||
    (dailyLog && dailyLog.workoutGroupName) ||
    (groupObj && groupObj.name) ||
    '';
  let gymShortName = (groupObj && groupObj.shortName) || gymGroupName.replace(/^T\d\s*-\s*/i, '').trim();
  const isRestDay = REST_GROUP_IDS.has(targetGroupId);

  const lastWeights = collectLastWeights(rawTasks, gymObj, today);
  const weightInfo = (exId, todayKg) => {
    const variants = exerciseIdVariants(exId);
    const logged = Number(todayKg) || variants.map((id) => Number(dailyLog && dailyLog.weights && dailyLog.weights[id])).find((kg) => kg > 0) || 0;
    const last = variants.map((id) => lastWeights[id]).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date))[0];
    return { todayKg: logged, lastKg: last ? last.kg : 0 };
  };

  const pendingGym = [];
  let totalGymEx = 0;
  let doneGymEx = 0;
  let totalGymSets = 0;
  let doneGymSets = 0;

  if (!gymCleared) {
    if (todayGymTasks.length > 0) {
      todayGymTasks.sort((a, b) => (Number(a.gymOrder) || 99) - (Number(b.gymOrder) || 99));
      for (const gt of todayGymTasks) {
        totalGymEx++;
        const checks = Array.isArray(gt.gymSetChecks) ? gt.gymSetChecks : [];
        const setsTotal = Math.max(0, Number(gt.gymSets) || checks.length || 0);
        const setsDone = gt.completed
          ? setsTotal
          : checks.filter(Boolean).length;
        totalGymSets += setsTotal;
        doneGymSets += setsDone;
        if (gt.completed) {
          doneGymEx++;
        } else {
          pendingGym.push({
            id: gt.id,
            title: shortenExerciseTitle(gt.title),
            fullTitle: String(gt.title).trim(),
            setsDone,
            setsTotal,
            reps: String(gt.gymReps || '').trim(),
            ...weightInfo(gt.gymExerciseId, gt.gymWeightKg),
            isKey: Boolean(gt.gymIsKey),
            isGym: true
          });
        }
      }
    } else if (groupObj && Array.isArray(groupObj.exercises) && groupObj.exercises.length > 0) {
      // Buổi sáng chưa mở app web: tự lấy lịch tập gợi ý hôm nay từ gym_data.json
      const sortedEx = [...groupObj.exercises].sort((a, b) => (Number(a.order || a.stt) || 99) - (Number(b.order || b.stt) || 99));
      const compMap = (dailyLog && dailyLog.completedExercises) || {};
      const setMap = (dailyLog && dailyLog.setProgress) || {};
      for (const ex of sortedEx) {
        totalGymEx++;
        const checks = Array.isArray(setMap[ex.id]) ? setMap[ex.id] : [];
        const setsTotal = Math.max(0, Number(ex.sets) || checks.length || 0);
        const isDone = Boolean(compMap[ex.id]) || (setsTotal > 0 && checks.length >= setsTotal && checks.slice(0, setsTotal).every(Boolean));
        const setsDone = isDone ? setsTotal : checks.filter(Boolean).length;
        totalGymSets += setsTotal;
        doneGymSets += setsDone;
        if (isDone) {
          doneGymEx++;
        } else {
          pendingGym.push({
            id: ex.id,
            title: shortenExerciseTitle(ex.name),
            fullTitle: String(ex.name || '').trim(),
            setsDone,
            setsTotal,
            reps: String(ex.reps || '').trim(),
            ...weightInfo(ex.id, 0),
            isKey: Boolean(ex.isKey),
            isGym: true
          });
        }
      }
    }
  }

  const totalNormalCount = doneNormalCount + pendingNormal.length;
  const totalToday = totalNormalCount + totalGymEx;
  const doneToday = doneNormalCount + doneGymEx;
  const pendingToday = pendingNormal.length + pendingGym.length;
  const pct = totalToday > 0 ? Math.round((doneToday / totalToday) * 100) : 100;

  return {
    today,
    dateLabel: formatShortVnDate(today),
    pendingNormal,
    doneNormalCount,
    totalNormalCount,
    overdueTasks,
    overdueCount: overdueTasks.length,
    overdueNormalCount: overdueTasks.filter((t) => !t.isGym).length,
    gym: {
      groupId: targetGroupId,
      name: gymGroupName || 'Nghỉ',
      shortName: gymShortName || 'Nghỉ',
      isRestDay,
      cleared: gymCleared,
      pending: pendingGym,
      doneEx: doneGymEx,
      totalEx: totalGymEx,
      doneSets: doneGymSets,
      totalSets: totalGymSets,
      remainingSets: Math.max(0, totalGymSets - doneGymSets),
      // Bài đang tập dở, nếu không có thì bài đầu tiên chưa tập
      next: pendingGym.find((e) => e.setsDone > 0) || pendingGym[0] || null
    },
    totalToday,
    doneToday,
    pendingToday,
    pct,
    allDoneToday: pendingToday === 0
  };
}

// "Hiệp 2/3 · 8-10 lần · tạ cũ 40 kg"
function nextExerciseDetail(ex, short) {
  const parts = [];
  if (ex.setsTotal > 0) parts.push(`Hiệp ${Math.min(ex.setsDone + 1, ex.setsTotal)}/${ex.setsTotal}`);
  if (!short && ex.reps) parts.push(/\d$/.test(ex.reps) ? `${ex.reps} lần` : ex.reps);
  if (ex.todayKg > 0) parts.push(`${ex.todayKg} kg`);
  else if (ex.lastKg > 0) parts.push(short ? `cũ ${ex.lastKg} kg` : `tạ cũ ${ex.lastKg} kg`);
  return parts.join(' · ');
}

function formatShortcutReminder(summary, mode) {
  const m = String(mode || 'notify').trim().toLowerCase();

  if (m === 'notify_gym' || m === 'gym') {
    if (summary.gym.cleared || summary.gym.pending.length === 0) return '';
    if (summary.gym.isRestDay && summary.gym.pending.length === 0) return '';
    const head = summary.gym.totalSets > 0
      ? `💪 ${summary.gym.name}: còn ${summary.gym.pending.length}/${summary.gym.totalEx} bài (${summary.gym.remainingSets} hiệp)`
      : `🏃 ${summary.gym.name}: còn ${summary.gym.pending.length} mục phục hồi`;
    const preview = summary.gym.pending.slice(0, 3).map((e) =>
      e.setsTotal > 0 ? `• ${e.title} (${e.setsDone}/${e.setsTotal}h)` : `• ${e.title}`
    );
    if (summary.gym.pending.length > 3) preview.push(`...và ${summary.gym.pending.length - 3} bài nữa`);
    return [head, ...preview].join('\n');
  }

  if (m === 'overdue') {
    if (summary.overdueCount === 0) return '';
    const head = `⚠️ Còn ${summary.overdueCount} việc quá hạn chưa làm:`;
    const preview = summary.overdueTasks.slice(0, 4).map((t) => `• [${formatDayMonth(t.dateKey)}] ${t.title}`);
    return [head, ...preview].join('\n');
  }

  const includeOverdueWhenTodayDone = m === 'notify_all';
  if (summary.pendingToday === 0 && (!includeOverdueWhenTodayDone || summary.overdueCount === 0)) {
    return ''; // Im lặng hoàn toàn khi đã xong 100%!
  }

  const parts = [];
  if (summary.pendingToday > 0) {
    const overdueTag = summary.overdueCount > 0 ? ` · ${summary.overdueCount} quá hạn` : '';
    parts.push(`📋 ${summary.dateLabel}: còn ${summary.pendingToday} mục chưa xong (${summary.pct}%)${overdueTag}`);
  } else {
    parts.push(`✅ Xong hết việc hôm nay, nhưng còn ${summary.overdueCount} việc quá hạn!`);
  }

  for (const t of summary.pendingNormal.slice(0, 3)) {
    parts.push(`○ ${t.time ? t.time + ' ' : ''}${t.title}`);
  }
  if (summary.pendingNormal.length > 3) {
    parts.push(`  +${summary.pendingNormal.length - 3} việc cá nhân khác`);
  }

  if (!summary.gym.cleared && summary.gym.pending.length > 0) {
    const setStr = summary.gym.totalSets > 0 ? ` · còn ${summary.gym.remainingSets} hiệp` : '';
    const firstEx = summary.gym.pending.slice(0, 2).map((e) => e.title).join(', ');
    parts.push(`💪 ${summary.gym.shortName} (${summary.gym.pending.length}/${summary.gym.totalEx} bài${setStr}): ${firstEx}${summary.gym.pending.length > 2 ? '...' : ''}`);
  } else if (summary.pendingToday === 0 && summary.overdueCount > 0) {
    for (const o of summary.overdueTasks.slice(0, 3)) {
      parts.push(`⚠️ [${formatDayMonth(o.dateKey)}] ${o.title}`);
    }
  }

  return parts.join('\n');
}

// ============================================================================
// 5. SCRIPTABLE KEYCHAIN, ENCRYPTED OFFLINE CACHE & NETWORK CLIENT
// ============================================================================
function loadSessionFromKeychain() {
  if (!Keychain.contains(KEYCHAIN_KEY)) return null;
  try {
    const raw = Keychain.get(KEYCHAIN_KEY);
    const parsed = JSON.parse(raw);
    if (parsed && parsed.token && parsed.encKeyHex) {
      return parsed;
    }
  } catch (_) {}
  return null;
}

function saveSessionToKeychain(sess) {
  Keychain.set(KEYCHAIN_KEY, JSON.stringify(sess));
}

function clearSessionAndEncryptedCache() {
  try {
    if (Keychain.contains(KEYCHAIN_KEY)) Keychain.remove(KEYCHAIN_KEY);
  } catch (_) {}
  try {
    const fm = FileManager.local();
    const dir = fm.cacheDirectory();
    for (const name of [CACHE_CHECKLIST_FILE, CACHE_GYM_FILE, CACHE_META_FILE, CACHE_LAUNCH_FILE]) {
      const p = fm.joinPath(dir, name);
      if (fm.fileExists(p)) fm.remove(p);
    }
  } catch (_) {}
}

function sleepMs(ms) {
  const delay = Math.max(0, Number(ms) || 0);
  return new Promise((resolve) => {
    if (typeof Timer !== 'undefined' && typeof Timer.schedule === 'function') {
      Timer.schedule(delay, false, resolve);
    } else if (typeof setTimeout === 'function') {
      setTimeout(resolve, delay);
    } else {
      resolve();
    }
  });
}

function saveEncryptedCache(checklistPayload, gymPayload, metaExtra = {}) {
  try {
    const fm = FileManager.local();
    const dir = fm.cacheDirectory();
    if (checklistPayload) fm.writeString(fm.joinPath(dir, CACHE_CHECKLIST_FILE), checklistPayload);
    if (gymPayload) fm.writeString(fm.joinPath(dir, CACHE_GYM_FILE), gymPayload);
    fm.writeString(
      fm.joinPath(dir, CACHE_META_FILE),
      JSON.stringify({
        cachedAt: Date.now(),
        checklistUpdatedAt: Number(metaExtra.checklistUpdatedAt) || 0,
        gymUpdatedAt: Number(metaExtra.gymUpdatedAt) || 0
      })
    );
  } catch (_) {}
}

function readEncryptedCache() {
  try {
    const fm = FileManager.local();
    const dir = fm.cacheDirectory();
    const cp = fm.joinPath(dir, CACHE_CHECKLIST_FILE);
    const gp = fm.joinPath(dir, CACHE_GYM_FILE);
    const mp = fm.joinPath(dir, CACHE_META_FILE);
    const checklistPayload = fm.fileExists(cp) ? fm.readString(cp) : null;
    const gymPayload = fm.fileExists(gp) ? fm.readString(gp) : null;
    let meta = {};
    if (fm.fileExists(mp)) {
      meta = JSON.parse(fm.readString(mp)) || {};
    }
    if (!checklistPayload && !gymPayload) return null;
    return {
      checklistPayload,
      gymPayload,
      cachedAt: meta.cachedAt || null,
      checklistUpdatedAt: Number(meta.checklistUpdatedAt) || 0,
      gymUpdatedAt: Number(meta.gymUpdatedAt) || 0
    };
  } catch (_) {
    return null;
  }
}

function readCacheMetaOnly() {
  try {
    const fm = FileManager.local();
    const mp = fm.joinPath(fm.cacheDirectory(), CACHE_META_FILE);
    if (!fm.fileExists(mp)) return {};
    return JSON.parse(fm.readString(mp)) || {};
  } catch (_) {
    return {};
  }
}

function recordWidgetLaunch() {
  try {
    const fm = FileManager.local();
    const meta = readCacheMetaOnly();
    fm.writeString(
      fm.joinPath(fm.cacheDirectory(), CACHE_LAUNCH_FILE),
      JSON.stringify({
        openedAt: Date.now(),
        checklistUpdatedAt: Number(meta.checklistUpdatedAt) || 0,
        gymUpdatedAt: Number(meta.gymUpdatedAt) || 0
      })
    );
  } catch (_) {}
}

function readWidgetLaunch() {
  try {
    const fm = FileManager.local();
    const lp = fm.joinPath(fm.cacheDirectory(), CACHE_LAUNCH_FILE);
    if (!fm.fileExists(lp)) return null;
    return JSON.parse(fm.readString(lp)) || null;
  } catch (_) {
    return null;
  }
}

function clearWidgetLaunch() {
  try {
    const fm = FileManager.local();
    const lp = fm.joinPath(fm.cacheDirectory(), CACHE_LAUNCH_FILE);
    if (fm.fileExists(lp)) fm.remove(lp);
  } catch (_) {}
}

async function httpJson(url, options = {}) {
  const req = new Request(url);
  req.method = options.method || 'GET';
  req.timeoutInterval = options.timeout || REQUEST_TIMEOUT_SEC;
  req.headers = Object.assign({ Accept: 'application/json' }, options.headers || {});
  if (options.body !== undefined) {
    req.headers['Content-Type'] = 'application/json';
    req.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  const raw = await req.loadString();
  const status = (req.response && req.response.statusCode) || 0;
  let data = {};
  try {
    if (raw) data = JSON.parse(raw);
  } catch (_) {}
  if (status < 200 || status >= 300) {
    const err = new Error(data.error || `HTTP ${status}`);
    err.status = status;
    err.code = data.code || '';
    err.remainingAttempts = data.remainingAttempts;
    err.retryAfterSeconds = data.retryAfterSeconds;
    throw err;
  }
  return data;
}

async function loginToVault(password, apiUrl) {
  const base = (apiUrl || DEFAULT_API_URL).replace(/\/+$/, '');
  const params = await httpJson(`${base}/api/auth/params`, { timeout: 15 });
  if (!params.initialized || !params.encSalt) {
    throw new Error('Vault trên Cloudflare chưa được khởi tạo.');
  }
  const derived = deriveVaultKeysPureJs(password, params.encSalt, params.pbkdf2Iters || 100000);
  const res = await httpJson(`${base}/api/auth/login`, {
    method: 'POST',
    timeout: 15,
    body: {
      authVerifier: derived.authVerifierHex,
      deviceLabel: 'iPhone Scriptable Widget'
    }
  });
  const sess = {
    apiUrl: base,
    token: res.token,
    encKeyHex: derived.encKeyHex,
    expiresAt: res.expiresAt || null,
    savedAt: Date.now()
  };
  saveSessionToKeychain(sess);
  return sess;
}

async function fetchAndDecryptWidgetData(sess) {
  const base = (sess.apiUrl || DEFAULT_API_URL).replace(/\/+$/, '');
  const headers = { Authorization: `Bearer ${sess.token}` };
  const ts = Date.now();

  try {
    // CHỈ tải 2 tệp checklist_data.json & gym_data.json — KHÔNG BAO GIỜ chạm sheets_data.json!
    const [cRes, gRes] = await Promise.all([
      httpJson(`${base}/api/vault/checklist_data.json?_t=${ts}`, { headers }),
      httpJson(`${base}/api/vault/gym_data.json?_t=${ts}`, { headers })
    ]);
    const cPayload = cRes?.item?.payload || null;
    const gPayload = gRes?.item?.payload || null;
    const checklistUpdatedAt = Number(cRes?.item?.updatedAt) || 0;
    const gymUpdatedAt = Number(gRes?.item?.updatedAt) || 0;
    saveEncryptedCache(cPayload, gPayload, { checklistUpdatedAt, gymUpdatedAt });

    const checklistObj = cPayload ? decryptVaultEnvelopePureJs(cPayload, sess.encKeyHex) : { tasks: [] };
    const gymObj = gPayload ? decryptVaultEnvelopePureJs(gPayload, sess.encKeyHex) : { workoutGroups: [], dailyLogs: {} };

    return {
      ok: true,
      offline: false,
      syncedAt: Date.now(),
      checklistUpdatedAt,
      gymUpdatedAt,
      summary: computeDailySummary(checklistObj, gymObj)
    };
  } catch (err) {
    if (err && err.status === 401) {
      return { ok: false, reason: 'expired', message: 'Phiên hết hạn hoặc đã đăng xuất từ xa.' };
    }
    if (err && /AES-256-GCM/i.test(err.message || '')) {
      return { ok: false, reason: 'key_mismatch', message: 'Mật khẩu Vault đã thay đổi. Hãy đăng nhập lại.' };
    }
    // Mất mạng / timeout -> giải mã bản cache mã hóa gần nhất
    const cached = readEncryptedCache();
    if (cached) {
      try {
        const checklistObj = cached.checklistPayload
          ? decryptVaultEnvelopePureJs(cached.checklistPayload, sess.encKeyHex)
          : { tasks: [] };
        const gymObj = cached.gymPayload
          ? decryptVaultEnvelopePureJs(cached.gymPayload, sess.encKeyHex)
          : { workoutGroups: [], dailyLogs: {} };
        return {
          ok: true,
          offline: true,
          syncedAt: cached.cachedAt || Date.now(),
          checklistUpdatedAt: cached.checklistUpdatedAt || 0,
          gymUpdatedAt: cached.gymUpdatedAt || 0,
          summary: computeDailySummary(checklistObj, gymObj)
        };
      } catch (_) {}
    }
    return { ok: false, reason: 'network', message: err?.message || 'Không có kết nối mạng.' };
  }
}

// ============================================================================
// 6. WIDGET THEMES & APPLE-NATIVE UI RENDERERS (5 Themes + 6 Widget Sizes)
// ============================================================================
const WIDGET_THEMES = {
  midnight: {
    id: 'midnight',
    label: '🌙 Midnight (Mặc định — Tối tinh tế)',
    bgTop: '#141b2d',
    bgBottom: '#0b101b',
    card: '#1d273c',
    cardOpacity: 0.72,
    cardBorder: '#2d3b58',
    emerald: '#10b981',
    emeraldSoft: '#34d399',
    cyan: '#38bdf8',
    amber: '#fbbf24',
    rose: '#fb7185',
    text: '#f8fafc',
    textSoft: '#e2e8f0',
    textMuted: '#94a3b8',
    textDim: '#64748b',
    track: '#253149',
    badgeOpacity: 0.16,
    isLight: false
  },
  warm: {
    id: 'warm',
    label: '☕ Warm Espresso (Ấm áp — Hợp hình nền ảnh)',
    bgTop: '#26201c',
    bgBottom: '#161210',
    card: '#332a24',
    cardOpacity: 0.78,
    cardBorder: '#4a3d34',
    emerald: '#f59e0b',
    emeraldSoft: '#fbbf24',
    cyan: '#fb923c',
    amber: '#fbbf24',
    rose: '#f87171',
    text: '#fef9f3',
    textSoft: '#f2e5d5',
    textMuted: '#c5b2a0',
    textDim: '#8e7c6d',
    track: '#3f342d',
    badgeOpacity: 0.18,
    isLight: false
  },
  glass: {
    id: 'glass',
    label: '🧊 Nordic Glass (Xanh khói dịu mắt)',
    bgTop: '#1f2b3d',
    bgBottom: '#152030',
    card: '#33445e',
    cardOpacity: 0.45,
    cardBorder: '#4c607d',
    emerald: '#2dd4bf',
    emeraldSoft: '#5eead4',
    cyan: '#7dd3fc',
    amber: '#fcd34d',
    rose: '#fda4af',
    text: '#ffffff',
    textSoft: '#f1f5f9',
    textMuted: '#cbd5e1',
    textDim: '#94a3b8',
    track: '#324259',
    badgeOpacity: 0.2,
    isLight: false
  },
  amoled: {
    id: 'amoled',
    label: '🖤 Pure OLED (Đen tuyền tối giản)',
    bgTop: '#07080a',
    bgBottom: '#000000',
    card: '#13161d',
    cardOpacity: 0.92,
    cardBorder: '#232936',
    emerald: '#10b981',
    emeraldSoft: '#34d399',
    cyan: '#22d3ee',
    amber: '#fbbf24',
    rose: '#fb7185',
    text: '#ffffff',
    textSoft: '#e5e7eb',
    textMuted: '#9ca3af',
    textDim: '#6b7280',
    track: '#1f2430',
    badgeOpacity: 0.18,
    isLight: false
  },
  light: {
    id: 'light',
    label: '☀️ Apple Light (Trắng sữa sáng sạch)',
    bgTop: '#ffffff',
    bgBottom: '#f2f5f9',
    card: '#ffffff',
    cardOpacity: 0.96,
    cardBorder: '#e2e8f0',
    emerald: '#059669',
    emeraldSoft: '#059669',
    cyan: '#0284c7',
    amber: '#d97706',
    rose: '#e11d48',
    text: '#0f172a',
    textSoft: '#1e293b',
    textMuted: '#475569',
    textDim: '#94a3b8',
    track: '#e2e8f0',
    badgeOpacity: 0.12,
    isLight: true
  }
};

let THEME = WIDGET_THEMES.midnight;

function loadSavedWidgetThemeId() {
  try {
    if (typeof FileManager === 'undefined') return 'midnight';
    const fm = FileManager.local();
    const p = fm.joinPath(fm.documentsDirectory(), WIDGET_THEME_FILE);
    if (fm.fileExists(p)) {
      const id = String(fm.readString(p) || '').trim().toLowerCase();
      if (WIDGET_THEMES[id]) return id;
    }
  } catch (_) {}
  return 'midnight';
}

function saveWidgetThemeId(themeId) {
  const id = WIDGET_THEMES[themeId] ? themeId : 'midnight';
  try {
    if (typeof FileManager !== 'undefined') {
      const fm = FileManager.local();
      fm.writeString(fm.joinPath(fm.documentsDirectory(), WIDGET_THEME_FILE), id);
    }
  } catch (_) {}
  THEME = WIDGET_THEMES[id];
  return id;
}

function applyWidgetTheme(themeOverride) {
  const clean = String(themeOverride || '').trim().toLowerCase();
  const id = WIDGET_THEMES[clean] ? clean : loadSavedWidgetThemeId();
  THEME = WIDGET_THEMES[id] || WIDGET_THEMES.midnight;
  return THEME;
}

function parseWidgetParamAndTheme(raw, fallbackMode = 'all') {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return { mode: fallbackMode, theme: '' };
  let theme = '';
  // Match explicit theme=<name> or theme token (midnight|warm|glass|amoled|light)
  const kvMatch = s.match(/\btheme\s*[:=]\s*(midnight|warm|glass|amoled|light)\b/);
  if (kvMatch) {
    theme = kvMatch[1];
  } else {
    const tokMatch = s.match(/(?:^|[\s|,;/])(midnight|warm|glass|amoled|light)(?:$|[\s|,;/])/);
    if (tokMatch) theme = tokMatch[1];
  }
  const stripped = s
    .replace(/\btheme\s*[:=]\s*(midnight|warm|glass|amoled|light)\b/g, '')
    .replace(/(?:^|[\s|,;/])(midnight|warm|glass|amoled|light)(?:$|[\s|,;/])/g, ' ')
    .replace(/[|,;/]+/g, ' ')
    .trim();
  return {
    mode: normalizeWidgetMode(stripped, fallbackMode),
    theme
  };
}

function makeDarkGradient() {
  const g = new LinearGradient();
  g.locations = [0, 1];
  g.colors = [new Color(THEME.bgTop), new Color(THEME.bgBottom)];
  g.startPoint = new Point(0, 0);
  g.endPoint = new Point(0.85, 1);
  return g;
}

function drawMiniRingImage(size, pct, strokeHex, trackHex, centerLabel, textHex) {
  const dc = new DrawContext();
  dc.size = new Size(size, size);
  dc.opaque = false;
  dc.respectScreenScale = true;

  const stroke = Math.max(3, Math.round(size * 0.115));
  const inset = stroke / 2 + 1.5;
  const cx = size / 2;
  const cy = size / 2;
  const r = cx - inset;

  // Track ring
  dc.setStrokeColor(new Color(trackHex || THEME.track));
  dc.setLineWidth(stroke);
  const bg = new Path();
  bg.addEllipse(new Rect(inset, inset, r * 2, r * 2));
  dc.addPath(bg);
  dc.strokePath();

  // Progress arc
  const ratio = Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
  if (ratio > 0) {
    const steps = Math.max(14, Math.round(64 * ratio));
    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + Math.PI * 2 * ratio;
    const arc = new Path();
    for (let i = 0; i <= steps; i++) {
      const a = startAngle + ((endAngle - startAngle) * i) / steps;
      const x = cx + r * Math.cos(a);
      const y = cy + r * Math.sin(a);
      if (i === 0) arc.move(new Point(x, y));
      else arc.addLine(new Point(x, y));
    }
    dc.setStrokeColor(new Color(strokeHex || THEME.emeraldSoft));
    dc.setLineWidth(stroke);
    dc.addPath(arc);
    dc.strokePath();
  }

  if (centerLabel !== undefined && centerLabel !== null && String(centerLabel) !== '') {
    dc.setTextColor(new Color(textHex || THEME.text));
    dc.setTextAlignedCenter();
    const fs = String(centerLabel).length >= 3 ? Math.round(size * 0.27) : Math.round(size * 0.34);
    dc.setFont(Font.boldRoundedSystemFont(fs));
    dc.drawTextInRect(String(centerLabel), new Rect(0, (size - fs * 1.25) / 2, size, fs * 1.3));
  }
  return dc.getImage();
}

function addSafeSymbol(parent, name, size, color) {
  try {
    const sym = SFSymbol.named(name);
    if (sym) {
      sym.applyFont(Font.systemFont(size));
      const img = parent.addImage(sym.image);
      img.imageSize = new Size(size, size);
      img.tintColor = color;
      img.resizable = false;
      return img;
    }
  } catch (_) {}
  return null;
}

function drawProgressBarImage(width, height, pct, fillHex, trackHex) {
  const dc = new DrawContext();
  dc.size = new Size(width, height);
  dc.opaque = false;
  dc.respectScreenScale = true;
  const radius = height / 2;

  const trackPath = new Path();
  trackPath.addRoundedRect(new Rect(0, 0, width, height), radius, radius);
  dc.addPath(trackPath);
  dc.setFillColor(new Color(trackHex || THEME.track));
  dc.fillPath();

  const ratio = Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
  if (ratio > 0) {
    const fillW = Math.max(height, Math.round(width * ratio));
    const fillPath = new Path();
    fillPath.addRoundedRect(new Rect(0, 0, fillW, height), radius, radius);
    dc.addPath(fillPath);
    dc.setFillColor(new Color(fillHex || THEME.emerald));
    dc.fillPath();
  }
  return dc.getImage();
}

function drawCircularGaugeImage(size, pct, centerText, subText) {
  const dc = new DrawContext();
  dc.size = new Size(size, size);
  dc.opaque = false;
  dc.respectScreenScale = true;

  const stroke = Math.max(4, Math.round(size * 0.1));
  const inset = stroke / 2 + 2;
  const cx = size / 2;
  const cy = size / 2;
  const r = cx - inset;

  // Vòng nền mờ
  dc.setStrokeColor(new Color('#ffffff', 0.25));
  dc.setLineWidth(stroke);
  const bg = new Path();
  bg.addEllipse(new Rect(inset, inset, r * 2, r * 2));
  dc.addPath(bg);
  dc.strokePath();

  // Cung tiến độ
  const ratio = Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
  if (ratio > 0) {
    const steps = Math.max(12, Math.round(64 * ratio));
    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + Math.PI * 2 * ratio;
    const arc = new Path();
    for (let i = 0; i <= steps; i++) {
      const a = startAngle + ((endAngle - startAngle) * i) / steps;
      const x = cx + r * Math.cos(a);
      const y = cy + r * Math.sin(a);
      if (i === 0) arc.move(new Point(x, y));
      else arc.addLine(new Point(x, y));
    }
    dc.setStrokeColor(Color.white());
    dc.setLineWidth(stroke);
    dc.addPath(arc);
    dc.strokePath();
  }

  dc.setTextColor(Color.white());
  dc.setTextAlignedCenter();
  dc.setFont(Font.boldSystemFont(Math.round(size * 0.34)));
  dc.drawTextInRect(String(centerText), new Rect(0, size * 0.22, size, size * 0.38));

  if (subText) {
    dc.setTextColor(new Color('#ffffff', 0.8));
    dc.setFont(Font.mediumSystemFont(Math.round(size * 0.15)));
    dc.drawTextInRect(String(subText), new Rect(0, size * 0.59, size, size * 0.22));
  }
  return dc.getImage();
}

function getScriptRunUrl(queryParams = null) {
  let base = `scriptable:///run?scriptName=${encodeURIComponent(Script.name())}`;
  if (queryParams && typeof queryParams === 'object') {
    const parts = [];
    for (const [k, v] of Object.entries(queryParams)) {
      if (v !== undefined && v !== null && String(v) !== '') {
        parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
      }
    }
    if (parts.length > 0) base += '&' + parts.join('&');
  }
  return base;
}

function getWidgetOpenWebUrl() {
  return getScriptRunUrl({ action: 'open_web' });
}

function getWidgetRefreshUrl() {
  return getScriptRunUrl({ action: 'refresh' });
}

function buildStatusWidget(family, title, subtitle, isAuthError) {
  const w = new ListWidget();
  const isAccessory = String(family || '').startsWith('accessory');
  w.url = isAuthError ? getScriptRunUrl() : getWidgetOpenWebUrl();
  w.refreshAfterDate = new Date(Date.now() + REFRESH_INTERVAL_MIN * 60 * 1000);

  if (family === 'accessoryInline') {
    const t = w.addText(isAuthError ? '🔒 Mở khóa Vault' : `⚠ ${title}`);
    t.font = Font.semiboldSystemFont(12);
    return w;
  }
  if (family === 'accessoryCircular') {
    w.addAccessoryWidgetBackground = true;
    addSafeSymbol(w, isAuthError ? 'lock.shield' : 'wifi.slash', 22, Color.white());
    return w;
  }
  if (isAccessory) {
    w.setPadding(2, 2, 2, 2);
    const t = w.addText(isAuthError ? '🔒 Personal Vault' : title);
    t.font = Font.boldSystemFont(12);
    t.lineLimit = 1;
    const s = w.addText(subtitle);
    s.font = Font.systemFont(10);
    s.textOpacity = 0.8;
    s.lineLimit = 2;
    return w;
  }

  w.backgroundGradient = makeDarkGradient();
  w.setPadding(14, 14, 14, 14);
  w.addSpacer();
  const row = w.addStack();
  row.centerAlignContent();
  addSafeSymbol(row, isAuthError ? 'lock.shield.fill' : 'exclamationmark.triangle.fill', 18, new Color(isAuthError ? THEME.emeraldSoft : THEME.amber));
  row.addSpacer(6);
  const h = row.addText(title);
  h.font = Font.boldSystemFont(14);
  h.textColor = new Color(THEME.text);
  h.lineLimit = 1;
  w.addSpacer(6);
  const b = w.addText(subtitle);
  b.font = Font.systemFont(11);
  b.textColor = new Color(THEME.textMuted);
  b.lineLimit = 3;
  w.addSpacer();
  return w;
}

function addTaskRow(parent, item, options = {}) {
  const fontSize = options.fontSize || 11.8;
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 6;

  const isPartialGym = item.isGym && item.setsDone > 0 && item.setsDone < item.setsTotal;
  const iconName = item.isOverdue
    ? 'clock.badge.exclamationmark'
    : item.isGym
      ? (isPartialGym ? 'circle.lefthalf.filled' : 'dumbbell.fill')
      : 'circle';
  const iconColor = item.isOverdue
    ? new Color(THEME.amber)
    : item.isGym
      ? new Color(isPartialGym ? THEME.emeraldSoft : THEME.cyan)
      : item.priority === 'high'
        ? new Color(THEME.rose)
        : new Color(THEME.emeraldSoft);

  const sym = addSafeSymbol(row, iconName, Math.max(9.5, fontSize - 1.2), iconColor);
  if (!sym) {
    const bullet = row.addText(item.isGym ? '▪' : '○');
    bullet.font = Font.boldSystemFont(fontSize);
    bullet.textColor = iconColor;
  }

  const label = row.addText(item.title);
  label.font = Font.mediumSystemFont(fontSize);
  label.textColor = new Color(THEME.textSoft);
  label.lineLimit = 1;
  label.minimumScaleFactor = 0.85;

  if (options.showBadge !== false) {
    let badgeText = '';
    let badgeColor = THEME.textMuted;
    if (item.isGym && item.setsTotal > 0) {
      const kg = item.todayKg || item.lastKg || 0;
      badgeText = `${item.setsDone}/${item.setsTotal}h${options.showKg && kg > 0 ? ` · ${kg}kg` : ''}`;
      badgeColor = item.setsDone > 0 ? THEME.emeraldSoft : THEME.cyan;
    } else if (item.time) {
      badgeText = item.time;
      badgeColor = THEME.emeraldSoft;
    } else if (item.isOverdue && item.dateKey) {
      badgeText = formatDayMonth(item.dateKey);
      badgeColor = THEME.amber;
    }
    if (badgeText) {
      row.addSpacer();
      const pill = row.addStack();
      pill.backgroundColor = new Color(badgeColor, THEME.badgeOpacity || 0.16);
      pill.cornerRadius = 5;
      pill.setPadding(1.5, 5, 1.5, 5);
      const b = pill.addText(badgeText);
      b.font = Font.boldMonospacedSystemFont(Math.max(8.5, fontSize - 2.6));
      b.textColor = new Color(badgeColor);
      b.lineLimit = 1;
    }
  }
  return row;
}

// Khung "Bài kế tiếp" cho widget ở chế độ gym
function addNextExerciseCard(parent, ex, options = {}) {
  const box = parent.addStack();
  box.layoutVertically();
  box.backgroundColor = new Color(THEME.cyan, THEME.badgeOpacity || 0.16);
  box.cornerRadius = 10;
  box.setPadding(5, 9, 5, 9);
  const row = box.addStack();
  const name = row.addText(ex.title);
  name.font = Font.boldSystemFont(options.fontSize || 12);
  name.textColor = new Color(THEME.text);
  name.lineLimit = 1;
  name.minimumScaleFactor = 0.8;
  row.addSpacer();
  const detail = nextExerciseDetail(ex, options.short);
  if (detail) {
    box.addSpacer(2);
    const line = box.addText(detail);
    line.font = Font.semiboldSystemFont((options.fontSize || 12) - 2);
    line.textColor = new Color(THEME.cyan);
    line.lineLimit = 1;
    line.minimumScaleFactor = 0.8;
  }
}

function normalizeWidgetMode(raw, fallback = 'all') {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return fallback;
  if (s === 'needs_refresh' || s === 'auto_refresh' || s === 'notify' || s === 'notify_gym' || s === 'notify_all' || s === 'count') {
    return s;
  }
  const hasTask = /\b(tasks?|todo|viec|việc)\b/.test(s);
  const hasGym = /\b(gym|workout|tap|tập)\b/.test(s);
  if ((hasTask && hasGym) || s === 'all' || s === 'both') return 'all';
  if (hasGym) return 'gym';
  if (hasTask) return 'tasks';
  if (/\b(overdue|late|tre|trễ|quá hạn)\b/.test(s)) return 'overdue';
  return s;
}

function getFilteredItems(summary, mode) {
  const m = normalizeWidgetMode(mode, 'all');
  if (m === 'gym') {
    return summary.gym.pending.map((g) => ({ ...g, isGym: true }));
  }
  if (m === 'overdue') {
    return summary.overdueTasks.map((o) => ({ ...o, isOverdue: true }));
  }
  if (m === 'tasks') {
    return summary.pendingNormal;
  }
  // Default "all": việc cá nhân hôm nay trước, sau đó đến bài tập Gym hôm nay
  return [...summary.pendingNormal, ...summary.gym.pending];
}

function buildAccessoryInline(summary, mode) {
  const w = new ListWidget();
  w.url = getWidgetOpenWebUrl();
  const m = String(mode || 'all').toLowerCase();
  let line = '';
  if (m === 'gym') {
    line = summary.gym.pending.length > 0
      ? `💪 ${summary.gym.next.title}${summary.gym.next.todayKg || summary.gym.next.lastKg ? ` · ${summary.gym.next.todayKg || summary.gym.next.lastKg}kg` : ''}`
      : `✓ Xong Gym ${summary.gym.shortName}`;
  } else if (m === 'overdue') {
    line = summary.overdueCount > 0 ? `⚠ ${summary.overdueCount} việc quá hạn` : '✓ Không có việc trễ';
  } else if (summary.allDoneToday) {
    line = '✓ Xong hết hôm nay!';
  } else {
    const gymPart = summary.gym.pending.length > 0 ? ` · ${summary.gym.shortName}` : '';
    line = `☐ Còn ${summary.pendingToday} mục${gymPart}`;
  }
  const t = w.addText(line);
  t.font = Font.semiboldSystemFont(12);
  t.lineLimit = 1;
  return w;
}

function buildAccessoryCircular(summary, mode) {
  const w = new ListWidget();
  w.url = getWidgetOpenWebUrl();
  w.setPadding(0, 0, 0, 0);
  const m = String(mode || 'all').toLowerCase();
  let pct = summary.pct;
  let mainNum = summary.allDoneToday ? '✓' : String(summary.pendingToday);
  let sub = summary.allDoneToday ? 'xong' : 'còn';

  if (m === 'gym') {
    pct = summary.gym.totalSets > 0
      ? Math.round((summary.gym.doneSets / summary.gym.totalSets) * 100)
      : (summary.gym.totalEx > 0 ? Math.round((summary.gym.doneEx / summary.gym.totalEx) * 100) : 100);
    mainNum = summary.gym.pending.length === 0 ? '✓' : String(summary.gym.pending.length);
    sub = 'bài';
  } else if (m === 'overdue') {
    pct = summary.overdueCount === 0 ? 100 : 20;
    mainNum = summary.overdueCount === 0 ? '✓' : String(summary.overdueCount);
    sub = 'trễ';
  }

  const img = w.addImage(drawCircularGaugeImage(112, pct, mainNum, sub));
  img.centerAlignImage();
  return w;
}

function buildAccessoryRectangular(summary, mode) {
  const w = new ListWidget();
  w.url = getWidgetOpenWebUrl();
  w.setPadding(2, 2, 2, 2);

  const m = String(mode || 'all').toLowerCase();
  const items = getFilteredItems(summary, m);

  // Dòng tiêu đề đậm
  const hdr = w.addStack();
  hdr.centerAlignContent();
  hdr.spacing = 4;
  let hdrText = '';
  if (m === 'gym') {
    hdrText = summary.gym.pending.length > 0
      ? `GYM ${summary.gym.shortName.toUpperCase()} · ${summary.gym.pending.length} BÀI`
      : `✓ XONG GYM ${summary.gym.shortName.toUpperCase()}`;
  } else if (m === 'overdue') {
    hdrText = summary.overdueCount > 0 ? `QUÁ HẠN: ${summary.overdueCount} VIỆC` : '✓ HẾT VIỆC QUÁ HẠN';
  } else if (summary.allDoneToday) {
    hdrText = '✓ XONG HẾT HÔM NAY!';
  } else {
    hdrText = `CHƯA LÀM: ${summary.pendingToday} · ${summary.pct}%`;
  }
  const ht = hdr.addText(hdrText);
  ht.font = Font.boldSystemFont(11);
  ht.lineLimit = 1;
  ht.minimumScaleFactor = 0.8;

  w.addSpacer(2);

  if (items.length === 0) {
    const ok = w.addText('✓ Đã xong toàn bộ hôm nay!');
    ok.font = Font.systemFont(10.5);
    ok.textOpacity = 0.85;
    ok.lineLimit = 2;
    return w;
  }

  if (m === 'gym') {
    const nameTxt = w.addText(summary.gym.next.title);
    nameTxt.font = Font.semiboldSystemFont(12);
    nameTxt.lineLimit = 1;
    nameTxt.minimumScaleFactor = 0.8;
    const detailTxt = w.addText(nextExerciseDetail(summary.gym.next, false));
    detailTxt.font = Font.mediumSystemFont(10.5);
    detailTxt.lineLimit = 1;
    detailTxt.minimumScaleFactor = 0.75;
    return w;
  }

  for (const it of items.slice(0, 2)) {
    const prefix = it.isOverdue ? '!' : '○';
    const suffix = it.isGym && it.setsTotal > 0 ? ` ${it.setsDone}/${it.setsTotal}h` : (it.time ? ` ${it.time}` : '');
    const rowTxt = w.addText(`${prefix} ${it.title}${suffix}`);
    rowTxt.font = Font.mediumSystemFont(10.5);
    rowTxt.lineLimit = 1;
    rowTxt.minimumScaleFactor = 0.85;
  }

  w.addSpacer(1);
  const footParts = [];
  if (items.length > 2) footParts.push(`+${items.length - 2} nữa`);
  if (m === 'all' && summary.gym.pending.length > 0 && summary.gym.totalSets > 0) {
    footParts.push(`${summary.gym.shortName} ${summary.gym.doneSets}/${summary.gym.totalSets}h`);
  }
  if (footParts.length > 0) {
    const ft = w.addText(footParts.join(' · '));
    ft.font = Font.semiboldSystemFont(9.5);
    ft.textOpacity = 0.72;
    ft.lineLimit = 1;
    ft.minimumScaleFactor = 0.8;
  }
  return w;
}

function buildSmallWidget(summary, mode, meta) {
  const w = new ListWidget();
  w.backgroundGradient = makeDarkGradient();
  w.url = getWidgetOpenWebUrl();
  w.setPadding(13, 13, 12, 13);

  const m = normalizeWidgetMode(mode, 'all');
  const items = getFilteredItems(summary, m);

  const countVal = m === 'gym'
    ? summary.gym.pending.length
    : m === 'overdue'
      ? summary.overdueCount
      : m === 'tasks'
        ? summary.pendingNormal.length
        : summary.pendingToday;

  const doneVal = m === 'gym'
    ? summary.gym.doneEx
    : m === 'tasks'
      ? summary.doneNormalCount
      : summary.doneToday;
  const totalVal = m === 'gym'
    ? summary.gym.totalEx
    : m === 'tasks'
      ? summary.totalNormalCount
      : summary.totalToday;
  const ringPct = m === 'gym' && summary.gym.totalSets > 0
    ? Math.round((summary.gym.doneSets / summary.gym.totalSets) * 100)
    : (totalVal > 0 ? Math.round((doneVal / totalVal) * 100) : 100);
  const accentHex = m === 'gym' ? THEME.cyan : (m === 'overdue' ? THEME.amber : THEME.emeraldSoft);

  // === CLEAN APPLE-NATIVE HEADER WITH MINI DONUT RING ===
  const hdr = w.addStack();
  hdr.centerAlignContent();
  const hLeft = hdr.addStack();
  hLeft.layoutVertically();
  hLeft.spacing = 1;

  const badgeTxt = m === 'gym'
    ? (summary.gym.shortName || 'GYM').toUpperCase()
    : m === 'overdue'
      ? 'QUÁ HẠN'
      : m === 'tasks'
        ? 'VIỆC HÔM NAY'
        : 'CHECKLIST';
  const lbl = hLeft.addText(badgeTxt);
  lbl.font = Font.boldSystemFont(9.5);
  lbl.textColor = new Color(accentHex);
  lbl.lineLimit = 1;

  const dTxt = hLeft.addText(summary.dateLabel);
  dTxt.font = Font.boldSystemFont(13);
  dTxt.textColor = new Color(THEME.text);
  dTxt.lineLimit = 1;

  hdr.addSpacer();

  const ringLabel = countVal === 0 ? '✓' : String(countVal);
  const ringImg = hdr.addImage(
    drawMiniRingImage(30, countVal === 0 ? 100 : Math.max(ringPct, 0), accentHex, THEME.track, ringLabel, countVal === 0 ? accentHex : THEME.text)
  );
  ringImg.imageSize = new Size(30, 30);

  w.addSpacer(8);

  if (items.length === 0) {
    w.addSpacer();
    const okBox = w.addStack();
    okBox.layoutVertically();
    okBox.backgroundColor = new Color(THEME.card, THEME.cardOpacity || 0.72);
    okBox.cornerRadius = 11;
    okBox.borderColor = new Color(THEME.cardBorder);
    okBox.borderWidth = 0.8;
    okBox.setPadding(9, 10, 9, 10);

    const ok1 = okBox.addText('✓ Xong hết rồi!');
    ok1.font = Font.boldSystemFont(12);
    ok1.textColor = new Color(THEME.emeraldSoft);
    okBox.addSpacer(2);
    const ok2 = okBox.addText(m === 'gym' ? 'Đã xong buổi tập hôm nay' : 'Thảnh thơi nghỉ ngơi thôi');
    ok2.font = Font.mediumSystemFont(9.5);
    ok2.textColor = new Color(THEME.textMuted);
    ok2.lineLimit = 2;
    w.addSpacer();
  } else {
    let rows = items.slice(0, 3);
    if (m === 'gym') {
      addNextExerciseCard(w, summary.gym.next, { fontSize: 11.5, short: true });
      w.addSpacer(5);
      rows = items.filter((ex) => ex.id !== summary.gym.next.id).slice(0, 1);
    }
    const listBox = w.addStack();
    listBox.layoutVertically();
    listBox.spacing = 5.5;
    for (const item of rows) {
      addTaskRow(listBox, item, { fontSize: 11.2, showBadge: m === 'gym' });
    }
    w.addSpacer();
  }

  // Minimal clean footer (ZERO overdue clutter!)
  const foot = w.addStack();
  foot.centerAlignContent();
  const shownRows = m === 'gym' ? 2 : 3;
  const leftFoot = items.length > shownRows
    ? `+${items.length - shownRows} ${m === 'gym' ? 'bài' : 'mục'} nữa`
    : (m === 'gym' && summary.gym.totalSets > 0 ? `${summary.gym.doneSets}/${summary.gym.totalSets} hiệp` : `${doneVal}/${totalVal} xong`);
  const fL = foot.addText(leftFoot);
  fL.font = Font.semiboldSystemFont(9);
  fL.textColor = new Color(THEME.textDim);
  fL.lineLimit = 1;
  foot.addSpacer();
  const fR = foot.addText(`${meta.offline ? 'Off' : '↻'} ${formatTimeHHMM(meta.syncedAt)}`);
  fR.font = Font.mediumMonospacedSystemFont(8.5);
  fR.textColor = new Color(meta.offline ? THEME.amber : THEME.textDim);
  return w;
}

function buildMediumWidget(summary, mode, meta) {
  const w = new ListWidget();
  w.backgroundGradient = makeDarkGradient();
  w.url = getWidgetOpenWebUrl();
  w.setPadding(13, 15, 11, 15);

  const m = normalizeWidgetMode(mode, 'all');
  const items = getFilteredItems(summary, m);

  const countVal = m === 'gym'
    ? summary.gym.pending.length
    : m === 'overdue'
      ? summary.overdueCount
      : m === 'tasks'
        ? summary.pendingNormal.length
        : summary.pendingToday;

  const doneVal = m === 'gym'
    ? summary.gym.doneEx
    : m === 'tasks'
      ? summary.doneNormalCount
      : summary.doneToday;
  const totalVal = m === 'gym'
    ? summary.gym.totalEx
    : m === 'tasks'
      ? summary.totalNormalCount
      : summary.totalToday;
  const barPct = m === 'gym' && summary.gym.totalSets > 0
    ? Math.round((summary.gym.doneSets / summary.gym.totalSets) * 100)
    : (totalVal > 0 ? Math.round((doneVal / totalVal) * 100) : 100);
  const accentHex = m === 'gym' ? THEME.cyan : (m === 'overdue' ? THEME.amber : THEME.emeraldSoft);

  // === FULL-WIDTH SLEEK HEADER (No boxy wasted left rail!) ===
  const hdr = w.addStack();
  hdr.centerAlignContent();
  hdr.spacing = 8;

  const iconPill = hdr.addStack();
  iconPill.size = new Size(24, 24);
  iconPill.cornerRadius = 7;
  iconPill.backgroundColor = new Color(accentHex, THEME.badgeOpacity || 0.16);
  iconPill.centerAlignContent();
  iconPill.setPadding(4, 4, 4, 4);
  addSafeSymbol(
    iconPill,
    m === 'gym' ? 'dumbbell.fill' : (m === 'overdue' ? 'clock.fill' : 'checkmark.circle.fill'),
    13,
    new Color(accentHex)
  );

  const titleCol = hdr.addStack();
  titleCol.layoutVertically();
  const mainTitle = m === 'gym'
    ? (summary.gym.name || 'Lịch Gym Hôm Nay')
    : m === 'overdue'
      ? `Việc quá hạn (${summary.overdueCount})`
      : m === 'tasks'
        ? `Việc hôm nay · ${summary.dateLabel}`
        : `Hôm nay · ${summary.dateLabel}`;
  const tMain = titleCol.addText(mainTitle);
  tMain.font = Font.boldSystemFont(13);
  tMain.textColor = new Color(THEME.text);
  tMain.lineLimit = 1;

  const subMeta = m === 'gym'
    ? `${summary.dateLabel} · ${summary.gym.doneEx}/${summary.gym.totalEx} bài · ${summary.gym.doneSets}/${summary.gym.totalSets} hiệp`
    : countVal === 0
      ? `Hoàn thành 100% (${doneVal}/${totalVal})`
      : `Còn ${countVal} mục chưa xong · ${barPct}%`;
  const tSub = titleCol.addText(subMeta);
  tSub.font = Font.mediumSystemFont(9.5);
  tSub.textColor = new Color(THEME.textMuted);
  tSub.lineLimit = 1;

  hdr.addSpacer();

  // Mini circular progress ring on the right
  const ringLabel = countVal === 0 ? '✓' : String(countVal);
  const ringImg = hdr.addImage(
    drawMiniRingImage(28, countVal === 0 ? 100 : barPct, accentHex, THEME.track, ringLabel, countVal === 0 ? accentHex : THEME.text)
  );
  ringImg.imageSize = new Size(28, 28);

  w.addSpacer(6);

  // Full-width subtle progress bar
  const bar = w.addImage(drawProgressBarImage(300, 3.5, countVal === 0 ? 100 : barPct, accentHex, THEME.track));
  bar.imageSize = new Size(300, 3.5);

  w.addSpacer(7);

  // === FULL-WIDTH SPACIOUS ITEM LIST ===
  if (items.length === 0) {
    w.addSpacer();
    const okCard = w.addStack();
    okCard.centerAlignContent();
    okCard.backgroundColor = new Color(THEME.card, THEME.cardOpacity || 0.72);
    okCard.cornerRadius = 11;
    okCard.borderColor = new Color(THEME.cardBorder);
    okCard.borderWidth = 0.8;
    okCard.setPadding(10, 12, 10, 12);
    addSafeSymbol(okCard, 'checkmark.seal.fill', 18, new Color(THEME.emeraldSoft));
    okCard.addSpacer(8);
    const okCol = okCard.addStack();
    okCol.layoutVertically();
    const ok1 = okCol.addText(m === 'gym' ? 'Đã xong 100% buổi tập hôm nay!' : 'Hôm nay đã xong toàn bộ!');
    ok1.font = Font.boldSystemFont(12.5);
    ok1.textColor = new Color(THEME.emeraldSoft);
    const ok2 = okCol.addText('Chạm để xem chi tiết hoặc lên lịch ngày mai');
    ok2.font = Font.mediumSystemFont(9.5);
    ok2.textColor = new Color(THEME.textMuted);
    w.addSpacer();
  } else {
    let rows = items.slice(0, 4);
    if (m === 'gym') {
      addNextExerciseCard(w, summary.gym.next, { fontSize: 12.5 });
      w.addSpacer(5);
      rows = items.filter((ex) => ex.id !== summary.gym.next.id).slice(0, 2);
    }
    if (rows.length > 0) {
      const listCard = w.addStack();
      const padY = m === 'gym' ? 4 : 7;
      listCard.layoutVertically();
      listCard.backgroundColor = new Color(THEME.card, THEME.cardOpacity || 0.72);
      listCard.cornerRadius = 11;
      listCard.borderColor = new Color(THEME.cardBorder);
      listCard.borderWidth = 0.8;
      listCard.setPadding(padY, 10, padY, 10);
      listCard.spacing = 4.5;
      for (const item of rows) {
        addTaskRow(listCard, item, { fontSize: 11.4, showBadge: true, showKg: true });
      }
    }
    w.addSpacer();
  }

  // Ultra-clean 1-line footer
  const foot = w.addStack();
  foot.centerAlignContent();
  const shownRows = m === 'gym' ? 3 : 4;
  const moreTxt = items.length > shownRows
    ? `+${items.length - shownRows} ${m === 'gym' ? 'bài' : 'mục'} nữa hôm nay`
    : (countVal === 0 ? '100% hoàn thành' : `${doneVal}/${totalVal} đã hoàn thành`);
  const fL = foot.addText(moreTxt);
  fL.font = Font.semiboldSystemFont(9);
  fL.textColor = new Color(THEME.textDim);
  foot.addSpacer();

  const syncEl = foot.addText(`${meta.offline ? 'Offline · ' : '↻ '}${formatTimeHHMM(meta.syncedAt)}`);
  syncEl.font = Font.mediumMonospacedSystemFont(8.8);
  syncEl.textColor = new Color(meta.offline ? THEME.amber : THEME.textDim);
  syncEl.url = getWidgetRefreshUrl();

  return w;
}

function buildLargeWidget(summary, mode, meta) {
  const w = new ListWidget();
  w.backgroundGradient = makeDarkGradient();
  w.url = getWidgetOpenWebUrl();
  w.setPadding(15, 16, 12, 16);

  const m = normalizeWidgetMode(mode, 'all');
  const accentHex = m === 'gym' ? THEME.cyan : (m === 'overdue' ? THEME.amber : THEME.emeraldSoft);

  // === APPLE-NATIVE TOP HEADER ===
  const hdr = w.addStack();
  hdr.centerAlignContent();
  hdr.spacing = 9;

  const iconBox = hdr.addStack();
  iconBox.size = new Size(28, 28);
  iconBox.cornerRadius = 8;
  iconBox.backgroundColor = new Color(accentHex, THEME.badgeOpacity || 0.16);
  iconBox.centerAlignContent();
  iconBox.setPadding(5, 5, 5, 5);
  addSafeSymbol(iconBox, m === 'gym' ? 'dumbbell.fill' : 'checkmark.circle.fill', 15, new Color(accentHex));

  const titleCol = hdr.addStack();
  titleCol.layoutVertically();
  const hMain = titleCol.addText(summary.dateLabel);
  hMain.font = Font.boldSystemFont(14.5);
  hMain.textColor = new Color(THEME.text);
  hMain.lineLimit = 1;
  const hSub = titleCol.addText(
    summary.allDoneToday
      ? `Xong 100% (${summary.doneToday}/${summary.totalToday})`
      : `Còn ${summary.pendingToday} mục · ${summary.pct}%`
  );
  hSub.font = Font.mediumSystemFont(10);
  hSub.textColor = new Color(summary.allDoneToday ? THEME.emeraldSoft : THEME.textMuted);
  hSub.lineLimit = 1;

  hdr.addSpacer();

  const ringImg = hdr.addImage(
    drawMiniRingImage(32, summary.allDoneToday ? 100 : summary.pct, accentHex, THEME.track, summary.allDoneToday ? '✓' : `${summary.pct}%`, summary.allDoneToday ? accentHex : THEME.text)
  );
  ringImg.imageSize = new Size(32, 32);

  w.addSpacer(8);
  const bar = w.addImage(drawProgressBarImage(296, 4.5, summary.pct, accentHex, THEME.track));
  bar.imageSize = new Size(296, 4.5);
  w.addSpacer(10);

  if (m === 'overdue') {
    const sLbl = w.addText(`VIỆC QUÁ HẠN (${summary.overdueCount})`);
    sLbl.font = Font.boldSystemFont(10);
    sLbl.textColor = new Color(THEME.amber);
    w.addSpacer(6);
    const list = summary.overdueTasks.slice(0, 9).map((o) => ({ ...o, isOverdue: true }));
    if (list.length === 0) {
      const ok = w.addText('✓ Không còn việc quá hạn!');
      ok.font = Font.semiboldSystemFont(12);
      ok.textColor = new Color(THEME.emeraldSoft);
    } else {
      for (const it of list) {
        addTaskRow(w, it, { fontSize: 12, showBadge: true });
        w.addSpacer(6);
      }
    }
  } else if (m === 'gym') {
    const sLbl = w.addText(`LỊCH GYM · ${summary.gym.name.toUpperCase()} (${summary.gym.doneSets}/${summary.gym.totalSets} HIỆP)`);
    sLbl.font = Font.boldSystemFont(10);
    sLbl.textColor = new Color(THEME.cyan);
    w.addSpacer(6);
    if (summary.gym.pending.length === 0) {
      const ok = w.addText('✓ Đã hoàn thành buổi tập hôm nay!');
      ok.font = Font.semiboldSystemFont(12.5);
      ok.textColor = new Color(THEME.emeraldSoft);
    } else {
      addNextExerciseCard(w, summary.gym.next, { fontSize: 13.5 });
      w.addSpacer(8);
      for (const ex of summary.gym.pending.filter((e) => e.id !== summary.gym.next.id).slice(0, 7)) {
        addTaskRow(w, ex, { fontSize: 12, showBadge: true, showKg: true });
        w.addSpacer(6);
      }
    }
  } else {
    // === SECTION 1: VIỆC CÁ NHÂN HÔM NAY ===
    const card1 = w.addStack();
    card1.layoutVertically();
    card1.backgroundColor = new Color(THEME.card, THEME.cardOpacity || 0.72);
    card1.cornerRadius = 12;
    card1.borderColor = new Color(THEME.cardBorder);
    card1.borderWidth = 0.8;
    card1.setPadding(9, 11, 9, 11);

    const c1Hdr = card1.addStack();
    c1Hdr.centerAlignContent();
    const c1Title = c1Hdr.addText(`VIỆC HÔM NAY (${summary.pendingNormal.length} chưa xong)`);
    c1Title.font = Font.boldSystemFont(9.5);
    c1Title.textColor = new Color(THEME.emeraldSoft);
    c1Hdr.addSpacer();
    if (summary.doneNormalCount > 0) {
      const dt = c1Hdr.addText(`${summary.doneNormalCount} đã xong`);
      dt.font = Font.mediumSystemFont(9);
      dt.textColor = new Color(THEME.textDim);
    }

    card1.addSpacer(5);
    const taskRows = summary.pendingNormal.slice(0, 4);

    if (taskRows.length === 0) {
      const ok = card1.addText('✓ Đã xong toàn bộ việc cá nhân!');
      ok.font = Font.mediumSystemFont(11);
      ok.textColor = new Color(THEME.emeraldSoft);
    } else {
      for (let i = 0; i < taskRows.length; i++) {
        addTaskRow(card1, taskRows[i], { fontSize: 11.5, showBadge: true });
        if (i < taskRows.length - 1) card1.addSpacer(4.5);
      }
      if (summary.pendingNormal.length > 4) {
        card1.addSpacer(3);
        const mr = card1.addText(`+${summary.pendingNormal.length - 4} việc khác hôm nay...`);
        mr.font = Font.mediumSystemFont(9.5);
        mr.textColor = new Color(THEME.textDim);
      }
    }

    w.addSpacer(9);

    // === SECTION 2: GYM HÔM NAY ===
    const card2 = w.addStack();
    card2.layoutVertically();
    card2.backgroundColor = new Color(THEME.card, THEME.cardOpacity || 0.72);
    card2.cornerRadius = 12;
    card2.borderColor = new Color(THEME.cardBorder);
    card2.borderWidth = 0.8;
    card2.setPadding(9, 11, 9, 11);

    const c2Hdr = card2.addStack();
    c2Hdr.centerAlignContent();
    const gTitle = c2Hdr.addText(`GYM · ${summary.gym.name.toUpperCase()}`);
    gTitle.font = Font.boldSystemFont(9.5);
    gTitle.textColor = new Color(THEME.cyan);
    gTitle.lineLimit = 1;
    c2Hdr.addSpacer();
    if (!summary.gym.cleared && summary.gym.totalEx > 0) {
      const gStat = summary.gym.totalSets > 0
        ? `${summary.gym.doneEx}/${summary.gym.totalEx} bài · ${summary.gym.doneSets}/${summary.gym.totalSets}h`
        : `${summary.gym.doneEx}/${summary.gym.totalEx} mục`;
      const gs = c2Hdr.addText(gStat);
      gs.font = Font.semiboldMonospacedSystemFont(9);
      gs.textColor = new Color(summary.gym.pending.length === 0 ? THEME.emeraldSoft : THEME.textMuted);
    }

    card2.addSpacer(5);
    if (summary.gym.cleared) {
      const cl = card2.addText('Đã bỏ qua buổi tập hôm nay.');
      cl.font = Font.mediumSystemFont(11);
      cl.textColor = new Color(THEME.textDim);
    } else if (summary.gym.pending.length === 0) {
      const ok = card2.addText('✓ Đã hoàn thành 100% buổi tập hôm nay!');
      ok.font = Font.mediumSystemFont(11);
      ok.textColor = new Color(THEME.emeraldSoft);
    } else {
      const maxGym = taskRows.length <= 2 ? 6 : 5;
      for (let i = 0; i < Math.min(maxGym, summary.gym.pending.length); i++) {
        addTaskRow(card2, summary.gym.pending[i], { fontSize: 11.2, showBadge: true, showKg: true });
        if (i < Math.min(maxGym, summary.gym.pending.length) - 1) card2.addSpacer(4);
      }
      if (summary.gym.pending.length > maxGym) {
        card2.addSpacer(3);
        const mg = card2.addText(`+${summary.gym.pending.length - maxGym} bài tập nữa...`);
        mg.font = Font.mediumSystemFont(9.5);
        mg.textColor = new Color(THEME.textDim);
      }
    }
  }

  w.addSpacer();

  // === CLEAN MINIMAL FOOTER ===
  const foot = w.addStack();
  foot.centerAlignContent();
  const ftL = foot.addText(`${meta.offline ? 'Offline ' : '↻ '}${formatTimeHHMM(meta.syncedAt)}`);
  ftL.font = Font.mediumMonospacedSystemFont(9);
  ftL.textColor = new Color(meta.offline ? THEME.amber : THEME.textDim);
  ftL.url = getWidgetRefreshUrl();
  foot.addSpacer();
  const ftR = foot.addText(`${summary.doneToday}/${summary.totalToday} xong`);
  ftR.font = Font.semiboldSystemFont(9);
  ftR.textColor = new Color(THEME.textDim);

  return w;
}

function buildWidgetForFamily(family, summary, mode, meta) {
  let w;
  switch (family) {
    case 'accessoryInline':
      w = buildAccessoryInline(summary, mode);
      break;
    case 'accessoryCircular':
      w = buildAccessoryCircular(summary, mode);
      break;
    case 'accessoryRectangular':
      w = buildAccessoryRectangular(summary, mode);
      break;
    case 'small':
      w = buildSmallWidget(summary, mode, meta);
      break;
    case 'large':
      w = buildLargeWidget(summary, mode, meta);
      break;
    case 'medium':
    default:
      w = buildMediumWidget(summary, mode, meta);
      break;
  }
  w.refreshAfterDate = new Date(Date.now() + REFRESH_INTERVAL_MIN * 60 * 1000);
  return w;
}

// ============================================================================
// 7. IN-APP SETUP & CONTROL MENU (Chỉ hiện khi bấm chạy trong app Scriptable)
// ============================================================================
async function promptInteractiveLogin(noticeMsg) {
  const a = new Alert();
  a.title = '🔐 Kết nối Cloudflare Vault (E2EE)';
  a.message =
    (noticeMsg ? noticeMsg + '\n\n' : '') +
    'Nhập Mật khẩu Vault 1 lần. Khóa giải mã chỉ lưu trong iOS Keychain phần cứng.\n' +
    'Widget CHỈ đọc Checklist & Gym (không bao giờ đọc Sheet mật khẩu).';
  a.addSecureTextField('Mật khẩu Vault...');
  a.addAction('Đăng nhập & Lưu Keychain');
  a.addCancelAction('Hủy');

  const idx = await a.presentAlert();
  if (idx !== 0) return null;

  const pwd = (a.textFieldValue(0) || '').trim();
  if (!pwd) return null;

  try {
    const sess = await loginToVault(pwd, DEFAULT_API_URL);
    const ok = new Alert();
    ok.title = '✅ Kết nối thành công!';
    ok.message =
      'Đã lưu khóa vào iOS Keychain.\n\n' +
      'Bây giờ bạn có thể quay ra Màn hình chính / Màn hình khóa → thêm Widget Scriptable → chọn script "' +
      Script.name() +
      '".';
    ok.addAction('Xem thử Widget');
    await ok.presentAlert();
    return sess;
  } catch (err) {
    const fail = new Alert();
    fail.title = '❌ Đăng nhập thất bại';
    let msg = err?.message || 'Lỗi kết nối.';
    if (err?.status === 429) {
      msg = 'Nhập sai quá 5 lần. IP tạm khóa 15 phút để bảo vệ dữ liệu.';
    } else if (err?.status === 401 && typeof err.remainingAttempts === 'number') {
      msg = `Sai mật khẩu Vault (còn ${err.remainingAttempts} lần thử).`;
    }
    fail.message = msg;
    fail.addAction('Thử lại');
    fail.addCancelAction('Đóng');
    const retry = await fail.presentAlert();
    if (retry === 0) return promptInteractiveLogin('');
    return null;
  }
}

async function logoutInApp(sess) {
  try {
    if (sess && sess.token) {
      const base = (sess.apiUrl || DEFAULT_API_URL).replace(/\/+$/, '');
      await httpJson(`${base}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${sess.token}` },
        body: {}
      });
    }
  } catch (_) {}
  clearSessionAndEncryptedCache();
}

async function main() {
  const qp = (typeof args !== 'undefined' && args.queryParameters && typeof args.queryParameters === 'object')
    ? args.queryParameters
    : {};
  const actionParam = String(qp.action || '').trim().toLowerCase();

  const rawShortcutInput = (typeof args !== 'undefined' && args)
    ? (args.shortcutParameter !== null && args.shortcutParameter !== undefined && String(args.shortcutParameter).trim() !== ''
        ? args.shortcutParameter
        : (Array.isArray(args.plainTexts) && args.plainTexts.length > 0 && String(args.plainTexts[0]).trim() !== ''
            ? args.plainTexts[0]
            : (Array.isArray(args.texts) && args.texts.length > 0 && String(args.texts[0]).trim() !== ''
                ? args.texts[0]
                : '')))
    : '';
  const hasShortcutParam = String(rawShortcutInput).trim() !== '';
  const isHeadlessShortcut =
    !actionParam && (
      Boolean(config.runsWithSiri) ||
      (!config.runsInWidget && !config.runsInApp) ||
      hasShortcutParam
    );

  const rawParam =
    (isHeadlessShortcut ? rawShortcutInput : (qp.mode || args.widgetParameter)) ||
    (isHeadlessShortcut ? 'notify' : 'all');
  const parsedParam = parseWidgetParamAndTheme(rawParam, isHeadlessShortcut ? 'notify' : 'all');
  const mode = parsedParam.mode;
  applyWidgetTheme(qp.theme || parsedParam.theme);

  let sess = loadSessionFromKeychain();

  // --- ACTION: Làm mới Widget im lặng (dùng cho iOS mới khi không có nút Refresh All Widgets) ---
  if (actionParam === 'auto_refresh' || mode === 'auto_refresh') {
    clearWidgetLaunch();
    if (!sess) return;
    const silentRes = await fetchAndDecryptWidgetData(sess);
    if (silentRes && silentRes.ok) {
      const freshWidget = buildWidgetForFamily('medium', silentRes.summary, 'all', {
        offline: silentRes.offline,
        syncedAt: silentRes.syncedAt
      });
      Script.setWidget(freshWidget);
    }
    return;
  }

  // --- ACTION: Chạm Widget để mở Web Checklist (lưu dấu mốc nhận diện lúc đóng Safari) ---
  if (actionParam === 'open_web') {
    recordWidgetLaunch();
    if (typeof Safari !== 'undefined' && typeof Safari.open === 'function') {
      Safari.open(`${CHECKLIST_WEB_URL}?from=widget`);
    }
    return;
  }

  // --- ACTION: Chạm góc ↻ trên Widget hoặc nút trong Web để làm mới ngay ---
  if (actionParam === 'refresh') {
    clearWidgetLaunch();
    if (!sess) {
      sess = await promptInteractiveLogin('');
      if (!sess) return;
    }
    const refRes = await fetchAndDecryptWidgetData(sess);
    if (!refRes.ok && (refRes.reason === 'expired' || refRes.reason === 'key_mismatch')) {
      clearSessionAndEncryptedCache();
      sess = await promptInteractiveLogin(refRes.message);
      if (!sess) return;
    }
    const finalRes = refRes.ok ? refRes : await fetchAndDecryptWidgetData(sess);
    if (!finalRes.ok) {
      const errA = new Alert();
      errA.title = 'Không thể làm mới Widget';
      errA.message = finalRes.message;
      errA.addAction('Đóng');
      await errA.presentAlert();
      return;
    }
    const freshWidget = buildWidgetForFamily('medium', finalRes.summary, mode, {
      offline: finalRes.offline,
      syncedAt: finalRes.syncedAt
    });
    Script.setWidget(freshWidget);
    const okA = new Alert();
    okA.title = '✅ Đã cập nhật dữ liệu mới nhất!';
    okA.message =
      `Còn ${finalRes.summary.pendingToday} mục chưa làm (${finalRes.summary.pct}%).\n` +
      `Gym: ${finalRes.summary.gym.name} (${finalRes.summary.gym.doneEx}/${finalRes.summary.gym.totalEx} bài).\n\n` +
      'Bạn có thể vuốt về Màn hình chính hoặc xem trước bên dưới.';
    okA.addAction('📱 Xem Widget ngay');
    okA.addAction('🌐 Mở lại Web Checklist');
    okA.addCancelAction('Xong');
    const c = await okA.presentAlert();
    if (c === 0) await freshWidget.presentMedium();
    else if (c === 1 && typeof Safari !== 'undefined') {
      recordWidgetLaunch();
      Safari.open(`${CHECKLIST_WEB_URL}?from=widget`);
    }
    return;
  }

  // --- CASE A: RUNNING AS WIDGET (Home Screen / Lock Screen) ---
  if (config.runsInWidget) {
    const family = config.widgetFamily || 'medium';
    if (!sess) {
      Script.setWidget(buildStatusWidget(family, 'Chưa đăng nhập', 'Chạm để mở Scriptable & nhập Mật khẩu Vault 1 lần.', true));
      return;
    }
    const result = await fetchAndDecryptWidgetData(sess);
    if (!result.ok) {
      const isAuthErr = result.reason === 'expired' || result.reason === 'key_mismatch';
      if (isAuthErr) clearSessionAndEncryptedCache();
      Script.setWidget(
        buildStatusWidget(
          family,
          isAuthErr ? 'Cần đăng nhập lại' : 'Tạm mất kết nối',
          result.message,
          isAuthErr
        )
      );
      return;
    }
    const widget = buildWidgetForFamily(family, result.summary, mode, {
      offline: result.offline,
      syncedAt: result.syncedAt
    });
    Script.setWidget(widget);
    return;
  }

  // --- CASE B: RUNNING HEADLESS FROM APPLE SHORTCUTS (Run In App = OFF) ---
  if (isHeadlessShortcut) {
    // Chế độ tự cập nhật sau khi đóng Safari: CHỈ trả "1" nếu vừa mở web từ Widget & có thay đổi trên D1
    if (mode === 'needs_refresh') {
      if (!sess) {
        Script.setShortcutOutput('');
        return;
      }
      const launch = readWidgetLaunch();
      if (!launch || !launch.openedAt || (Date.now() - Number(launch.openedAt)) > WIDGET_LAUNCH_WINDOW_MS) {
        Script.setShortcutOutput('');
        return;
      }
      clearWidgetLaunch();
      await sleepMs(1800);
      const result = await fetchAndDecryptWidgetData(sess);
      if (!result.ok) {
        if (result.reason === 'expired' || result.reason === 'key_mismatch') {
          clearSessionAndEncryptedCache();
        }
        Script.setShortcutOutput('');
        return;
      }
      const changed =
        result.checklistUpdatedAt !== Number(launch.checklistUpdatedAt || 0) ||
        result.gymUpdatedAt !== Number(launch.gymUpdatedAt || 0);
      Script.setShortcutOutput(changed ? '1' : '');
      return;
    }

    if (!sess) {
      Script.setShortcutOutput('🔒 Checklist Widget chưa đăng nhập. Hãy mở Scriptable để kết nối Vault.');
      return;
    }
    const result = await fetchAndDecryptWidgetData(sess);
    if (!result.ok) {
      if (result.reason === 'expired' || result.reason === 'key_mismatch') {
        clearSessionAndEncryptedCache();
        Script.setShortcutOutput('🔒 Phiên Checklist Vault đã hết hạn. Hãy mở Scriptable đăng nhập lại.');
      } else {
        Script.setShortcutOutput('');
      }
      return;
    }
    const text = formatShortcutReminder(result.summary, mode);
    Script.setShortcutOutput(text);
    return;
  }

  // --- CASE C: RUNNING INTERACTIVELY INSIDE SCRIPTABLE APP ---
  if (!sess) {
    sess = await promptInteractiveLogin('');
    if (!sess) return;
  }

  const result = await fetchAndDecryptWidgetData(sess);
  if (!result.ok && (result.reason === 'expired' || result.reason === 'key_mismatch')) {
    clearSessionAndEncryptedCache();
    sess = await promptInteractiveLogin(result.message);
    if (!sess) return;
    const retryRes = await fetchAndDecryptWidgetData(sess);
    if (!retryRes.ok) {
      const e = new Alert();
      e.title = 'Lỗi tải dữ liệu';
      e.message = retryRes.message;
      e.addAction('Đóng');
      await e.presentAlert();
      return;
    }
    const w = buildWidgetForFamily('medium', retryRes.summary, 'all', retryRes);
    await w.presentMedium();
    return;
  }

  if (!result.ok) {
    const e = new Alert();
    e.title = 'Không thể tải dữ liệu Vault';
    e.message = result.message;
    e.addAction('Đóng');
    await e.presentAlert();
    return;
  }

  const curThemeId = loadSavedWidgetThemeId();
  const menu = new Alert();
  menu.title = `✅ Vault E2EE đã kết nối (${result.summary.dateLabel})`;
  menu.message = `Chưa làm hôm nay: ${result.summary.pendingToday} · Theme hiện tại: ${curThemeId.toUpperCase()}\nGym: ${result.summary.gym.name} (${result.summary.gym.doneEx}/${result.summary.gym.totalEx} bài)`;
  menu.addAction('🎨 Đổi giao diện Widget (5 Theme)');
  menu.addAction('📱 Xem thử Widget Vừa (4×2)');
  menu.addAction('📋 Xem thử Widget Lớn (4×4)');
  menu.addAction('🔲 Xem thử Widget Nhỏ (2×2)');
  menu.addAction('🔒 Xem thử Màn hình khóa (Chữ nhật)');
  menu.addAction('🔔 Xem thử nội dung Shortcut nhắc');
  menu.addAction('🌐 Mở trang Checklist trên Safari');
  menu.addDestructiveAction('🚪 Đăng xuất & Xóa khóa Keychain');
  menu.addCancelAction('Đóng');

  const choice = await menu.presentSheet();
  const meta = { offline: result.offline, syncedAt: result.syncedAt };
  if (choice === 0) {
    const themeOrder = ['midnight', 'warm', 'glass', 'amoled', 'light'];
    const tMenu = new Alert();
    tMenu.title = '🎨 Chọn giao diện Widget';
    tMenu.message = 'Áp dụng chung cho tất cả Widget (hoặc ghi riêng từng ô bằng Parameter, vd: gym | warm, tasks | light).';
    for (const id of themeOrder) {
      const mark = id === curThemeId ? '✓ ' : '';
      tMenu.addAction(`${mark}${WIDGET_THEMES[id].label}`);
    }
    tMenu.addCancelAction('Hủy');
    const ti = await tMenu.presentSheet();
    if (ti >= 0 && ti < themeOrder.length) {
      saveWidgetThemeId(themeOrder[ti]);
      await buildWidgetForFamily('medium', result.summary, 'gym', meta).presentMedium();
    }
  } else if (choice === 1) await buildWidgetForFamily('medium', result.summary, 'all', meta).presentMedium();
  else if (choice === 2) await buildWidgetForFamily('large', result.summary, 'all', meta).presentLarge();
  else if (choice === 3) await buildWidgetForFamily('small', result.summary, 'all', meta).presentSmall();
  else if (choice === 4) {
    const rw = buildWidgetForFamily('accessoryRectangular', result.summary, 'all', meta);
    if (typeof rw.presentAccessoryRectangular === 'function') await rw.presentAccessoryRectangular();
    else await rw.presentSmall();
  } else if (choice === 5) {
    const preview = new Alert();
    preview.title = '🔔 Nội dung Shortcut sẽ báo';
    const msg = formatShortcutReminder(result.summary, 'notify');
    preview.message = msg || '(Trống — Hôm nay đã xong 100%, Shortcut sẽ im lặng không làm phiền!)';
    preview.addAction('OK');
    await preview.presentAlert();
  } else if (choice === 6) {
    recordWidgetLaunch();
    Safari.open(`${CHECKLIST_WEB_URL}?from=widget`);
  } else if (choice === 7) {
    await logoutInApp(sess);
    const done = new Alert();
    done.title = 'Đã đăng xuất';
    done.message = 'Đã thu hồi phiên trên Cloudflare D1 và xóa sạch khóa + cache khỏi iPhone.';
    done.addAction('OK');
    await done.presentAlert();
  }
}

// Entrypoint: tự chạy trong Scriptable; xuất module để unit-test trên Node.js
const IS_SCRIPTABLE = typeof ListWidget !== 'undefined' && typeof Script !== 'undefined' && typeof Keychain !== 'undefined';
if (IS_SCRIPTABLE) {
  (async () => {
    try {
      await main();
    } catch (err) {
      if (config.runsInWidget) {
        Script.setWidget(buildStatusWidget(config.widgetFamily || 'medium', 'Lỗi Widget', String(err?.message || err), false));
      } else if (config.runsWithSiri) {
        Script.setShortcutOutput('');
      } else {
        const a = new Alert();
        a.title = 'Lỗi Script';
        a.message = String(err?.message || err);
        a.addAction('Đóng');
        await a.presentAlert();
      }
    } finally {
      Script.complete();
    }
  })();
} else if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DEFAULT_API_URL,
    CHECKLIST_WEB_URL,
    sleepMs,
    getScriptRunUrl,
    getWidgetOpenWebUrl,
    getWidgetRefreshUrl,
    utf8Encode,
    utf8Decode,
    base64Decode,
    bytesToHex,
    hexToBytes,
    pbkdf2Sha256_32,
    deriveVaultKeysPureJs,
    decryptVaultEnvelopePureJs,
    computeDailySummary,
    formatShortcutReminder
  };
}
