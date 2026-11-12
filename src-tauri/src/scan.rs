use serde::Serialize;
use tauri::State;

use crate::roots::{ensure_allowed, Roots};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    /// Path relative to the root, always with forward slashes.
    pub path: String,
    /// Absolute path on disk.
    pub abs_path: String,
}

/// Walk `root` recursively and return every file in it.
///
/// The list is returned as the command's result rather than streamed over a
/// channel: channel messages can reach the webview after the command resolves,
/// which made the frontend sometimes see (and cache) an empty folder.
#[tauri::command]
pub async fn scan_dir(root: String, roots: State<'_, Roots>) -> Result<Vec<Entry>, String> {
    let root = ensure_allowed(&roots, &root)?;

    tauri::async_runtime::spawn_blocking(move || {
        jwalk::WalkDir::new(&root)
            .sort(true)
            .skip_hidden(true)
            .into_iter()
            .filter_map(Result::ok)
            .filter(|entry| entry.file_type().is_file())
            .filter_map(|entry| {
                let abs = entry.path();
                let rel = abs.strip_prefix(&root).ok()?;
                Some(Entry {
                    name: entry.file_name().to_string_lossy().into_owned(),
                    path: rel.to_string_lossy().replace('\\', "/"),
                    abs_path: abs.to_string_lossy().into_owned(),
                })
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}
