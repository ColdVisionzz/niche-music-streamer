//! A file into stereo samples, from its first real one to its last: what encoders add at both ends
//! is cut off, which is what makes an album gapless.
use std::io::ErrorKind;
use std::sync::LazyLock;

use symphonia::core::audio::GenericAudioBufferRef;
use symphonia::core::codecs::audio::{AudioDecoder, AudioDecoderOptions};
use symphonia::core::codecs::registry::CodecRegistry;
use symphonia::core::errors::{Error, SeekErrorKind};
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo, TrackType};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::units::{TimeBase, Timestamp};

use crate::CH;

static CODECS: LazyLock<CodecRegistry> = LazyLock::new(|| {
    let mut all = CodecRegistry::new();
    symphonia::default::register_enabled_codecs(&mut all);
    all.register_audio_decoder::<symphonia_adapter_libopus::OpusDecoder>();
    all
});

/// A stretch of sound.
#[derive(Clone, Debug, Default)]
pub struct Chunk {
    pub samples: Vec<f32>,
    /// Seconds into the track.
    pub at: f64,
}

pub struct Decoder {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn AudioDecoder>,
    track: u32,
    base: TimeBase,
    rate: u32,
    /// The file says itself where its sound ends; without that a length is only a guess, and nothing is cut.
    exact: bool,
    seconds: Option<f64>,
    /// After a jump: the place asked for. What comes before it is dropped.
    from: Option<f64>,
    /// Decoded while opening, to learn the sample rate.
    first: Option<Chunk>,
}

/// More broken packets in a row than this, and it is no music.
const BAD: u32 = 200;

/// Seconds decoded and dropped before the place a jump goes to. Opus asks for 80 ms.
const WARM_UP: f64 = 0.1;

impl Decoder {
    pub fn open(source: Box<dyn MediaSource>) -> Result<Decoder, String> {
        let stream = MediaSourceStream::new(source, Default::default());
        let format = symphonia::default::get_probe().probe(&Hint::new(), stream, FormatOptions::default(), MetadataOptions::default()).map_err(say)?;
        let track = format.default_track(TrackType::Audio).or_else(|| format.first_track(TrackType::Audio)).ok_or("there is no sound in it")?;
        let params = track.codec_params.as_ref().and_then(|p| p.audio()).ok_or("there is no sound in it")?;
        // Trimmed below instead: the reader takes a guessed length for a real one.
        let decoder = CODECS.make_audio_decoder(params, &AudioDecoderOptions::default().gapless(false)).map_err(say)?;
        let rate = params.sample_rate.unwrap_or(0);
        let base = track.time_base.or_else(|| Some(TimeBase { numer: 1.try_into().ok()?, denom: rate.try_into().ok()? })).ok_or("it has no sample rate")?;
        let mp3 = format.format_info().short_name.starts_with("mp");
        let mut d = Decoder {
            track: track.id,
            exact: !mp3 || track.delay.is_some(),
            seconds: track.duration.map(|x| x.get() as f64 * base.numer.get() as f64 / base.denom.get() as f64),
            format,
            decoder,
            base,
            rate,
            from: None,
            first: None,
        };
        d.first = d.next()?;
        if d.rate == 0 {
            return Err("it has no sample rate".into());
        }
        Ok(d)
    }

    pub fn rate(&self) -> u32 {
        self.rate
    }

    /// The length, where the file tells.
    pub fn seconds(&self) -> Option<f64> {
        self.seconds
    }

    fn time(&self, ts: Timestamp) -> f64 {
        ts.get() as f64 * self.base.numer.get() as f64 / self.base.denom.get() as f64
    }

