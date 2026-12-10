use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use flate2::read::ZlibDecoder;
use std::io::Read;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

const QRC_3DES_KEY: &[u8; 24] = b"!@#)(*$%123ZXC!@!@#)(NHL";

const PART_1_INDEXES: [usize; 7] = [23, 14, 6, 36, 16, 7, 19];
const PART_2_INDEXES: [usize; 8] = [16, 1, 32, 12, 19, 27, 8, 5];
const SCRAMBLE_VALUES: [u8; 20] = [
    89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179,
];

static RNG_STATE: AtomicU64 = AtomicU64::new(0x9e37_79b9_7f4a_7c15);

fn next_rand_u64() -> u64 {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(1);
    let mut x = RNG_STATE.fetch_add(0x9e37_79b9_7f4a_7c15, Ordering::Relaxed) ^ now;
    x ^= x >> 12;
    x ^= x << 25;
    x ^= x >> 27;
    x.wrapping_mul(0x2545_f491_4f6c_dd1d)
}

/// Pure-Rust SHA-1 (RFC 3174) for QQ Music `zzc_sign`.
pub fn sha1_bytes(input: &[u8]) -> [u8; 20] {
    let mut h0: u32 = 0x6745_2301;
    let mut h1: u32 = 0xEFCD_AB89;
    let mut h2: u32 = 0x98BA_DCFE;
    let mut h3: u32 = 0x1032_5476;
    let mut h4: u32 = 0xC3D2_E1F0;

    let bit_len = (input.len() as u64).wrapping_mul(8);
    let mut msg = Vec::with_capacity(((input.len() + 9 + 63) / 64) * 64);
    msg.extend_from_slice(input);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }

        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A82_7999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDC_u32),
                _ => (b ^ c ^ d, 0xCA62_C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    let mut out = [0u8; 20];
    out[0..4].copy_from_slice(&h0.to_be_bytes());
    out[4..8].copy_from_slice(&h1.to_be_bytes());
    out[8..12].copy_from_slice(&h2.to_be_bytes());
    out[12..16].copy_from_slice(&h3.to_be_bytes());
    out[16..20].copy_from_slice(&h4.to_be_bytes());
    out
}

/// QQ Music `musics.fcg` request signature (`zzc_sign`).
pub fn zzc_sign(payload: &str) -> String {
    let digest = sha1_bytes(payload.as_bytes());
    let mut hex_upper = String::with_capacity(40);
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    for &b in &digest {
        hex_upper.push(HEX[(b >> 4) as usize] as char);
        hex_upper.push(HEX[(b & 0x0f) as usize] as char);
    }
    let hex_bytes = hex_upper.as_bytes();

    let mut part1 = String::with_capacity(PART_1_INDEXES.len());
    for &idx in &PART_1_INDEXES {
        if idx < hex_bytes.len() {
            part1.push(hex_bytes[idx] as char);
        }
    }
    let mut part2 = String::with_capacity(PART_2_INDEXES.len());
    for &idx in &PART_2_INDEXES {
        if idx < hex_bytes.len() {
            part2.push(hex_bytes[idx] as char);
        }
    }
    let mut part3 = [0u8; 20];
    for i in 0..20 {
        part3[i] = SCRAMBLE_VALUES[i] ^ digest[i];
    }
    let b64_clean: String = BASE64
        .encode(part3)
        .chars()
        .filter(|&c| !matches!(c, '\\' | '/' | '+' | '='))
        .collect();

    format!("zzc{part1}{b64_clean}{part2}").to_ascii_lowercase()
}

/// QQ / Tencent hash33 used for `ptqrtoken` (init=0) and `g_tk` (init=5381).
pub fn hash33(s: &str, mut h: i64) -> i64 {
    for ch in s.chars() {
        h = (h.wrapping_shl(5))
            .wrapping_add(h)
            .wrapping_add(ch as i64);
    }
    h & 2_147_483_647
}

