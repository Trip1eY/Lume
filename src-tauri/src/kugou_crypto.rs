/// Pure-Rust cryptography & KRC verbatim lyrics decoder for KuGou Music (Main Edition, appid=1005).
/// Zero external crypto crates required — reuses RFC-1321 MD5 from `netease_crypto` and `flate2` for zlib.

use crate::netease_crypto::{md5_bytes, md5_hex};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use flate2::read::ZlibDecoder;
use serde_json::Value;
use std::io::Read;
use std::time::{SystemTime, UNIX_EPOCH};

pub const KUGOU_APPID: u32 = 1005;
pub const KUGOU_CLIENTVER: u32 = 20489;
pub const KUGOU_SRCAPPID: u32 = 2919;
pub const KUGOU_ANDROID_SALT: &str = "OIlwieks28dk2k092lksi2UIkp";
pub const KUGOU_WEB_SALT: &str = "NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt";
pub const KUGOU_SIGNKEY_SALT: &str = "57ae12eb6890223e355ccfcb74edf70d";

const KRC_XOR_KEY: [u8; 16] = [
    64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105,
];

/// KuGou Android (appid=1005) 1024-bit RSA public modulus (big-endian bytes, e = 65537).
const KUGOU_RSA_N_BE: [u8; 128] = [
    0xc8, 0x00, 0x6e, 0xd0, 0x38, 0x42, 0xd2, 0x62, 0x82, 0x09, 0xbd, 0x31, 0x49, 0x84, 0xca, 0x5e,
    0xd6, 0xcf, 0xe0, 0x6e, 0x30, 0xc9, 0x5f, 0x9d, 0x47, 0x04, 0xd9, 0xc4, 0x97, 0x91, 0xd7, 0xa9,
    0x35, 0xba, 0x95, 0x0e, 0xcb, 0x0b, 0xc8, 0xeb, 0xf5, 0xf5, 0x99, 0x4f, 0x0b, 0xac, 0x92, 0x7a,
    0x7e, 0xb1, 0x51, 0xb3, 0xc1, 0xde, 0x34, 0x33, 0x03, 0xfa, 0x53, 0x9c, 0x83, 0x13, 0x6e, 0xcc,
    0xfd, 0x7d, 0x7e, 0x51, 0x1e, 0x2d, 0xbc, 0xe1, 0x8e, 0xaa, 0x9f, 0x78, 0x4c, 0x9b, 0x50, 0xd4,
    0x43, 0xe7, 0x58, 0x65, 0x97, 0x9e, 0x0a, 0x5e, 0x21, 0x6e, 0x46, 0xc6, 0x84, 0x06, 0x6a, 0x8d,
    0x6b, 0x99, 0x85, 0x80, 0xbb, 0xaa, 0x22, 0xd7, 0x3f, 0x57, 0x90, 0x28, 0x6b, 0xb1, 0x47, 0x42,
    0xe8, 0x32, 0x44, 0xe4, 0x4d, 0xb6, 0xd7, 0x07, 0xff, 0xe1, 0x62, 0xc5, 0xc7, 0x00, 0x2d, 0x45,
];

// ===== Simple PRNG (xorshift64* seeded from system clock + counter) for random session keys/padding =====
use std::sync::atomic::{AtomicU64, Ordering};
static RNG_COUNTER: AtomicU64 = AtomicU64::new(0x9e37_79b9_7f4a_7c15);

fn next_rand_u64() -> u64 {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x1234_5678_9abc_def0);
    let prev = RNG_COUNTER.fetch_add(0x9e37_79b9_7f4a_7c15, Ordering::Relaxed);
    let mut x = prev ^ nanos ^ (prev.rotate_left(27));
    x ^= x >> 12;
    x ^= x << 25;
    x ^= x >> 27;
    x.wrapping_mul(0x2545_f491_4f6c_dd1d)
}

