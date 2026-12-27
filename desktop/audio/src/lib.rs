//! The sound of the desktop app. A [`Engine`] plays *decks*; a deck is what an `<audio>` element is to
//! the page: a line of tracks played end to end, sample for sample, with a volume and a speed of its
//! own. All decks go through one equalizer into the system's default output.
//!
//! ```text
//! Media (file, or Stream over HTTP) → Track (a thread decodes ahead) → Deck (speed, resampling,
//! volume) → Eq → Spectrum → Output (cpal, or a silent clock when there is no sound device)
//! ```

mod core;
mod decode;
mod engine;
mod eq;
mod output;
mod resample;
mod spectrum;
mod stream;
mod stretch;
#[cfg(test)]
mod tests;
mod track;

pub use core::{Cmd, Event};
pub use engine::Engine;
pub use eq::{Filter, Shape};
pub use stream::{Body, Fetch, FetchError, Stream};
pub use track::Media;

/// Interleaved left and right, everywhere in here.
pub(crate) const CH: usize = 2;
