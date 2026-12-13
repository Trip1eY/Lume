import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { qqPreviewMs } from './platformMarkerDevPlugin';

const UA_ANDROID = 'QQMusic 20090008(android 13)';
const UA_WEB =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const DEFAULT_QIMEI36 = '6c9d3cd110abca9b16311cee10001e717614';
const WX_APPID = 'wx48db31d50e334801';
const QQ_APPID = '716027609';
const QQ_THIRD_AID = '100497308';
const PART_1_INDEXES = [23, 14, 6, 36, 16, 7, 19];
const PART_2_INDEXES = [16, 1, 32, 12, 19, 27, 8, 5];
const SCRAMBLE_VALUES = [
  89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179,
];
const QRC_3DES_KEY = Buffer.from('!@#)(*$%123ZXC!@!@#)(NHL', 'ascii');

const DES_SBOX: number[][] = [
  [
    14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11,
    9, 5, 3, 8, 4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1, 7, 5,
    11, 3, 14, 10, 0, 6, 13,
  ],
  [
    15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 15, 12, 0, 1, 10,
    6, 9, 11, 5, 0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15, 4, 2,
    11, 6, 7, 12, 0, 5, 14, 9,
  ],
  [
    10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14,
    12, 11, 15, 1, 13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8, 7,
    4, 15, 14, 3, 11, 5, 2, 12,
  ],
  [
    7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12,
    1, 10, 14, 9, 10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 10, 13, 8,
    9, 4, 5, 11, 12, 7, 2, 14,
  ],
  [
    2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10,
    3, 9, 8, 6, 4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2, 13,
    6, 15, 0, 9, 10, 4, 5, 3,
  ],
  [
    12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14,
    0, 11, 3, 8, 9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15, 10,
    11, 14, 1, 7, 6, 0, 8, 13,
  ],
  [
    4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12,
    2, 15, 8, 6, 1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4, 10, 7,
    9, 5, 0, 15, 14, 2, 3, 12,
  ],
  [
    13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11,
    0, 14, 9, 2, 7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8, 13,
    15, 12, 9, 0, 3, 5, 6, 11,
  ],
];
const KEY_RND_SHIFT = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
const KEY_PERM_C = [
  56, 48, 40, 32, 24, 16, 8, 0, 57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51,
  43, 35,
];
const KEY_PERM_D = [
  62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 60, 52, 44, 36, 28, 20, 12, 4, 27,
  19, 11, 3,
];
const KEY_COMPRESSION = [
  13, 16, 10, 23, 0, 4, 2, 27, 14, 5, 20, 9, 22, 18, 11, 3, 25, 7, 15, 6, 26, 19, 12, 1, 40, 51, 30,
  36, 46, 54, 29, 39, 50, 44, 32, 47, 43, 48, 38, 55, 33, 52, 45, 41, 49, 35, 28, 31,
];

interface StoredQqSession {
  openid?: string;
  refresh_token?: string;
  access_token?: string;
  expired_at?: number;
  musicid?: number;
  musickey?: string;
  unionid?: string;
  str_musicid?: string;
  refresh_key?: string;
  musickeyCreateTime?: number;
  keyExpiresIn?: number;
  encryptUin?: string;
  loginType?: number;
  guid?: string;
  nickname?: string;
  avatarUrl?: string;
  vipType?: number;
}

const qqQrSigMap = new Map<string, string>();

function sessionPath(): string {
  return path.join(os.homedir(), '.lume-player', 'qqmusic_session.json');
}

function loadSession(): StoredQqSession | null {
  try {
    const raw = fs.readFileSync(sessionPath(), 'utf8');
    const s = JSON.parse(raw) as StoredQqSession;
    if (!s?.musickey) return null;
    if (!s.guid) s.guid = '7b8f4e2a9c1d3056a2e4f8c1d7b3a902';
    if (!s.loginType) s.loginType = s.musickey.startsWith('W_X') ? 1 : 2;
    return s;
  } catch {
    return null;
  }
}

function saveSession(s: StoredQqSession): void {
  const p = sessionPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(s, null, 2), 'utf8');
}

function zzcSign(payload: string): string {
  const digest = crypto.createHash('sha1').update(payload, 'utf8').digest();
  const hex = digest.toString('hex').toUpperCase();
  const part1 = PART_1_INDEXES.map((i) => hex[i] || '').join('');
  const part2 = PART_2_INDEXES.map((i) => hex[i] || '').join('');
  const part3 = Buffer.alloc(20);
  for (let i = 0; i < 20; i++) part3[i] = SCRAMBLE_VALUES[i] ^ digest[i];
  const b64 = part3.toString('base64').replace(/[\\/+ =]/g, '');
  return `zzc${part1}${b64}${part2}`.toLowerCase();
}

function hash33(str: string, h = 0): number {
  for (let i = 0; i < str.length; i++) {
    h = (h * 33 + str.charCodeAt(i)) & 0x7fffffff;
  }
  return h;
}

function generateSearchId(): string {
  const e = BigInt(1 + Math.floor(Math.random() * 20));
  const t = e * 18014398509481984n;
  const n = BigInt(Math.floor(Math.random() * 4194304)) * 4294967296n;
  const r = BigInt(Date.now() % 86400000);
  return (t + n + r).toString();
}

// --- Custom QQ Music Triple-DES for QRC ---
function sboxBit(a: number): number {
  return (a & 32) | ((a & 31) >>> 1) | ((a & 1) << 4);
}

