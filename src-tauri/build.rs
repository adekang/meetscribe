fn main() {
    tauri_build::build();
    // Integration tests with Tauri's MockRuntime link TaskDialogIndirect, but don't
    // inherit the Windows GUI executable's common-controls v6 dependency.
    if std::env::var("TARGET")
        .unwrap_or_default()
        .ends_with("windows-msvc")
    {
        println!("cargo:rerun-if-changed=tests/windows.manifest");
        println!("cargo:rustc-link-arg-tests=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg-tests=/MANIFESTINPUT:{}/tests/windows.manifest",
            env!("CARGO_MANIFEST_DIR")
        );
    }
}
