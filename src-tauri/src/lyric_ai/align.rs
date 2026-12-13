//! Convert an original lyric line to TIFA phones. Keep display text out of the
//! model input and measure spans in UTF-16 code units for the webview.
use pinyin::ToPinyin;
use serde::Deserialize;
use std::{collections::HashMap, fs, path::Path};

#[derive(Deserialize, Debug)]
pub(super) struct Line {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

#[derive(Debug, Clone)]
pub(super) struct Unit {
    pub length: usize,
    pub phones: Vec<String>,
}

type Dictionary = HashMap<Box<str>, Box<str>>;

pub(super) struct Lexicon {
    zh: Dictionary,
    en: Dictionary,
}

const MAX_LINE_BYTES: usize = 1024;
const MAX_PHONES: usize = 256;

// Store one compact pronunciation per key. CMU lists preferred readings first.
// Only expand the phones needed by this song, not all 130k English entries.
fn parse_dictionary(raw: &str) -> Option<Dictionary> {
    let mut entries = Dictionary::with_capacity(raw.lines().count());
    for row in raw
        .trim_start_matches('\u{feff}')
        .lines()
        .filter(|r| !r.is_empty())
    {
        let (key, phones) = row.split_once('\t')?;
        let phones = phones.trim();
        if key.is_empty()
            || phones.is_empty()
            || !phones
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b' ' | b'_'))
        {
            return None;
        }
        entries.entry(key.into()).or_insert_with(|| phones.into());
    }
    (!entries.is_empty()).then_some(entries)
}

fn is_credit(text: &str) -> bool {
    let head = text
        .trim_start_matches(|c: char| !c.is_alphanumeric())
        .to_ascii_lowercase();
    [
        "词：",
        "曲：",
        "词:",
        "曲:",
        "詞：",
        "詞:",
        "作词",
        "作曲",
        "作詞",
        "编曲",
        "編曲",
        "填词",
        "填詞",
        "混音",
        "母带",
        "母帶",
        "录音",
        "錄音",
        "监制",
        "監製",
        "制作人",
        "製作人",
        "出品",
        "lyrics by",
        "composed by",
        "written by",
        "produced by",
        "music by",
        "instrumental",
        "纯音乐",
        "純音樂",
        "请欣赏",
        "請欣賞",
    ]
    .iter()
    .any(|prefix| head.starts_with(prefix))
}

fn qualified(language: &str, reading: &str) -> Vec<String> {
    reading
        .split_ascii_whitespace()
        .map(|phone| format!("{language}/{phone}"))
        .collect()
}

fn digit(c: char) -> Option<usize> {
    match c {
        '0'..='9' => Some(c as usize - '0' as usize),
        '０'..='９' => Some(c as usize - '０' as usize),
        _ => None,
    }
}

// Use a cardinal for small numbers and individual digits for e.g. 007.
fn english_number(digits: &[usize]) -> Vec<&'static str> {
    const SMALL: [&str; 20] = [
        "zero",
        "one",
        "two",
        "three",
        "four",
        "five",
        "six",
        "seven",
        "eight",
        "nine",
        "ten",
        "eleven",
        "twelve",
        "thirteen",
        "fourteen",
        "fifteen",
        "sixteen",
        "seventeen",
        "eighteen",
        "nineteen",
    ];
    const TENS: [&str; 8] = [
        "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
    ];
    if digits.len() > 4 || digits.first() == Some(&0) {
        return digits.iter().map(|&d| SMALL[d]).collect();
    }
    let mut n = digits.iter().fold(0, |n, d| n * 10 + d);
    let mut words = Vec::new();
    for (base, name) in [(1000, "thousand"), (100, "hundred")] {
        if n >= base {
            words.extend([SMALL[n / base], name]);
            n %= base;
        }
    }
    if n >= 20 {
        words.push(TENS[n / 10 - 2]);
        n %= 10;
    }
    if n != 0 {
        words.push(SMALL[n]);
    }
    words
}

impl Lexicon {
    pub(super) fn load(root: &Path) -> Result<Self, String> {
        let read = |file: &str| {
            let data = fs::read_to_string(root.join(file))
                .map_err(|_| format!("无法读取歌词发音词典 {file}"))?;
            parse_dictionary(&data).ok_or_else(|| format!("歌词发音词典格式错误 {file}"))
        };
        Ok(Self {
            zh: read("ds-zh-pinyin-lite.txt")?,
            en: read("ds_cmudict-07b.txt")?,
        })
    }

