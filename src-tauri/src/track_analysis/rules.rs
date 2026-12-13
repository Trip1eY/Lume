use serde::{Deserialize, Serialize};
use std::f32::consts::TAU;

pub(super) const RATE: usize = 16_000;
const WINDOW: usize = RATE / 2;
const N: usize = 512;

#[derive(Clone, Copy, Serialize, Deserialize)]
struct Frame {
    db: f32,
    flux: f32,
    high: f32,
    width: f32,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Features {
    pub seconds: f64,
    frames: Vec<Frame>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Climax {
    start_time: f64,
    end_time: f64,
    confidence: f32,
    peak_energy: f32,
}

#[derive(Clone, Serialize)]
pub struct Mood {
    label: &'static str,
    warmth: f32,
    intensity: f32,
}

#[derive(Clone, Serialize)]
pub struct TrackIntelligence {
    source: &'static str,
    mood: Mood,
    climaxes: Vec<Climax>,
}

pub(super) struct Extractor {
    samples: usize,
    energy: f64,
    fft_input: [f32; N],
    window: [f32; N],
    twiddles: [(f32, f32); N / 2],
    previous: [f32; 32],
    sums: [f32; 3],
    spectra: usize,
    frames: Vec<Frame>,
}

impl Extractor {
    pub fn new() -> Self {
        Self {
            samples: 0,
            energy: 0.,
            fft_input: [0.; N],
            window: std::array::from_fn(|i|
                    0.5 - 0.5 * (TAU * i as f32 / (N - 1) as f32).cos()),
            twiddles: std::array::from_fn(|i|
                    { let a = -TAU * i as f32 / N as f32; (a.cos(), a.sin()) }),
            previous: [0.; 32],
            sums: [0.; 3],
            spectra: 0,
            frames: Vec::new(),
        }
    }
    pub fn push(&mut self, sample: f32) -> bool {
        if self.samples >= RATE * 720 { return false }
        self.energy += (sample as f64).powi(2);
        // Four short, evenly spaced spectral observations per half-second.
        let i = self.samples % 2000;
        if i < N {
            self.fft_input[i] = sample * self.window[i];
            if i + 1 == N { self.spectrum(); }
        }
        self.samples += 1;
        if self.samples % WINDOW == 0 {
            let n = self.spectra.max(1) as f32;
            self.frames.push(Frame {
                    db: (10. * (self.energy / WINDOW as f64).max(1e-10).log10())
                        as f32,
                    flux: self.sums[0] / n,
                    high: self.sums[1] / n,
                    width: self.sums[2] / n,
                });
            self.energy = 0.;
            self.sums = [0.; 3];
            self.spectra = 0;
        }
        true
    }
    fn spectrum(&mut self) {
        let mut re = [0f32; N];
        let mut im = [0f32; N];
        for (i, x) in self.fft_input.iter().enumerate() {
            re[i.reverse_bits() >> (usize::BITS - N.ilog2())] = *x;
        }
        let mut len = 2;
        while len <= N {
            for start in (0..N).step_by(len) {
                for j in 0..len / 2 {
                    let a = start + j;
                    let b = a + len / 2;
                    let (c, s) = self.twiddles[j * N / len];
                    let u = re[b] * c - im[b] * s;
                    let v = re[b] * s + im[b] * c;
                    re[b] = re[a] - u;
                    im[b] = im[a] - v;
                    re[a] += u;
                    im[a] += v;
                }
            }
            len *= 2;
        }
        let mut bands = [0f32; 32];
        for i in 1..N / 2 { bands[i / 8] += re[i] * re[i] + im[i] * im[i]; }
        let sum = bands.iter().sum::<f32>().max(1e-12);
        let mut cum = 0.;
        let mut width = 0.;
        let mut flux = 0.;
        for (i, band) in bands.iter().enumerate() {
            let rel = *band / sum;
            flux += (rel - self.previous[i]).max(0.);
            self.previous[i] = rel;
            if cum < 0.94 { width = (i as f32 + 0.5) * 250.; }
            cum += rel;
        }
        self.sums[0] += flux;
        self.sums[1] += bands[10..].iter().sum::<f32>() / sum;
        self.sums[2] += width;
        self.spectra += 1;
    }
    pub fn finish(self) -> Option<Features> {
        let f =
            Features {
                seconds: self.samples as f64 / RATE as f64,
                frames: self.frames,
            };
        (45.0..=720.0).contains(&f.seconds).then_some(f)
    }
}
fn q(values: &mut [f32], p: f32) -> f32 {
    let i = ((values.len() - 1) as f32 * p).round() as usize;
    *values.select_nth_unstable_by(i, f32::total_cmp).1
}
impl Features {
    pub fn eligible(&self) -> bool {
        let n = self.frames.len();
        if !(45.0..=720.0).contains(&self.seconds) ||
                        !(90..=1440).contains(&n) ||
                    (n as f64 - (self.seconds * 2.).floor()).abs() > 0.001 ||
                !self.frames.iter().all(|f|
                            f.db.is_finite() && f.flux.is_finite() && f.high.is_finite()
                                && f.width.is_finite()) {
            return false
        }
        let mut db: Vec<_> = self.frames.iter().map(|f| f.db).collect();
        let mean = db.iter().sum::<f32>() / n as f32;
        let variance =
            db.iter().map(|x| (x - mean).powi(2)).sum::<f32>() / n as f32;
        let high = q(&mut db, 0.90);
        variance >= 7. && high >= -55. && high - q(&mut db, 0.30) >= 6.
    }
    pub fn evaluate(&self, lyrics: &[[f64; 2]]) -> TrackIntelligence {
        let mut levels: Vec<_> = self.frames.iter().map(|f| f.db).collect();
        let low = q(&mut levels, 0.30);
        let high = q(&mut levels, 0.90);
        let lower: Vec<_> =
            self.frames.iter().filter(|f|
                        f.db <= low && f.db >= -65.).collect();
        // A silent intro alone is never sufficient structural evidence.
        let ref_count = lower.len().max(1) as f32;
        let base_high = lower.iter().map(|f| f.high).sum::<f32>() / ref_count;
        let base_width =
            lower.iter().map(|f| f.width).sum::<f32>() / ref_count;
        let base_flux = lower.iter().map(|f| f.flux).sum::<f32>() / ref_count;
        let mut climaxes = Vec::new();
        let mut start = 0;
        let mut scores = 0.;
        let mut peak = 0.0f32;
        let mut count = 0usize;
        let active_frames =
            if self.eligible() { self.frames.len() } else { 0 };
        for i in 0..=active_frames {
            let mut score = 0.;
            let mut energy = 0.;
            if i < active_frames && lower.len() >= 6 {
                let w =
                    &self.frames[i.saturating_sub(2)..(i +
                                            3).min(self.frames.len())];
                let avg =
                    |f: fn(&Frame) -> f32|
                        w.iter().map(f).sum::<f32>() / w.len() as f32;
                energy =
                    ((avg(|f| f.db) - low) /
                                (high - low).max(6.)).clamp(0., 1.);
                let treble =
                    ((avg(|f| f.high) - base_high - 0.015) /
                                0.12).clamp(0., 1.);
                let width =
                    ((avg(|f| f.width) - base_width - 500.) /
                                2300.).clamp(0., 1.);
                let flux =
                    ((avg(|f| f.flux) - base_flux) / 0.20).clamp(0., 1.);
                let t = i as f64 * 0.5 + 0.25;
                let chorus = lyrics.iter().any(|r| r[0] <= t && t < r[1]);
                // Brightness and bandwidth can both jump when a single steady
                // overtone appears. Require continuing spectral movement too.
                if energy >= 0.72 && treble >= 0.25 && width >= 0.25 &&
                        flux >= 0.18 {
                    score =
                        0.35 + 0.22 * energy + 0.13 * treble + 0.14 * width +
                                0.11 * flux + if chorus { 0.05 } else { 0. };
                }
            }
            if score >= 0.80 {
                if count == 0 { start = i; }
                count += 1;
                scores += score;
                peak = peak.max(energy);
            } else if count > 0 {
                if count >= 16 {
                    climaxes.push(Climax {
                            start_time: start as f64 * 0.5,
                            end_time: i as f64 * 0.5,
                            confidence: (scores / count as f32).clamp(0.80, 1.),
                            peak_energy: peak,
                        });
                }
                count = 0;
                scores = 0.;
                peak = 0.;
            }
        }
        let width =
            self.frames.iter().map(|f| f.width).sum::<f32>() /
                self.frames.len() as f32;
        let intensity = ((high + 40.) / 35.).clamp(0., 1.);
        let warmth = (0.7 - width / 4800.).clamp(-1., 1.);
        let label =
            if !climaxes.is_empty() && intensity > 0.65 {
                "passionate"
            } else if intensity > 0.72 {
                "energetic"
            } else if warmth < 0.0 {
                "ethereal"
            } else if intensity < 0.38 { "calm" } else { "melancholic" };
        TrackIntelligence {
            source: "rule",
            mood: Mood { label, warmth, intensity },
            climaxes,
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn render(seconds: usize, loud: std::ops::Range<usize>)
        -> Option<Features> {
        let mut e = Extractor::new();
        for i in 0..seconds * RATE {
            let t = i as f32 / RATE as f32;
            let base = (TAU * 215. * t).sin();
            let v =
                if loud.contains(&(i / RATE)) {
                    0.35 * base +
                        0.28 *
                            (TAU * (3300. + (i / 2000 % 4) as f32 * 520.) * t).sin()
                } else { 0.055 * base };
            assert!(e.push(v));
        }
        e.finish()
    }
    #[test]
    fn sustained_multiband_refrain_only() {
        let f = render(64, 24..42).unwrap();
        let info = f.evaluate(&[]);
        assert_eq!(info.climaxes.len(),1);
        let c = &info.climaxes[0];
        assert!((c.start_time-24.).abs()<2. && (c.end_time-42.).abs()<2. &&
        c.confidence>=0.80);
    }
    #[test]
    fn steady_two_tone_level_step_is_not_a_climax() {
        let mut extractor = Extractor::new();
        for i in 0..78 * RATE {
            let t = i as f64 / RATE as f64;
            let bass = (2.0 * std::f64::consts::PI * 215. * t).sin();
            let sample =
                if (30..48).contains(&(i / RATE)) {
                    0.35 * bass +
                        0.28 * (2.0 * std::f64::consts::PI * 3300. * t).sin()
                } else { 0.055 * bass };
            extractor.push(sample as f32);
        }
        let f = extractor.finish().unwrap();
        assert!(f.eligible());
        assert!(f.evaluate(&[[30.,48.]]).climaxes.is_empty());
    }
    #[test]
    fn veto_static_short_and_brief_peak() {
        let flat = render(60, 0..0).unwrap();
        assert!(!flat.eligible());
        assert!(flat.evaluate(&[]).climaxes.is_empty());
        assert!(render(30,10..22).is_none());
        if let Some(f) = render(46, 20..27) {
            assert!(f.evaluate(&[]).climaxes.is_empty());
        }
    }
}
