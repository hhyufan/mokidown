use once_cell::sync::Lazy;
use reqwest::{Client, Url};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, sync::Mutex, time::Duration};

type Cancellation = Box<dyn FnOnce() + Send>;
static PENDING: Lazy<Mutex<HashMap<String, Cancellation>>> = Lazy::new(Mutex::default);
static CLIENT: Lazy<Result<Client, reqwest::Error>> = Lazy::new(|| {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
});

/// 只允许明文请求访问回环地址。禁止 URL 内的凭据、查询参数及片段。
fn endpoint(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|_| "endpoint")?;
    let local = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if !(url.scheme() == "https" || (local && url.scheme() == "http"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("endpoint".into());
    }
    Ok(url)
}

/// 每个推理地址使用单独的系统凭据，与服务插件的凭据命名空间隔离。
fn entry(url: &Url) -> Result<keyring::Entry, String> {
    let id = format!("{:x}", Sha256::digest(url.as_str().as_bytes()));
    keyring::Entry::new("com.mokidown.inline", &id).map_err(|_| "credential".into())
}

/// 仅在用户保存设置时更新密钥，空串表示删除该地址的旧密钥。
#[tauri::command]
pub async fn inline_ai_key(url: String, key: String) -> Result<(), String> {
    let target = endpoint(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        let vault = entry(&target)?;
        let result = if key.is_empty() {
            vault.delete_credential()
        } else {
            vault.set_password(&key)
        };
        match result {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("credential".into()),
        }
    })
    .await
    .map_err(|_| "credential")?
}

/// 只允许补全需要的 POST 请求，禁用重定向，避免授权头或文档片段发往其他站点。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    url: String,
    body: String,
    key: Option<String>,
    use_stored_key: bool,
}

/// 限制响应大小，失败时只回传状态码，不把文档内容或凭据拼入错误日志。
async fn complete(input: Request) -> Result<String, String> {
    let url = endpoint(&input.url)?;
    if input.body.len() > 128 * 1024 {
        return Err("size".into());
    }
    let mut request = CLIENT
        .as_ref()
        .map_err(|_| "network")?
        .post(url.clone())
        .header("Content-Type", "application/json")
        .body(input.body);
    let key = if input.use_stored_key {
        Some(
            tauri::async_runtime::spawn_blocking(move || {
                entry(&url)?
                    .get_password()
                    .map_err(|_| String::from("credential"))
            })
            .await
            .map_err(|_| "credential")??,
        )
    } else {
        input.key
    };
    if let Some(value) = key.filter(|s| !s.is_empty()) {
        request = request.bearer_auth(value);
    }
    let mut response =
        request
            .send()
            .await
            .map_err(|e| if e.is_timeout() { "timeout" } else { "network" })?;
    if !response.status().is_success() {
        return Err(response.status().as_u16().to_string());
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "network")? {
        if data.len() + chunk.len() > 512 * 1024 {
            return Err("size".into());
        }
        data.extend_from_slice(&chunk);
    }
    String::from_utf8(data).map_err(|_| "response".into())
}

/// 为每个请求保留独立的取消句柄，测试连接和编辑器补全互不影响。
#[tauri::command]
pub async fn inline_ai_complete(id: String, input: Request) -> Result<String, String> {
    let task = tauri::async_runtime::spawn(complete(input));
    let handle = task.inner().abort_handle();
    PENDING
        .lock()
        .map_err(|_| "network")?
        .insert(id.clone(), Box::new(move || handle.abort()));
    let result = task.await;
    PENDING.lock().map_err(|_| "network")?.remove(&id);
    result.map_err(|_| "cancelled")?
}

/// 用户继续输入、切换标签或关闭补全时，直接终止对应的网络任务。
#[tauri::command]
pub fn inline_ai_cancel(id: String) {
    if let Ok(mut tasks) = PENDING.lock() {
        if let Some(cancel) = tasks.remove(&id) {
            cancel();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    /// 允许本机模型和远程 HTTPS，拒绝伪装成本地地址的域名和 URL 内嵌密钥。
    fn restrict_endpoints() {
        for url in [
            "http://127.0.0.1:11434/v1",
            "http://[::1]/v1",
            "https://example.com/v1",
        ] {
            assert!(endpoint(url).is_ok());
        }
        for url in [
            "http://localhost.example.com",
            "https://a:b@example.com",
            "https://example.com/?key=x",
            "file:///x",
        ] {
            assert!(endpoint(url).is_err());
        }
    }
}