    fn mandarin(&self, syllable: &str) -> Option<&str> {
        let key = match syllable {
            "n" => "en",
            "ng" => "eng",
            "m" => "mu",
            "hm" | "hng" => "heng",
            "lue" => "lve",
            "nue" => "nve",
            "ê" => "e",
            other => other,
        };
        self.zh.get(key).map(AsRef::as_ref)
    }

    fn number(&self, digits: &[usize], chinese: bool) -> Option<Vec<String>> {
        let mut phones = Vec::new();
        if chinese {
            const ZH: [char; 10] = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
            for &d in digits {
                phones.extend(qualified("zh", self.mandarin(ZH[d].to_pinyin()?.plain())?));
            }
        } else {
            for word in english_number(digits) {
                phones.extend(qualified("en", self.en.get(word)?));
            }
        }
        Some(phones)
    }

    fn english(&self, original: &str) -> Option<Vec<String>> {
        let word = original.to_ascii_lowercase();
        if let Some(value) = self.en.get(word.as_str()) {
            return Some(qualified("en", value));
        }
        // Fall back to known readings for contractions and sung spellings.
        for (suffix, tail) in [
            ("'s", "z"),
            ("'ve", "v"),
            ("'d", "d"),
            ("'ll", "l"),
            ("'m", "m"),
            ("'re", "r"),
        ] {
            if let Some(base) = word.strip_suffix(suffix).and_then(|w| self.en.get(w)) {
                let mut phones = qualified("en", base);
                phones.push(format!("en/{tail}"));
                return Some(phones);
            }
        }
        if word.contains('\'') {
            if let Some(value) = self.en.get(word.replace('\'', "").as_str()) {
                return Some(qualified("en", value));
            }
        }
        if word.ends_with("in") {
            if let Some(value) = self.en.get(format!("{word}g").as_str()) {
                return Some(qualified("en", value));
            }
        }
        // Keep unknown initialisms as one display unit even when spelled out.
        if original.len() <= 6 && original.bytes().all(|b| b.is_ascii_uppercase()) {
            let mut phones = Vec::new();
            for pos in 0..word.len() {
                phones.extend(qualified("en", self.en.get(&word[pos..pos + 1])?));
            }
            return Some(phones);
        }
        let mut shortened = String::new();
        for c in word.chars() {
            if !shortened.ends_with(c) {
                shortened.push(c);
            }
        }
        Some(qualified("en", self.en.get(shortened.as_str())?))
    }

