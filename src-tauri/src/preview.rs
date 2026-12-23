//! Feature-gated visual smoke test. Capture this app's own demo WebView only.
use webview2_com::{
    CapturePreviewCompletedHandler,
    Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
};
use windows::{
    core::HSTRING,
    Win32::{
        System::Com::{STGM_CREATE, STGM_SHARE_EXCLUSIVE, STGM_WRITE},
        UI::Shell::SHCreateStreamOnFileEx,
    },
};

// The preview may only enumerate the child it created for this smoke test.
pub static INPUT_SENT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static FIXTURE_PID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
pub fn fixture_pid() -> u32 {
    FIXTURE_PID.load(std::sync::atomic::Ordering::SeqCst)
}
pub fn test_window() {
    use std::ptr::null_mut;
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    unsafe {
        let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
        let name: Vec<u16> = "Wittera Demo\0".encode_utf16().collect();
        let hwnd = CreateWindowExW(
            0,
            class.as_ptr(),
            name.as_ptr(),
            WS_OVERLAPPEDWINDOW | WS_VISIBLE,
            100,
            100,
            440,
            230,
            null_mut(),
            null_mut(),
            null_mut(),
            null_mut(),
        );
        if hwnd.is_null() {
            std::process::exit(5)
        }
        let button_class: Vec<u16> = "BUTTON\0".encode_utf16().collect();
        let button = CreateWindowExW(
            0,
            button_class.as_ptr(),
            name.as_ptr(),
            WS_CHILD | WS_VISIBLE,
            42,
            38,
            328,
            110,
            hwnd,
            null_mut(),
            null_mut(),
            null_mut(),
        );
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        SetTimer(hwnd, 4971, 40_000, None);
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            if msg.message == WM_LBUTTONUP && msg.hwnd == button {
                return;
            }
            if msg.hwnd == hwnd
                && ((msg.message == WM_TIMER && msg.wParam == 4971) || msg.message == WM_CLOSE)
            {
                break;
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        std::process::exit(6);
    }
}
fn vision_fixture(listener: std::net::TcpListener) -> std::io::Result<()> {
    use std::io::{BufRead, Read, Write};
    let (mut socket, _) = listener.accept()?;
    socket.set_read_timeout(Some(std::time::Duration::from_secs(8)))?;
    let mut reader = std::io::BufReader::new(&socket);
    let mut length = 0;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line.trim().is_empty() {
            break;
        }
        if let Some(size) = line.to_lowercase().strip_prefix("content-length:") {
            length = size.trim().parse::<usize>().unwrap()
        }
    }
    assert!(length > 0 && length < 1_000_000);
    let mut data = vec![0; length];
    reader.read_exact(&mut data)?;
    let v: serde_json::Value = serde_json::from_slice(&data)?;
    assert!(!v["stream"].as_bool().unwrap());
    assert!(v["messages"][1]["content"][1]["image_url"]["url"]
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));
    let body=serde_json::json!({"choices":[{"message":{"content":r#"{"kind":"click","x":205,"y":94}"#}}]}).to_string();
    write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",body.len())
}
pub fn chat_test() -> bool {
    std::env::args().any(|a| a == "--test-chat")
}
pub fn fixture(folder: &std::path::Path) -> std::io::Result<()> {
    use std::{
        io::{Read, Write},
        net::TcpListener,
    };
    let mut child = std::process::Command::new(std::env::current_exe()?)
        .arg("--fixture-window")
        .spawn()?;
    FIXTURE_PID.store(child.id(), std::sync::atomic::Ordering::SeqCst);
    std::thread::spawn(move || {
        if child.wait().is_ok_and(|s| s.success()) {
            FIXTURE_PID.store(0, std::sync::atomic::Ordering::SeqCst);
        }
    });
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let profile = serde_json::json!([{"id":"test","name":"Тест","endpoint":format!("http://{}/v1",listener.local_addr()?),"model":"test-local"}]);
    std::fs::create_dir_all(folder)?;
    std::fs::write(folder.join("connections.json"), profile.to_string())?;
    std::thread::spawn(move || {
        if let Ok((mut socket, _)) = listener.accept() {
            let mut data = [0; 16000];
            let _ = socket.read(&mut data);
            let _ = socket.write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n",
            );
            let _ = socket.write_all(
                "data: {\"choices\":[{\"delta\":{\"content\":\"Проверка \"}}]}\n\n".as_bytes(),
            );
            std::thread::sleep(std::time::Duration::from_millis(1300));
            let _=socket.write_all("data: {\"choices\":[{\"delta\":{\"content\":\"таймера завершена.\"}}]}\n\ndata: [DONE]\n\n".as_bytes());
        }
        let _ = vision_fixture(listener);
    });
    Ok(())
}
pub fn capture(window: tauri::WebviewWindow) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        use tauri::Manager;
        let app = window.app_handle().clone();
        let base = std::env::current_dir().unwrap().join(".tools");
        let normal = [
            (
                "preview",
                r#"document.querySelector('.designTrigger').click();setTimeout(()=>document.querySelector('[data-design-option="atlas"]').click(),30);if(document.documentElement.dataset.theme==='night')document.querySelector('.layout button').click()"#,
            ),
            (
                "night",
                r#"document.querySelector('.layout button').click()"#,
            ),
            (
                "console",
                r#"document.querySelector('.designTrigger').click();setTimeout(()=>document.querySelector('[data-design-option="console"]').click(),30)"#,
            ),
            (
                "console-light",
                r#"document.querySelector('.layout button').click()"#,
            ),
            (
                "focus",
                r#"document.querySelector('.designTrigger').click();setTimeout(()=>document.querySelector('[data-design-option="focus"]').click(),30)"#,
            ),
            (
                "focus-night",
                r#"document.querySelector('.layout button').click()"#,
            ),
            (
                "classic-night",
                r#"document.querySelector('.designTrigger').click();setTimeout(()=>document.querySelector('[data-design-option="classic"]').click(),30)"#,
            ),
            (
                "classic",
                r#"document.querySelector('.layout button').click()"#,
            ),
            (
                "wittera",
                r#"document.querySelector('.designTrigger').click();setTimeout(()=>document.querySelector('[data-design-option="wittera"]').click(),30)"#,
            ),
            (
                "wittera-night",
                r#"document.querySelector('.layout button').click()"#,
            ),
            (
                "menu",
                r#"document.querySelector('.designTrigger').click()"#,
            ),
            (
                "menu-closed",
                r#"document.querySelector('.designTrigger').click()"#,
            ),
            (
                "atlas-again",
                r#"document.querySelector('.designTrigger').click();setTimeout(()=>document.querySelector('[data-design-option="atlas"]').click(),30)"#,
            ),
            (
                "agents",
                r#"document.querySelector('.agentHead button[title="Мои агенты"]').click()"#,
            ),
            (
                "mcp",
                r#"document.querySelector('.modalHead button').click();document.querySelector('.agentHead button[title="Инструменты MCP"]').click()"#,
            ),
            (
                "github",
                r#"document.querySelector('.modalHead button').click();document.querySelector('.rail button[title="GitHub"]').click()"#,
            ),
            (
                "models",
                r#"document.querySelector('.modalHead button').click();document.querySelector('.rail button[title="Модели и API-ключи"]').click()"#,
            ),
        ];
        let chat = [
            (
                "progress",
                r#"document.querySelector('.quick button').click();setTimeout(()=>document.querySelector('.send').click(),60)"#,
            ),
            ("completed", "void 0"),
            (
                "computer",
                r#"document.querySelector('.agentHead button[title="Управление компьютером"]').click()"#,
            ),
            (
                "computer-local",
                r#"{
                const sel=document.querySelector('.pcSelect select');
                if(sel.options.length===2 && sel.options[1].textContent.startsWith('Wittera Demo')){
                    sel.value=sel.options[1].value;sel.dispatchEvent(new Event('change',{bubbles:true}));
                    const area=document.querySelector('.computer textarea');
                    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,'Нажми на кнопку Wittera Demo');
                    area.dispatchEvent(new Event('input',{bubbles:true}));
                    setTimeout(()=>document.querySelector('.computer .actions .primary')?.click(),60);
                }
            }"#,
            ),
            (
                "computer-review",
                r#"document.querySelector('.pcShot') && document.querySelector('.computer .actions .primary')?.click()"#,
            ),
            (
                "computer-done",
                r#"if(document.querySelector('.pcReview strong')?.textContent==='Щелчок · x 205, y 94')document.querySelector('.computer .actions .primary')?.click()"#,
            ),
            (
                "computer-stop",
                r#"document.querySelector('.pcStop')?.click()"#,
            ),
            (
                "unsaved",
                r#"const editor=document.querySelector('.editor .cm-content');editor.focus();document.execCommand('insertText',false,'// unsaved');setTimeout(()=>document.querySelector('.windows button:last-child').click(),100)"#,
            ),
        ];
        let steps = if chat_test() {
            chat.as_slice()
        } else {
            normal.as_slice()
        };
        for &(name, script) in steps {
            if name == "computer-done" {
                let _ = window.set_focus();
                std::thread::sleep(std::time::Duration::from_millis(300));
            }
            window.eval(script).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(
                if matches!(name, "completed" | "computer-done" | "computer-review") {
                    1700
                } else {
                    520
                },
            ));
            let out = base.join(format!("{name}.png"));
            let (tx, rx) = std::sync::mpsc::channel();
            window
                .with_webview(move |webview| unsafe {
                    let stream = SHCreateStreamOnFileEx(
                        &HSTRING::from(out.as_os_str()),
                        (STGM_CREATE | STGM_WRITE | STGM_SHARE_EXCLUSIVE).0,
                        0,
                        true,
                        None,
                    )
                    .unwrap();
                    let done = CapturePreviewCompletedHandler::create(Box::new(move |result| {
                        result?;
                        let _ = tx.send(());
                        Ok(())
                    }));
                    webview
                        .controller()
                        .CoreWebView2()
                        .unwrap()
                        .CapturePreview(
                            COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                            &stream,
                            &done,
                        )
                        .unwrap();
                })
                .unwrap();
            if rx.recv_timeout(std::time::Duration::from_secs(8)).is_err() {
                app.exit(3);
                return;
            }
        }
        if chat_test() {
            if fixture_pid() != 0 || !INPUT_SENT.load(std::sync::atomic::Ordering::SeqCst) {
                app.exit(7);
                return;
            }
            window.eval("document.querySelector('.modal .secondary')?.click();setTimeout(()=>document.querySelector('.windows button:last-child').click(),180);setTimeout(()=>document.querySelector('.modal .primary')?.click(),400)").unwrap();
        } else {
            window.eval("document.querySelector('.modalHead button').click();document.querySelector('.layout button').click()").unwrap();
            std::thread::sleep(std::time::Duration::from_millis(300));
            // Drive the same titlebar button as the packaged app. A stuck process fails the test.
            window
                .eval("document.querySelector('.windows button:last-child').click()")
                .unwrap();
        }
        std::thread::sleep(std::time::Duration::from_secs(5));
        app.exit(4);
    });
}
