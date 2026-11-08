use tauri::{AppHandle, Runtime, State};
use tauri_plugin_dialog::DialogExt;

use crate::roots::{approve, ensure_allowed, Roots};

/// Show the native folder picker. The chosen folder becomes an approved root.
#[tauri::command]
pub async fn pick_folder<R: Runtime>(app: AppHandle<R>) -> Result<Option<String>, String> {
    // Async commands run off the main thread, so the blocking dialog is safe here.
    let Some(picked) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let canon = approve(&app, &path)?;
    Ok(Some(canon.to_string_lossy().into_owned()))
}

/// Check that a previously opened folder is still approved and on disk.
#[tauri::command]
pub fn check_root(path: String, roots: State<'_, Roots>) -> Result<String, String> {
    let p = ensure_allowed(&roots, &path)?;
    if !p.is_dir() {
        return Err(format!("Folder no longer exists: {}", p.display()));
    }
    Ok(p.to_string_lossy().into_owned())
}

/// Open a file or folder with the OS default application.
#[tauri::command]
pub fn open_path(path: String, roots: State<'_, Roots>) -> Result<(), String> {
    let p = ensure_allowed(&roots, &path)?;
    tauri_plugin_opener::open_path(p, None::<&str>).map_err(|e| e.to_string())
}

/// Show a file or folder selected in Explorer / Finder / the file manager.
#[tauri::command]
pub fn reveal_path(path: String, roots: State<'_, Roots>) -> Result<(), String> {
    let p = ensure_allowed(&roots, &path)?;
    tauri_plugin_opener::reveal_item_in_dir(p).map_err(|e| e.to_string())
}
