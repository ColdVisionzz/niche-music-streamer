//! The equalizer. The page works out the filters (frontend/src/lib/eq.ts); here they run: the biquads
//! of the Audio EQ Cookbook, as Web Audio has them, so the curve the page draws is the curve that plays.
use crate::CH;
use std::f64::consts::PI;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape {
    Peaking,
    LowShelf,
    HighShelf,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Filter {
    pub shape: Shape,
    pub freq: f64,
    /// dB.
    pub gain: f64,
    pub q: f64,
}

/// Seconds a change takes to settle, as in the page's own graph (player/analyser.ts).
const GLIDE: f64 = 0.03;
/// Frames between two steps of a glide.
const STEP: usize = 32;

struct Band {
    now: Filter,
    to: Filter,
    c: [f64; 5],
    z: [[f64; 2]; CH],
}

pub struct Eq {
    rate: f64,
    /// dB, before the filters.
    preamp: f64,
    preamp_to: f64,
    bands: Vec<Band>,
    settled: bool,
}

impl Eq {
    pub fn new(rate: u32) -> Eq {
        Eq { rate: rate as f64, preamp: 0.0, preamp_to: 0.0, bands: Vec::new(), settled: true }
    }

    pub fn set_rate(&mut self, rate: u32) {
        self.rate = rate as f64;
        self.bands.retain(|b| b.to.freq < self.rate / 2.0);
        for b in &mut self.bands {
            b.c = coefficients(&b.now, self.rate);
            b.z = [[0.0; 2]; CH];
        }
    }

    pub fn set(&mut self, preamp: f64, filters: &[Filter]) {
        let want: Vec<Filter> = filters.iter().copied().filter(|f| f.freq > 0.0 && f.freq < self.rate / 2.0 && f.q > 0.0).collect();
        let same = want.len() == self.bands.len() && want.iter().zip(&self.bands).all(|(f, b)| f.shape == b.to.shape);
        if same {
            for (b, f) in self.bands.iter_mut().zip(want) {
                b.to = f;
            }
        } else {
            // Other filters: they start flat.
            self.bands = want
                .into_iter()
                .map(|to| {
                    let now = Filter { gain: 0.0, ..to };
                    Band { now, to, c: coefficients(&now, self.rate), z: [[0.0; 2]; CH] }
                })
                .collect();
        }
        self.preamp_to = preamp;
        self.settled = false;
    }

    pub fn run(&mut self, block: &mut [f32]) {
        // Flat passes the sound through bit for bit.
        if self.settled && self.preamp == 0.0 && self.bands.iter().all(|b| b.now.gain == 0.0) {
            return;
        }
        for part in block.chunks_mut(STEP * CH) {
            let from = 10f64.powf(self.preamp / 20.0);
            if !self.settled {
                self.glide(part.len() / CH);
            }
            let to = 10f64.powf(self.preamp / 20.0);
            let n = (part.len() / CH) as f64;
            for (i, frame) in part.chunks_exact_mut(CH).enumerate() {
                let pre = from + (to - from) * (i as f64 + 1.0) / n;
                for (ch, s) in frame.iter_mut().enumerate() {
                    let mut x = *s as f64 * pre;
                    for b in &mut self.bands {
                        let [b0, b1, b2, a1, a2] = b.c;
                        let z = &mut b.z[ch];
                        let y = b0 * x + z[0];
                        z[0] = b1 * x - a1 * y + z[1];
                        z[1] = b2 * x - a2 * y;
                        x = y;
                    }
                    *s = x as f32;
                }
            }
        }
    }

    fn glide(&mut self, frames: usize) {
        let k = 1.0 - (-(frames as f64) / self.rate / GLIDE).exp();
        let mut settled = true;
        let mut step = |now: &mut f64, to: f64, near: f64| {
            *now += (to - *now) * k;
            if (*now - to).abs() < near { *now = to } else { settled = false }
        };
        step(&mut self.preamp, self.preamp_to, 0.001);
        for b in &mut self.bands {
            step(&mut b.now.freq, b.to.freq, 0.01);
            step(&mut b.now.gain, b.to.gain, 0.001);
            step(&mut b.now.q, b.to.q, 0.001);
            b.c = coefficients(&b.now, self.rate);
        }
        self.settled = settled;
    }
}

/// b0, b1, b2, a1, a2, over a0. The shelves have a fixed slope of 1 (see responseOf in lib/eq.ts).
fn coefficients(f: &Filter, rate: f64) -> [f64; 5] {
    let a = 10f64.powf(f.gain / 40.0);
    let (sin, cos) = (2.0 * PI * f.freq / rate).sin_cos();
    let (b, a) = if f.shape == Shape::Peaking {
        let alpha = sin / (2.0 * f.q);
        ([1.0 + alpha * a, -2.0 * cos, 1.0 - alpha * a], [1.0 + alpha / a, -2.0 * cos, 1.0 - alpha / a])
    } else {
        let k = 2.0 * a.sqrt() * (sin / 2.0) * std::f64::consts::SQRT_2;
        let s = if f.shape == Shape::LowShelf { 1.0 } else { -1.0 };
        let (up, down) = (a + 1.0, a - 1.0);
        (
            [a * (up - s * down * cos + k), s * 2.0 * a * (down - s * up * cos), a * (up - s * down * cos - k)],
            [up + s * down * cos + k, -s * 2.0 * (down + s * up * cos), up + s * down * cos - k],
        )
    };
    [b[0] / a[0], b[1] / a[0], b[2] / a[0], a[1] / a[0], a[2] / a[0]]
}