function desInitPerm(b: Uint8Array): [number, number] {
  const v0 = (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
  const v1 = (b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24)) >>> 0;
  const s0 =
    ((((v1 >>> 6) & 1) << 31) |
      (((v1 >>> 14) & 1) << 30) |
      (((v1 >>> 22) & 1) << 29) |
      (((v1 >>> 30) & 1) << 28) |
      (((v0 >>> 6) & 1) << 27) |
      (((v0 >>> 14) & 1) << 26) |
      (((v0 >>> 22) & 1) << 25) |
      (((v0 >>> 30) & 1) << 24) |
      (((v1 >>> 4) & 1) << 23) |
      (((v1 >>> 12) & 1) << 22) |
      (((v1 >>> 20) & 1) << 21) |
      (((v1 >>> 28) & 1) << 20) |
      (((v0 >>> 4) & 1) << 19) |
      (((v0 >>> 12) & 1) << 18) |
      (((v0 >>> 20) & 1) << 17) |
      (((v0 >>> 28) & 1) << 16) |
      (((v1 >>> 2) & 1) << 15) |
      (((v1 >>> 10) & 1) << 14) |
      (((v1 >>> 18) & 1) << 13) |
      (((v1 >>> 26) & 1) << 12) |
      (((v0 >>> 2) & 1) << 11) |
      (((v0 >>> 10) & 1) << 10) |
      (((v0 >>> 18) & 1) << 9) |
      (((v0 >>> 26) & 1) << 8) |
      ((v1 & 1) << 7) |
      (((v1 >>> 8) & 1) << 6) |
      (((v1 >>> 16) & 1) << 5) |
      (((v1 >>> 24) & 1) << 4) |
      ((v0 & 1) << 3) |
      (((v0 >>> 8) & 1) << 2) |
      (((v0 >>> 16) & 1) << 1) |
      ((v0 >>> 24) & 1)) >>>
    0;
  const s1 =
    ((((v1 >>> 7) & 1) << 31) |
      (((v1 >>> 15) & 1) << 30) |
      (((v1 >>> 23) & 1) << 29) |
      (((v1 >>> 31) & 1) << 28) |
      (((v0 >>> 7) & 1) << 27) |
      (((v0 >>> 15) & 1) << 26) |
      (((v0 >>> 23) & 1) << 25) |
      (((v0 >>> 31) & 1) << 24) |
      (((v1 >>> 5) & 1) << 23) |
      (((v1 >>> 13) & 1) << 22) |
      (((v1 >>> 21) & 1) << 21) |
      (((v1 >>> 29) & 1) << 20) |
      (((v0 >>> 5) & 1) << 19) |
      (((v0 >>> 13) & 1) << 18) |
      (((v0 >>> 21) & 1) << 17) |
      (((v0 >>> 29) & 1) << 16) |
      (((v1 >>> 3) & 1) << 15) |
      (((v1 >>> 11) & 1) << 14) |
      (((v1 >>> 19) & 1) << 13) |
      (((v1 >>> 27) & 1) << 12) |
      (((v0 >>> 3) & 1) << 11) |
      (((v0 >>> 11) & 1) << 10) |
      (((v0 >>> 19) & 1) << 9) |
      (((v0 >>> 27) & 1) << 8) |
      (((v1 >>> 1) & 1) << 7) |
      (((v1 >>> 9) & 1) << 6) |
      (((v1 >>> 17) & 1) << 5) |
      (((v1 >>> 25) & 1) << 4) |
      (((v0 >>> 1) & 1) << 3) |
      (((v0 >>> 9) & 1) << 2) |
      (((v0 >>> 17) & 1) << 1) |
      ((v0 >>> 25) & 1)) >>>
    0;
  return [s0, s1];
}

function desInvPerm(s0: number, s1: number): Uint8Array {
  const d = new Uint8Array(8);
  d[3] =
    (((s1 >>> 24) & 1) << 7) |
    (((s0 >>> 24) & 1) << 6) |
    (((s1 >>> 16) & 1) << 5) |
    (((s0 >>> 16) & 1) << 4) |
    (((s1 >>> 8) & 1) << 3) |
    (((s0 >>> 8) & 1) << 2) |
    ((s1 & 1) << 1) |
    (s0 & 1);
  d[2] =
    (((s1 >>> 25) & 1) << 7) |
    (((s0 >>> 25) & 1) << 6) |
    (((s1 >>> 17) & 1) << 5) |
    (((s0 >>> 17) & 1) << 4) |
    (((s1 >>> 9) & 1) << 3) |
    (((s0 >>> 9) & 1) << 2) |
    (((s1 >>> 1) & 1) << 1) |
    ((s0 >>> 1) & 1);
  d[1] =
    (((s1 >>> 26) & 1) << 7) |
    (((s0 >>> 26) & 1) << 6) |
    (((s1 >>> 18) & 1) << 5) |
    (((s0 >>> 18) & 1) << 4) |
    (((s1 >>> 10) & 1) << 3) |
    (((s0 >>> 10) & 1) << 2) |
    (((s1 >>> 2) & 1) << 1) |
    ((s0 >>> 2) & 1);
  d[0] =
    (((s1 >>> 27) & 1) << 7) |
    (((s0 >>> 27) & 1) << 6) |
    (((s1 >>> 19) & 1) << 5) |
    (((s0 >>> 19) & 1) << 4) |
    (((s1 >>> 11) & 1) << 3) |
    (((s0 >>> 11) & 1) << 2) |
    (((s1 >>> 3) & 1) << 1) |
    ((s0 >>> 3) & 1);
  d[7] =
    (((s1 >>> 28) & 1) << 7) |
    (((s0 >>> 28) & 1) << 6) |
    (((s1 >>> 20) & 1) << 5) |
    (((s0 >>> 20) & 1) << 4) |
    (((s1 >>> 12) & 1) << 3) |
    (((s0 >>> 12) & 1) << 2) |
    (((s1 >>> 4) & 1) << 1) |
    ((s0 >>> 4) & 1);
  d[6] =
    (((s1 >>> 29) & 1) << 7) |
    (((s0 >>> 29) & 1) << 6) |
    (((s1 >>> 21) & 1) << 5) |
    (((s0 >>> 21) & 1) << 4) |
    (((s1 >>> 13) & 1) << 3) |
    (((s0 >>> 13) & 1) << 2) |
    (((s1 >>> 5) & 1) << 1) |
    ((s0 >>> 5) & 1);
  d[5] =
    (((s1 >>> 30) & 1) << 7) |
    (((s0 >>> 30) & 1) << 6) |
    (((s1 >>> 22) & 1) << 5) |
    (((s0 >>> 22) & 1) << 4) |
    (((s1 >>> 14) & 1) << 3) |
    (((s0 >>> 14) & 1) << 2) |
    (((s1 >>> 6) & 1) << 1) |
    ((s0 >>> 6) & 1);
  d[4] =
    (((s1 >>> 31) & 1) << 7) |
    (((s0 >>> 31) & 1) << 6) |
    (((s1 >>> 23) & 1) << 5) |
    (((s0 >>> 23) & 1) << 4) |
    (((s1 >>> 15) & 1) << 3) |
    (((s0 >>> 15) & 1) << 2) |
    (((s1 >>> 7) & 1) << 1) |
    ((s0 >>> 7) & 1);
  return d;
}

