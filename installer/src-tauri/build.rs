fn main() {
    let target = std::env::var("CARGO_CFG_TARGET_OS").unwrap();
    let payload_name = match target.as_str() {
        "windows" => "setup.exe",
        "macos" => "mokidown.zip",
        "linux" => "mokidown",
        _ => panic!("Unsupported installer target: {target}"),
    };
    let payload = std::env::var_os("MOKI_INSTALLER_PAYLOAD")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| std::path::Path::new("../payload").join(payload_name));
    println!("cargo:rerun-if-env-changed=MOKI_INSTALLER_PAYLOAD");
    println!("cargo:rerun-if-changed={}", payload.display());
    let output = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("payload");
    if payload.exists() {
        std::fs::copy(&payload, &output).expect("Could not embed installer payload");
    } else if std::env::var("PROFILE").as_deref() == Ok("release") {
        panic!("Missing {payload_name} payload. Build with npm run installer:bundle");
    } else {
        std::fs::write(output, []).unwrap();
    }
    println!("cargo:rerun-if-changed=../../src-tauri/windows/as-invoker.manifest");
    let windows = tauri_build::WindowsAttributes::new()
        .app_manifest(include_str!("../../src-tauri/windows/as-invoker.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("Could not build MokiDown Setup resources");
}
