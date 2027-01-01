use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::AppHandle;

static REQUESTS: once_cell::sync::Lazy<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    once_cell::sync::Lazy::new(|| Mutex::new(HashMap::new()));

/// 本机自动连接的进程可能已退出但留下注册文件。只把明确的 TCP 拒连交给插件处理为离线。
fn connection_failure(
    error: &reqwest::Error,
    target: &str,
    local_access: bool,
) -> Result<HttpResponse, String> {
    use std::error::Error;
    let mut details = String::new();
    let mut source: Option<&(dyn Error + 'static)> = Some(error);
    while let Some(current) = source {
        if local_access
            && error.is_connect()
            && !error.is_timeout()
            && current
                .downcast_ref::<std::io::Error>()
                .is_some_and(|cause| cause.kind() == std::io::ErrorKind::ConnectionRefused)
        {
            return Ok(HttpResponse::Offline {
                offline: format!("本机服务 {target} 未接受连接，请确认服务已经启动。"),
            });
        }
        details.push_str(&current.to_string().to_lowercase());
        source = current.source();
    }
    // 只在内部按错误链分类，避免把含地址或密钥的原始错误传回前端。
    let (code, message) = if error.is_timeout() {
        (
            "SERVICE_TIMEOUT",
            "连接超时，请检查服务、代理或隧道是否在线",
        )
    } else if details.contains("certificate") || details.contains("certinvalid") {
        (
            "SERVICE_CERTIFICATE",
            "证书验证失败，请检查服务证书和系统信任链",
        )
    } else if details.contains("tls") || details.contains("handshake") {
        (
            "SERVICE_TLS",
            "TLS 握手失败，请核对域名是否生效、隧道地址是否有效，以及代理连接",
        )
    } else if details.contains("dns") || details.contains("resolve") || details.contains("lookup") {
        ("SERVICE_DNS", "域名解析失败，请核对服务域名和隧道地址")
    } else if error.is_connect() {
        (
            "SERVICE_CONNECT",
            "无法建立连接，请检查服务监听端口、防火墙和代理是否启动",
        )
    } else if error.is_builder() {
        (
            "SERVICE_REQUEST",
            "请求配置无效，请检查服务地址和访问密钥格式",
        )
    } else {
        ("SERVICE_NETWORK", "网络请求失败，请检查反向代理和服务状态")
    };
    Err(format!("{code} [{target}]: {message}"))
}

/// 识别本机服务地址。
fn is_local_service(url: &reqwest::Url) -> bool {
    let host = url.host_str().unwrap_or_default().trim_matches(['[', ']']);
    host.eq_ignore_ascii_case("localhost")
        || match host.parse::<std::net::IpAddr>() {
            Ok(std::net::IpAddr::V4(ip)) => {
                ip.is_loopback() || ip.is_private() || ip.is_link_local()
            }
            Ok(std::net::IpAddr::V6(ip)) => {
                ip.is_loopback() || ip.is_unique_local() || ip.is_unicast_link_local()
            }
            Err(_) => false,
        }
}

/// 仅回环地址可读取当前用户、插件和端口对应的凭据。未注册返回空值，拒绝读取或内容损坏仍报错。
fn local_service_key(home: &Path, id: &str, url: &reqwest::Url) -> Result<Option<String>, String> {
    let host = url.host_str().unwrap_or_default().trim_matches(['[', ']']);
    if !(host.eq_ignore_ascii_case("localhost")
        || host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback()))
        || id.is_empty()
        || id.len() > 80
        || !id.starts_with(|c: char| c.is_ascii_alphanumeric())
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err("Invalid local service target".into());
    }
    let port = url
        .port_or_known_default()
        .filter(|port| *port != 0)
        .ok_or("Invalid service port")?;
    let file = home
        .join(".mokidown")
        .join("services")
        .join(id)
        .join(format!("{port}.key"));
    let file = match fs::File::open(file) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => {
            return Err(format!(
                "无法打开端口 {port} 的本机服务注册文件，请检查访问权限。"
            ))
        }
    };
    let mut token = String::new();
    file.take(65)
        .read_to_string(&mut token)
        .map_err(|_| "Invalid local service registration")?;
    if token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid local service registration".into());
    }
    Ok(Some(token))
}

/// 查找请求使用的凭证。
fn credential(id: &str) -> Result<keyring::Entry, String> {
    if id.len() > 80
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err("Invalid extension ID".into());
    }
    keyring::Entry::new("com.mokidown.extensions", id).map_err(|error| error.to_string())
}

