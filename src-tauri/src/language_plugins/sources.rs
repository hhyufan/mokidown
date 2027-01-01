//! 语言服务安装源按顺序尝试，镜像不可用时回退到上游。
use super::*;
use reqwest::blocking::Client;

const NPM: &[&str] = &[
    "https://registry.npmmirror.com/",
    "https://mirrors.cloud.tencent.com/npm/",
    "https://repo.huaweicloud.com/repository/npm/",
    "https://registry.npmjs.org/",
];
const NUGET: &[&str] = &[
    "https://repo.huaweicloud.com/repository/nuget/v3/index.json",
    "https://api.nuget.org/v3/index.json",
];
const GITHUB: &[&str] = &[
    "https://gh-proxy.com",
    "https://ghproxy.net",
    "https://ghfast.top",
];

/// 第一个成功的结果即结束安装。每次换源前检查取消标记，错误按来源汇总，便于定位网络故障。
pub(super) fn try_sources<T>(
    sources: &[impl AsRef<str>],
    cancel: &AtomicBool,
    mut attempt: impl FnMut(&str, bool) -> Result<T, String>,
) -> Result<T, String> {
    let mut errors = Vec::new();
    for (index, source) in sources.iter().enumerate() {
        cancelled(cancel)?;
        let source = source.as_ref();
        match attempt(source, index + 1 == sources.len()) {
            Ok(value) => return Ok(value),
            Err(error) => {
                cancelled(cancel)?;
                let host = https(source)
                    .ok()
                    .and_then(|url| url.host_str().map(str::to_owned))
                    .unwrap_or_else(|| "default".into());
                let summary: String = error.chars().take(1500).collect();
                errors.push(format!("{host}: {summary}"));
            }
        }
    }
    Err(errors.join("\n"))
}

/// 只把内置的公开包发送给公共镜像。自定义清单沿用用户的 npm、NuGet 配置，包括私有源。
fn registries(manifest: &PluginManifest) -> &'static [&'static str] {
    static BUNDLED: Lazy<Vec<PluginManifest>> = Lazy::new(|| {
        serde_json::from_str(include_str!("../../../src/configs/language-plugins.json"))
            .expect("Invalid bundled language plugin catalog")
    });
    if !BUNDLED.iter().any(|item| {
        item.id == manifest.id
            && item.install.kind == manifest.install.kind
            && item.install.packages == manifest.install.packages
    }) {
        return &[""];
    }
    if manifest.install.kind == "npm" {
        NPM
    } else {
        NUGET
    }
}

/// 每次换源使用空目录，避免失败时留下的锁文件、缓存路径和半成品污染后续尝试。
pub(super) fn install_tool(
    manifest: &PluginManifest,
    directory: &Path,
    app: &Reporter,
    cancel: &AtomicBool,
) -> Result<PathBuf, String> {
    let recipe = &manifest.install;
    let npm = recipe.kind == "npm";
    let program = if npm {
        crate::lsp::find_server("npm")?
    } else {
        crate::script_runner::find_runtime("csharp", None)?.0
    };
    let (stage, executable) = try_sources(registries(manifest), cancel, |registry, last| {
        let stage = tempfile::tempdir_in(directory).map_err(|error| error.to_string())?;
        let path = stage.path();
        let mut cmd = command(&program);
        cmd.current_dir(path);
        // 缓存与发布目录分离，重试不复用上个源的锁文件或半成品。
        let runtime = tool_runtime(&mut cmd, directory)?;
        let cache = runtime.path();
        if npm {
            cmd.env("npm_config_cache", cache.join("npm"));
            cmd.arg("install").arg("--prefix").arg(path).args([
                "--no-audit",
                "--no-fund",
                "--ignore-scripts",
                "--package-lock=true",
            ]);
            if !registry.is_empty() {
                cmd.arg(format!("--registry={registry}"));
                if !last {
                    cmd.args(["--fetch-retries=0", "--fetch-timeout=20000"]);
                }
            }
            cmd.args(&recipe.packages);
        } else {
            cmd.env("DOTNET_CLI_HOME", cache.join("dotnet"))
                .env("DOTNET_NOLOGO", "1")
                .env("DOTNET_CLI_TELEMETRY_OPTOUT", "1")
                .env("DOTNET_GENERATE_ASPNET_CERTIFICATE", "false")
                .env("DOTNET_ADD_GLOBAL_TOOLS_TO_PATH", "false")
                .env("NUGET_PACKAGES", cache.join("packages"))
                .env("NUGET_HTTP_CACHE_PATH", cache.join("http"))
                .env("NUGET_SCRATCH", cache.join("scratch"))
                .args(["tool", "install", &recipe.packages[0], "--tool-path"])
                .arg(path);
            if !registry.is_empty() {
                cmd.args(["--source", registry]);
            }
            if manifest.version != "latest" {
                cmd.arg("--version").arg(&manifest.version);
            }
        }
        progress(app, &manifest.id, "installing", None, registry);
        run_installer(cmd, app, &manifest.id, cancel, if last { 600 } else { 90 })?;
        let bin = if npm {
            path.join("node_modules/.bin")
        } else {
            path.to_path_buf()
        };
        let executable = executable(&bin, &recipe.executable)
            .ok_or("Package does not contain the declared executable")?;
        Ok((stage, executable))
    })?;
    cancelled(cancel)?;
    let relative = executable
        .strip_prefix(stage.path())
        .map_err(|error| error.to_string())?;
    for entry in fs::read_dir(stage.path()).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        fs::rename(entry.path(), directory.join(entry.file_name()))
            .map_err(|error| error.to_string())?;
    }
    Ok(directory.join(relative))
}

