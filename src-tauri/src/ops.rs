//! Move and delete, done with the OS's own file operations.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::roots::{ensure_allowed, Roots};

#[derive(Serialize, Clone, Copy)]
pub struct Progress {
    pub done: u64,
    pub total: u64,
}

/// Rejects names that are empty, contain path separators, or are reserved.
fn validate_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    let bad_chars = ['/', '\\', ':', '*', '?', '"', '<', '>', '|'];
    if name.is_empty() || name == "." || name == ".." || name.contains(bad_chars) {
        return Err(format!("\"{name}\" is not a valid name"));
    }
    Ok(name)
}

/// Moves and deletes must target something *inside* an approved root, never a root itself.
///
/// Checking "strictly inside some root" (rather than "not on the roots list") matters because
/// every folder ever picked in the dialog is approved, including move destinations: a folder
/// picked once can later be an ordinary subfolder of the folder that's open, and must stay movable.
fn ensure_inside_root(roots: &Roots, path: &Path) -> Result<(), String> {
    let inside = roots
        .0
        .lock()
        .unwrap()
        .iter()
        .any(|r| path != r && path.starts_with(r));
    if !inside {
        return Err("You can't move or delete the folder you opened".into());
    }
    Ok(())
}

fn to_string(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

/// Does `name` already exist inside `dir`?
#[tauri::command]
pub fn path_exists(dir: String, name: String, roots: State<'_, Roots>) -> Result<bool, String> {
    let dir = ensure_allowed(&roots, &dir)?;
    Ok(dir.join(validate_name(&name)?).exists())
}

/// Move a file or folder into `dest_dir`, optionally under a new name.
/// Same-drive moves are an instant rename. Cross-drive moves go file by file (copy, then delete the
/// original), so a file never ends up in both places. Files that are in use stay in the source and
/// are reported in the error.
/// If a folder of the same name exists, contents are merged; clashing files are kept as "name (1).ext".
#[tauri::command]
pub async fn move_path(
    src: String,
    dest_dir: String,
    new_name: Option<String>,
    on_progress: Channel<Progress>,
    roots: State<'_, Roots>,
) -> Result<String, String> {
    let src = ensure_allowed(&roots, &src)?;
    ensure_inside_root(&roots, &src)?;
    let dest_dir = ensure_allowed(&roots, &dest_dir)?;
    if !dest_dir.is_dir() {
        return Err(format!(
            "Destination is not a folder: {}",
            dest_dir.display()
        ));
    }
    let name = match &new_name {
        Some(n) => validate_name(n)?.to_string(),
        None => src
            .file_name()
            .ok_or("Source has no name")?
            .to_string_lossy()
            .into_owned(),
    };
    let dest = dest_dir.join(&name);
    if dest == src {
        return Ok(to_string(&dest));
    }
    if dest.starts_with(&src) {
        return Err("Can't move a folder into itself".into());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let total = count_files(&src);
        let mut progress = Mover::new(total, Some(on_progress));
        progress.send();
        move_entry(&src, &dest, &mut progress).map_err(|e| e.to_string())?;
        progress.done = progress.total;
        progress.send();
        match progress.left_behind_message() {
            Some(message) => Err(message),
            None => Ok(to_string(&dest)),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Delete a file or folder: to the Recycle Bin by default, or permanently.
#[tauri::command]
pub async fn delete_path(
    path: String,
    permanent: bool,
    roots: State<'_, Roots>,
) -> Result<(), String> {
    let p = ensure_allowed(&roots, &path)?;
    ensure_inside_root(&roots, &p)?;
    tauri::async_runtime::spawn_blocking(move || {
        if permanent {
            if p.is_dir() {
                fs::remove_dir_all(&p)
            } else {
                fs::remove_file(&p)
            }
            .map_err(|e| e.to_string())
        } else {
            trash::delete(&p).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

struct Mover {
    done: u64,
    total: u64,
    channel: Option<Channel<Progress>>,
    /// Items that could not be moved and stayed in the source (usually open in another program).
    left_behind: Vec<PathBuf>,
}

impl Mover {
    fn new(total: u64, channel: Option<Channel<Progress>>) -> Self {
        Mover {
            done: 0,
            total,
            channel,
            left_behind: Vec::new(),
        }
    }
    /// What to tell the user when some items stayed in the source, or None if everything moved.
    fn left_behind_message(&self) -> Option<String> {
        let count = self.left_behind.len();
        if count == 0 {
            return None;
        }
        let names: Vec<String> = self
            .left_behind
            .iter()
            .take(3)
            .map(|p| {
                p.file_name()
                    .unwrap_or(p.as_os_str())
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        let more = if count > names.len() { ", ..." } else { "" };
        Some(format!(
            "{count} item(s) are in use or protected and were left where they were (not copied): {}{more}. Everything else was moved.",
            names.join(", ")
        ))
    }
    fn send(&self) {
        if let Some(c) = &self.channel {
            let _ = c.send(Progress {
                done: self.done,
                total: self.total,
            });
        }
    }
    fn advance(&mut self, n: u64) {
        self.done += n;
        self.send();
    }
}

fn count_files(p: &Path) -> u64 {
    if p.is_dir() {
        fs::read_dir(p)
            .map(|rd| rd.flatten().map(|e| count_files(&e.path())).sum())
            .unwrap_or(0)
    } else {
        1
    }
}

fn is_cross_device(e: &io::Error) -> bool {
    // Windows: ERROR_NOT_SAME_DEVICE (17). Unix: EXDEV (18).
    matches!(e.raw_os_error(), Some(17) if cfg!(windows))
        || matches!(e.raw_os_error(), Some(18) if cfg!(unix))
}

/// "photo.jpg" -> "photo (1).jpg", "photo (2).jpg", ... until the name is free.
fn free_name(dest: &Path) -> PathBuf {
    let parent = dest.parent().unwrap_or(Path::new(""));
    let stem = dest
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext = dest
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    (1..)
        .map(|i| parent.join(format!("{stem} ({i}){ext}")))
        .find(|p| !p.exists())
        .unwrap()
}

/// Windows refuses to move or delete a file that a program has open (sharing violation), and
/// reports "access denied" for a folder with an open file inside it or for a read-only file.
fn is_in_use(e: &io::Error) -> bool {
    cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32))
}

/// Runs `op`, retrying briefly while the target is in use: Louvre's own video player can keep
/// a file open for a moment after it stops showing it.
fn retry_in_use<T>(mut op: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    let mut tries = 0;
    loop {
        match op() {
            Err(e) if is_in_use(&e) && tries < 3 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            result => return result,
        }
    }
}

/// Deletes a source file after it was copied, clearing a read-only flag if that is in the way.
fn remove_source_file(src: &Path) -> io::Result<()> {
    let Err(e) = retry_in_use(|| fs::remove_file(src)) else {
        return Ok(());
    };
    let mut permissions = fs::metadata(src)?.permissions();
    if !permissions.readonly() {
        return Err(e);
    }
    #[allow(clippy::permissions_set_readonly_false)]
    permissions.set_readonly(false);
    fs::set_permissions(src, permissions)?;
    fs::remove_file(src)
}

/// Moves `src` to `dest`. A file is never left in both places: whatever can't be moved (in use,
/// protected) stays in the source only and is recorded in `progress.left_behind`.
fn move_entry(src: &Path, dest: &Path, progress: &mut Mover) -> io::Result<()> {
    if dest.exists() {
        if src.is_dir() && dest.is_dir() {
            // Merge folders entry by entry, then remove the emptied source.
            return move_children(src, dest, progress);
        }
        // Name clash: keep both.
        return move_entry(src, &free_name(dest), progress);
    }

    match retry_in_use(|| fs::rename(src, dest)) {
        Ok(()) => {
            progress.advance(count_files(dest));
            Ok(())
        }
        // A folder that can't be renamed in one go (another drive, or a file inside is open)
        // is moved one entry at a time instead.
        Err(e) if src.is_dir() && (is_cross_device(&e) || is_in_use(&e)) => {
            fs::create_dir_all(dest)?;
            move_children(src, dest, progress)
        }
        Err(e) if is_cross_device(&e) => copy_then_remove(src, dest, progress),
        Err(e) if is_in_use(&e) => {
            progress.left_behind.push(src.to_path_buf());
            Ok(())
        }
        Err(e) => Err(e),
    }
}

/// Moves everything inside `src` into the existing folder `dest`, then removes `src` if it
/// ended up empty.
fn move_children(src: &Path, dest: &Path, progress: &mut Mover) -> io::Result<()> {
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        move_entry(&entry.path(), &dest.join(entry.file_name()), progress)?;
    }
    if let Err(e) = retry_in_use(|| fs::remove_dir(src)) {
        // A folder that still holds a left-behind file has to stay; that's already recorded.
        let holds_leftovers = progress.left_behind.iter().any(|p| p.starts_with(src));
        if !holds_leftovers {
            if !is_in_use(&e) {
                return Err(e);
            }
            progress.left_behind.push(src.to_path_buf());
        }
    }
    Ok(())
}

/// Cross-drive move of one file: copy it, then delete the original. If the original can't be
/// deleted, the copy is removed again so the file exists exactly once.
fn copy_then_remove(src: &Path, dest: &Path, progress: &mut Mover) -> io::Result<()> {
    if let Err(e) = fs::copy(src, dest) {
        let _ = fs::remove_file(dest); // a partial copy
        return Err(e);
    }
    match remove_source_file(src) {
        Ok(()) => {
            progress.advance(1);
            Ok(())
        }
        Err(e) => {
            fs::remove_file(dest)?;
            if is_in_use(&e) {
                progress.left_behind.push(src.to_path_buf());
                Ok(())
            } else {
                Err(e)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_names() {
        assert!(validate_name("ok.jpg").is_ok());
        for bad in ["", " ", ".", "..", "a/b", "a\\b", "c:", "x?"] {
            assert!(validate_name(bad).is_err(), "{bad:?} should be rejected");
        }
    }

    #[test]
    fn approved_subfolders_can_still_be_moved() {
        let base = PathBuf::from("root");
        let photos = base.join("Photos");
        let trips = photos.join("Trips");
        let roots = Roots(std::sync::Arc::new(std::sync::Mutex::new(vec![
            photos.clone(),
            // Picked earlier as a move destination, now just a subfolder of the open root
            trips.clone(),
        ])));
        assert!(ensure_inside_root(&roots, &trips).is_ok());
        assert!(ensure_inside_root(&roots, &trips.join("2024")).is_ok());
        // The open root itself, and anything outside every root, stay off limits
        assert!(ensure_inside_root(&roots, &photos).is_err());
        assert!(ensure_inside_root(&roots, &base.join("Other")).is_err());
    }

    #[test]
    fn free_name_suffixes() {
        let dir = std::env::temp_dir().join(format!("louvre_test_{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.jpg");
        fs::write(&f, b"x").unwrap();
        assert_eq!(free_name(&f), dir.join("a (1).jpg"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn move_merges_folders_and_keeps_clashing_files() {
        let base = std::env::temp_dir().join(format!("louvre_move_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let src = base.join("src/album");
        let dest_parent = base.join("dest");
        fs::create_dir_all(src.join("sub")).unwrap();
        fs::create_dir_all(dest_parent.join("album")).unwrap();
        fs::write(src.join("a.jpg"), b"new").unwrap();
        fs::write(src.join("sub/b.jpg"), b"b").unwrap();
        fs::write(dest_parent.join("album/a.jpg"), b"old").unwrap();

        let mut m = Mover::new(count_files(&src), None);
        assert_eq!(m.total, 2);
        move_entry(&src, &dest_parent.join("album"), &mut m).unwrap();

        assert!(!src.exists());
        assert_eq!(fs::read(dest_parent.join("album/a.jpg")).unwrap(), b"old");
        assert_eq!(
            fs::read(dest_parent.join("album/a (1).jpg")).unwrap(),
            b"new"
        );
        assert!(dest_parent.join("album/sub/b.jpg").exists());
        assert_eq!(m.done, 2);
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn move_renames_when_destination_free() {
        let base = std::env::temp_dir().join(format!("louvre_mv2_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("x")).unwrap();
        fs::write(base.join("x/f.png"), b"1").unwrap();
        let mut m = Mover::new(1, None);
        move_entry(&base.join("x"), &base.join("y"), &mut m).unwrap();
        assert!(base.join("y/f.png").exists() && !base.join("x").exists());
        assert!(m.left_behind_message().is_none());
        fs::remove_dir_all(&base).unwrap();
    }

    /// Opens a file the way a video player does: others may read it, but not delete or move it.
    #[cfg(windows)]
    fn hold_open(path: &Path) -> fs::File {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ: u32 = 1;
        fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(path)
            .unwrap()
    }

    /// Every file name under `dir`, relative to it, with forward slashes.
    #[cfg(windows)]
    fn files_under(dir: &Path) -> Vec<String> {
        let mut found = Vec::new();
        let mut pending = vec![dir.to_path_buf()];
        while let Some(d) = pending.pop() {
            for entry in fs::read_dir(d).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    pending.push(path);
                } else {
                    let rel = path.strip_prefix(dir).unwrap().to_string_lossy();
                    found.push(rel.replace('\\', "/"));
                }
            }
        }
        found.sort();
        found
    }

    #[cfg(windows)]
    #[test]
    fn folder_with_a_file_in_use_moves_the_rest_and_duplicates_nothing() {
        let base = std::env::temp_dir().join(format!("louvre_inuse_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let src = base.join("src/album");
        let dest = base.join("dest/album");
        fs::create_dir_all(src.join("sub/deeper")).unwrap();
        fs::create_dir_all(base.join("dest")).unwrap();
        for f in ["a.jpg", "sub/playing.mp4", "sub/c.jpg", "sub/deeper/d.jpg"] {
            fs::write(src.join(f), f).unwrap();
        }

        let mut m = Mover::new(count_files(&src), None);
        let playing = hold_open(&src.join("sub/playing.mp4"));
        move_entry(&src, &dest, &mut m).unwrap();
        drop(playing);

        // Everything that could move did; the open file stayed, and only in the source
        assert_eq!(
            files_under(&dest),
            ["a.jpg", "sub/c.jpg", "sub/deeper/d.jpg"]
        );
        assert_eq!(files_under(&src), ["sub/playing.mp4"]);
        assert_eq!(m.left_behind, [src.join("sub/playing.mp4")]);
        assert!(m.left_behind_message().unwrap().contains("playing.mp4"));
        fs::remove_dir_all(&base).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn cross_drive_copy_is_undone_when_the_original_cannot_be_deleted() {
        let base = std::env::temp_dir().join(format!("louvre_copy_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let (src, dest) = (base.join("playing.mp4"), base.join("copy.mp4"));
        fs::write(&src, b"video").unwrap();

        let mut m = Mover::new(1, None);
        let playing = hold_open(&src);
        copy_then_remove(&src, &dest, &mut m).unwrap();
        drop(playing);

        assert!(src.exists(), "the original must stay");
        assert!(!dest.exists(), "the copy must be removed again");
        assert_eq!(m.left_behind, [src.as_path()]);
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn cross_drive_copy_moves_read_only_files() {
        let base = std::env::temp_dir().join(format!("louvre_ro_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let (src, dest) = (base.join("locked.jpg"), base.join("moved.jpg"));
        fs::write(&src, b"photo").unwrap();
        let mut permissions = fs::metadata(&src).unwrap().permissions();
        permissions.set_readonly(true);
        fs::set_permissions(&src, permissions).unwrap();

        let mut m = Mover::new(1, None);
        copy_then_remove(&src, &dest, &mut m).unwrap();

        assert!(!src.exists() && dest.exists());
        assert!(m.left_behind.is_empty());
        // The copy inherits the read-only flag; clear it so the cleanup can delete it
        let mut permissions = fs::metadata(&dest).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
        fs::set_permissions(&dest, permissions).unwrap();
        fs::remove_dir_all(&base).unwrap();
    }
}
