mod media_server;
mod open;
mod ops;
mod roots;
mod scan;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let roots = roots::load(app.handle());
            let server = media_server::start(app.handle(), roots.clone());
            app.manage(roots);
            app.manage(server);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            media_server::media_server_info,
            open::pick_folder,
            open::check_root,
            open::open_parent,
            open::open_path,
            open::reveal_path,
            scan::scan_dir,
            ops::path_exists,
            ops::move_path,
            ops::delete_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Louvre");
}
