use std::fs::{self, File};
use std::io;
use std::path::Path;
use tempfile::TempDir;

// The OS releases the lock after a crash. Another process never has to
// guess whether a particular instance of the player is still active.
pub(super) struct Scratch {
    _owner: File,
    dir: TempDir,
}

impl Scratch {
    pub fn open(root: &Path) -> io::Result<Self> {
        fs::create_dir_all(root)?;
        for entry in fs::read_dir(root)?.flatten() {
            if entry.file_name().to_string_lossy().starts_with("capture-")
                && entry.file_type().is_ok_and(|t| t.is_dir())
            {
                clean_abandoned(&entry.path());
            }
        }
        let dir = tempfile::Builder::new().prefix("capture-").tempdir_in(root)?;
        // Publish the marker only after acquiring its lock.
        let marker = dir.path().join("creating");
        let owner = File::create_new(&marker)?;
        owner.try_lock()?;
        fs::rename(marker, dir.path().join("owner.lock"))?;
        Ok(Self { _owner: owner, dir })
    }

    pub fn path(&self) -> &Path { self.dir.path() }
}

fn clean_abandoned(dir: &Path) {
    let marker = dir.join("owner.lock");
    let Ok(owner) = File::options().read(true).write(true).open(&marker) else { return };
    if owner.try_lock().is_err() { return; }
    let Ok(files) = fs::read_dir(dir) else { return };
    for entry in files.flatten() {
        if entry.file_name().to_string_lossy().starts_with("audio-")
            && entry.file_type().is_ok_and(|t| t.is_file())
            && fs::remove_file(entry.path()).is_err()
        {
            return;
        }
    }
    drop(owner);
    let _ = fs::remove_file(marker);
    let _ = fs::remove_dir(dir);
}

#[cfg(test)]
#[test]
fn cleanup_skips_live_instances_and_unrelated_directories() {
    let root = tempfile::tempdir().unwrap();
    let live = Scratch::open(root.path()).unwrap();
    let file = live.path().join("audio-live.wav");
    fs::write(&file, b"fixture").unwrap();
    let abandoned = root.path().join("capture-orphan");
    fs::create_dir(&abandoned).unwrap();
    fs::write(abandoned.join("owner.lock"), b"").unwrap();
    fs::write(abandoned.join("audio-test.wav"), b"fixture").unwrap();
    let other = root.path().join("capture-other");
    fs::create_dir(&other).unwrap();
    fs::write(other.join("audio-other.wav"), b"other").unwrap();
    let _next = Scratch::open(root.path()).unwrap();
    assert!(file.exists());
    assert!(!abandoned.exists());
    assert!(other.join("audio-other.wav").exists());
}
