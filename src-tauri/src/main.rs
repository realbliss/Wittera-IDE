#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod api;
mod computer;
mod github;
mod mcp;
mod shell;
mod workspace;
use tauri::Manager;
#[cfg(feature = "preview")]
mod preview;
fn main() {
    #[cfg(feature = "preview")]
    if std::env::args().any(|a| a == "--fixture-window") {
        preview::test_window();
        return;
    }
    tauri::Builder::default()
        .setup(|app| {
            #[cfg(not(feature = "preview"))]
            let data = app.path().app_local_data_dir()?;
            #[cfg(not(feature = "preview"))]
            if !data.exists() {
                let previous = app.path().local_data_dir()?.join("dev.orbit.ide");
                std::fs::create_dir_all(&data)?;
                for file in ["connections.json", "workspace.txt"] {
                    if previous.join(file).is_file() {
                        std::fs::copy(previous.join(file), data.join(file))?;
                    }
                }
            }
            #[cfg(feature = "preview")]
            let data = std::env::current_dir()?
                .join(".tools")
                .join(if preview::chat_test() {
                    "test-chat"
                } else {
                    "test-workspace"
                });
            #[cfg(feature = "preview")]
            if preview::chat_test() {
                preview::fixture(&data)?;
            }
            let root = workspace::startup(&data).map_err(std::io::Error::other)?;
            app.manage(workspace::Workspace(std::sync::Mutex::new(root)));
            app.manage(api::Vault(
                data.join("connections.json"),
                Default::default(),
            ));
            app.manage(api::Request::default());
            app.manage(computer::Computer::default());
            app.manage(mcp::Hub(data.join("tools.dat"), Default::default()));
            app.manage(shell::Shell::default());
            let window = app.get_webview_window("main").unwrap();
            #[cfg(feature = "preview")]
            preview::capture(window.clone());
            if let Some(monitor) = window.current_monitor()? {
                let size = monitor
                    .work_area()
                    .size
                    .to_logical::<f64>(monitor.scale_factor());
                if size.width < 1500.0 || size.height < 945.0 {
                    window.maximize()?;
                }
            }
            Ok(())
        })
        .on_window_event(|w, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                w.state::<shell::Shell>().stop();
            }
        })
        .invoke_handler(tauri::generate_handler![
            computer::computer_windows,
            computer::computer_capture,
            computer::computer_plan,
            computer::computer_stop,
            computer::computer_act,
            github::github,
            mcp::mcp,
            api::discover_local,
            github::clone_repo,
            workspace::current,
            workspace::choose,
            workspace::listing,
            workspace::read_file,
            workspace::write_file,
            workspace::search,
            workspace::git_status,
            api::profiles,
            api::save_profile,
            api::delete_profile,
            api::check_profile,
            api::complete,
            api::cancel,
            shell::execute,
            shell::stop_shell
        ])
        .run(tauri::generate_context!())
        .expect("Wittera");
}
