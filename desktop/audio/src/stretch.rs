//! Slower or faster at the same pitch (WSOLA): the sound is cut into overlapping pieces that are laid
//! closer together or further apart, each taken from where it fits best onto the one before.
use crate::CH;

pub struct Stretch {
    speed: f64,
    /// Frames each piece moves the output on; a piece is twice as long.
    hop: usize,
    /// How far around its place a piece may be taken from.
    reach: usize,
    fade: Vec<f32>,
    held: Vec<f32>,
    /// Where the next piece belongs in `held`, in frames.
    at: f64,
    /// The second half of the last piece, faded out: the next one goes on top. Empty at a start.
    tail: Vec<f32>,
    /// What followed the last piece in the original: the next should look like it.
    follow: Vec<f32>,
}

impl Stretch {
    pub fn new(rate: u32) -> Stretch {
        let hop = rate as usize / 50;
        let fade = (0..hop).map(|i| (0.5 - 0.5 * (std::f64::consts::PI * (i as f64 + 0.5) / hop as f64).cos()) as f32).collect();
        Stretch { speed: 1.0, hop, reach: rate as usize / 100, fade, held: Vec::new(), at: 0.0, tail: Vec::new(), follow: Vec::new() }
    }

    pub fn set_speed(&mut self, speed: f64, out: &mut Vec<f32>) {
        if speed == 1.0 && self.speed != 1.0 {
            self.flush(out);
        }
        self.speed = speed;
    }

    pub fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if self.speed == 1.0 {
            return out.extend_from_slice(input);
        }
        self.held.extend_from_slice(input);
        let (hop, reach) = (self.hop, self.reach);
        loop {
            let at = self.at as usize;
            // A piece, its reach, and what follows it.
            if (at + reach + 3 * hop) * CH > self.held.len() {
                break;
            }
            let from = if self.follow.is_empty() { at } else { self.best(at) };
            let piece = &self.held[from * CH..(from + 2 * hop) * CH];
            if self.tail.is_empty() {
                out.extend_from_slice(&piece[..hop * CH]);
            } else {
                for i in 0..hop * CH {
                    out.push(self.tail[i] + piece[i] * self.fade[i / CH]);
                }
            }
            self.tail = piece[hop * CH..].iter().enumerate().map(|(i, s)| s * (1.0 - self.fade[i / CH])).collect();
            self.follow = self.held[(from + hop) * CH..(from + 2 * hop) * CH].to_vec();
            self.at += hop as f64 * self.speed;
            let done = (self.at as usize).saturating_sub(reach).min(self.held.len() / CH);
            self.held.drain(..done * CH);
            self.at -= done as f64;
        }
    }

    /// Where around `at` the original is most like what would have come next.
    fn best(&self, at: usize) -> usize {
        let score = |from: usize, step: usize| {
            let (mut dot, mut power) = (0.0f32, 1e-9f32);
            for i in (0..self.hop).step_by(step) {
                let (f, h) = (&self.follow[i * CH..], &self.held[(from + i) * CH..]);
                let (f, h) = (f[0] + f[1], h[0] + h[1]);
                dot += f * h;
                power += h * h;
            }
            dot / power.sqrt()
        };
        let pick = |range: std::ops::RangeInclusive<usize>, by: usize, step: usize| {
            range.step_by(by).map(|x| (x, score(x, step))).max_by(|a, b| a.1.total_cmp(&b.1)).map_or(at, |x| x.0)
        };
        // Roughly first, then to the sample.
        let near = pick(at.saturating_sub(self.reach)..=at + self.reach, 4, 4);
        pick(near.saturating_sub(4)..=near + 4, 1, 1)
    }

    /// Frames that went in and haven't been played with yet.
    pub fn waiting(&self) -> f64 {
        (self.held.len() / CH) as f64 - self.at
    }

    /// The end: what is left comes out as it is.
    pub fn flush(&mut self, out: &mut Vec<f32>) {
        let rest = &self.held[(self.at as usize * CH).min(self.held.len())..];
        for (i, s) in rest.iter().enumerate() {
            out.push(match self.tail.get(i) {
                Some(t) => t + s * self.fade[i / CH],
                None => *s,
            });
        }
        self.reset();
    }

    pub fn reset(&mut self) {
        self.held.clear();
        self.tail.clear();
        self.follow.clear();
        self.at = 0.0;
    }
}
