//! From one sample rate to another: a windowed sinc, tabulated at 512 places between two samples.
//! It lines up with its input exactly (the first sample out is the first sample in), so tracks fed
//! through it one after the other stay as gapless as they came.
use crate::CH;
use std::f64::consts::PI;

/// Zero crossings on each side of the sinc.
const HALF: usize = 32;
const PHASES: usize = 512;
const BETA: f64 = 9.0;

pub struct Resampler {
    /// Input samples per output sample.
    ratio: f64,
    half: usize,
    table: Vec<f32>,
    /// Input still needed, interleaved. The first `half` frames are before the next output sample.
    held: Vec<f32>,
    /// The next output sample's place in `held`, in frames.
    at: f64,
}

impl Resampler {
    pub fn new(ratio: f64) -> Resampler {
        let mut r = Resampler { ratio: 1.0, half: 0, table: Vec::new(), held: Vec::new(), at: 0.0 };
        r.tune(ratio);
        r
    }

    fn tune(&mut self, ratio: f64) {
        self.ratio = ratio;
        if ratio == 1.0 {
            return self.reset();
        }
        // Below the lower of the two rates' limits, or what is above it folds back as noise.
        let cut = 0.95 / ratio.max(1.0);
        self.half = (HALF as f64 / cut).ceil() as usize;
        let taps = 2 * self.half;
        self.table.clear();
        for p in 0..=PHASES {
            let shift = p as f64 / PHASES as f64;
            let row: Vec<f64> = (0..taps)
                .map(|k| {
                    let x = k as f64 - (self.half as f64 - 1.0) - shift;
                    let w = 1.0 - (x / self.half as f64).powi(2);
                    let sinc = if x == 0.0 { 1.0 } else { (PI * x * cut).sin() / (PI * x * cut) };
                    if w <= 0.0 { 0.0 } else { sinc * bessel(BETA * w.sqrt()) }
                })
                .collect();
            let sum: f64 = row.iter().sum();
            self.table.extend(row.iter().map(|v| (v / sum) as f32));
        }
        self.reset();
    }

    /// Another ratio, after what is still in here has come out.
    pub fn retune(&mut self, ratio: f64, out: &mut Vec<f32>) {
        if ratio != self.ratio {
            self.flush(out);
            self.tune(ratio);
        }
    }

    pub fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if self.ratio == 1.0 {
            return out.extend_from_slice(input);
        }
        self.held.extend_from_slice(input);
        let taps = 2 * self.half;
        let frames = self.held.len() / CH;
        while self.at as usize + self.half < frames {
            let i = self.at as usize;
            let p = (self.at - i as f64) * PHASES as f64;
            let (row, mix) = (p as usize, (p - p.floor()) as f32);
            let a = &self.table[row * taps..(row + 1) * taps];
            let b = &self.table[(row + 1) * taps..(row + 2) * taps];
            let from = &self.held[(i + 1 - self.half) * CH..(i + 1 + self.half) * CH];
            let (mut l, mut r) = (0.0, 0.0);
            for ((s, a), b) in from.chunks_exact(CH).zip(a).zip(b) {
                let c = a + (b - a) * mix;
                l += s[0] * c;
                r += s[1] * c;
            }
            out.extend([l, r]);
            self.at += self.ratio;
        }
        let done = (self.at as usize + 1).saturating_sub(self.half).min(frames);
        self.held.drain(..done * CH);
        self.at -= done as f64;
    }

    /// What the last samples in still have to say.
    pub fn flush(&mut self, out: &mut Vec<f32>) {
        if self.ratio == 1.0 || self.held.is_empty() {
            return;
        }
        let end = (self.held.len() / CH) as f64;
        let tail = vec![0.0; (self.half + 1) * CH];
        let (at, before) = (self.at, out.len());
        self.push(&tail, out);
        // Only up to where the input ended.
        let n = ((end - at) / self.ratio).ceil().max(0.0) as usize;
        out.truncate(before + n * CH);
        self.reset();
    }

    /// Forgets what is in here: a jump, not an end.
    pub fn reset(&mut self) {
        self.held.clear();
        self.at = 0.0;
        if self.ratio != 1.0 {
            self.held.resize((self.half - 1) * CH, 0.0);
            self.at = (self.half - 1) as f64;
        }
    }
}

/// The modified Bessel function I0, for the Kaiser window.
fn bessel(x: f64) -> f64 {
    let (mut sum, mut term) = (1.0, 1.0);
    for k in 1..60 {
        term *= (x / 2.0 / k as f64).powi(2);
        sum += term;
        if term < sum * 1e-16 {
            break;
        }
    }
    sum
}