/// Generates a valid QQ Music `searchid` matching mobile client bit layout.
pub fn generate_search_id() -> String {
    let e = (next_rand_u64() % 20) + 1;
    let t = e.wrapping_mul(18_014_398_509_481_984u64);
    let n = (next_rand_u64() % 4_194_305).wrapping_mul(4_294_967_296u64);
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let r = now_ms % 86_400_000u64;
    (t.wrapping_add(n).wrapping_add(r)).to_string()
}

pub fn generate_hex_guid() -> String {
    let a = next_rand_u64();
    let b = next_rand_u64();
    format!("{a:016x}{b:016x}")
}

pub fn generate_uuid_v4() -> String {
    let a = next_rand_u64();
    let b = next_rand_u64();
    format!(
        "{:08x}-{:04x}-4{:03x}-{:04x}-{:012x}",
        (a >> 32) as u32,
        ((a >> 16) & 0xffff) as u16,
        (a & 0x0fff) as u16,
        (((b >> 48) as u16) & 0x3fff) | 0x8000,
        b & 0xffff_ffff_ffff
    )
}

// ===== QQ Music Custom Triple-DES for QRC Verbatim Lyrics =====
// Matches QQ Music's exact S-box entries (sbox2[23]=15, sbox4[53]=10) and PC-2 (-27) variant.

const DES_SBOX: [[u8; 64]; 8] = [
    [
        14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12,
        11, 9, 5, 3, 8, 4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9,
        1, 7, 5, 11, 3, 14, 10, 0, 6, 13,
    ],
    [
        15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 15, 12, 0, 1,
        10, 6, 9, 11, 5, 0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15,
        4, 2, 11, 6, 7, 12, 0, 5, 14, 9,
    ],
    [
        10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5,
        14, 12, 11, 15, 1, 13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6,
        9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12,
    ],
    [
        7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2,
        12, 1, 10, 14, 9, 10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10,
        10, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14,
    ],
    [
        2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15,
        10, 3, 9, 8, 6, 4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14,
        2, 13, 6, 15, 0, 9, 10, 4, 5, 3,
    ],
    [
        12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13,
        14, 0, 11, 3, 8, 9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5,
        15, 10, 11, 14, 1, 7, 6, 0, 8, 13,
    ],
    [
        4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5,
        12, 2, 15, 8, 6, 1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4,
        10, 7, 9, 5, 0, 15, 14, 2, 3, 12,
    ],
    [
        13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6,
        11, 0, 14, 9, 2, 7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10,
        8, 13, 15, 12, 9, 0, 3, 5, 6, 11,
    ],
];

const KEY_RND_SHIFT: [u32; 16] = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
const KEY_PERM_C: [u32; 28] = [
    56, 48, 40, 32, 24, 16, 8, 0, 57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59,
    51, 43, 35,
];
const KEY_PERM_D: [u32; 28] = [
    62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 60, 52, 44, 36, 28, 20, 12, 4,
    27, 19, 11, 3,
];
const KEY_COMPRESSION: [u32; 48] = [
    13, 16, 10, 23, 0, 4, 2, 27, 14, 5, 20, 9, 22, 18, 11, 3, 25, 7, 15, 6, 26, 19, 12, 1, 40, 51,
    30, 36, 46, 54, 29, 39, 50, 44, 32, 47, 43, 48, 38, 55, 33, 52, 45, 41, 49, 35, 28, 31,
];

#[inline]
fn sbox_bit(a: u8) -> usize {
    ((a & 32) | ((a & 31) >> 1) | ((a & 1) << 4)) as usize
}

