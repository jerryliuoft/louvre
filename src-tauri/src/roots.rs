//! Approved root folders.
//!
//! A folder becomes "approved" only when the user picks it in the native
//! folder dialog. Every command that touches the disk checks that its path is
//! inside an approved root, so the webview can never reach arbitrary paths.
//! The list is persisted so recent folders keep working after a restart.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Manager, Runtime};

const ROOTS_FILE: &str = "approved_roots.json";

#[derive(Default, Clone)]
pub struct Roots(pub Arc<Mutex<Vec<PathBuf>>>);

/// Test mode (debug builds only): `LOUVRE_TEST_ROOT` names a sample-media folder.
/// The folder picker returns it without showing a dialog, it is the only approved
/// root, and nothing is read from or written to the real approved-roots file.
pub fn test_root() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let dir = std::env::var_os("LOUVRE_TEST_ROOT")?;
    dunce::canonicalize(dir).ok().filter(|p| p.is_dir())
}

fn roots_file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    if test_root().is_some() {
        return None;
    }
    app.path().app_data_dir().ok().map(|d| d.join(ROOTS_FILE))
}

/// Load persisted roots and expose each one to the asset protocol.
pub fn load<R: Runtime>(app: &AppHandle<R>) -> Roots {
    let mut roots: Vec<PathBuf> = roots_file(app)
        .and_then(|f| fs::read_to_string(f).ok())
        .and_then(|s| serde_json::from_str::<Vec<PathBuf>>(&s).ok())
        .unwrap_or_default();
    roots.extend(test_root());
    roots.retain(|p| p.is_dir());
    for r in &roots {
        let _ = app.asset_protocol_scope().allow_directory(r, true);
    }
    Roots(Arc::new(Mutex::new(roots)))
}

/// Approve a folder the user just picked: persist it and allow the asset protocol to serve it.
pub fn approve<R: Runtime>(app: &AppHandle<R>, path: &Path) -> Result<PathBuf, String> {
    let canon = dunce::canonicalize(path).map_err(|e| e.to_string())?;
    if !canon.is_dir() {
        return Err(format!("Not a folder: {}", canon.display()));
    }
    app.asset_protocol_scope()
        .allow_directory(&canon, true)
        .map_err(|e| e.to_string())?;

    let state = app.state::<Roots>();
    let mut roots = state.0.lock().unwrap();
    if !roots.contains(&canon) {
        roots.push(canon.clone());
        if let Some(file) = roots_file(app) {
            if let Some(dir) = file.parent() {
                let _ = fs::create_dir_all(dir);
            }
            let _ = fs::write(file, serde_json::to_string(&*roots).unwrap_or_default());
        }
    }
    Ok(canon)
}

/// Resolve `path` and ensure it lives inside an approved root.
pub fn ensure_allowed(roots: &Roots, path: &str) -> Result<PathBuf, String> {
    let canon = dunce::canonicalize(path).map_err(|e| format!("{path}: {e}"))?;
    let roots = roots.0.lock().unwrap();
    if roots.iter().any(|r| canon.starts_with(r)) {
        Ok(canon)
    } else {
        Err(format!(
            "Access denied: {} is not inside a folder you opened",
            canon.display()
        ))
    }
}
