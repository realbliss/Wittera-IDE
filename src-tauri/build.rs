fn main() {
    #[cfg(target_os = "macos")]
    {
        println!("cargo:rerun-if-changed=src/computer/window.m");
        cc::Build::new()
            .file("src/computer/window.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("wittera_window");
        for framework in [
            "AppKit",
            "ApplicationServices",
            "CoreGraphics",
            "ScreenCaptureKit",
        ] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    tauri_build::build()
}