fn initial_permutation(input: &[u8; 8]) -> (u32, u32) {
    let v0 = u32::from_le_bytes([input[0], input[1], input[2], input[3]]);
    let v1 = u32::from_le_bytes([input[4], input[5], input[6], input[7]]);

    let s0 = ((v1 >> 6) & 1) << 31
        | ((v1 >> 14) & 1) << 30
        | ((v1 >> 22) & 1) << 29
        | ((v1 >> 30) & 1) << 28
        | ((v0 >> 6) & 1) << 27
        | ((v0 >> 14) & 1) << 26
        | ((v0 >> 22) & 1) << 25
        | ((v0 >> 30) & 1) << 24
        | ((v1 >> 4) & 1) << 23
        | ((v1 >> 12) & 1) << 22
        | ((v1 >> 20) & 1) << 21
        | ((v1 >> 28) & 1) << 20
        | ((v0 >> 4) & 1) << 19
        | ((v0 >> 12) & 1) << 18
        | ((v0 >> 20) & 1) << 17
        | ((v0 >> 28) & 1) << 16
        | ((v1 >> 2) & 1) << 15
        | ((v1 >> 10) & 1) << 14
        | ((v1 >> 18) & 1) << 13
        | ((v1 >> 26) & 1) << 12
        | ((v0 >> 2) & 1) << 11
        | ((v0 >> 10) & 1) << 10
        | ((v0 >> 18) & 1) << 9
        | ((v0 >> 26) & 1) << 8
        | (v1 & 1) << 7
        | ((v1 >> 8) & 1) << 6
        | ((v1 >> 16) & 1) << 5
        | ((v1 >> 24) & 1) << 4
        | (v0 & 1) << 3
        | ((v0 >> 8) & 1) << 2
        | ((v0 >> 16) & 1) << 1
        | ((v0 >> 24) & 1);

    let s1 = ((v1 >> 7) & 1) << 31
        | ((v1 >> 15) & 1) << 30
        | ((v1 >> 23) & 1) << 29
        | ((v1 >> 31) & 1) << 28
        | ((v0 >> 7) & 1) << 27
        | ((v0 >> 15) & 1) << 26
        | ((v0 >> 23) & 1) << 25
        | ((v0 >> 31) & 1) << 24
        | ((v1 >> 5) & 1) << 23
        | ((v1 >> 13) & 1) << 22
        | ((v1 >> 21) & 1) << 21
        | ((v1 >> 29) & 1) << 20
        | ((v0 >> 5) & 1) << 19
        | ((v0 >> 13) & 1) << 18
        | ((v0 >> 21) & 1) << 17
        | ((v0 >> 29) & 1) << 16
        | ((v1 >> 3) & 1) << 15
        | ((v1 >> 11) & 1) << 14
        | ((v1 >> 19) & 1) << 13
        | ((v1 >> 27) & 1) << 12
        | ((v0 >> 3) & 1) << 11
        | ((v0 >> 11) & 1) << 10
        | ((v0 >> 19) & 1) << 9
        | ((v0 >> 27) & 1) << 8
        | ((v1 >> 1) & 1) << 7
        | ((v1 >> 9) & 1) << 6
        | ((v1 >> 17) & 1) << 5
        | ((v1 >> 25) & 1) << 4
        | ((v0 >> 1) & 1) << 3
        | ((v0 >> 9) & 1) << 2
        | ((v0 >> 17) & 1) << 1
        | ((v0 >> 25) & 1);

    (s0, s1)
}