/// 从 GitHub 官方附件列表提取精确匹配的摘要。页面格式变化或附件没有摘要时不使用公共加速站。
fn asset_digest(html: &str, path: &str) -> Option<String> {
    let (_, entry) = html.split_once(&format!("href=\"{path}\""))?;
    let (entry, _) = entry.split_once("</li>")?;
    let (_, digest) = entry.split_once("sha256:")?;
    let (digest, _) = digest.split_once('<')?;
    (digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_hexdigit())).then(|| digest.to_owned())
}

/// 仅访问 GitHub 获取发布版本及摘要。固定 latest 对应的版本，避免不同镜像的最新版本不一致。
fn github_release(
    client: &Client,
    repository: &str,
    version: &str,
    asset: &str,
) -> Option<(String, String)> {
    let base = format!("https://github.com/{repository}/releases");
    let tag = if version == "latest" {
        let response = client
            .head(format!("{base}/latest"))
            .timeout(Duration::from_secs(6))
            .send()
            .ok()?
            .error_for_status()
            .ok()?;
        response
            .url()
            .as_str()
            .strip_prefix(&format!("{base}/tag/"))?
            .to_owned()
    } else {
        version.to_owned()
    };
    if !valid_id(&tag) {
        return None;
    }
    let path = format!("/{repository}/releases/download/{tag}/{asset}");
    let html = text(client, &format!("{base}/expanded_assets/{tag}")).ok()?;
    let digest = asset_digest(&html, &path)?;
    Some((format!("https://github.com{path}"), digest))
}

/// 用户指定的加速站优先，自动加入的第三方站必须有可信摘要，最后始终保留 GitHub 官方地址。
fn github_urls(recipe: &InstallRecipe, official: &str, checksum: &str) -> Vec<String> {
    let mut urls = Vec::new();
    if !recipe.accelerator.trim().is_empty() {
        urls.push(accelerate(recipe, official.to_owned()));
    }
    if !checksum.is_empty() {
        for prefix in GITHUB {
            let url = format!("{prefix}/{official}");
            if !urls.contains(&url) {
                urls.push(url);
            }
        }
    }
    urls.push(official.to_owned());
    urls
}

/// 构造 GitHub 发布附件的回退链，优先使用清单提供的校验值，元数据不可用时仍可直连。
pub(super) fn github(
    client: &Client,
    manifest: &PluginManifest,
    asset: &str,
) -> (Vec<String>, String) {
    let recipe = &manifest.install;
    let release = if manifest.version == "latest" {
        "latest/download".into()
    } else {
        format!("download/{}", manifest.version)
    };
    let mut official = format!(
        "https://github.com/{}/releases/{release}/{asset}",
        recipe.repository
    );
    let mut checksum = recipe.sha256.clone();
    if checksum.is_empty() {
        if let Some(resolved) = github_release(client, &recipe.repository, &manifest.version, asset)
        {
            (official, checksum) = resolved;
        }
    }
    (github_urls(recipe, &official, &checksum), checksum)
}