/// 将插件访问密钥写入系统凭据库，同一标识再次写入会更新原值。
/// 标识仅允许 ASCII 字母、数字、点和连字符，最长 80 字节。标识无效或凭据库拒绝写入时返回错误。
#[tauri::command]
pub async fn extension_set_credential(id: String, value: String) -> Result<(), String> {
    credential(&id)?
        .set_password(&value)
        .map_err(|error| error.to_string())
}

/// 从系统凭据库删除指定插件的密钥。条目已不存在时仍视为成功，其他凭据库错误会返回给调用方。
#[tauri::command]
pub async fn extension_delete_credential(id: String) -> Result<(), String> {
    match credential(&id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

/// 真实 HTTP 响应与本机离线互斥。离线没有 HTTP 状态码，宿主无需为每次后台轮询记录命令错误。
#[derive(Serialize)]
#[serde(untagged)]
pub enum HttpResponse {
    Received { status: u16, body: String },
    Offline { offline: String },
}

/// 标记指定请求已取消，找不到请求时直接成功。正在进行的网络读写可能继续，读取完成后再检查标记。
#[tauri::command]
pub async fn extension_cancel_request(request_id: String) -> Result<(), String> {
    if let Some(flag) = REQUESTS.lock().map_err(|e| e.to_string())?.get(&request_id) {
        flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

/// 为插件发送 GET、PUT、POST 或 DELETE 请求，返回 HTTP 状态码和 UTF-8 正文。
/// 只接受不含用户凭据的 HTTP(S) 地址，请求和响应正文各限 4 MiB。指定凭据时由宿主附加令牌并禁止重定向。
/// 本机自动连接未注册或拒连时返回离线状态。其他连接失败、取消、超限或响应编码无效时返回错误。
#[tauri::command]
pub async fn extension_http_request(
    url: String,
    method: String,
    body: Option<String>,
    credential_id: Option<String>,
    local_access: Option<bool>,
    request_id: Option<String>,
) -> Result<HttpResponse, String> {
    let cancelled = Arc::new(AtomicBool::new(false));
    if let Some(id) = &request_id {
        REQUESTS
            .lock()
            .map_err(|e| e.to_string())?
            .insert(id.clone(), cancelled.clone());
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        let parsed = reqwest::Url::parse(&url).map_err(|_| "Invalid URL")?;
        if !["https", "http"].contains(&parsed.scheme())
            || !parsed.username().is_empty()
            || parsed.password().is_some()
        {
            return Err("Service URL must use HTTP or HTTPS without embedded credentials".into());
        }
        if !["GET", "PUT", "POST", "DELETE"].contains(&method.as_str())
            || body.as_ref().is_some_and(|b| b.len() > 4 * 1024 * 1024)
        {
            return Err("Invalid method or request too large".into());
        }
        if cancelled.load(Ordering::SeqCst) {
            return Err("Plugin stopped".into());
        }
        let local_access = local_access.unwrap_or(false);
        let port = parsed.port_or_known_default().unwrap_or_default();
        let local_token = if local_access {
            let home = std::env::home_dir().ok_or("Home directory unavailable")?;
            let Some(token) =
                local_service_key(&home, credential_id.as_deref().unwrap_or_default(), &parsed)?
            else {
                return Ok(HttpResponse::Offline {
                    offline: format!(
                        "未找到端口 {port} 的本机服务，请启动支持自动连接的服务或切换到手动密钥。"
                    ),
                });
            };
            Some(token)
        } else {
            None
        };
        let target = format!("{}:{port}", parsed.host_str().unwrap_or_default());
        let mut builder = reqwest::blocking::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .redirect(if credential_id.is_some() {
                reqwest::redirect::Policy::none()
            } else {
                reqwest::redirect::Policy::limited(5)
            });
        // 本机和局域网服务直接连接，避免将内网流量交给外部代理。
        if is_local_service(&parsed) {
            builder = builder.no_proxy();
        }
        // localhost 也必须实际连接回环接口，不使用系统 DNS 的地址重写。
        if local_access && parsed.host_str() == Some("localhost") {
            builder = builder.resolve_to_addrs(
                "localhost",
                &[
                    std::net::SocketAddr::from(([127, 0, 0, 1], 0)),
                    std::net::SocketAddr::from((std::net::Ipv6Addr::LOCALHOST, 0)),
                ],
            );
        }
        let client = builder
            .build()
            .map_err(|_| "Could not create HTTP client")?;
        let mut request = client.request(method.parse().map_err(|_| "Invalid method")?, parsed);
        if let Some(token) = local_token {
            request = request.header("X-MokiDown-Local", token);
        } else if let Some(id) = credential_id {
            let token = credential(&id)?
                .get_password()
                .map_err(|_| "Configure the plugin access key first")?;
            request = request.bearer_auth(token);
        }
        if let Some(body) = body {
            request = request
                .header("Content-Type", "application/json")
                .body(body);
        }
        let response = match request.send() {
            Ok(response) => response,
            Err(error) => return connection_failure(&error, &target, local_access),
        };
        let status = response.status().as_u16();
        let mut bytes = Vec::new();
        response
            .take(4 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "Could not read service response")?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err("Service response exceeds 4 MiB".into());
        }
        if cancelled.load(Ordering::SeqCst) {
            return Err("Plugin stopped".into());
        }
        Ok(HttpResponse::Received {
            status,
            body: String::from_utf8(bytes).map_err(|_| "Service response is not UTF-8")?,
        })
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(id) = request_id {
        REQUESTS.lock().map_err(|e| e.to_string())?.remove(&id);
    }
    result
}

/// 将工作区路径限制在授权目录内。
fn resolve_path(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let root = root
        .canonicalize()
        .map_err(|_| "Workspace is unavailable")?;
    if !root.is_dir() {
        return Err("Workspace must be a directory".into());
    }
    let relative = Path::new(relative);
    if relative
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err("Only relative paths without traversal are allowed".into());
    }
    let mut target = root.clone();
    for part in relative.components() {
        target.push(part);
        if let Ok(metadata) = fs::symlink_metadata(&target) {
            if metadata.file_type().is_symlink()
                || !target
                    .canonicalize()
                    .map_err(|_| "Invalid path")?
                    .starts_with(&root)
            {
                return Err("Path escapes the selected workspace".into());
            }
        }
    }
    Ok(target)
}

/// 在指定工作区内列目录、读取、写入或删除 UTF-8 文件。路径必须相对根目录，禁止父级跳转和符号链接。
/// 列目录时跳过点开头的名称和符号链接。读取返回正文及校验值，文件不存在时两者均为空值。
/// 读写上限为 32 MiB。写入和删除须匹配当前校验值，创建新文件时应省略校验值。
/// 替换或删除已有文件前按编辑器的历史规则尝试备份，校验不符或历史写入报错会终止操作。
/// 移动需提供匹配的源校验值且目标未占用，成功后续接历史。移动记录只返回授权目录内的相对路径。
#[tauri::command]
pub async fn extension_workspace(
    app: AppHandle,
    root: String,
    path: String,
    action: String,
    content: Option<String>,
    expected_hash: Option<String>,
    destination: Option<String>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target = resolve_path(Path::new(&root), &path)?;
        if action == "moves" {
            return crate::history_move::workspace_moves(&app, Path::new(&root));
        }
        if action == "list" {
            let mut entries = Vec::new();
            for entry in fs::read_dir(&target).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                let kind = entry.file_type().map_err(|e| e.to_string())?;
                if kind.is_symlink() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with('.') {
                    continue;
                }
                entries.push(serde_json::json!({"name": name, "directory": kind.is_dir()}));
            }
            return Ok(serde_json::Value::Array(entries));
        }
        if fs::metadata(&target).is_ok_and(|metadata| metadata.len() > 32 * 1024 * 1024) {
            return Err("File exceeds 32 MiB".into());
        }
        let current = match fs::read_to_string(&target) {
            Ok(text) => Some(text),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.to_string()),
        };
        let checksum = current
            .as_ref()
            .map(|text| format!("{:x}", Sha256::digest(text.as_bytes())));
        if action == "read" {
            return Ok(serde_json::json!({"content": current, "checksum": checksum}));
        }
        if !["write", "delete", "move"].contains(&action.as_str()) {
            return Err("Unknown workspace operation".into());
        }
        if checksum != expected_hash {
            return Err("File changed on disk; reload before applying the operation".into());
        }
        // 保留用户打开文件时使用的路径，避免 Windows 规范化路径的扩展前缀拆分历史。
        let visible = |relative: &str| {
            Path::new(&root)
                .join(relative.replace('/', std::path::MAIN_SEPARATOR_STR))
                .to_string_lossy()
                .into_owned()
        };
        if action == "move" {
            let dest = destination.ok_or("Missing destination")?;
            if current.is_none() || dest.is_empty() || path.is_empty() {
                return Err("A move requires an existing file and a new path".into());
            }
            let next = resolve_path(Path::new(&root), &dest)?;
            if let Some(parent) = next.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let next = resolve_path(Path::new(&root), &dest)?;
            crate::file_drop::move_entry(&target, &next).map_err(|e| e.to_string())?;
            crate::history_move::follow(&app, Some(&visible(&path)), &visible(&dest));
            return Ok(serde_json::json!(true));
        }
        if let Some(text) = &current {
            crate::capture_history(&app, &visible(&path), text, true, None)?;
        }
        if action == "delete" {
            if current.is_some() {
                fs::remove_file(&target).map_err(|e| e.to_string())?;
            }
        } else {
            let text = content.ok_or("Missing file content")?;
            if text.len() > 32 * 1024 * 1024 {
                return Err("File exceeds 32 MiB".into());
            }
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            // 创建父目录后再次核对路径归属，再原子替换目标文件。
            let target = resolve_path(Path::new(&root), &path)?;
            crate::atomic_write(&target, text.as_bytes())?;
        }
        Ok(serde_json::json!(true))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    /// 自动连接仅使用当前用户、插件和端口对应的注册，内网和伪装主机必须走常规认证。
    #[test]
    fn local_access_is_scoped_to_plugin_and_loopback_port() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(".mokidown/services/example.sync");
        fs::create_dir_all(&path).unwrap();
        let token = "a".repeat(64);
        fs::write(path.join("4320.key"), &token).unwrap();
        for host in ["localhost", "127.0.0.1", "[::1]"] {
            let url = reqwest::Url::parse(&format!("http://{host}:4320/api")).unwrap();
            assert_eq!(
                local_service_key(dir.path(), "example.sync", &url).unwrap(),
                Some(token.clone())
            );
            assert_eq!(
                local_service_key(dir.path(), "example.other", &url).unwrap(),
                None
            );
            assert!(local_service_key(dir.path(), "../example.sync", &url).is_err());
        }
        let missing = reqwest::Url::parse("http://localhost:4319").unwrap();
        assert_eq!(
            local_service_key(dir.path(), "example.sync", &missing).unwrap(),
            None
        );
        for address in [
            "http://localhost.example:4320",
            "http://192.168.1.2:4320",
            "http://0.0.0.0:4320",
            "http://[fd00::1]:4320",
        ] {
            assert!(local_service_key(
                dir.path(),
                "example.sync",
                &reqwest::Url::parse(address).unwrap()
            )
            .is_err());
        }
        fs::write(path.join("4320.key"), "invalid").unwrap();
        assert!(local_service_key(
            dir.path(),
            "example.sync",
            &reqwest::Url::parse("http://localhost:4320").unwrap()
        )
        .is_err());
    }

    /// 本机拒连只在自动连接时返回离线，手动请求仍保留原有的原生连接错误。
    #[test]
    fn only_automatic_local_access_treats_refusal_as_offline() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);
        let error = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(6))
            .build()
            .unwrap()
            .get(format!("http://{address}"))
            .send()
            .unwrap_err();
        let target = address.to_string();
        let result = connection_failure(&error, &target, true).unwrap();
        let response = serde_json::to_value(result).unwrap();
        assert!(response["offline"].as_str().unwrap().contains(&target));
        assert!(response.get("status").is_none());
        assert!(matches!(
            connection_failure(&error, &target, false),
            Err(message) if message.starts_with("SERVICE_CONNECT")
        ));
    }

    /// 验证本地服务请求绕开外部代理。
    #[test]
    fn local_service_addresses_bypass_external_proxy() {
        for address in [
            "http://localhost:4340",
            "http://127.0.0.1:4340",
            "http://192.168.1.2:8787",
            "http://10.0.0.2",
            "http://[::1]",
            "http://[fd00::1]",
        ] {
            assert!(is_local_service(&reqwest::Url::parse(address).unwrap()));
        }
        assert!(!is_local_service(
            &reqwest::Url::parse("https://example.com").unwrap()
        ));
    }
    /// 验证允许新建后代路径且禁止越界。
    #[test]
    fn workspace_paths_reject_escape_and_allow_new_descendants() {
        let directory = tempfile::tempdir().unwrap();
        assert!(resolve_path(directory.path(), "../outside").is_err());
        assert!(resolve_path(directory.path(), "/outside").is_err());
        assert!(resolve_path(directory.path(), "folder/file.md")
            .unwrap()
            .starts_with(directory.path().canonicalize().unwrap()));
    }
    /// 验证工作区拒绝符号链接。
    #[cfg(unix)]
    #[test]
    fn workspace_paths_reject_symlinks() {
        let directory = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), directory.path().join("link")).unwrap();
        assert!(resolve_path(directory.path(), "link/file.md").is_err());
    }
}