fn inverse_permutation(s0: u32, s1: u32) -> [u8; 8] {
    let mut data = [0u8; 8];
    data[3] = ((((s1 >> 24) & 1) << 7)
        | (((s0 >> 24) & 1) << 6)
        | (((s1 >> 16) & 1) << 5)
        | (((s0 >> 16) & 1) << 4)
        | (((s1 >> 8) & 1) << 3)
        | (((s0 >> 8) & 1) << 2)
        | ((s1 & 1) << 1)
        | (s0 & 1)) as u8;
    data[2] = ((((s1 >> 25) & 1) << 7)
        | (((s0 >> 25) & 1) << 6)
        | (((s1 >> 17) & 1) << 5)
        | (((s0 >> 17) & 1) << 4)
        | (((s1 >> 9) & 1) << 3)
        | (((s0 >> 9) & 1) << 2)
        | (((s1 >> 1) & 1) << 1)
        | ((s0 >> 1) & 1)) as u8;
    data[1] = ((((s1 >> 26) & 1) << 7)
        | (((s0 >> 26) & 1) << 6)
        | (((s1 >> 18) & 1) << 5)
        | (((s0 >> 18) & 1) << 4)
        | (((s1 >> 10) & 1) << 3)
        | (((s0 >> 10) & 1) << 2)
        | (((s1 >> 2) & 1) << 1)
        | ((s0 >> 2) & 1)) as u8;
    data[0] = ((((s1 >> 27) & 1) << 7)
        | (((s0 >> 27) & 1) << 6)
        | (((s1 >> 19) & 1) << 5)
        | (((s0 >> 19) & 1) << 4)
        | (((s1 >> 11) & 1) << 3)
        | (((s0 >> 11) & 1) << 2)
        | (((s1 >> 3) & 1) << 1)
        | ((s0 >> 3) & 1)) as u8;
    data[7] = ((((s1 >> 28) & 1) << 7)
        | (((s0 >> 28) & 1) << 6)
        | (((s1 >> 20) & 1) << 5)
        | (((s0 >> 20) & 1) << 4)
        | (((s1 >> 12) & 1) << 3)
        | (((s0 >> 12) & 1) << 2)
        | (((s1 >> 4) & 1) << 1)
        | ((s0 >> 4) & 1)) as u8;
    data[6] = ((((s1 >> 29) & 1) << 7)
        | (((s0 >> 29) & 1) << 6)
        | (((s1 >> 21) & 1) << 5)
        | (((s0 >> 21) & 1) << 4)
        | (((s1 >> 13) & 1) << 3)
        | (((s0 >> 13) & 1) << 2)
        | (((s1 >> 5) & 1) << 1)
        | ((s0 >> 5) & 1)) as u8;
    data[5] = ((((s1 >> 30) & 1) << 7)
        | (((s0 >> 30) & 1) << 6)
        | (((s1 >> 22) & 1) << 5)
        | (((s0 >> 22) & 1) << 4)
        | (((s1 >> 14) & 1) << 3)
        | (((s0 >> 14) & 1) << 2)
        | (((s1 >> 6) & 1) << 1)
        | ((s0 >> 6) & 1)) as u8;
    data[4] = ((((s1 >> 31) & 1) << 7)
        | (((s0 >> 31) & 1) << 6)
        | (((s1 >> 23) & 1) << 5)
        | (((s0 >> 23) & 1) << 4)
        | (((s1 >> 15) & 1) << 3)
        | (((s0 >> 15) & 1) << 2)
        | (((s1 >> 7) & 1) << 1)
        | ((s0 >> 7) & 1)) as u8;
    data
}

