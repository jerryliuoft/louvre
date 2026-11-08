use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::roots::{ensure_allowed, Roots};

const BATCH_SIZE: usize = 1000;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    /// Path relative to the root, always with forward slashes.
    pub path: String,
    /// Absolute path on disk.
    pub abs_path: String,
}

/// Walk `root` recursively and stream every file back in batches.
/// Returns the total number of files found.
#[tauri::command]
pub async fn scan_dir(
    root: String,
    on_batch: Channel<Vec<Entry>>,
    roots: State<'_, Roots>,
) -> Result<u64, String> {
    let root = ensure_allowed(&roots, &root)?;

    tauri::async_runtime::spawn_blocking(move || {
        let mut batch = Vec::with_capacity(BATCH_SIZE);
        let mut total = 0u64;

        for entry in jwalk::WalkDir::new(&root).sort(true).skip_hidden(true) {
            let Ok(entry) = entry else { continue };
            if !entry.file_type().is_file() {
                continue;
            }
            let abs = entry.path();
            let Ok(rel) = abs.strip_prefix(&root) else { continue };
            batch.push(Entry {
                name: entry.file_name().to_string_lossy().into_owned(),
                path: rel.to_string_lossy().replace('\\', "/"),
                abs_path: abs.to_string_lossy().into_owned(),
            });
            total += 1;
            if batch.len() >= BATCH_SIZE {
                on_batch
                    .send(std::mem::take(&mut batch))
                    .map_err(|e| e.to_string())?;
            }
        }
        if !batch.is_empty() {
            on_batch.send(batch).map_err(|e| e.to_string())?;
        }
        Ok(total)
    })
    .await
    .map_err(|e| e.to_string())?
}