pub fn random_alnum_lower(len: usize) -> String {
    const CHARS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut out = String::with_capacity(len);
    for _ in 0..len {
        let idx = (next_rand_u64() as usize) % CHARS.len();
        out.push(CHARS[idx] as char);
    }
    out
}

pub fn generate_guid() -> String {
    let a = next_rand_u64();
    let b = next_rand_u64();
    let p1 = (a >> 32) as u32;
    let p2 = ((a >> 16) & 0xffff) as u16;
    let p3 = ((a & 0x0fff) as u16) | 0x4000;
    let p4 = (((b >> 48) & 0x3fff) as u16) | 0x8000;
    let p5 = b & 0x0000_ffff_ffff_ffff;
    format!("{p1:08x}-{p2:04x}-{p3:04x}-{p4:04x}-{p5:012x}")
}

/// Converts MD5(guid) as a 128-bit big-endian unsigned integer into a decimal string.
pub fn calculate_mid(guid: &str) -> String {
    let digest = md5_bytes(guid.as_bytes());
    u128::from_be_bytes(digest).to_string()
}

pub fn sign_android(params: &[(String, String)], body: &str) -> String {
    let mut sorted = params.to_vec();
    sorted.sort_by(|a, b| a.0.cmp(&b.0));
    let mut s = String::with_capacity(256 + body.len());
    s.push_str(KUGOU_ANDROID_SALT);
    for (k, v) in sorted {
        s.push_str(&k);
        s.push('=');
        s.push_str(&v);
    }
    s.push_str(body);
    s.push_str(KUGOU_ANDROID_SALT);
    md5_hex(s.as_bytes())
}

pub fn sign_web(params: &[(String, String)], body: &str) -> String {
    let mut sorted = params.to_vec();
    sorted.sort_by(|a, b| a.0.cmp(&b.0));
    let mut s = String::with_capacity(256 + body.len());
    s.push_str(KUGOU_WEB_SALT);
    for (k, v) in sorted {
        s.push_str(&k);
        s.push('=');
        s.push_str(&v);
    }
    s.push_str(body);
    s.push_str(KUGOU_WEB_SALT);
    md5_hex(s.as_bytes())
}

pub fn sign_track_key(hash: &str, appid: u32, mid: &str, userid: i64) -> String {
    let raw = format!("{hash}{KUGOU_SIGNKEY_SALT}{appid}{mid}{userid}");
    md5_hex(raw.as_bytes())
}

pub fn sign_params_key(data: &str) -> String {
    let raw = format!("{KUGOU_APPID}{KUGOU_ANDROID_SALT}{KUGOU_CLIENTVER}{data}");
    md5_hex(raw.as_bytes())
}

// ===== Pure-Rust 1024-bit RSA (e = 65537) =====

type U1024 = [u64; 16]; // little-endian limbs

fn u1024_from_be(bytes: &[u8; 128]) -> U1024 {
    let mut limbs = [0u64; 16];
    for i in 0..16 {
        let off = 128 - (i + 1) * 8;
        limbs[i] = u64::from_be_bytes([
            bytes[off],
            bytes[off + 1],
            bytes[off + 2],
            bytes[off + 3],
            bytes[off + 4],
            bytes[off + 5],
            bytes[off + 6],
            bytes[off + 7],
        ]);
    }
    limbs
}

fn u1024_to_be(limbs: &U1024) -> [u8; 128] {
    let mut out = [0u8; 128];
    for i in 0..16 {
        let off = 128 - (i + 1) * 8;
        out[off..off + 8].copy_from_slice(&limbs[i].to_be_bytes());
    }
    out
}

fn u1024_gte(a: &U1024, b: &U1024) -> bool {
    for i in (0..16).rev() {
        if a[i] != b[i] {
            return a[i] > b[i];
        }
    }
    true
}