fn des_f(state: u32, key: &[u8; 6]) -> u32 {
    let t1 = ((state & 1) << 31)
        | ((state & 0xF800_0000) >> 1)
        | ((state & 0x1F80_0000) >> 3)
        | ((state & 0x01F8_0000) >> 5)
        | ((state & 0x001F_8000) >> 7);
    let t2 = ((state & 0x0001_F800) << 15)
        | ((state & 0x0000_1F80) << 13)
        | ((state & 0x0000_01F8) << 11)
        | ((state & 0x0000_001F) << 9)
        | ((state & 0x8000_0000) >> 23);

    let k0 = ((t1 >> 24) & 0xFF) as u8 ^ key[0];
    let k1 = ((t1 >> 16) & 0xFF) as u8 ^ key[1];
    let k2 = ((t1 >> 8) & 0xFF) as u8 ^ key[2];
    let k3 = ((t2 >> 24) & 0xFF) as u8 ^ key[3];
    let k4 = ((t2 >> 16) & 0xFF) as u8 ^ key[4];
    let k5 = ((t2 >> 8) & 0xFF) as u8 ^ key[5];

    let s = ((DES_SBOX[0][sbox_bit(k0 >> 2)] as u32) << 28)
        | ((DES_SBOX[1][sbox_bit(((k0 & 0x03) << 4) | (k1 >> 4))] as u32) << 24)
        | ((DES_SBOX[2][sbox_bit(((k1 & 0x0F) << 2) | (k2 >> 6))] as u32) << 20)
        | ((DES_SBOX[3][sbox_bit(k2 & 0x3F)] as u32) << 16)
        | ((DES_SBOX[4][sbox_bit(k3 >> 2)] as u32) << 12)
        | ((DES_SBOX[5][sbox_bit(((k3 & 0x03) << 4) | (k4 >> 4))] as u32) << 8)
        | ((DES_SBOX[6][sbox_bit(((k4 & 0x0F) << 2) | (k5 >> 6))] as u32) << 4)
        | (DES_SBOX[7][sbox_bit(k5 & 0x3F)] as u32);

    ((s >> 16) & 1) << 31
        | ((s >> 25) & 1) << 30
        | ((s >> 12) & 1) << 29
        | ((s >> 11) & 1) << 28
        | ((s >> 3) & 1) << 27
        | ((s >> 20) & 1) << 26
        | ((s >> 4) & 1) << 25
        | ((s >> 15) & 1) << 24
        | ((s >> 31) & 1) << 23
        | ((s >> 17) & 1) << 22
        | ((s >> 9) & 1) << 21
        | ((s >> 6) & 1) << 20
        | ((s >> 27) & 1) << 19
        | ((s >> 14) & 1) << 18
        | ((s >> 1) & 1) << 17
        | ((s >> 22) & 1) << 16
        | ((s >> 30) & 1) << 15
        | ((s >> 24) & 1) << 14
        | ((s >> 8) & 1) << 13
        | ((s >> 18) & 1) << 12
        | (s & 1) << 11
        | ((s >> 5) & 1) << 10
        | ((s >> 29) & 1) << 9
        | ((s >> 23) & 1) << 8
        | ((s >> 13) & 1) << 7
        | ((s >> 19) & 1) << 6
        | ((s >> 2) & 1) << 5
        | ((s >> 26) & 1) << 4
        | ((s >> 10) & 1) << 3
        | ((s >> 21) & 1) << 2
        | ((s >> 28) & 1) << 1
        | ((s >> 7) & 1)
}

fn des_key_schedule(key: &[u8], decrypt: bool) -> [[u8; 6]; 16] {
    let mut schedule = [[0u8; 6]; 16];
    let v0 = u32::from_le_bytes([key[0], key[1], key[2], key[3]]);
    let v1 = u32::from_le_bytes([key[4], key[5], key[6], key[7]]);

    let mut c: u32 = 0;
    for (i, &b) in KEY_PERM_C.iter().enumerate() {
        let bit = if b < 32 {
            (v0 >> (31 - b)) & 1
        } else {
            (v1 >> (63 - b)) & 1
        };
        c |= bit << (31 - i);
    }

    let mut d: u32 = 0;
    for (i, &b) in KEY_PERM_D.iter().enumerate() {
        let bit = if b < 32 {
            (v0 >> (31 - b)) & 1
        } else {
            (v1 >> (63 - b)) & 1
        };
        d |= bit << (31 - i);
    }

    for i in 0..16 {
        let shift = KEY_RND_SHIFT[i];
        c = ((c << shift) | (c >> (28 - shift))) & 0xFFFF_FFF0;
        d = ((d << shift) | (d >> (28 - shift))) & 0xFFFF_FFF0;
        let togen = if decrypt { 15 - i } else { i };
        schedule[togen] = [0u8; 6];
        for j in 0..24 {
            let bit = ((c >> (31 - KEY_COMPRESSION[j])) & 1) as u8;
            schedule[togen][j / 8] |= bit << (7 - (j % 8));
        }
        for j in 24..48 {
            // QQ Music custom PC-2 quirk: `- 27` instead of `- 28`.
            let bit = ((d >> (31 - (KEY_COMPRESSION[j] - 27))) & 1) as u8;
            schedule[togen][j / 8] |= bit << (7 - (j % 8));
        }
    }
    schedule
}

