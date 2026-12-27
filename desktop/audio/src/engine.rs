//! The thread between the page and the sound device.
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::thread;
use std::time::{Duration, Instant};

use crate::CH;
use crate::core::{Cmd, Core, Event};
use crate::output::Output;

/// Frames made at a time.
const BLOCK: usize = 256;
/// Seconds of silence before the device is stopped.
const LINGER: Duration = Duration::from_secs(3);

/// A handle; the sound stops when the last one is gone.
#[derive(Clone)]
pub struct Engine(Sender<Cmd>);

impl Engine {
    /// `tell` hears the events, on the engine's own thread: it mustn't block.
    pub fn start(tell: impl FnMut(Event) + Send + 'static) -> Engine {
        let (tx, rx) = channel();
        thread::Builder::new().name("niche-audio".into()).spawn(move || run(&rx, tell)).expect("a thread");
        Engine(tx)
    }

    pub fn send(&self, cmd: Cmd) {
        let _ = self.0.send(cmd);
    }
}

fn run(rx: &Receiver<Cmd>, mut tell: impl FnMut(Event)) {
    // NICHE_NO_SOUND=1 plays into nothing, for tests on a machine without speakers.
    let silent = std::env::var_os("NICHE_NO_SOUND").is_some();
    // Opened at the first sound: until then the app doesn't show up in the system's mixer.
    let mut out = Output::clock();
    let mut opened = silent;
    let mut core = Core::new(out.rate);
    let mut block = [0.0; BLOCK * CH];
    let mut idle_since = Instant::now();
    let mut looked = Instant::now();
    loop {
        let busy = core.busy();
        let wait = if busy {
            Duration::from_millis(8)
        } else if core.expects() || idle_since.elapsed() < LINGER {
            Duration::from_millis(60)
        } else {
            Duration::from_secs(3600)
        };
        match rx.recv_timeout(wait) {
            Ok(cmd) => {
                core.apply(cmd);
                while let Ok(cmd) = rx.try_recv() {
                    core.apply(cmd);
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        if core.busy() {
            idle_since = Instant::now();
            if !silent && (!opened || looked.elapsed() > Output::LOOK) {
                looked = Instant::now();
                if !opened || out.stale() {
                    let next = Output::open();
                    // Still none: the clock that runs is as good as a new one.
                    if !(next.is_clock() && out.is_clock()) {
                        out = next;
                        core.restart(out.rate, &mut tell);
                    }
                    opened = true;
                }
            }
            out.run(true);
        } else if idle_since.elapsed() > LINGER {
            out.run(false);
        }
        if core.busy() || idle_since.elapsed() <= LINGER {
            while out.room() >= BLOCK {
                core.render(&mut block);
                out.write(&block);
            }
        }
        core.tell(out.heard(), &mut tell);
    }
}