fn u1024_sub_in_place(a: &mut U1024, b: &U1024) {
    let mut borrow = 0u128;
    for i in 0..16 {
        let ai = a[i] as u128;
        let bi = (b[i] as u128) + borrow;
        if ai >= bi {
            a[i] = (ai - bi) as u64;
            borrow = 0;
        } else {
            a[i] = ((1u128 << 64) + ai - bi) as u64;
            borrow = 1;
        }
    }
}

fn u1024_add_mod(a: &U1024, b: &U1024, n: &U1024) -> U1024 {
    let mut res = [0u64; 16];
    let mut carry = 0u128;
    for i in 0..16 {
        let sum = (a[i] as u128) + (b[i] as u128) + carry;
        res[i] = sum as u64;
        carry = sum >> 64;
    }
    if carry != 0 || u1024_gte(&res, n) {
        u1024_sub_in_place(&mut res, n);
    }
    res
}

fn u1024_mul_mod(a: &U1024, b: &U1024, n: &U1024) -> U1024 {
    let mut res = [0u64; 16];
    let mut base = *a;
    while u1024_gte(&base, n) {
        u1024_sub_in_place(&mut base, n);
    }
    for &word in b.iter() {
        for bit in 0..64 {
            if (word >> bit) & 1 == 1 {
                res = u1024_add_mod(&res, &base, n);
            }
            base = u1024_add_mod(&base, &base, n);
        }
    }
    res
}

/// Computes `m^65537 mod n` for 1024-bit big-endian `m` (`65537 = 2^16 + 1`, only 17 modmuls).
fn rsa1024_pow_65537(block: &[u8; 128]) -> String {
    let n = u1024_from_be(&KUGOU_RSA_N_BE);
    let mut m = u1024_from_be(block);
    while u1024_gte(&m, &n) {
        u1024_sub_in_place(&mut m, &n);
    }
    let mut sq = m;
    for _ in 0..16 {
        sq = u1024_mul_mod(&sq, &sq, &n);
    }
    let c = u1024_mul_mod(&sq, &m, &n);
    let be = u1024_to_be(&c);
    let mut hex = String::with_capacity(256);
    for b in be {
        hex.push_str(&format!("{b:02x}"));
    }
    hex
}

/// RSAES-PKCS1-v1_5 public-key encryption (matches KuGou `rsaEncrypt2` used by `register_dev`).
pub fn rsa_encrypt_pkcs1_v15(data: &[u8]) -> Result<String, String> {
    if data.len() > 117 {
        return Err("RSA PKCS#1 v1.5 明文超过 117 字节".to_string());
    }
    let mut block = [0u8; 128];
    block[0] = 0x00;
    block[1] = 0x02;
    let ps_len = 128 - data.len() - 3;
    for i in 0..ps_len {
        let mut r = (next_rand_u64() & 0xff) as u8;
        if r == 0 {
            r = ((i % 250) as u8) + 1;
        }
        block[2 + i] = r;
    }
    block[2 + ps_len] = 0x00;
    block[3 + ps_len..].copy_from_slice(data);
    Ok(rsa1024_pow_65537(&block))
}

/// Raw right-zero-padded RSA-1024 encryption (matches KuGou `cryptoRSAEncrypt` used by `get_my_info` & `login_by_token`).
pub fn rsa_encrypt_raw_zero_pad(data: &[u8]) -> Result<String, String> {
    if data.len() > 128 {
        return Err("RSA 明文超过 128 字节".to_string());
    }
    let mut block = [0u8; 128];
    block[..data.len()].copy_from_slice(data);
    Ok(rsa1024_pow_65537(&block))
}

// ===== Pure-Rust AES-128-CBC & AES-256-CBC (PKCS7) =====

const SBOX: [u8; 256] = [
    0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
    0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
    0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
    0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
    0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
    0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
    0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
    0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
    0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
    0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
    0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
    0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
    0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
    0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
    0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
    0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
];