/// Eclipse 的调度入口按访问区域选择镜像，失败后直接从 Eclipse 下载站读取相同资源。
pub(super) fn eclipse(name: &str) -> [String; 2] {
    [
        format!("https://www.eclipse.org/downloads/download.php?file=/jdtls/snapshots/{name}&r=1"),
        format!("https://download.eclipse.org/jdtls/snapshots/{name}"),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 从随应用发布的清单读取用例，确保安装包名调整后测试仍覆盖真实的下载策略。
    fn builtin(id: &str) -> PluginManifest {
        serde_json::from_str::<Vec<PluginManifest>>(include_str!(
            "../../../src/configs/language-plugins.json"
        ))
        .unwrap()
        .into_iter()
        .find(|entry| entry.id == id)
        .unwrap()
    }

    /// 公共包按顺序换源，私有包不向其他仓库泄露包名。
    #[test]
    fn registries_end_at_the_official_source_and_skip_private_packages() {
        let mut plugin = builtin("mde.typescript");
        assert_eq!(registries(&plugin), NPM);
        assert_eq!(registries(&builtin("mde.csharp")), NUGET);
        assert_eq!(NPM.last(), Some(&"https://registry.npmjs.org/"));
        assert_eq!(NUGET.last(), Some(&"https://api.nuget.org/v3/index.json"));
        plugin.install.packages.push("@private/example".into());
        assert_eq!(registries(&plugin), &[""]);
        assert!(eclipse("latest.txt")
            .last()
            .unwrap()
            .starts_with("https://download.eclipse.org/"));
    }

    /// 镜像全部失败时访问官方源，一旦成功或收到取消信号就不再发起下一次请求。
    #[test]
    fn falls_back_in_order_and_stops_on_success_or_cancel() {
        let cancel = AtomicBool::new(false);
        let mut attempts = Vec::new();
        try_sources(NPM, &cancel, |url, last| {
            attempts.push(url.to_owned());
            if last {
                Ok(())
            } else {
                Err("timeout".into())
            }
        })
        .unwrap();
        assert_eq!(attempts, NPM);
        let mut count = 0;
        try_sources(NPM, &cancel, |_, _| {
            count += 1;
            Ok(())
        })
        .unwrap();
        assert_eq!(count, 1);
        let error = try_sources::<()>(NPM, &cancel, |_, _| {
            count += 1;
            cancel.store(true, Ordering::SeqCst);
            Err("timeout".into())
        })
        .unwrap_err();
        assert_eq!(count, 2);
        assert_eq!(error, "Installation cancelled");
    }

    /// 缺少官方摘要时跳过内置加速站，显式配置的站点仍位于直连之前，重复地址只访问一次。
    #[test]
    fn mirrors_require_a_trusted_digest_and_never_replace_upstream() {
        let mut recipe = builtin("mde.marksman").install;
        let url = "https://github.com/x/y/releases/download/v1/server.zip";
        assert_eq!(github_urls(&recipe, url, ""), vec![url]);
        recipe.accelerator = format!("{}/", GITHUB[1]);
        let urls = github_urls(&recipe, url, &"a".repeat(64));
        assert_eq!(urls.len(), GITHUB.len() + 1);
        assert_eq!(urls.first().unwrap(), &format!("{}/{url}", GITHUB[1]));
        assert_eq!(urls.last().unwrap(), url);
        assert_eq!(github_urls(&recipe, url, "").len(), 2);
    }

    /// 某个平台缺少摘要时不能错误采用相邻附件的摘要。
    #[test]
    fn digest_is_bound_to_the_exact_release_asset() {
        let digest = "0f".repeat(32);
        let html = format!(
            r#"<li><a href="/repo/v1/a"></a></li><li><a href="/repo/v1/ab"></a><span>sha256:{digest}</span></li>"#
        );
        assert_eq!(asset_digest(&html, "/repo/v1/a"), None);
        assert_eq!(asset_digest(&html, "/repo/v1/ab"), Some(digest));
        assert_eq!(asset_digest(&html, "/repo/v2/ab"), None);
    }

    /// 用本地响应验证 HTTP 200 的错误页和摘要不符都切换来源，最终文件只包含最后一次成功的数据。
    #[test]
    fn download_discards_invalid_mirror_payloads() {
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let payload = b"PK\x03\x04verified";
        let hash = format!("{:x}", Sha256::digest(payload));
        let server = thread::spawn(move || {
            for bytes in [
                b"<html>error</html>".as_slice(),
                b"PK\x03\x04wrong checksum",
                payload,
            ] {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut data = [0; 1024];
                let _ = stream.read(&mut data).unwrap();
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    bytes.len()
                )
                .unwrap();
                stream.write_all(bytes).unwrap();
            }
        });
        let tmp = tempfile::tempdir().unwrap();
        let output = tmp.path().join("archive");
        let cancel = AtomicBool::new(false);
        let client = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap();
        let result = try_sources(&["one", "two", "official"], &cancel, |name, _| {
            download_once(
                client.get(format!("http://{addr}/{name}")),
                "zip",
                &output,
                &hash,
                &Reporter(None),
                "test",
                &cancel,
            )
        })
        .unwrap();
        assert!(result.ends_with("/official"));
        server.join().unwrap();
        assert_eq!(fs::read(output).unwrap(), payload);
    }
}
