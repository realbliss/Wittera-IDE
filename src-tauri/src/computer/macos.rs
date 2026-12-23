//! The native bridge owns ScreenCaptureKit and Accessibility objects.
//! Only the approved target and a single validated action cross the boundary.
use super::{Action, Target};
use crate::workspace::{err, Result};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use std::ffi::{c_char, CStr, CString};
extern "C" {
    fn wittera_macos(input: *const c_char) -> *mut c_char;
}
fn request<T: DeserializeOwned>(data: Value) -> Result<T> {
    let input = CString::new(data.to_string()).map_err(err)?;
    unsafe {
        let out = wittera_macos(input.as_ptr());
        if out.is_null() {
            return Err("Нет ответа от macOS".into());
        }
        let result = serde_json::from_slice::<Value>(CStr::from_ptr(out).to_bytes());
        libc::free(out.cast());
        let mut value = result.map_err(err)?;
        if let Some(reason) = value["error"].as_str() {
            return Err(reason.to_owned());
        }
        serde_json::from_value(value["data"].take()).map_err(err)
    }
}
pub fn windows() -> Result<Vec<Target>> {
    request(json!({"op":"list"}))
}
pub fn capture(item: &Target) -> Result<(u32, u32, String)> {
    request(json!({"op":"capture","window":item}))
}
pub fn inputs(action: &Action) -> Result<()> {
    let ok = match action {
        Action::Click { .. } | Action::DoubleClick { .. } | Action::RightClick { .. } => true,
        Action::Scroll { steps, .. } => (1..=8).contains(&steps.unsigned_abs()),
        Action::Type { text } => {
            !text.is_empty()
                && text.chars().count() <= 500
                && !text.chars().any(|c| {
                    c.is_control() || matches!(c,'\u{2028}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
                })
        }
        Action::Key { key } => matches!(
            key.as_str(),
            "Enter"
                | "Tab"
                | "Escape"
                | "Space"
                | "Backspace"
                | "Delete"
                | "Home"
                | "End"
                | "Left"
                | "Right"
                | "Up"
                | "Down"
                | "PageUp"
                | "PageDown"
                | "Cmd+A"
                | "Cmd+F"
                | "Cmd+S"
                | "Cmd+Z"
                | "Cmd+Shift+Z"
        ),
        _ => false,
    };
    if ok {
        Ok(())
    } else {
        Err("Недопустимый шаг для macOS".into())
    }
}
pub fn perform(
    item: &Target,
    size: (u32, u32),
    action: &Action,
    _ide: usize,
    still_allowed: impl Fn() -> bool,
) -> Result<()> {
    inputs(action)?;
    let context =
        json!({"op":"activate","window":item,"width":size.0,"height":size.1,"action":action});
    if !still_allowed() {
        return Err(super::STOPPED.into());
    }
    request::<bool>(context.clone())?;
    std::thread::sleep(std::time::Duration::from_millis(300));
    if !still_allowed() {
        return Err(super::STOPPED.into());
    }
    let mut op = context;
    op["op"] = json!("apply");
    request::<bool>(op)?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_keyboard_and_scroll() {
        assert!(inputs(&Action::Key {
            key: "Cmd+F".into()
        })
        .is_ok());
        assert!(inputs(&Action::Key {
            key: "Cmd+Q".into()
        })
        .is_err());
        assert!(inputs(&Action::Type {
            text: "a\nb".into()
        })
        .is_err());
        assert!(inputs(&Action::Scroll {
            x: 0,
            y: 0,
            steps: 0
        })
        .is_err());
    }
}