    /// The next stretch; None at the end.
    pub fn next(&mut self) -> Result<Option<Chunk>, String> {
        if let Some(c) = self.first.take() {
            return Ok(Some(c));
        }
        let mut bad = 0;
        loop {
            let packet = match self.format.next_packet() {
                Ok(Some(p)) => p,
                Ok(None) => return Ok(None),
                Err(Error::IoError(e)) if e.kind() == ErrorKind::UnexpectedEof => return Ok(None),
                Err(Error::DecodeError(_)) if bad < BAD => {
                    bad += 1;
                    continue;
                }
                Err(e) => return Err(say(e)),
            };
            if packet.track_id != self.track {
                continue;
            }
            let mut c = Chunk { at: self.time(packet.pts), samples: Vec::new() };
            match self.decoder.decode(&packet) {
                Ok(buffer) => {
                    self.rate = buffer.spec().rate();
                    stereo(&buffer, &mut c.samples);
                }
                Err(Error::DecodeError(_) | Error::ResetRequired) if bad < BAD => {
                    // A damaged spot, or the first frames after a jump, which lean on those before.
                    bad += 1;
                    continue;
                }
                Err(e) => return Err(say(e)),
            }
            let frames = c.samples.len() / CH;
            let per = self.base.numer.get() as f64 / self.base.denom.get() as f64 * self.rate as f64;
            let mut skip = (packet.trim_start.get() as f64 * per).round() as usize;
            if self.exact {
                let end = (packet.trim_end.get() as f64 * per).round() as usize;
                c.samples.truncate(frames.saturating_sub(end) * CH);
            }
            if let Some(from) = self.from {
                let early = ((from - c.at) * self.rate as f64).round();
                if early >= frames as f64 {
                    continue;
                }
                self.from = None;
                skip = skip.max(early.max(0.0) as usize);
            }
            let skip = skip.min(c.samples.len() / CH);
            c.samples.drain(..skip * CH);
            c.at += skip as f64 / self.rate as f64;
            if !c.samples.is_empty() {
                return Ok(Some(c));
            }
        }
    }

    /// Jumps. `exact`: to the sample, for which an MP3 is read through from its start; without it, an
    /// MP3 with a varying bit rate lands within a few seconds. False: that is past the end.
    pub fn seek(&mut self, to: f64, exact: bool) -> Result<bool, String> {
        self.first = None;
        // From a little before: a frame of MP3, AAC or Opus only sounds right after those before it.
        let ts = Timestamp::new(((to - WARM_UP).max(0.0) * self.base.denom.get() as f64 / self.base.numer.get() as f64).round() as i64);
        let mode = if exact { SeekMode::Accurate } else { SeekMode::Coarse };
        let there = match self.format.seek(mode, SeekTo::Timestamp { ts, track_id: self.track }) {
            Err(Error::SeekError(SeekErrorKind::Unseekable)) if !exact => self.format.seek(SeekMode::Accurate, SeekTo::Timestamp { ts, track_id: self.track }),
            x => x,
        };
        self.decoder.reset();
        match there {
            Ok(_) => {
                self.from = Some(to.max(0.0));
                Ok(true)
            }
            Err(Error::SeekError(SeekErrorKind::OutOfRange)) => Ok(false),
            Err(Error::IoError(e)) if e.kind() == ErrorKind::UnexpectedEof => Ok(false),
            Err(e) => Err(say(e)),
        }
    }
}

fn say(e: Error) -> String {
    e.to_string()
}

/// Any number of channels into two.
fn stereo(from: &GenericAudioBufferRef<'_>, to: &mut Vec<f32>) {
    let n = from.num_planes();
    if n == CH {
        return from.copy_to_vec_interleaved(to);
    }
    let mut all: Vec<f32> = Vec::new();
    from.copy_to_vec_interleaved(&mut all);
    to.reserve(from.frames() * CH);
    match n {
        0 => {}
        1 => to.extend(all.iter().flat_map(|s| [*s, *s])),
        _ => {
            // Left, right, centre, (bass), then pairs behind: each at -3 dB, brought down so it can't clip.
            const SIDE: f32 = std::f32::consts::FRAC_1_SQRT_2;
            let bass = if n >= 6 { Some(3) } else { None };
            let behind = if n >= 6 { 4 } else { 3 };
            let full = 1.0 + SIDE + SIDE * ((n - behind.min(n)).div_ceil(2)) as f32;
            for f in all.chunks_exact(n) {
                let (mut l, mut r) = (f[0], f[1]);
                for (i, s) in f.iter().enumerate().skip(2) {
                    if i == 2 {
                        l += s * SIDE;
                        r += s * SIDE;
                    } else if Some(i) != bass {
                        if (i - behind) % 2 == 0 { l += s * SIDE } else { r += s * SIDE }
                    }
                }
                to.extend([l / full, r / full]);
            }
        }
    }
}