const INV_SBOX: [u8; 256] = [
    0x52, 0x09, 0x6a, 0xd5, 0x30, 0x36, 0xa5, 0x38, 0xbf, 0x40, 0xa3, 0x9e, 0x81, 0xf3, 0xd7, 0xfb,
    0x7c, 0xe3, 0x39, 0x82, 0x9b, 0x2f, 0xff, 0x87, 0x34, 0x8e, 0x43, 0x44, 0xc4, 0xde, 0xe9, 0xcb,
    0x54, 0x7b, 0x94, 0x32, 0xa6, 0xc2, 0x23, 0x3d, 0xee, 0x4c, 0x95, 0x0b, 0x42, 0xfa, 0xc3, 0x4e,
    0x08, 0x2e, 0xa1, 0x66, 0x28, 0xd9, 0x24, 0xb2, 0x76, 0x5b, 0xa2, 0x49, 0x6d, 0x8b, 0xd1, 0x25,
    0x72, 0xf8, 0xf6, 0x64, 0x86, 0x68, 0x98, 0x16, 0xd4, 0xa4, 0x5c, 0xcc, 0x5d, 0x65, 0xb6, 0x92,
    0x6c, 0x70, 0x48, 0x50, 0xfd, 0xed, 0xb9, 0xda, 0x5e, 0x15, 0x46, 0x57, 0xa7, 0x8d, 0x9d, 0x84,
    0x90, 0xd8, 0xab, 0x00, 0x8c, 0xbc, 0xd3, 0x0a, 0xf7, 0xe4, 0x58, 0x05, 0xb8, 0xb3, 0x45, 0x06,
    0xd0, 0x2c, 0x1e, 0x8f, 0xca, 0x3f, 0x0f, 0x02, 0xc1, 0xaf, 0xbd, 0x03, 0x01, 0x13, 0x8a, 0x6b,
    0x3a, 0x91, 0x11, 0x41, 0x4f, 0x67, 0xdc, 0xea, 0x97, 0xf2, 0xcf, 0xce, 0xf0, 0xb4, 0xe6, 0x73,
    0x96, 0xac, 0x74, 0x22, 0xe7, 0xad, 0x35, 0x85, 0xe2, 0xf9, 0x37, 0xe8, 0x1c, 0x75, 0xdf, 0x6e,
    0x47, 0xf1, 0x1a, 0x71, 0x1d, 0x29, 0xc5, 0x89, 0x6f, 0xb7, 0x62, 0x0e, 0xaa, 0x18, 0xbe, 0x1b,
    0xfc, 0x56, 0x3e, 0x4b, 0xc6, 0xd2, 0x79, 0x20, 0x9a, 0xdb, 0xc0, 0xfe, 0x78, 0xcd, 0x5a, 0xf4,
    0x1f, 0xdd, 0xa8, 0x33, 0x88, 0x07, 0xc7, 0x31, 0xb1, 0x12, 0x10, 0x59, 0x27, 0x80, 0xec, 0x5f,
    0x60, 0x51, 0x7f, 0xa9, 0x19, 0xb5, 0x4a, 0x0d, 0x2d, 0xe5, 0x7a, 0x9f, 0x93, 0xc9, 0x9c, 0xef,
    0xa0, 0xe0, 0x3b, 0x4d, 0xae, 0x2a, 0xf5, 0xb0, 0xc8, 0xeb, 0xbb, 0x3c, 0x83, 0x53, 0x99, 0x61,
    0x17, 0x2b, 0x04, 0x7e, 0xba, 0x77, 0xd6, 0x26, 0xe1, 0x69, 0x14, 0x63, 0x55, 0x21, 0x0c, 0x7d,
];

const RCON: [u8; 10] = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

fn xtime(x: u8) -> u8 {
    (x << 1) ^ (((x >> 7) & 1) * 0x1b)
}

fn gmul(mut a: u8, mut b: u8) -> u8 {
    let mut p = 0u8;
    for _ in 0..8 {
        if (b & 1) != 0 {
            p ^= a;
        }
        a = xtime(a);
        b >>= 1;
    }
    p
}

