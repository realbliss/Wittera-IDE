//! Windows adapter. Only the chosen window's client surface can be sampled.
use super::{Action, Target};
use crate::workspace::{err, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    mem::{size_of, zeroed},
    ptr::null_mut,
    thread::sleep,
    time::Duration,
};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, POINT, RECT},
    Graphics::Gdi::*,
    Storage::Xps::{PrintWindow, PW_CLIENTONLY},
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};
const STALE: &str = "Окно изменилось или недоступно. Обновите снимок.";
const LOST: &str = "Не удалось подтвердить фокус окна. Откройте его и повторите шаг.";
fn target(hwnd: HWND) -> Option<Target> {
    unsafe {
        let mut pid = 0;
        let mut affinity = 0;
        if IsWindowVisible(hwnd) == 0
            || IsIconic(hwnd) != 0
            || GetWindowThreadProcessId(hwnd, &mut pid) == 0
            || pid == std::process::id()
            || GetAncestor(hwnd, GA_ROOT) != hwnd
            || IsHungAppWindow(hwnd) != 0
            || GetWindowDisplayAffinity(hwnd, &mut affinity) != 0 && affinity != WDA_NONE
        {
            return None;
        }
        #[cfg(feature = "preview")]
        if pid != crate::preview::fixture_pid() {
            return None;
        }
        let mut name = [0u16; 512];
        let count = GetWindowTextW(hwnd, name.as_mut_ptr(), name.len() as i32);
        if count <= 0 {
            return None;
        }
        Some(Target {
            handle: hwnd as usize,
            pid,
            title: String::from_utf16_lossy(&name[..count as usize]),
        })
    }
}
pub fn windows() -> Vec<Target> {
    unsafe extern "system" fn collect(hwnd: HWND, data: LPARAM) -> i32 {
        if let Some(item) = target(hwnd) {
            (*(data as *mut Vec<Target>)).push(item);
        }
        1
    }
    let mut list = Vec::new();
    unsafe {
        EnumWindows(Some(collect), &mut list as *mut Vec<Target> as LPARAM);
    }
    list
}
fn geometry(item: &Target) -> Result<(u32, u32)> {
    let hwnd = item.handle as HWND;
    if target(hwnd).as_ref() != Some(item) {
        return Err(STALE.into());
    }
    unsafe {
        let mut rect: RECT = zeroed();
        if GetClientRect(hwnd, &mut rect) == 0 || rect.right <= 0 || rect.bottom <= 0 {
            return Err(STALE.into());
        }
        if i64::from(rect.right) * i64::from(rect.bottom) > 16_777_216 {
            return Err("Уменьшите окно до 16 мегапикселей".into());
        }
        Ok((rect.right as u32, rect.bottom as u32))
    }
}
fn encode(w: u32, h: u32, rgb: &[u8]) -> Result<String> {
    let mut buf = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut buf, w, h);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder.write_header().map_err(err)?;
        writer.write_image_data(rgb).map_err(err)?;
        writer.finish().map_err(err)?;
    }
    if buf.len() > 8 * 1024 * 1024 {
        return Err("Снимок больше 8 МБ. Уменьшите окно.".into());
    }
    Ok(format!("data:image/png;base64,{}", STANDARD.encode(buf)))
}
// Keep GDI handles on the worker thread and release them on every return path.
struct Surface {
    dc: HDC,
    bitmap: HBITMAP,
    old: HGDIOBJ,
}
impl Drop for Surface {
    fn drop(&mut self) {
        unsafe {
            if !self.old.is_null() {
                SelectObject(self.dc, self.old);
            }
            DeleteDC(self.dc);
            if !self.bitmap.is_null() {
                DeleteObject(self.bitmap);
            }
        }
    }
}
fn pixels(hwnd: HWND, w: u32, h: u32) -> Result<Vec<u8>> {
    let unavailable = "Не удалось получить снимок этого окна. Выберите другое.";
    unsafe {
        let dc = CreateCompatibleDC(null_mut());
        if dc.is_null() {
            return Err(unavailable.into());
        }
        let mut surface = Surface {
            dc,
            bitmap: null_mut(),
            old: null_mut(),
        };
        let mut info: BITMAPINFO = zeroed();
        info.bmiHeader.biSize = size_of::<BITMAPINFOHEADER>() as u32;
        info.bmiHeader.biWidth = w as i32;
        info.bmiHeader.biHeight = -(h as i32);
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        let mut ptr = null_mut();
        surface.bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut ptr, null_mut(), 0);
        if surface.bitmap.is_null() || ptr.is_null() {
            return Err(unavailable.into());
        }
        surface.old = SelectObject(dc, surface.bitmap);
        let len = (w * h * 4) as usize;
        std::ptr::write_bytes(ptr as *mut u8, 0, len);
        // PW_RENDERFULLCONTENT also requests client drawing from composited apps.
        if surface.old.is_null()
            || PrintWindow(hwnd, dc, PW_CLIENTONLY | 0x02) == 0
            || GdiFlush() == 0
        {
            return Err(unavailable.into());
        }
        let bytes = std::slice::from_raw_parts(ptr as *const u8, len);
        let mut rgb = Vec::with_capacity(len / 4 * 3);
        for px in bytes.chunks_exact(4) {
            rgb.extend_from_slice(&[px[2], px[1], px[0]])
        }
        if rgb.chunks_exact(3).all(|p| p == &rgb[..3]) {
            return Err("Окно вернуло пустой кадр. Выберите другое окно.".into());
        }
        Ok(rgb)
    }
}
pub fn capture(item: &Target) -> Result<(u32, u32, String)> {
    let (w, h) = geometry(item)?;
    let rgb = pixels(item.handle as HWND, w, h)?;
    if geometry(item)? != (w, h) {
        return Err(STALE.into());
    }
    Ok((w, h, encode(w, h, &rgb)?))
}
fn key(vk: u16, scan: u16, flags: u32) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}
fn mouse(flags: u32, delta: i32) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: 0,
                dy: 0,
                mouseData: delta as u32,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}
