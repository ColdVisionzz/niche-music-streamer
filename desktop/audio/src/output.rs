//! The system's default sound device, fed from a short queue. Without one, a clock that swallows the
//! sound at the pace it would play, so the player goes on the same.
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{ErrorKind, FromSample, SampleFormat, SizedSample};

use crate::CH;

/// Seconds of sound made ahead: what a busy machine may take before it is heard, and how long a pause takes to be.
const QUEUE: f64 = 0.08;

#[derive(Default)]
struct Shared {
    /// Frames handed to the device.
    played: AtomicU64,
    /// Frames between that and the ear.
    latency: AtomicU64,
    lost: AtomicBool,
}

pub struct Output {
    pub rate: u32,
    kind: Kind,
    shared: Arc<Shared>,
}

enum Kind {
    Device { stream: cpal::Stream, queue: rtrb::Producer<f32>, id: Option<cpal::DeviceId>, running: bool },
    Clock { since: Option<Instant>, before: u64, made: u64 },
}

impl Output {
    /// The default device, or the clock when there is none.
    pub fn open() -> Output {
        match Output::device() {
            Ok(o) => o,
            Err(e) => {
                eprintln!("niche: no sound device: {e}");
                Output::clock()
            }
        }
    }

    pub fn clock() -> Output {
        Output { rate: 48000, kind: Kind::Clock { since: None, before: 0, made: 0 }, shared: Arc::default() }
    }

    fn device() -> Result<Output, cpal::Error> {
        let device = cpal::default_host().default_output_device().ok_or(ErrorKind::DeviceNotAvailable)?;
        let config = device.default_output_config()?;
        match config.sample_format() {
            SampleFormat::F32 => Output::start::<f32>(device, config),
            SampleFormat::I16 => Output::start::<i16>(device, config),
            SampleFormat::I32 => Output::start::<i32>(device, config),
            SampleFormat::I24 => Output::start::<cpal::I24>(device, config),
            SampleFormat::U8 => Output::start::<u8>(device, config),
            SampleFormat::U16 => Output::start::<u16>(device, config),
            SampleFormat::F64 => Output::start::<f64>(device, config),
            _ => Err(ErrorKind::UnsupportedConfig.into()),
        }
    }

    fn start<T: SizedSample + FromSample<f32>>(device: cpal::Device, config: cpal::SupportedStreamConfig) -> Result<Output, cpal::Error> {
        let config = config.config();
        let (rate, channels) = (config.sample_rate, config.channels as usize);
        let (queue, mut from) = rtrb::RingBuffer::<f32>::new((rate as f64 * QUEUE) as usize * CH);
        let shared = Arc::<Shared>::default();
        let (s, lost) = (shared.clone(), shared.clone());
        let stream = device.build_output_stream::<T, _, _>(
            config,
            move |out, info| {
                let t = info.timestamp();
                let ahead = t.playback.duration_since(t.callback);
                s.latency.store((ahead.as_secs_f64() * rate as f64) as u64, Ordering::Relaxed);
                let mut n = 0;
                for frame in out.chunks_exact_mut(channels) {
                    let (l, r) = match from.pop() {
                        Ok(l) => {
                            n += 1;
                            (l.clamp(-1.0, 1.0), from.pop().unwrap_or(0.0).clamp(-1.0, 1.0))
                        }
                        Err(_) => (0.0, 0.0),
                    };
                    if channels == 1 {
                        frame[0] = T::from_sample((l + r) / 2.0);
                    } else {
                        for (i, x) in frame.iter_mut().enumerate() {
                            *x = T::from_sample([l, r].get(i).copied().unwrap_or(0.0));
                        }
                    }
                }
                s.played.fetch_add(n, Ordering::Release);
            },
            move |e| match e.kind() {
                ErrorKind::Xrun | ErrorKind::RealtimeDenied | ErrorKind::DeviceChanged => {}
                _ => {
                    eprintln!("niche: the sound device is gone: {e}");
                    lost.lost.store(true, Ordering::Relaxed);
                }
            },
            None,
        )?;
        stream.play()?;
        Ok(Output { rate, kind: Kind::Device { stream, queue, id: device.id().ok(), running: true }, shared })
    }

    pub fn is_clock(&self) -> bool {
        matches!(self.kind, Kind::Clock { .. })
    }

    /// Frames it takes now.
    pub fn room(&self) -> usize {
        match &self.kind {
            Kind::Device { queue, .. } => queue.slots() / CH,
            Kind::Clock { made, .. } => ((self.played() + (QUEUE * self.rate as f64) as u64).saturating_sub(*made)) as usize,
        }
    }

    pub fn write(&mut self, block: &[f32]) {
        match &mut self.kind {
            Kind::Device { queue, .. } => {
                for s in block {
                    let _ = queue.push(*s); // there is room: the caller asked
                }
            }
            Kind::Clock { made, .. } => *made += (block.len() / CH) as u64,
        }
    }

    fn played(&self) -> u64 {
        match &self.kind {
            Kind::Device { .. } => self.shared.played.load(Ordering::Acquire),
            Kind::Clock { since, before, made } => (before + since.map_or(0, |s| (s.elapsed().as_secs_f64() * self.rate as f64) as u64)).min(*made),
        }
    }

    /// The frame that is heard now.
    pub fn heard(&self) -> u64 {
        self.played().saturating_sub(self.shared.latency.load(Ordering::Relaxed))
    }

    /// Stops the device while there is nothing to play, so it and the machine can sleep.
    pub fn run(&mut self, on: bool) {
        let played = self.played();
        match &mut self.kind {
            Kind::Device { stream, running, .. } if *running != on => {
                let done = if on { stream.play() } else { stream.pause() };
                match done {
                    Ok(()) => *running = on,
                    Err(e) if on => {
                        eprintln!("niche: the sound device doesn't start again: {e}");
                        self.shared.lost.store(true, Ordering::Relaxed);
                    }
                    Err(_) => {} // it goes on, in silence
                }
            }
            Kind::Clock { since, before, .. } if since.is_some() != on => {
                *before = played;
                *since = on.then(Instant::now);
            }
            _ => {}
        }
    }

    /// The device is gone, or the system has another default now (Windows doesn't move a stream along).
    pub fn stale(&self) -> bool {
        match &self.kind {
            Kind::Device { id, .. } => {
                self.shared.lost.load(Ordering::Relaxed)
                    || cfg!(windows) && cpal::default_host().default_output_device().and_then(|d| d.id().ok()).is_some_and(|now| id.as_ref() != Some(&now))
            }
            // Maybe one was plugged in.
            Kind::Clock { .. } => true,
        }
    }

    pub const LOOK: Duration = Duration::from_secs(2);
}