fn expand_aes_key(key: &[u8]) -> Result<Vec<[u8; 16]>, String> {
    let (nk, nr) = match key.len() {
        16 => (4usize, 10usize),
        32 => (8usize, 14usize),
        other => return Err(format!("不支持的 AES 密钥长度: {other}")),
    };
    let total_words = 4 * (nr + 1);
    let mut w = vec![[0u8; 4]; total_words];
    for i in 0..nk {
        w[i].copy_from_slice(&key[i * 4..i * 4 + 4]);
    }
    for i in nk..total_words {
        let mut temp = w[i - 1];
        if i % nk == 0 {
            temp = [
                SBOX[temp[1] as usize] ^ RCON[i / nk - 1],
                SBOX[temp[2] as usize],
                SBOX[temp[3] as usize],
                SBOX[temp[0] as usize],
            ];
        } else if nk > 6 && i % nk == 4 {
            temp = [
                SBOX[temp[0] as usize],
                SBOX[temp[1] as usize],
                SBOX[temp[2] as usize],
                SBOX[temp[3] as usize],
            ];
        }
        for j in 0..4 {
            w[i][j] = w[i - nk][j] ^ temp[j];
        }
    }
    let mut rks = Vec::with_capacity(nr + 1);
    for r in 0..=nr {
        let mut rk = [0u8; 16];
        for c in 0..4 {
            rk[c * 4..c * 4 + 4].copy_from_slice(&w[r * 4 + c]);
        }
        rks.push(rk);
    }
    Ok(rks)
}

fn aes_encrypt_block(blk: &mut [u8; 16], rks: &[[u8; 16]]) {
    let nr = rks.len() - 1;
    for i in 0..16 {
        blk[i] ^= rks[0][i];
    }
    for r in 1..=nr {
        for b in blk.iter_mut() {
            *b = SBOX[*b as usize];
        }
        let t1 = blk[1];
        blk[1] = blk[5];
        blk[5] = blk[9];
        blk[9] = blk[13];
        blk[13] = t1;
        blk.swap(2, 10);
        blk.swap(6, 14);
        let t3 = blk[15];
        blk[15] = blk[11];
        blk[11] = blk[7];
        blk[7] = blk[3];
        blk[3] = t3;
        if r < nr {
            for c in 0..4 {
                let i = c * 4;
                let (a0, a1, a2, a3) = (blk[i], blk[i + 1], blk[i + 2], blk[i + 3]);
                let t = a0 ^ a1 ^ a2 ^ a3;
                blk[i] ^= t ^ xtime(a0 ^ a1);
                blk[i + 1] ^= t ^ xtime(a1 ^ a2);
                blk[i + 2] ^= t ^ xtime(a2 ^ a3);
                blk[i + 3] ^= t ^ xtime(a3 ^ a0);
            }
        }
        for i in 0..16 {
            blk[i] ^= rks[r][i];
        }
    }
}

fn aes_decrypt_block(blk: &mut [u8; 16], rks: &[[u8; 16]]) {
    let nr = rks.len() - 1;
    for i in 0..16 {
        blk[i] ^= rks[nr][i];
    }
    for r in (0..nr).rev() {
        let t1 = blk[13];
        blk[13] = blk[9];
        blk[9] = blk[5];
        blk[5] = blk[1];
        blk[1] = t1;
        blk.swap(2, 10);
        blk.swap(6, 14);
        let t3 = blk[3];
        blk[3] = blk[7];
        blk[7] = blk[11];
        blk[11] = blk[15];
        blk[15] = t3;
        for b in blk.iter_mut() {
            *b = INV_SBOX[*b as usize];
        }
        for i in 0..16 {
            blk[i] ^= rks[r][i];
        }
        if r > 0 {
            for c in 0..4 {
                let i = c * 4;
                let (a0, a1, a2, a3) = (blk[i], blk[i + 1], blk[i + 2], blk[i + 3]);
                blk[i] = gmul(a0, 14) ^ gmul(a1, 11) ^ gmul(a2, 13) ^ gmul(a3, 9);
                blk[i + 1] = gmul(a0, 9) ^ gmul(a1, 14) ^ gmul(a2, 11) ^ gmul(a3, 13);
                blk[i + 2] = gmul(a0, 13) ^ gmul(a1, 9) ^ gmul(a2, 14) ^ gmul(a3, 11);
                blk[i + 3] = gmul(a0, 11) ^ gmul(a1, 13) ^ gmul(a2, 9) ^ gmul(a3, 14);
            }
        }
    }
}