function desF(state: number, key: number[]): number {
  const t1 =
    (((state & 1) << 31) |
      ((state & 0xf8000000) >>> 1) |
      ((state & 0x1f800000) >>> 3) |
      ((state & 0x01f80000) >>> 5) |
      ((state & 0x001f8000) >>> 7)) >>>
    0;
  const t2 =
    (((state & 0x0001f800) << 15) |
      ((state & 0x00001f80) << 13) |
      ((state & 0x000001f8) << 11) |
      ((state & 0x0000001f) << 9) |
      ((state & 0x80000000) >>> 23)) >>>
    0;
  const k0 = ((t1 >>> 24) & 0xff) ^ key[0];
  const k1 = ((t1 >>> 16) & 0xff) ^ key[1];
  const k2 = ((t1 >>> 8) & 0xff) ^ key[2];
  const k3 = ((t2 >>> 24) & 0xff) ^ key[3];
  const k4 = ((t2 >>> 16) & 0xff) ^ key[4];
  const k5 = ((t2 >>> 8) & 0xff) ^ key[5];
  const s =
    ((DES_SBOX[0][sboxBit(k0 >>> 2)] << 28) |
      (DES_SBOX[1][sboxBit(((k0 & 3) << 4) | (k1 >>> 4))] << 24) |
      (DES_SBOX[2][sboxBit(((k1 & 15) << 2) | (k2 >>> 6))] << 20) |
      (DES_SBOX[3][sboxBit(k2 & 63)] << 16) |
      (DES_SBOX[4][sboxBit(k3 >>> 2)] << 12) |
      (DES_SBOX[5][sboxBit(((k3 & 3) << 4) | (k4 >>> 4))] << 8) |
      (DES_SBOX[6][sboxBit(((k4 & 15) << 2) | (k5 >>> 6))] << 4) |
      DES_SBOX[7][sboxBit(k5 & 63)]) >>>
    0;
  return (
    ((((s >>> 16) & 1) << 31) |
      (((s >>> 25) & 1) << 30) |
      (((s >>> 12) & 1) << 29) |
      (((s >>> 11) & 1) << 28) |
      (((s >>> 3) & 1) << 27) |
      (((s >>> 20) & 1) << 26) |
      (((s >>> 4) & 1) << 25) |
      (((s >>> 15) & 1) << 24) |
      (((s >>> 31) & 1) << 23) |
      (((s >>> 17) & 1) << 22) |
      (((s >>> 9) & 1) << 21) |
      (((s >>> 6) & 1) << 20) |
      (((s >>> 27) & 1) << 19) |
      (((s >>> 14) & 1) << 18) |
      (((s >>> 1) & 1) << 17) |
      (((s >>> 22) & 1) << 16) |
      (((s >>> 30) & 1) << 15) |
      (((s >>> 24) & 1) << 14) |
      (((s >>> 8) & 1) << 13) |
      (((s >>> 18) & 1) << 12) |
      ((s & 1) << 11) |
      (((s >>> 5) & 1) << 10) |
      (((s >>> 29) & 1) << 9) |
      (((s >>> 23) & 1) << 8) |
      (((s >>> 13) & 1) << 7) |
      (((s >>> 19) & 1) << 6) |
      (((s >>> 2) & 1) << 5) |
      (((s >>> 26) & 1) << 4) |
      (((s >>> 10) & 1) << 3) |
      (((s >>> 21) & 1) << 2) |
      (((s >>> 28) & 1) << 1) |
      ((s >>> 7) & 1)) >>>
    0
  );
}

function desKeySchedule(key: Uint8Array, decrypt: boolean): number[][] {
  const sched: number[][] = Array.from({ length: 16 }, () => [0, 0, 0, 0, 0, 0]);
  const v0 = (key[0] | (key[1] << 8) | (key[2] << 16) | (key[3] << 24)) >>> 0;
  const v1 = (key[4] | (key[5] << 8) | (key[6] << 16) | (key[7] << 24)) >>> 0;
  let c = 0;
  for (let i = 0; i < 28; i++) {
    const b = KEY_PERM_C[i];
    const bit = b < 32 ? (v0 >>> (31 - b)) & 1 : (v1 >>> (63 - b)) & 1;
    c = (c | (bit << (31 - i))) >>> 0;
  }
  let d = 0;
  for (let i = 0; i < 28; i++) {
    const b = KEY_PERM_D[i];
    const bit = b < 32 ? (v0 >>> (31 - b)) & 1 : (v1 >>> (63 - b)) & 1;
    d = (d | (bit << (31 - i))) >>> 0;
  }
  for (let i = 0; i < 16; i++) {
    const sh = KEY_RND_SHIFT[i];
    c = (((c << sh) | (c >>> (28 - sh))) & 0xfffffff0) >>> 0;
    d = (((d << sh) | (d >>> (28 - sh))) & 0xfffffff0) >>> 0;
    const togen = decrypt ? 15 - i : i;
    sched[togen] = [0, 0, 0, 0, 0, 0];
    for (let j = 0; j < 24; j++) {
      const bit = (c >>> (31 - KEY_COMPRESSION[j])) & 1;
      sched[togen][Math.floor(j / 8)] |= bit << (7 - (j % 8));
    }
    for (let j = 24; j < 48; j++) {
      const bit = (d >>> (31 - (KEY_COMPRESSION[j] - 27))) & 1;
      sched[togen][Math.floor(j / 8)] |= bit << (7 - (j % 8));
    }
  }
  return sched;
}

