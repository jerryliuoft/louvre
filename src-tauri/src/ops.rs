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
/// Same-drive moves are an instant rename. Cross-drive moves copy with progress, then delete the source.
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
        let mut progress = Mover {
            done: 0,
            total,
            channel: Some(on_progress),
        };
        progress.send();
        move_entry(&src, &dest, &mut progress).map_err(|e| e.to_string())?;
        progress.done = progress.total;
        progress.send();
        Ok(to_string(&dest))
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
}

impl Mover {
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

fn move_entry(src: &Path, dest: &Path, progress: &mut Mover) -> io::Result<()> {
    if dest.exists() {
        if src.is_dir() && dest.is_dir() {
            // Merge folders entry by entry, then remove the emptied source.
            for entry in fs::read_dir(src)? {
                let entry = entry?;
                move_entry(&entry.path(), &dest.join(entry.file_name()), progress)?;
            }
            return fs::remove_dir(src);
        }
        // Name clash: keep both.
        return move_entry(src, &free_name(dest), progress);
    }

    match fs::rename(src, dest) {
        Ok(()) => {
            progress.advance(count_files(dest));
            Ok(())
        }
        Err(e) if is_cross_device(&e) => {
            if let Err(e) = copy_entry(src, dest, progress) {
                // Leave the source untouched; clean up the partial copy.
                let _ = if dest.is_dir() {
                    fs::remove_dir_all(dest)
                } else {
                    fs::remove_file(dest)
                };
                return Err(e);
            }
            if src.is_dir() {
                fs::remove_dir_all(src)
            } else {
                fs::remove_file(src)
            }
        }
        Err(e) => Err(e),
    }
}

fn copy_entry(src: &Path, dest: &Path, progress: &mut Mover) -> io::Result<()> {
    if src.is_dir() {
        fs::create_dir_all(dest)?;
        for entry in fs::read_dir(src)? {
            let entry = entry?;
            copy_entry(&entry.path(), &dest.join(entry.file_name()), progress)?;
        }
    } else {
        fs::copy(src, dest)?;
        progress.advance(1);
    }
    Ok(())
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
        let roots = Roots(std::sync::Mutex::new(vec![
            PathBuf::from(r"D:\Photos"),
            // Picked earlier as a move destination, now just a subfolder of the open root
            PathBuf::from(r"D:\Photos\Trips"),
        ]));
        assert!(ensure_inside_root(&roots, Path::new(r"D:\Photos\Trips")).is_ok());
        assert!(ensure_inside_root(&roots, Path::new(r"D:\Photos\Trips4")).is_ok());
        // The open root itself, and anything outside every root, stay off limits
        assert!(ensure_inside_root(&roots, Path::new(r"D:\Photos")).is_err());
        assert!(ensure_inside_root(&roots, Path::new(r"D:\Other")).is_err());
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

        let mut m = Mover {
            done: 0,
            total: count_files(&src),
            channel: None,
        };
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
        let mut m = Mover {
            done: 0,
            total: 1,
            channel: None,
        };
        move_entry(&base.join("x"), &base.join("y"), &mut m).unwrap();
        assert!(base.join("y/f.png").exists() && !base.join("x").exists());
        fs::remove_dir_all(&base).unwrap();
    }
}