pub fn aes_cbc_encrypt(plain: &[u8], key: &[u8], iv: &[u8; 16]) -> Result<Vec<u8>, String> {
    let rks = expand_aes_key(key)?;
    let pad = 16 - (plain.len() % 16);
    let mut data = Vec::with_capacity(plain.len() + pad);
    data.extend_from_slice(plain);
    data.resize(plain.len() + pad, pad as u8);

    let mut out = Vec::with_capacity(data.len());
    let mut prev = *iv;
    for chunk in data.chunks_exact(16) {
        let mut blk = [0u8; 16];
        for i in 0..16 {
            blk[i] = chunk[i] ^ prev[i];
        }
        aes_encrypt_block(&mut blk, &rks);
        out.extend_from_slice(&blk);
        prev = blk;
    }
    Ok(out)
}

pub fn aes_cbc_decrypt(ct: &[u8], key: &[u8], iv: &[u8; 16]) -> Result<Vec<u8>, String> {
    if ct.is_empty() || ct.len() % 16 != 0 {
        return Err("AES-CBC 密文长度必须是 16 的倍数".to_string());
    }
    let rks = expand_aes_key(key)?;
    let mut out = Vec::with_capacity(ct.len());
    let mut prev = *iv;
    for chunk in ct.chunks_exact(16) {
        let mut blk = [0u8; 16];
        blk.copy_from_slice(chunk);
        let next_prev = blk;
        aes_decrypt_block(&mut blk, &rks);
        for i in 0..16 {
            blk[i] ^= prev[i];
        }
        out.extend_from_slice(&blk);
        prev = next_prev;
    }
    if let Some(&pad) = out.last() {
        let p = pad as usize;
        if p >= 1 && p <= 16 && out.len() >= p && out[out.len() - p..].iter().all(|&b| b == pad) {
            out.truncate(out.len() - p);
        }
    }
    Ok(out)
}

// ===== KRC Verbatim Lyric Decryption & Enhanced-LRC Conversion =====

fn format_lrc_ts(ms: u64) -> String {
    let min = ms / 60_000;
    let sec = (ms % 60_000) / 1000;
    let rem_ms = ms % 1000;
    format!("{min:02}:{sec:02}.{rem_ms:03}")
}

/// Decodes a Base64-encoded encrypted `.krc` payload (4-byte `krc1` header + XOR + zlib).
pub fn decode_krc_base64(content_b64: &str) -> Result<String, String> {
    let raw = BASE64
        .decode(content_b64.trim())
        .map_err(|e| format!("KRC Base64 解码失败: {e}"))?;
    if raw.len() <= 4 {
        return Err("KRC 歌词数据为空".to_string());
    }
    let mut xored = raw[4..].to_vec();
    for (i, b) in xored.iter_mut().enumerate() {
        *b ^= KRC_XOR_KEY[i % KRC_XOR_KEY.len()];
    }
    let mut decoder = ZlibDecoder::new(&xored[..]);
    let mut out = Vec::new();
    decoder
        .read_to_end(&mut out)
        .map_err(|e| format!("KRC Zlib 解压失败: {e}"))?;
    let text = String::from_utf8_lossy(&out).into_owned();
    Ok(text.trim_start_matches('\u{feff}').to_string())
}

