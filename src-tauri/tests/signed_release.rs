use tauri_plugin_updater::{Error, UpdaterExt};
#[test]
#[ignore = "requires the staged release directory from pnpm tauri:build"]
fn validate_staged_installers() {
    use tauri::test::{mock_builder, mock_context, noop_assets};
    let mut config: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    // A manual Actions rehearsal has no access to release credentials. Verify
    // its disposable signatures in the mock runtime only.
    if std::env::var("GITHUB_EVENT_NAME").as_deref() == Ok("workflow_dispatch")
        && std::env::var("GITHUB_REF").as_deref() == Ok("refs/heads/master")
        && std::env::var("MEETSCRIBE_REHEARSAL").as_deref() == Ok("1")
    {
        let key = std::path::PathBuf::from(std::env::var_os("RUNNER_TEMP").unwrap())
            .join("meetscribe-rehearsal.pub");
        let test_key = std::fs::read_to_string(key).unwrap();
        assert_ne!(config["plugins"]["updater"]["pubkey"], test_key.trim());
        config["plugins"]["updater"]["pubkey"] = serde_json::json!(test_key.trim());
    }
    let mut context = mock_context(noop_assets());
    context.config_mut().plugins = serde_json::from_value(config["plugins"].clone()).unwrap();
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../release")
        .join(env!("CARGO_PKG_VERSION"));
    let manifest: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.join("latest.json")).unwrap()).unwrap();
    assert_eq!(manifest["version"], env!("CARGO_PKG_VERSION"));
    for kind in [
        "windows-x86_64-nsis",
        "windows-x86_64-msi",
        "windows-x86_64",
    ] {
        let updater = app.updater_builder().target(kind).build().unwrap();
        let artifact = updater.restore_update(manifest.clone()).unwrap().unwrap();
        assert_eq!(artifact.download_url.host_str(), Some("github.com"));
        let name = artifact
            .download_url
            .path_segments()
            .unwrap()
            .next_back()
            .unwrap();
        let bytes = std::fs::read(dir.join(name)).unwrap();
        artifact.verify(&bytes).unwrap();
        assert!(artifact.verify(&bytes[..bytes.len() - 1]).is_err());
        let mut wrong = manifest.clone();
        wrong["version"] = serde_json::json!("999.0.0");
        let mismatch = updater.restore_update(wrong).unwrap().unwrap();
        assert!(matches!(
            mismatch.verify(&bytes),
            Err(Error::SignedVersionMismatch { .. })
        ));
    }
}
