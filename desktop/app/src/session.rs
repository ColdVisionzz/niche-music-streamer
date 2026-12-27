//! What the app remembers between starts: the server in a plain file, and the sign-in where the system
//! keeps secrets (Credential Manager on Windows, the Secret Service on Linux). It is the token the page
//! made (frontend/src/session.ts), not the password, but as good as one for this server. On a Mac it is
//! in a file: the Keychain knows an app without Apple's signature only by its exact contents, and would
//! ask for the Mac's password after every update.
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde_json::Value;

pub struct Memory {
    server: PathBuf,
    /// On a Mac, and for a desktop without a Secret Service, which is no rarity on Arch: only this user can read it.
    sign_in: PathBuf,
}

impl Memory {
    pub fn new(data: &Path) -> Memory {
        Memory { server: data.join("server"), sign_in: data.join("session.json") }
    }

    pub fn server(&self) -> Option<String> {
        fs::read_to_string(&self.server).ok().filter(|s| s.starts_with("http"))
    }

    pub fn set_server(&self, server: Option<&str>) {
        let done = match server {
            Some(s) => crate::downloads::put(&self.server, s.as_bytes()),
            None => fs::remove_file(&self.server),
        };
        if let Err(e) = done {
            eprintln!("niche: can't remember the server: {e}");
        }
    }

    pub fn sign_in(&self) -> Option<Value> {
        let kept = keyring::get();
        serde_json::from_str(&kept.or_else(|| fs::read_to_string(&self.sign_in).ok())?).ok()
    }

    pub fn set_sign_in(&self, session: Option<&Value>) {
        let Some(session) = session else {
            keyring::forget();
            let _ = fs::remove_file(&self.sign_in);
            return;
        };
        let text = session.to_string();
        if keyring::put(&text) {
            let _ = fs::remove_file(&self.sign_in);
        } else if let Err(e) = private(&self.sign_in, text.as_bytes()) {
            eprintln!("niche: can't keep the sign-in: {e}");
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod keyring {
    use ::keyring::{Entry, Result};

    fn entry() -> Result<Entry> {
        Entry::new("io.github.coldvisionzz.niche", "session")
    }
    pub fn get() -> Option<String> {
        entry().and_then(|e| e.get_password()).ok()
    }
    pub fn put(text: &str) -> bool {
        entry().and_then(|e| e.set_password(text)).inspect_err(|e| eprintln!("niche: no keyring ({e}): the sign-in is kept in a file")).is_ok()
    }
    pub fn forget() {
        if let Ok(e) = entry() {
            let _ = e.delete_credential(); // most often there is none
        }
    }
}
#[cfg(target_os = "macos")]
mod keyring {
    pub fn get() -> Option<String> {
        None
    }
    pub fn put(_: &str) -> bool {
        false
    }
    pub fn forget() {}
}

/// A file that nobody else could ever read, not even while it is written.
fn private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let _ = fs::remove_file(path);
    let mut how = fs::OpenOptions::new();
    how.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600);
    how.open(path)?.write_all(bytes)
}