/// Converts raw decoded KRC text into Lume's enhanced LRC format (`[mm:ss.xxx]<mm:ss.xxx>word<mm:ss.xxx>`)
/// and extracts optional Chinese translation lines from KRC `[language:...]` metadata.
pub fn convert_krc_to_enhanced_lrc(krc: &str) -> (String, Option<String>, bool) {
    let mut lrc_lines: Vec<String> = Vec::new();
    let mut line_starts_ms: Vec<u64> = Vec::new();
    let mut has_verbatim = false;
    let mut translated_matrix: Option<Vec<Vec<String>>> = None;

    for raw_line in krc.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        // Extract [language:BASE64] translation table if present
        if let Some(rest) = line.strip_prefix("[language:") {
            if let Some(b64) = rest.strip_suffix(']') {
                if let Ok(bytes) = BASE64.decode(b64.trim()) {
                    if let Ok(v) = serde_json::from_slice::<Value>(&bytes) {
                        if let Some(contents) = v.get("content").and_then(|c| c.as_array()) {
                            // type == 1 is line-by-line translation (type == 0 is romanization)
                            if let Some(trans) = contents
                                .iter()
                                .find(|c| c.get("type").and_then(|t| t.as_i64()) == Some(1))
                            {
                                if let Some(arr) =
                                    trans.get("lyricContent").and_then(|x| x.as_array())
                                {
                                    let rows = arr
                                        .iter()
                                        .map(|row| {
                                            row.as_array()
                                                .map(|items| {
                                                    items
                                                        .iter()
                                                        .filter_map(|s| s.as_str().map(|x| x.to_string()))
                                                        .collect::<Vec<_>>()
                                                })
                                                .unwrap_or_default()
                                        })
                                        .collect::<Vec<_>>();
                                    translated_matrix = Some(rows);
                                }
                            }
                        }
                    }
                }
            }
            continue;
        }

        // Preserve [offset:...] tag
        if line.starts_with("[offset:") {
            lrc_lines.push(line.to_string());
            continue;
        }

        // Timed KRC line: [lineStart,lineDur]<wOff,wDur,0>word...
        if !line.starts_with('[') {
            continue;
        }
        let Some(close_bracket) = line.find(']') else {
            continue;
        };
        let header = &line[1..close_bracket];
        let Some((s_str, _d_str)) = header.split_once(',') else {
            continue;
        };
        let Ok(line_start_ms) = s_str.trim().parse::<u64>() else {
            continue;
        };
        let body = &line[close_bracket + 1..];
        let mut cursor = body;
        let mut enhanced = format!("[{}]", format_lrc_ts(line_start_ms));
        let mut word_count = 0usize;
        let mut last_end_ms = line_start_ms;

        while let Some(open_lt) = cursor.find('<') {
            let after_lt = &cursor[open_lt + 1..];
            let Some(close_gt) = after_lt.find('>') else {
                break;
            };
            let tag = &after_lt[..close_gt];
            let rest = &after_lt[close_gt + 1..];
            let next_lt = rest.find('<').unwrap_or(rest.len());
            let word_text = &rest[..next_lt];
            cursor = &rest[next_lt..];

            let mut parts = tag.split(',');
            let w_off = parts.next().and_then(|x| x.trim().parse::<u64>().ok());
            let w_dur = parts.next().and_then(|x| x.trim().parse::<u64>().ok());
            if let (Some(off), Some(dur)) = (w_off, w_dur) {
                if !word_text.is_empty() {
                    let abs_start = line_start_ms.saturating_add(off);
                    let abs_end = abs_start.saturating_add(dur.max(40));
                    enhanced.push('<');
                    enhanced.push_str(&format_lrc_ts(abs_start));
                    enhanced.push('>');
                    enhanced.push_str(word_text);
                    last_end_ms = abs_end;
                    word_count += 1;
                }
            }
        }

        if word_count > 0 {
            has_verbatim = true;
            enhanced.push('<');
            enhanced.push_str(&format_lrc_ts(last_end_ms));
            enhanced.push('>');
            lrc_lines.push(enhanced);
            line_starts_ms.push(line_start_ms);
        } else {
            let plain = body.trim();
            if !plain.is_empty() {
                lrc_lines.push(format!("[{}]{plain}", format_lrc_ts(line_start_ms)));
                line_starts_ms.push(line_start_ms);
            }
        }
    }

    let translated_lrc = translated_matrix.and_then(|rows| {
        let mut out = Vec::new();
        for (idx, start_ms) in line_starts_ms.iter().enumerate() {
            if let Some(row) = rows.get(idx) {
                let text = row.join("").trim().to_string();
                if !text.is_empty() {
                    out.push(format!("[{}]{text}", format_lrc_ts(*start_ms)));
                }
            }
        }
        if out.is_empty() {
            None
        } else {
            Some(out.join("\n"))
        }
    });

    (lrc_lines.join("\n"), translated_lrc, has_verbatim)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::ZlibEncoder, Compression};
    use std::io::Write;

    #[test]
    fn test_calculate_mid() {
        assert_eq!(
            calculate_mid("7b83c924-4a51-4e6a-9c2d-81f3b4a092e1"),
            "284655592300528318576069449632142734492"
        );
    }

    #[test]
    fn test_rsa1024_golden_vector() {
        let hex = rsa_encrypt_raw_zero_pad(b"hello-kugou-rsa").unwrap();
        assert_eq!(
            hex,
            "3fc322e8631d9be9f191e802ae80cadde692074096d8d12cc819ea7b22ea96a8\
             01572e4d170fc397f986f5f265b00a79f225d9652a444f634b77107367f42b60\
             52ee629c9737452ba4550892906ebc40f69e6e9d35ad2085621e50a1873471be\
             f5878de7a8fa7b10498c9350e84985f43de8c262209aa5ed89c2441b38cab312"
        );
    }

    #[test]
    fn test_aes_cbc_roundtrips() {
        let key128 = b"0123456789abcdef";
        let iv = *b"fedcba9876543210";
        let msg = b"{\"dfid\":\"test-device-fingerprint\",\"ok\":true}";
        let ct = aes_cbc_encrypt(msg, key128, &iv).unwrap();
        let pt = aes_cbc_decrypt(&ct, key128, &iv).unwrap();
        assert_eq!(pt, msg);

        let key256 = b"90b8382a1bb4ccdcf063102053fd75b8";
        let ct2 = aes_cbc_encrypt(msg, key256, &iv).unwrap();
        let pt2 = aes_cbc_decrypt(&ct2, key256, &iv).unwrap();
        assert_eq!(pt2, msg);
    }

    #[test]
    fn test_krc_decode_and_enhanced_lrc() {
        let sample_krc = "[ti:晴天]\n[0,2250]<0,160,0>晴<160,160,0>天\n[10500,3200]<0,400,0>故<400,800,0>事";
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(sample_krc.as_bytes()).unwrap();
        let mut payload = enc.finish().unwrap();
        for (i, b) in payload.iter_mut().enumerate() {
            *b ^= KRC_XOR_KEY[i % KRC_XOR_KEY.len()];
        }
        let mut full = b"krc1".to_vec();
        full.extend_from_slice(&payload);
        let b64 = BASE64.encode(&full);

        let decoded = decode_krc_base64(&b64).unwrap();
        assert!(decoded.contains("<0,160,0>晴"));

        let (lrc, _trans, has_v) = convert_krc_to_enhanced_lrc(&decoded);
        assert!(has_v);
        assert!(lrc.contains("[00:00.000]<00:00.000>晴<00:00.160>天<00:00.320>"));
        assert!(lrc.contains("[00:10.500]<00:10.500>故<00:10.900>事<00:11.700>"));
    }
}
