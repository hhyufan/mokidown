/// 为安装器生成 Tauri 构建资源。
fn main() {
    // 按编译目标选择安装内容，交叉编译时宿主机平台可能不同。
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
        // 开发时可只调试界面。运行安装命令时由 installer_payload 拒绝空内容。
        std::fs::write(output, []).unwrap();
    }
    println!("cargo:rerun-if-changed=../../src-tauri/windows/as-invoker.manifest");
    let windows = tauri_build::WindowsAttributes::new()
        .app_manifest(include_str!("../../src-tauri/windows/as-invoker.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("Could not build MokiDown Setup resources");
}
