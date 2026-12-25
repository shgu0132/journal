mod vault_fs;
mod yubikey;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(vault_fs::VaultRoot::default())
        .invoke_handler(tauri::generate_handler![
            yubikey::yubikey_status,
            yubikey::yubikey_otp_respond,
            yubikey::yubikey_fido2_enroll,
            yubikey::yubikey_fido2_respond,
            vault_fs::vault_set_root,
            vault_fs::vault_clear_root,
            vault_fs::vault_read_text,
            vault_fs::vault_write_text_atomic,
            vault_fs::vault_list,
            vault_fs::vault_remove,
            vault_fs::vault_exists,
            vault_fs::vault_mkdirp,
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the journal app");
}