function desCryptBlock(blk: Uint8Array, sched: number[][]): Uint8Array {
  let [s0, s1] = desInitPerm(blk);
  for (let i = 0; i < 15; i++) {
    const prev = s1;
    s1 = (desF(s1, sched[i]) ^ s0) >>> 0;
    s0 = prev;
  }
  s0 = (desF(s1, sched[15]) ^ s0) >>> 0;
  return desInvPerm(s0, s1);
}

const QRC_DECRYPT_KEYS = [
  desKeySchedule(QRC_3DES_KEY.subarray(16, 24), true),
  desKeySchedule(QRC_3DES_KEY.subarray(8, 16), false),
  desKeySchedule(QRC_3DES_KEY.subarray(0, 8), true),
];

function qrcDecryptHex(hexStr: string): string {
  const cleaned = hexStr.trim();
  if (!cleaned) return '';
  const raw = Buffer.from(cleaned, 'hex');
  const usable = raw.length - (raw.length % 8);
  const out = Buffer.alloc(usable);
  for (let i = 0; i < usable; i += 8) {
    let blk: Uint8Array = raw.subarray(i, i + 8);
    blk = desCryptBlock(blk, QRC_DECRYPT_KEYS[0]);
    blk = desCryptBlock(blk, QRC_DECRYPT_KEYS[1]);
    blk = desCryptBlock(blk, QRC_DECRYPT_KEYS[2]);
    out.set(blk, i);
  }
  return zlib.inflateSync(out).toString('utf8').replace(/^\uFEFF/, '');
}