fn virtual_key(name: &str) -> Result<(u16, bool)> {
    Ok((
        match name {
            "Enter" => VK_RETURN,
            "Tab" => VK_TAB,
            "Escape" => VK_ESCAPE,
            "Space" => VK_SPACE,
            "Backspace" => VK_BACK,
            "Delete" => VK_DELETE,
            "Home" => VK_HOME,
            "End" => VK_END,
            "Left" => VK_LEFT,
            "Right" => VK_RIGHT,
            "Up" => VK_UP,
            "Down" => VK_DOWN,
            "PageUp" => VK_PRIOR,
            "PageDown" => VK_NEXT,
            "Ctrl+A" | "Ctrl+F" | "Ctrl+S" | "Ctrl+Z" | "Ctrl+Y" => name.as_bytes()[5] as u16,
            _ => return Err("Недоступная клавиша".into()),
        },
        name.starts_with("Ctrl+"),
    ))
}
pub fn inputs(action: &Action) -> Result<Vec<INPUT>> {
    let mut events = vec![];
    match action {
        Action::Click { .. } | Action::DoubleClick { .. } | Action::RightClick { .. } => {
            let (down, up) = if matches!(action, Action::RightClick { .. }) {
                (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP)
            } else {
                (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP)
            };
            events.extend([mouse(down, 0), mouse(up, 0)]);
            if matches!(action, Action::DoubleClick { .. }) {
                events.extend([mouse(down, 0), mouse(up, 0)]);
            }
        }
        Action::Scroll { steps, .. } if (1..=8).contains(&steps.unsigned_abs()) => {
            events.push(mouse(MOUSEEVENTF_WHEEL, 120 * steps))
        }
        Action::Type { text }
            if !text.is_empty()
                && text.chars().count() <= 500
                && !text.chars().any(|c| {
                    c.is_control() || matches!(c,'\u{2028}'..='\u{202E}'|'\u{2066}'..='\u{2069}')
                }) =>
        {
            for unit in text.encode_utf16() {
                events.push(key(0, unit, KEYEVENTF_UNICODE));
                events.push(key(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
            }
        }
        Action::Key { key: name } => {
            let (vk, control) = virtual_key(name)?;
            let flags = if matches!(
                vk,
                VK_DELETE
                    | VK_HOME
                    | VK_END
                    | VK_LEFT
                    | VK_RIGHT
                    | VK_UP
                    | VK_DOWN
                    | VK_PRIOR
                    | VK_NEXT
            ) {
                KEYEVENTF_EXTENDEDKEY
            } else {
                0
            };
            if control {
                events.push(key(VK_CONTROL, 0, 0));
            }
            events.extend([key(vk, 0, flags), key(vk, 0, flags | KEYEVENTF_KEYUP)]);
            if control {
                events.push(key(VK_CONTROL, 0, KEYEVENTF_KEYUP));
            }
        }
        _ => return Err("Неподдерживаемый шаг или слишком длинный текст".into()),
    }
    Ok(events)
}

fn free_keys() -> bool {
    [
        VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN, VK_LBUTTON, VK_RBUTTON, VK_MBUTTON,
        VK_ESCAPE,
    ]
    .iter()
    .all(|vk| unsafe { GetAsyncKeyState(*vk as i32) >= 0 })
}
fn location(hwnd: HWND, x: u32, y: u32) -> Result<POINT> {
    unsafe {
        let mut p = POINT {
            x: x as i32,
            y: y as i32,
        };
        if ClientToScreen(hwnd, &mut p) == 0 || GetAncestor(WindowFromPoint(p), GA_ROOT) != hwnd {
            return Err("Место клика скрыто или занято другим окном".into());
        }
        Ok(p)
    }
}
pub fn perform(
    item: &Target,
    size: (u32, u32),
    action: &Action,
    ide: usize,
    still_allowed: impl Fn() -> bool,
) -> Result<()> {
    let events = inputs(action)?;
    let hwnd = item.handle as HWND;
    let ide = ide as HWND;
    if geometry(item)? != size {
        return Err(STALE.into());
    }
    if !free_keys() || !still_allowed() {
        return Err("Шаг остановлен. Отпустите клавиши и кнопки мыши.".into());
    }
    unsafe {
        if GetForegroundWindow() != ide {
            return Err("Wittera не на переднем плане. Подтвердите шаг из активного окна.".into());
        }
        SetForegroundWindow(hwnd);
    }
    let result = (|| -> Result<()> {
        sleep(Duration::from_millis(170));
        if unsafe { GetForegroundWindow() } != hwnd || geometry(item)? != size {
            return Err(LOST.into());
        }
        if let Some((x, y)) = action.point() {
            if x >= size.0 || y >= size.1 {
                return Err(STALE.into());
            }
            let point = location(hwnd, x, y)?;
            if unsafe { SetCursorPos(point.x, point.y) } == 0 {
                return Err(LOST.into());
            }
            sleep(Duration::from_millis(70));
            let expected = location(hwnd, x, y)?;
            let mut cursor: POINT = unsafe { zeroed() };
            if unsafe { GetCursorPos(&mut cursor) } == 0
                || cursor.x != expected.x
                || cursor.y != expected.y
            {
                return Err(LOST.into());
            }
        } else {
            unsafe {
                let mut gui: GUITHREADINFO = zeroed();
                gui.cbSize = size_of::<GUITHREADINFO>() as u32;
                if GetGUIThreadInfo(0, &mut gui) == 0 || GetAncestor(gui.hwndFocus, GA_ROOT) != hwnd
                {
                    return Err(LOST.into());
                }
            }
        }
        if geometry(item)? != size
            || !free_keys()
            || !still_allowed()
            || unsafe { GetForegroundWindow() } != hwnd
        {
            return Err(LOST.into());
        }
        let sent = unsafe {
            SendInput(
                events.len() as u32,
                events.as_ptr(),
                size_of::<INPUT>() as i32,
            )
        };
        if sent != events.len() as u32 {
            return Err(
                "Windows не приняла весь ввод. Проверьте результат перед продолжением.".into(),
            );
        }
        Ok(())
    })();
    sleep(Duration::from_millis(280));
    // Never steal focus if the user left the selected application.
    unsafe {
        if GetForegroundWindow() == hwnd {
            SetForegroundWindow(ide);
        }
    }
    result
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn png_is_rgb_and_lossless() {
        let url = encode(2, 1, &[9, 15, 0, 20, 40, 60]).unwrap();
        let data = STANDARD
            .decode(url.strip_prefix("data:image/png;base64,").unwrap())
            .unwrap();
        let mut reader = png::Decoder::new(std::io::Cursor::new(data))
            .read_info()
            .unwrap();
        let mut raw = [0; 6];
        reader.next_frame(&mut raw).unwrap();
        assert_eq!(raw, [9, 15, 0, 20, 40, 60]);
    }
    #[test]
    fn unicode_events_and_key_pairs() {
        let events = inputs(&Action::Type {
            text: "Я😀".into()
        })
        .unwrap();
        assert_eq!(events.len(), 6);
        unsafe {
            assert_eq!(events[0].Anonymous.ki.wScan, 0x42f);
            assert_eq!(
                events[1].Anonymous.ki.dwFlags,
                KEYEVENTF_UNICODE | KEYEVENTF_KEYUP
            );
        }
        assert_eq!(
            inputs(&Action::Key {
                key: "Ctrl+F".into()
            })
            .unwrap()
            .len(),
            4
        );
        assert_eq!(
            inputs(&Action::DoubleClick { x: 0, y: 0 }).unwrap().len(),
            4
        );
        assert!(inputs(&Action::Type {
            text: "a\nb".into()
        })
        .is_err());
        assert!(inputs(&Action::Key {
            key: "Win+R".into()
        })
        .is_err());
    }
}