fn des_crypt_block(input: &[u8; 8], schedule: &[[u8; 6]; 16]) -> [u8; 8] {
    let (mut s0, mut s1) = initial_permutation(input);
    for round in schedule.iter().take(15) {
        let prev_s1 = s1;
        s1 = des_f(s1, round) ^ s0;
        s0 = prev_s1;
    }
    s0 ^= des_f(s1, &schedule[15]);
    inverse_permutation(s0, s1)
}

fn tripledes_setup(key: &[u8; 24], decrypt: bool) -> [[[u8; 6]; 16]; 3] {
    if decrypt {
        [
            des_key_schedule(&key[16..24], true),
            des_key_schedule(&key[8..16], false),
            des_key_schedule(&key[0..8], true),
        ]
    } else {
        [
            des_key_schedule(&key[0..8], false),
            des_key_schedule(&key[8..16], true),
            des_key_schedule(&key[16..24], false),
        ]
    }
}

fn tripledes_crypt_block(block: &[u8; 8], keys: &[[[u8; 6]; 16]; 3]) -> [u8; 8] {
    let b1 = des_crypt_block(block, &keys[0]);
    let b2 = des_crypt_block(&b1, &keys[1]);
    des_crypt_block(&b2, &keys[2])
}

fn decode_hex_str(hex_str: &str) -> Result<Vec<u8>, String> {
    let cleaned: Vec<u8> = hex_str
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if cleaned.len() % 2 != 0 {
        return Err("QRC 密文十六进制长度无效".to_string());
    }
    let mut out = Vec::with_capacity(cleaned.len() / 2);
    for pair in cleaned.chunks_exact(2) {
        let hi = hex_nibble(pair[0]).ok_or_else(|| "无效十六进制字符".to_string())?;
        let lo = hex_nibble(pair[1]).ok_or_else(|| "无效十六进制字符".to_string())?;
        out.push((hi << 4) | lo);
    }
    Ok(out)
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Decrypts QQ Music hex-encoded QRC (or encrypted trans) payload to UTF-8 text.
pub fn qrc_decrypt_hex(hex_str: &str) -> Result<String, String> {
    let trimmed = hex_str.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let raw = decode_hex_str(trimmed)?;
    let usable_len = raw.len() - (raw.len() % 8);
    if usable_len == 0 {
        return Ok(String::new());
    }
    let keys = tripledes_setup(QRC_3DES_KEY, true);
    let mut plain = Vec::with_capacity(usable_len);
    for chunk in raw[..usable_len].chunks_exact(8) {
        let mut blk = [0u8; 8];
        blk.copy_from_slice(chunk);
        plain.extend_from_slice(&tripledes_crypt_block(&blk, &keys));
    }

    let mut decoder = ZlibDecoder::new(plain.as_slice());
    let mut inflated = Vec::new();
    decoder
        .read_to_end(&mut inflated)
        .map_err(|e| format!("QRC zlib 解压失败: {e}"))?;
    let s = String::from_utf8_lossy(&inflated);
    Ok(s.trim_start_matches('\u{feff}').to_string())
}

// ===== QRC XML -> Lume Enhanced LRC Converter =====

fn format_lrc_ts(ms: u64) -> String {
    let mins = ms / 60_000;
    let secs = (ms % 60_000) / 1000;
    let millis = ms % 1000;
    format!("{mins:02}:{secs:02}.{millis:03}")
}

fn unescape_xml_entities(input: &str) -> String {
    input
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&#10;", "\n")
        .replace("&#13;", "\r")
        .replace("&amp;", "&")
}

fn extract_lyric_content_from_xml(raw: &str) -> String {
    let marker = "LyricContent=\"";
    if let Some(start_idx) = raw.find(marker) {
        let after = &raw[start_idx + marker.len()..];
        if let Some(end_idx) = after.rfind("\"/>") {
            return unescape_xml_entities(&after[..end_idx]);
        }
        if let Some(end_idx) = after.find("\"/>") {
            return unescape_xml_entities(&after[..end_idx]);
        }
        if let Some(end_idx) = after.rfind('"') {
            return unescape_xml_entities(&after[..end_idx]);
        }
    }
    raw.to_string()
}

/// Scans QRC line body for `text(absStartMs,durMs)` tokens without breaking on literal parentheses.
fn parse_qrc_line_words(body: &str) -> Vec<(String, u64, u64)> {
    let mut out = Vec::new();
    let bytes = body.as_bytes();
    let len = bytes.len();
    let mut text_start = 0usize;
    let mut i = 0usize;

    while i < len {
        if bytes[i] == b'(' {
            let mut j = i + 1;
            let num1_start = j;
            while j < len && bytes[j].is_ascii_digit() {
                j += 1;
            }
            if j > num1_start && j < len && bytes[j] == b',' {
                let num1_end = j;
                j += 1;
                let num2_start = j;
                while j < len && bytes[j].is_ascii_digit() {
                    j += 1;
                }
                if j > num2_start && j < len && bytes[j] == b')' {
                    let num2_end = j;
                    if let (Ok(abs_ms), Ok(dur_ms)) = (
                        body[num1_start..num1_end].parse::<u64>(),
                        body[num2_start..num2_end].parse::<u64>(),
                    ) {
                        let word = &body[text_start..i];
                        if !word.is_empty() {
                            out.push((word.to_string(), abs_ms, dur_ms));
                        }
                        i = j + 1;
                        text_start = i;
                        continue;
                    }
                }
            }
        }
        i += 1;
    }
    out
}

/// Converts decrypted QRC XML (or plain LRC) into Lume enhanced LRC (`[mm:ss.xxx]<mm:ss.xxx>word<mm:ss.xxx>`).
/// Returns `(enhanced_lrc, has_verbatim)`.
pub fn convert_qrc_to_enhanced_lrc(raw_qrc: &str) -> (String, bool) {
    let content = extract_lyric_content_from_xml(raw_qrc);
    let mut lrc_lines: Vec<String> = Vec::new();
    let mut has_verbatim = false;

    for raw_line in content.lines() {
        let line = raw_line.trim_end_matches('\r').trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with("[offset:") {
            lrc_lines.push(line.to_string());
            continue;
        }
        if !line.starts_with('[') {
            continue;
        }
        let Some(close_idx) = line.find(']') else {
            continue;
        };
        let header = &line[1..close_idx];
        let body = &line[close_idx + 1..];

        // Case 1: QRC millisecond header `[lineStartMs,lineDurMs]`
        if let Some((s_str, _d_str)) = header.split_once(',') {
            if let Ok(line_start_ms) = s_str.trim().parse::<u64>() {
                let words = parse_qrc_line_words(body);
                if !words.is_empty() {
                    has_verbatim = true;
                    let mut enhanced = format!("[{}]", format_lrc_ts(line_start_ms));
                    let mut last_end_ms = line_start_ms;
                    for (word, abs_start, dur_ms) in words {
                        let abs_end = abs_start.saturating_add(dur_ms.max(40));
                        enhanced.push('<');
                        enhanced.push_str(&format_lrc_ts(abs_start));
                        enhanced.push('>');
                        enhanced.push_str(&word);
                        last_end_ms = abs_end;
                    }
                    enhanced.push('<');
                    enhanced.push_str(&format_lrc_ts(last_end_ms));
                    enhanced.push('>');
                    lrc_lines.push(enhanced);
                } else {
                    let plain = body.trim();
                    if !plain.is_empty() {
                        lrc_lines.push(format!("[{}]{plain}", format_lrc_ts(line_start_ms)));
                    }
                }
                continue;
            }
        }

        // Case 2: Standard LRC timed line `[mm:ss.xx]text`
        if header.contains(':') && header.as_bytes()[0].is_ascii_digit() {
            if !body.trim().is_empty() {
                lrc_lines.push(line.to_string());
            }
        }
    }

    (lrc_lines.join("\n"), has_verbatim)
}

/// Cleans QQ Music translated LRC (drops empty `//` placeholder lines).
pub fn clean_qq_translated_lrc(raw_trans: &str) -> Option<String> {
    let content = extract_lyric_content_from_xml(raw_trans);
    let mut out = Vec::new();
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if !line.starts_with('[') {
            continue;
        }
        let Some(close_idx) = line.find(']') else {
            continue;
        };
        let header = &line[1..close_idx];
        let body = line[close_idx + 1..].trim();
        if header.contains(':')
            && header.as_bytes()[0].is_ascii_digit()
            && !body.is_empty()
            && body != "//"
        {
            out.push(line.to_string());
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(out.join("\n"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::ZlibEncoder, Compression};
    use std::io::Write;

    #[test]
    fn test_sha1_rfc_vector() {
        let d = sha1_bytes(b"abc");
        let hex: String = d.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, "a9993e364706816aba3e25717850c26c9cd0d89d");
    }

    #[test]
    fn test_zzc_sign_structure() {
        let sig = zzc_sign(r#"{"comm":{"ct":"11"},"req_0":{"module":"a","method":"b","param":{}}}"#);
        assert!(sig.starts_with("zzc"));
        assert!(sig.len() >= 38);
        assert!(sig.chars().all(|c| c.is_ascii_alphanumeric()));
    }

    #[test]
    fn test_hash33() {
        assert_eq!(hash33("hello", 0), 127_086_708);
        assert_eq!(hash33("hello", 5381), 261_238_937);
        assert_eq!(hash33("", 5381), 5381);
    }

    #[test]
    fn test_qrc_3des_roundtrip_and_parse() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?><QrcInfos><LyricInfo LyricCount="1"><Lyric_1 LyricType="1" LyricContent="[ti:测试]
[4484,917]词：(4484,249)张(4733,211)子(4944,206)涵(5150,251)
[6000,1200](《云(6000,300)令》)(6300,400)"/></LyricInfo></QrcInfos>"#;

        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(xml.as_bytes()).unwrap();
        let mut compressed = enc.finish().unwrap();
        while compressed.len() % 8 != 0 {
            compressed.push(0);
        }

        let keys = tripledes_setup(QRC_3DES_KEY, false);
        let mut cipher = Vec::with_capacity(compressed.len());
        for chunk in compressed.chunks_exact(8) {
            let mut blk = [0u8; 8];
            blk.copy_from_slice(chunk);
            cipher.extend_from_slice(&tripledes_crypt_block(&blk, &keys));
        }
        let hex: String = cipher.iter().map(|b| format!("{b:02X}")).collect();

        let decrypted = qrc_decrypt_hex(&hex).unwrap();
        assert_eq!(decrypted, xml);

        let (lrc, has_verbatim) = convert_qrc_to_enhanced_lrc(&decrypted);
        assert!(has_verbatim);
        assert!(lrc.contains("[00:04.484]<00:04.484>词：<00:04.733>张<00:04.944>子<00:05.150>涵<00:05.401>"));
        assert!(lrc.contains("[00:06.000]<00:06.000>(《云<00:06.300>令》)<00:06.700>"));
    }
}
