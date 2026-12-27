// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Apply uniform lightweight WebView2 flags across ALL windows (main + caption)
    // to reduce Chromium background helper processes and renderer heap usage.
    if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGS").is_none() {
        std::env::set_var(
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGS",
            "--disable-background-networking --disable-component-update --disable-extensions --disable-sync --disable-domain-reliability --disable-features=Translate,BackForwardCache,MediaRouter,OptimizationHints,CalculateNativeWinOcclusion --renderer-process-limit=1 --js-flags=--max-old-space-size=128",
        );
    }

    // Use a lean 2-worker Tokio runtime instead of spawning one thread per logical CPU core.
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .max_blocking_threads(4)
        .enable_all()
        .build()
        .expect("failed to build Tokio runtime");
    tauri::async_runtime::set(runtime.handle().clone());

    meetscribe_lib::run()
}