    /// A line is either aligned in full or left on its original timing.
    pub(super) fn encode(&self, text: &str) -> Option<Vec<Unit>> {
        if text.len() > MAX_LINE_BYTES || is_credit(text) {
            return None;
        }
        let mut units: Vec<Unit> = Vec::new();
        let mut chars = text.char_indices().peekable();
        let mut start = 0;
        let mut count = 0;
        while let Some((byte, c)) = chars.next() {
            let phones = if c.is_ascii_alphabetic() {
                let mut word = String::from(c);
                while let Some(&(pos, next)) = chars.peek() {
                    if next.is_ascii_alphabetic() {
                        word.push(next);
                    } else if matches!(next, '\'' | '’' | '‘' | 'ʼ')
                        && text
                            .as_bytes()
                            .get(pos + next.len_utf8())
                            .is_some_and(u8::is_ascii_alphabetic)
                    {
                        word.push('\'');
                    } else {
                        break;
                    }
                    chars.next();
                }
                self.english(&word)?
            } else if let Some(first) = digit(c) {
                let mut digits = vec![first];
                while let Some(next) = chars.peek().and_then(|&(_, c)| digit(c)) {
                    if digits.len() == 8 {
                        return None;
                    }
                    digits.push(next);
                    chars.next();
                }
                self.number(&digits, text.chars().any(|c| c.to_pinyin().is_some()))?
            } else if let Some(py) = c.to_pinyin() {
                qualified("zh", self.mandarin(py.plain())?)
            } else if c.is_alphanumeric() {
                // Unsupported script.
                return None;
            } else {
                continue;
            };
            // Opening punctuation belongs to the first word. All following
            // spaces and punctuation stay with the word that precedes them.
            if let Some(previous) = units.last_mut() {
                previous.length = text[start..byte].encode_utf16().count();
                start = byte;
            }
            count += phones.len();
            if count > MAX_PHONES {
                return None;
            }
            units.push(Unit { length: 0, phones });
        }
        units.last_mut()?.length = text[start..].encode_utf16().count();
        (units.len() >= 2).then_some(units)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lexicon() -> Lexicon {
        Lexicon {
            zh: parse_dictionary("ni\tn i\nhao\th ao\nshi\tsh ir\n").unwrap(),
            en: parse_dictionary("don't\td ow n t\ndon't\td ow n\ngo\tg ow\na\tax\none\tw ah n\ni\tay\nmusic\tm y uw z ih k\nby\tb ay\n").unwrap(),
        }
    }

    #[test]
    fn mixed_lines_keep_original_utf16_spans_and_whole_words() {
        let text = "🎵「你，Don’t go 好！」";
        let units = lexicon().encode(text).unwrap();
        assert_eq!(units.len(), 4);
        for (unit, part) in units.iter().zip(["🎵「你，", "Don’t ", "go ", "好！」"]) {
            assert_eq!(unit.length, part.encode_utf16().count());
        }
        assert_eq!(units[0].phones, ["zh/n", "zh/i"]);
        assert_eq!(units[1].phones, ["en/d", "en/ow", "en/n", "en/t"]);
        assert_eq!(units[2].phones, ["en/g", "en/ow"]);
        assert_eq!(units[3].phones, ["zh/h", "zh/ao"]);
    }

    #[test]
    fn uses_first_reading_and_keeps_each_hanzi_separate() {
        let units = lexicon().encode("是你DON'T").unwrap();
        assert_eq!(units.len(), 3);
        assert_eq!(units[0].phones, ["zh/sh", "zh/ir"]);
        assert_eq!(units[2].phones.last().unwrap(), "en/t");
    }

    #[test]
    fn numbers_keep_one_span_per_run_in_both_languages() {
        let mut lex = lexicon();
        lex.en
            .extend(parse_dictionary("forty\tf ao r t iy\ntwo\tt uw\n").unwrap());
        lex.zh
            .extend(parse_dictionary("yi\ty i\ner\ter\nling\tl ing\n").unwrap());
        let en = lex.encode("Go 42!").unwrap();
        assert_eq!(en[1].length, 3);
        assert_eq!(
            en[1].phones,
            ["en/f", "en/ao", "en/r", "en/t", "en/iy", "en/t", "en/uw"]
        );
        let zh = lex.encode("你０12好").unwrap();
        assert_eq!(zh.len(), 3);
        assert_eq!(zh[1].length, 3);
        assert_eq!(zh[1].phones, ["zh/l", "zh/ing", "zh/y", "zh/i", "zh/er"]);
        assert_eq!(english_number(&[0, 0, 7]), ["zero", "zero", "seven"]);
        assert_eq!(
            english_number(&[1, 2, 1, 3]),
            ["one", "thousand", "two", "hundred", "thirteen"]
        );
    }

    #[test]
    fn initialisms_contractions_and_sung_spellings_stay_whole() {
        let mut lex = lexicon();
        lex.en
            .extend(parse_dictionary("d\td iy\nk\tk ey\nloving\tl ah v ih ng\n").unwrap());
        let units = lex.encode("IDK I’ll gooo lovin’").unwrap();
        assert_eq!(units.len(), 4);
        assert_eq!(units[0].phones, ["en/ay", "en/d", "en/iy", "en/k", "en/ey"]);
        assert_eq!(units[1].phones, ["en/ay", "en/l"]);
        assert_eq!(units[2].phones, ["en/g", "en/ow"]);
        assert_eq!(units[3].phones, ["en/l", "en/ah", "en/v", "en/ih", "en/ng"]);
    }

    #[test]
    fn rejects_incomplete_unsupported_and_oversized_lines() {
        let lex = lexicon();
        for text in [
            "",
            "♪",
            "你好我",
            "你 Xyz 好",
            "词：你好",
            "【作曲】你好",
            "Music by One",
            "I 123456789",
            "おはよう",
            "one",
            "是",
        ] {
            assert!(lex.encode(text).is_none(), "{text}");
        }
        assert!(lex.encode(&"a ".repeat(MAX_PHONES + 1)).is_none());
        assert!(lex
            .encode(&format!("你好{}", " ".repeat(MAX_LINE_BYTES)))
            .is_none());
    }

    #[test]
    fn malformed_dictionary_fails_closed() {
        for data in ["", "\n", "no separator", "word\t ", "\ta", "a\t../x"] {
            assert!(parse_dictionary(data).is_none());
        }
        let parsed = parse_dictionary("\u{feff}zi\tz i0\r\n").unwrap();
        assert_eq!(&*parsed["zi"], "z i0");
    }
}
