//! What a Web Audio AnalyserNode tells the visualizer: 1024 levels from 0 Hz to half the sample rate,
//! 0 to 255 for -100 to -30 dB, smoothed over time.
use crate::CH;
use realfft::{RealFftPlanner, RealToComplex, num_complex::Complex};
use std::sync::Arc;

const SIZE: usize = 2048;
pub const PER_SECOND: u32 = 30;
/// The page's smoothingTimeConstant is 0.75 at 60 looks a second; this is the same at 30.
const SMOOTH: f32 = 0.5625;

pub struct Spectrum {
    fft: Arc<dyn RealToComplex<f32>>,
    window: Vec<f32>,
    heard: Vec<f32>,
    levels: Vec<f32>,
    since: usize,
}

impl Spectrum {
    pub fn new() -> Spectrum {
        // Blackman.
        let window = (0..SIZE)
            .map(|i| {
                let x = std::f32::consts::TAU * i as f32 / SIZE as f32;
                0.42 - 0.5 * x.cos() + 0.08 * (2.0 * x).cos()
            })
            .collect();
        Spectrum { fft: RealFftPlanner::new().plan_fft_forward(SIZE), window, heard: vec![0.0; SIZE], levels: vec![0.0; SIZE / 2], since: 0 }
    }

    /// Hears a block; a new set of levels when it is time for one.
    pub fn hear(&mut self, block: &[f32], rate: u32) -> Option<Vec<u8>> {
        self.heard.extend(block.chunks_exact(CH).map(|f| (f[0] + f[1]) / 2.0));
        self.heard.drain(..self.heard.len() - SIZE);
        self.since += block.len() / CH;
        if self.since < (rate / PER_SECOND) as usize {
            return None;
        }
        self.since = 0;
        let mut input: Vec<f32> = self.heard.iter().zip(&self.window).map(|(s, w)| s * w).collect();
        let mut out = vec![Complex::default(); SIZE / 2 + 1];
        self.fft.process(&mut input, &mut out).ok()?;
        Some(
            self.levels
                .iter_mut()
                .zip(&out)
                .map(|(level, c)| {
                    *level = SMOOTH * *level + (1.0 - SMOOTH) * c.norm() / SIZE as f32;
                    let db = 20.0 * level.max(1e-10).log10();
                    ((db + 100.0) / 70.0 * 255.0) as u8 // `as` stops at 0 and 255
                })
                .collect(),
        )
    }
}