function formatLrcTs(ms: number): string {
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const f = Math.floor(ms % 1000);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(f).padStart(3, '0')}`;
}

function extractLyricContent(raw: string): string {
  const m = raw.match(/LyricContent="([\s\S]*?)"\s*\/>/);
  const inner = m ? m[1] : raw;
  return inner
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#10;/g, '\n')
    .replace(/&#13;/g, '\r')
    .replace(/&amp;/g, '&');
}

function convertQrcToEnhancedLrc(rawQrc: string): { lrc: string; hasVerbatim: boolean } {
  const content = extractLyricContent(rawQrc);
  const lines: string[] = [];
  let hasVerbatim = false;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('[offset:')) {
      lines.push(line);
      continue;
    }
    const qrcMatch = line.match(/^\[(\d+),(\d+)\](.*)$/);
    if (qrcMatch) {
      const lineStart = Number(qrcMatch[1]);
      const body = qrcMatch[3];
      const tokenRe = /\((\d+),(\d+)\)/g;
      let cursor = 0;
      let match: RegExpExecArray | null;
      let enhanced = `[${formatLrcTs(lineStart)}]`;
      let words = 0;
      let lastEnd = lineStart;
      while ((match = tokenRe.exec(body)) !== null) {
        const word = body.slice(cursor, match.index);
        const absStart = Number(match[1]);
        const dur = Math.max(40, Number(match[2]));
        cursor = match.index + match[0].length;
        if (word) {
          enhanced += `<${formatLrcTs(absStart)}>${word}`;
          lastEnd = absStart + dur;
          words += 1;
        }
      }
      if (words > 0) {
        hasVerbatim = true;
        enhanced += `<${formatLrcTs(lastEnd)}>`;
        lines.push(enhanced);
      } else if (body.trim()) {
        lines.push(`[${formatLrcTs(lineStart)}]${body.trim()}`);
      }
      continue;
    }
    if (/^\[\d{1,3}:\d{1,2}/.test(line)) {
      lines.push(line);
    }
  }
  return { lrc: lines.join('\n'), hasVerbatim };
}

function cleanTransLrc(raw: string): string | null {
  const content = extractLyricContent(raw);
  const kept = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^\[\d{1,3}:\d{1,2}[^\]]*\].+/.test(l) && !/\]\s*\/\/\s*$/.test(l));
  return kept.length > 0 ? kept.join('\n') : null;
}

function wrapProxyUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const full = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  if (!full.startsWith('http://') && !full.startsWith('https://')) return undefined;
  return `/api/qqmusic/media?url=${encodeURIComponent(full.replace(/^http:\/\//, 'https://'))}`;
}

async function cgiPost(
  moduleName: string,
  method: string,
  param: Record<string, unknown>,
  sess: StoredQqSession | null,
  opts?: { platform?: 'android' | 'web'; extraComm?: Record<string, string> }
): Promise<any> {
  const platform = opts?.platform || 'android';
  const uin = String(sess?.str_musicid || sess?.musicid || '');
  const mk = sess?.musickey || '';
  const loginType = sess?.loginType || (mk.startsWith('W_X') ? 1 : mk ? 2 : 0);
  const guid = sess?.guid || '7b8f4e2a9c1d3056a2e4f8c1d7b3a902';

  let comm: Record<string, string>;
  if (platform === 'web') {
    const g_tk = mk ? hash33(mk, 5381) : 5381;
    comm = {
      ct: '24',
      cv: '4747474',
      platform: 'yqq.json',
      chid: '0',
      uin: uin || '0',
      g_tk: String(g_tk),
      g_tk_new_20200303: String(g_tk),
      format: 'json',
      inCharset: 'utf-8',
      outCharset: 'utf-8',
      notice: '0',
      need_new_code: '1',
    };
  } else {
    comm = {
      ct: '11',
      cv: '20090008',
      v: '20090008',
      chid: '10003505',
      tmeAppID: 'qqmusic',
      traceid: `10002_${uin || guid}_${Math.floor(Date.now() / 1000)}`,
      QIMEI36: DEFAULT_QIMEI36,
      OpenUDID: guid,
      udid: guid,
      os_ver: '13',
      phonetype: 'Pixel 7',
    };
    if (uin && uin !== '0') comm.qq = uin;
    if (mk) comm.authst = mk;
    if (loginType > 0) comm.tmeLoginType = String(loginType);
  }
  if (opts?.extraComm) Object.assign(comm, opts.extraComm);

  const payload = { comm, req_0: { module: moduleName, method, param } };
  const bodyStr = JSON.stringify(payload);
  const sig = zzcSign(bodyStr);
  const url = `https://u.y.qq.com/cgi-bin/musics.fcg?_=${Date.now()}&sign=${sig}`;
  const headers: Record<string, string> = {
    'User-Agent': platform === 'web' ? UA_WEB : UA_ANDROID,
    'Content-Type': 'application/json; charset=utf-8',
    Referer: 'https://y.qq.com/',
    Origin: 'https://y.qq.com',
  };
  if (mk) {
    headers.Cookie = `uin=${uin}; qqmusic_uin=${uin}; qm_keyst=${mk}; qqmusic_key=${mk}`;
  }
  const resp = await fetch(url, { method: 'POST', headers, body: bodyStr });
  return resp.json();
}

function parseSongItem(raw: any, reason?: string): any | null {
  const obj = raw?.Track || raw;
  const mid = String(obj?.mid || obj?.songmid || '').trim();
  if (!mid) return null;
  const singers = Array.isArray(obj?.singer)
    ? obj.singer.map((s: any) => s?.name || s?.title || '').filter(Boolean).join(' / ')
    : '';
  const albumMid = String(obj?.album?.mid || obj?.albummid || '').trim();
  const file = obj?.file || {};
  const mediaMid = String(file?.media_mid || mid);
  const vs0 = Array.isArray(obj?.vs) && obj.vs[0] ? String(obj.vs[0]).trim() : null;
  const coverUrl =
    albumMid && albumMid !== '0'
      ? wrapProxyUrl(`https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`)
      : undefined;
  return {
    id: Number(obj?.id || obj?.songid || 0),
    previewMs: qqPreviewMs(obj),
    mid,
    mediaMid,
    vs0,
    title: String(obj?.name || obj?.title || obj?.songname || '未知曲目').trim(),
    artist: singers || '未知艺术家',
    album: String(obj?.album?.name || obj?.album?.title || obj?.albumname || '').trim(),
    albumMid,
    duration: Number(obj?.interval || 0),
    coverUrl,
    payPlay: Number(obj?.pay?.pay_play ?? obj?.pay?.payplay ?? 0),
    hasFlac: Number(file?.size_flac || 0) > 0,
    has320: Number(file?.size_320mp3 || 0) > 0,
    reason,
  };
}

async function populateUser(sess: StoredQqSession) {
  if (sess.encryptUin) {
    try {
      const hp = await cgiPost(
        'music.UnifiedHomepage.UnifiedHomepageSrv',
        'GetHomepageHeader',
        { uin: sess.encryptUin, IsQueryTabDetail: 1 },
        sess
      );
      const base = hp?.req_0?.data?.Info?.BaseInfo || {};
      if (base.Name) sess.nickname = base.Name;
      if (base.Avatar || base.BigAvatar) sess.avatarUrl = base.Avatar || base.BigAvatar;
    } catch {
      // ignore
    }
  }
  try {
    const vip = await cgiPost('VipLogin.VipLoginInter', 'vip_login_base', {}, sess);
    const vd = vip?.req_0?.data || {};
    sess.vipType = Number(vd?.svip || 0) > 0 ? 2 : Number(vd?.identity?.vip || 0) > 0 ? 1 : 0;
  } catch {
    // ignore
  }
  saveSession(sess);
  return {
    musicid: String(sess.str_musicid || sess.musicid || ''),
    nickname: sess.nickname || 'QQ音乐用户',
    avatarUrl: wrapProxyUrl(sess.avatarUrl) || '',
    vipType: sess.vipType || 0,
    loginType: sess.loginType || 1,
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const ch of req) chunks.push(Buffer.isBuffer(ch) ? ch : Buffer.from(ch));
  return Buffer.concat(chunks).toString('utf8');
}

function isAllowedQqHost(targetUrl: string): boolean {
  try {
    const u = new URL(targetUrl);
    const h = u.hostname.toLowerCase();
    return (
      h.endsWith('.qq.com') ||
      h === 'y.qq.com' ||
      h.endsWith('.gtimg.cn') ||
      h.endsWith('.qpic.cn') ||
      h.endsWith('.qlogo.cn')
    );
  } catch {
    return false;
  }
}

export function qqmusicDevPlugin(): Plugin {
  return {
    name: 'lume-qqmusic-dev-api',
    configureServer(server) {
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
        const reqUrl = req.url || '';
        if (!reqUrl.startsWith('/api/qqmusic/')) return next();

        const parsed = new URL(reqUrl, 'http://127.0.0.1');
        const pathname = parsed.pathname;

        try {
          if (pathname === '/api/qqmusic/media') {
            const target = parsed.searchParams.get('url') || '';
            if (!isAllowedQqHost(target)) {
              res.statusCode = 403;
              res.end('Host not allowed');
              return;
            }
            const hdrs: Record<string, string> = {
              'User-Agent': UA_WEB,
              Referer: 'https://y.qq.com/',
            };
            if (req.headers.range) hdrs.Range = String(req.headers.range);
            const up = await fetch(target, { headers: hdrs });
            res.statusCode = up.status;
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Accept-Ranges', 'bytes');
            let ct = up.headers.get('content-type') || 'application/octet-stream';
            if (ct === 'application/octet-stream') {
              const low = target.toLowerCase();
              if (low.includes('.mp3')) ct = 'audio/mpeg';
              else if (low.includes('.flac')) ct = 'audio/flac';
              else if (low.includes('.m4a')) ct = 'audio/mp4';
              else if (low.includes('.ogg')) ct = 'audio/ogg';
            }
            res.setHeader('Content-Type', ct);
            const cl = up.headers.get('content-length');
            const cr = up.headers.get('content-range');
            if (cl) res.setHeader('Content-Length', cl);
            if (cr) res.setHeader('Content-Range', cr);
            const buf = Buffer.from(await up.arrayBuffer());
            res.end(buf);
            return;
          }

          if (pathname === '/api/qqmusic/session') {
            const sess = loadSession();
            if (!sess) {
              return sendJson(res, 200, { loggedIn: false, user: null, likedMids: [] });
            }
            const user = await populateUser(sess);
            const likedMids: string[] = [];
            try {
              const r = await cgiPost(
                'music.srfDissInfo.DissInfo',
                'CgiGetDiss',
                {
                  disstid: 0,
                  dirid: 201,
                  enc_host_uin: sess.encryptUin || '',
                  song_begin: 0,
                  song_num: 200,
                  onlysonglist: 0,
                  userinfo: 0,
                  tag: 1,
                },
                sess
              );
              for (const s of r?.req_0?.data?.songlist || []) {
                if (s?.mid) likedMids.push(String(s.mid));
              }
            } catch {
              // ignore
            }
            return sendJson(res, 200, { loggedIn: true, user, likedMids });
          }

          if (pathname === '/api/qqmusic/logout') {
            if (fs.existsSync(sessionPath())) fs.unlinkSync(sessionPath());
            return sendJson(res, 200, { ok: true });
          }

          if (pathname === '/api/qqmusic/qr/create') {
            const loginType = parsed.searchParams.get('type') === 'qq' ? 'qq' : 'wx';
            if (loginType === 'qq') {
              const qurl = `https://ssl.ptlogin2.qq.com/ptqrshow?appid=${QQ_APPID}&e=2&l=M&s=3&d=72&v=4&t=${Math.random()}&daid=383&pt_3rd_aid=${QQ_THIRD_AID}`;
              const r = await fetch(qurl, {
                headers: { 'User-Agent': UA_WEB, Referer: 'https://xui.ptlogin2.qq.com/' },
              });
              const setCookie = r.headers.get('set-cookie') || '';
              const m = setCookie.match(/qrsig=([^;]+)/);
              if (!m) return sendJson(res, 500, { error: '获取 QQ qrsig 失败' });
              const token = crypto.randomBytes(12).toString('hex');
              qqQrSigMap.set(token, m[1]);
              const img = Buffer.from(await r.arrayBuffer()).toString('base64');
              return sendJson(res, 200, {
                qrKey: `qq:${token}`,
                qrImg: `data:image/png;base64,${img}`,
                loginType: 'qq',
              });
            }
            const qs = new URLSearchParams({
              appid: WX_APPID,
              redirect_uri: 'https://y.qq.com/portal/wx_redirect.html?login_type=2&surl=https://y.qq.com/',
              response_type: 'code',
              scope: 'snsapi_login',
              state: 'STATE',
              href: 'https://y.qq.com/mediastyle/music_v17/src/css/popup_wechat.css#wechat_redirect',
            });
            const page = await fetch(`https://open.weixin.qq.com/connect/qrconnect?${qs}`, {
              headers: { 'User-Agent': UA_WEB },
            });
            const html = await page.text();
            const m = html.match(/uuid=([A-Za-z0-9_-]+)"/) || html.match(/\/connect\/qrcode\/([A-Za-z0-9_-]+)/);
            if (!m) return sendJson(res, 500, { error: '解析微信二维码 UUID 失败' });
            const uuid = m[1];
            const imgResp = await fetch(`https://open.weixin.qq.com/connect/qrcode/${uuid}`, {
              headers: { 'User-Agent': UA_WEB, Referer: 'https://open.weixin.qq.com/connect/qrconnect' },
            });
            const mime = imgResp.headers.get('content-type') || 'image/jpeg';
            const imgB64 = Buffer.from(await imgResp.arrayBuffer()).toString('base64');
            return sendJson(res, 200, {
              qrKey: `wx:${uuid}`,
              qrImg: `data:${mime};base64,${imgB64}`,
              qrUrl: `https://open.weixin.qq.com/connect/confirm?uuid=${uuid}`,
              loginType: 'wx',
            });
          }

          if (pathname === '/api/qqmusic/qr/check') {
            const qrKey = parsed.searchParams.get('qrKey') || '';
            if (qrKey.startsWith('wx:')) {
              const uuid = qrKey.slice(3);
              const ac = new AbortController();
              const timer = setTimeout(() => ac.abort(), 3500);
              let text = '';
              try {
                const r = await fetch(
                  `https://lp.open.weixin.qq.com/connect/l/qrconnect?uuid=${uuid}&_=${Date.now()}`,
                  { headers: { 'User-Agent': UA_WEB, Referer: 'https://open.weixin.qq.com/' }, signal: ac.signal }
                );
                text = await r.text();
              } catch {
                clearTimeout(timer);
                return sendJson(res, 200, { status: 1, message: '请使用微信扫一扫登录 QQ 音乐' });
              }
              clearTimeout(timer);
              const m = text.match(/wx_errcode=(\d+);window\.wx_code='([^']*)'/);
              const code = m ? Number(m[1]) : 408;
              const wxCode = m ? m[2] : '';
              if (code === 404) return sendJson(res, 200, { status: 2, message: '已扫码，请在微信上点击确认登录...' });
              if (code === 402) return sendJson(res, 200, { status: 0, message: '二维码已过期，请点击刷新' });
              if (code === 403) return sendJson(res, 200, { status: 3, message: '已取消微信授权' });
              if (code === 405 && wxCode) {
                const lr = await cgiPost(
                  'music.login.LoginServer',
                  'Login',
                  { code: wxCode, strAppid: WX_APPID },
                  null,
                  { extraComm: { tmeLoginType: '1' } }
                );
                const cred = lr?.req_0?.data;
                if (!cred?.musickey) return sendJson(res, 500, { error: '换取 QQ 音乐凭证失败' });
                cred.loginType = cred.loginType || 1;
                cred.guid = crypto.randomBytes(16).toString('hex');
                const user = await populateUser(cred);
                return sendJson(res, 200, { status: 4, message: '微信登录成功', user });
              }
              return sendJson(res, 200, { status: 1, message: '请使用微信扫一扫登录 QQ 音乐' });
            }
            return sendJson(res, 200, { status: 1, message: '请使用手机扫码登录' });
          }

          if (pathname === '/api/qqmusic/playlists') {
            const sess = loadSession();
            if (!sess) return sendJson(res, 401, { error: '请先扫码登录 QQ 音乐' });
            const uin = String(sess.str_musicid || sess.musicid || '');
            const out: any[] = [];
            const seen = new Set<string>();
            const c = await cgiPost('music.musicasset.PlaylistBaseRead', 'GetPlaylistByUin', { uin }, sess);
            for (const p of c?.req_0?.data?.v_playlist || []) {
              const dirId = Number(p.dirId || 0);
              const tid = Number(p.tid || 0);
              const id = tid > 0 ? String(tid) : `dir_${dirId}`;
              if (seen.has(id)) continue;
              seen.add(id);
              const isLiked = dirId === 201 || p.dirName === '我喜欢';
              out.push({
                id,
                dirId,
                name: String(p.dirName || '未命名歌单'),
                coverUrl: wrapProxyUrl(p.picUrl) || '',
                trackCount: Number(p.songNum || 0),
                creator: sess.nickname || '',
                isLikedList: isLiked,
              });
            }
            if (sess.encryptUin) {
              const f = await cgiPost(
                'music.musicasset.PlaylistFavRead',
                'CgiGetPlaylistFavInfo',
                { uin: sess.encryptUin, offset: 0, size: 50 },
                sess
              );
              for (const p of f?.req_0?.data?.v_list || []) {
                const tid = Number(p.tid || p.dissid || 0);
                if (!tid || seen.has(String(tid))) continue;
                seen.add(String(tid));
                out.push({
                  id: String(tid),
                  dirId: Number(p.dirId || 0),
                  name: String(p.name || p.dirName || '收藏歌单'),
                  coverUrl: wrapProxyUrl(p.logo || p.picUrl) || '',
                  trackCount: Number(p.songNum || p.song_num || 0),
                  creator: String(p.creator || p.nickname || ''),
                  isLikedList: false,
                });
              }
            }
            out.sort((a, b) => (a.isLikedList ? -1 : b.isLikedList ? 1 : 0));
            return sendJson(res, 200, out);
          }

          if (pathname === '/api/qqmusic/playlist/tracks') {
            const sess = loadSession();
            if (!sess) return sendJson(res, 401, { error: '请先扫码登录 QQ 音乐' });
            const id = parsed.searchParams.get('id') || '0';
            const dirId = Number(parsed.searchParams.get('dirId') || 0);
            const offset = Number(parsed.searchParams.get('offset') || 0);
            const limit = Math.min(100, Number(parsed.searchParams.get('limit') || 50));
            const param: Record<string, unknown> = {
              disstid: dirId === 201 ? 0 : Number(id) || 0,
              dirid: dirId,
              song_begin: offset,
              song_num: limit,
              onlysonglist: 0,
              userinfo: 1,
              tag: 1,
              orderlist: 1,
            };
            if (dirId === 201 && sess.encryptUin) param.enc_host_uin = sess.encryptUin;
            const r = await cgiPost('music.srfDissInfo.DissInfo', 'CgiGetDiss', param, sess);
            const d = r?.req_0?.data || {};
            const tracks = (d.songlist || []).map((x: any) => parseSongItem(x)).filter(Boolean);
            return sendJson(res, 200, {
              total: Math.max(Number(d.total_song_num || 0), tracks.length),
              tracks,
            });
          }

          if (pathname === '/api/qqmusic/like') {
            const sess = loadSession();
            if (!sess) return sendJson(res, 401, { error: '请先扫码登录 QQ 音乐' });
            const body = JSON.parse((await readBody(req)) || '{}');
            const r = await cgiPost(
              'music.musicasset.PlaylistDetailWrite',
              body.like ? 'AddSonglist' : 'DelSonglist',
              {
                dirId: 201,
                tid: 0,
                bFmtUtf8: true,
                v_songInfo: [{ songId: Number(body.songId || 0), songType: 0 }],
              },
              sess
            );
            return sendJson(res, 200, { ok: r?.req_0?.code === 0 && (r?.req_0?.data?.retCode ?? 0) === 0 });
          }

          if (pathname === '/api/qqmusic/fm') {
            const sess = loadSession();
            const r = await cgiPost(
              'music.radioProxy.MbTrackRadioSvr',
              'get_radio_track',
              { id: 99, num: 10, from: 0, scene: 0, song_ids: [] },
              sess
            );
            const tracks = (r?.req_0?.data?.tracks || [])
              .map((x: any) => parseSongItem(x, '猜你喜欢'))
              .filter(Boolean);
            return sendJson(res, 200, tracks);
          }

          if (pathname === '/api/qqmusic/radar') {
            const sess = loadSession();
            const r = await cgiPost(
              'music.recommend.TrackRelationServer',
              'GetRadarSong',
              { Page: 1, ReqType: 0, FavSongs: [], EntranceSongs: [] },
              sess
            );
            const tracks = (r?.req_0?.data?.VecSongs || [])
              .map((x: any) => parseSongItem(x, x?.Reason || '私人雷达'))
              .filter(Boolean);
            return sendJson(res, 200, tracks);
          }

          if (pathname === '/api/qqmusic/new') {
            const sess = loadSession();
            const area = parsed.searchParams.get('area') || 'latest';
            const map: Record<string, number> = {
              latest: 5,
              inland: 1,
              hk_tw: 6,
              eu_us: 2,
              japan: 3,
              korea: 4,
            };
            const r = await cgiPost(
              'newsong.NewSongServer',
              'get_new_song_info',
              { type: map[area] ?? 5 },
              sess
            );
            const tracks = (r?.req_0?.data?.songlist || [])
              .slice(0, 40)
              .map((x: any) => parseSongItem(x))
              .filter(Boolean);
            return sendJson(res, 200, tracks);
          }

          if (pathname === '/api/qqmusic/search') {
            const sess = loadSession();
            const kw = (parsed.searchParams.get('keyword') || '').trim();
            if (!kw) return sendJson(res, 200, []);
            const r = await cgiPost(
              'music.search.SearchCgiService',
              'DoSearchForQQMusicMobile',
              {
                searchid: generateSearchId(),
                query: kw,
                search_type: 0,
                num_per_page: 30,
                page_num: 1,
                highlight: 0,
                grp: 1,
                selectors: {},
                vec_selectors: [],
              },
              sess
            );
            let tracks = (r?.req_0?.data?.body?.item_song || [])
              .map((x: any) => parseSongItem(x))
              .filter(Boolean);
            if (tracks.length === 0) {
              const r2 = await cgiPost(
                'music.search.SearchCgiService',
                'DoSearchForQQMusicDesktop',
                { query: kw, search_type: 0, num_per_page: 30, page_num: 1, remoteplace: 'txt.yqq.song' },
                sess,
                { platform: 'web' }
              );
              tracks = (r2?.req_0?.data?.body?.song?.list || [])
                .map((x: any) => parseSongItem(x))
                .filter(Boolean);
            }
            return sendJson(res, 200, tracks);
          }

          if (pathname === '/api/qqmusic/song/url') {
            const sess = loadSession();
            const mid = parsed.searchParams.get('mid') || '';
            const mmid = parsed.searchParams.get('mediaMid') || mid;
            const vs0 = parsed.searchParams.get('vs0') || '';
            const qual = parsed.searchParams.get('quality') || 'lossless';
            const uin = String(sess?.str_musicid || sess?.musicid || '0');
            const guid = sess?.guid || '7b8f4e2a9c1d3056a2e4f8c1d7b3a902';

            const cands: Array<[string, string, number, string, boolean]> = [];
            if (qual === 'hires' || qual === 'lossless') {
              cands.push([`F000${mmid}.flac`, '无损 FLAC', 999, 'flac', false]);
              cands.push([`M800${mmid}.mp3`, '极高 320k', 320, 'mp3', false]);
              cands.push([`M500${mmid}.mp3`, '标准 128k', 128, 'mp3', false]);
              cands.push([`C400${mmid}.m4a`, '流畅 AAC', 96, 'm4a', false]);
            } else if (qual === 'exhigh') {
              cands.push([`M800${mmid}.mp3`, '极高 320k', 320, 'mp3', false]);
              cands.push([`M500${mmid}.mp3`, '标准 128k', 128, 'mp3', false]);
              cands.push([`C400${mmid}.m4a`, '流畅 AAC', 96, 'm4a', false]);
            } else {
              cands.push([`M500${mmid}.mp3`, '标准 128k', 128, 'mp3', false]);
              cands.push([`C400${mmid}.m4a`, '流畅 AAC', 96, 'm4a', false]);
            }
            if (vs0) cands.push([`RS02${vs0}.mp3`, 'VIP 试听片段', 128, 'mp3', true]);

            for (const [fname, label, bitrate, fmt, isTrial] of cands) {
              const vk = await cgiPost(
                'music.vkey.GetVkey',
                'UrlGetVkey',
                { uin, filename: [fname], guid, songmid: [mid], songtype: [0], ctx: 0 },
                sess
              );
              const d = vk?.req_0?.data || {};
              const purl = String(d?.midurlinfo?.[0]?.purl || '').trim();
              if (!purl) continue;
              const sips: string[] = Array.isArray(d?.sip) ? d.sip : [];
              const sip = sips.find((s) => s.startsWith('https://')) || sips[0] || 'https://isure.stream.qqmusic.qq.com/';
              const rawUrl = purl.startsWith('http') ? purl : `${sip}${purl}`;
              return sendJson(res, 200, {
                url: wrapProxyUrl(rawUrl),
                quality: label,
                bitrate,
                format: fmt,
                isTrial,
                message: isTrial ? '该曲为 QQ 音乐绿钻 VIP 专享，已自动播放试听片段' : null,
              });
            }
            return sendJson(res, 200, {
              url: null,
              quality: null,
              bitrate: 0,
              format: null,
              isTrial: false,
              message: '该曲暂不可播（可能需绿钻 VIP 或版权限制）',
            });
          }

          if (pathname === '/api/qqmusic/lyrics') {
            const sess = loadSession();
            const mid = parsed.searchParams.get('mid') || '';
            const id = Number(parsed.searchParams.get('id') || 0);
            const param: Record<string, unknown> = {
              crypt: 1,
              lrc_t: 0,
              qrc: 1,
              qrc_t: 0,
              roma: 0,
              roma_t: 0,
              trans: 1,
              trans_t: 0,
              needSingingAnnotations: false,
              type: 1,
            };
            if (id > 0) param.songId = id;
            else param.songMid = mid;
            const r = await cgiPost('music.musichallSong.PlayLyricInfo', 'GetPlayLyricInfo', param, sess);
            const d = r?.req_0?.data || {};
            let lrc = '';
            let hasVerbatim = false;
            if (d.lyric) {
              try {
                const dec = qrcDecryptHex(String(d.lyric));
                const conv = convertQrcToEnhancedLrc(dec);
                lrc = conv.lrc;
                hasVerbatim = conv.hasVerbatim;
              } catch {
                // ignore
              }
            }
            let translatedLrc: string | null = null;
            if (d.trans) {
              try {
                translatedLrc = cleanTransLrc(qrcDecryptHex(String(d.trans)));
              } catch {
                // ignore
              }
            }
            return sendJson(res, 200, { lrc, translatedLrc, hasVerbatim });
          }

          next();
        } catch (err) {
          sendJson(res, 500, { error: String(err) });
        }
      });
    },
  };
}
