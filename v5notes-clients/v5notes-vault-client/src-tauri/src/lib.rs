pub mod ai;
pub mod direct_transfer;
pub mod mcp;
pub mod search_index;
pub mod secrets;
mod telemetry;

use std::path::PathBuf;
use std::process::Command;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::sync::Mutex;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::{
    image::Image,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::TrayIconBuilder,
    Emitter,
};
#[cfg(all(
    not(any(target_os = "android", target_os = "ios")),
    not(target_os = "macos")
))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::Manager;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri_plugin_autostart::ManagerExt as AutostartManagerExt;
use tauri_plugin_fs::FsExt;

/// 内置的更新端点（Kingfisher API，按 target / arch / current_version 返回更新清单或 204）。
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const UPDATE_FEED: &str = "https://kingfisher-api.v5ai.xin/v1/releases/v5notes_vault/tauri/{{target}}/{{arch}}/{{current_version}}";

#[tauri::command]
fn allow_vault_directory(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let root = PathBuf::from(&path);
    if !root.is_absolute() {
        return Err("vault root must be an absolute path".into());
    }
    // Recursive so vault notes + `.v5notes/**` are writable after dialog/reopen.
    // Explicit `.v5notes` allow keeps meta dirs reachable even if a host still
    // requires a literal leading dot in glob patterns.
    app.fs_scope()
        .allow_directory(&root, true)
        .map_err(|e| e.to_string())?;
    let meta = root.join(".v5notes");
    app.fs_scope()
        .allow_directory(&meta, true)
        .map_err(|e| e.to_string())?;
    // The `asset:` protocol checks its own scope (separate from plugin-fs at
    // runtime), so previews of `attachments/*` need the vault root allowed there too.
    app.asset_protocol_scope()
        .allow_directory(&root, true)
        .map_err(|e| e.to_string())?;
    Ok(())
}

// ---------------------------------------------------------------------------
// 导入扩展包
//
// 「导入」只把 zip 读成文件映射，交给前端放进 pending/ 暂存区；真正写进
// extensions/plugins 仍由前端 installCatalogPackage 负责。这样解压的边界检查
// （条目名、大小、编码）留在 Rust，写入路径只有一份实现。
// ---------------------------------------------------------------------------

/// 一个扩展包最多多少个文件、单文件多大、解开后总量多大。
const ZIP_MAX_ENTRIES: usize = 64;
const ZIP_MAX_FILE_BYTES: u64 = 1024 * 1024;
const ZIP_MAX_TOTAL_BYTES: u64 = 4 * 1024 * 1024;

#[derive(serde::Serialize, Debug)]
struct ExtensionZip {
    files: std::collections::BTreeMap<String, String>,
}

/// 包内文件名必须是平铺的单段名字：与前端 installCatalogPackage 的规则一致
/// （不允许子目录、不许 ..，否则会把文件写到插件目录之外）。
fn zip_entry_name_ok(name: &str) -> bool {
    if name.is_empty() || name == "." || name == ".." {
        return false;
    }
    if name.starts_with('.') || name.contains('/') || name.contains('\\') || name.contains('\0') {
        return false;
    }
    !name.chars().any(char::is_control)
}

fn read_extension_zip_files(path: &std::path::Path) -> Result<ExtensionZip, String> {
    let file = std::fs::File::open(path).map_err(|e| format!("无法打开扩展包: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("不是有效的 zip: {e}"))?;
    if archive.len() > ZIP_MAX_ENTRIES {
        return Err(format!("扩展包文件过多（上限 {ZIP_MAX_ENTRIES} 个）"));
    }
    let mut files = std::collections::BTreeMap::new();
    let mut total: u64 = 0;
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|e| format!("读取扩展包条目失败: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        // zip slip：条目名可能带路径，只接受平铺文件名。
        let name = entry.name().to_string();
        if !zip_entry_name_ok(&name) {
            return Err(format!("扩展包内文件名不合法「{name}」：只支持根目录下的文件"));
        }
        if entry.size() > ZIP_MAX_FILE_BYTES {
            return Err(format!("文件「{name}」超过 1 MiB"));
        }
        let mut raw = Vec::new();
        std::io::Read::read_to_end(&mut entry, &mut raw)
            .map_err(|e| format!("读取文件「{name}」失败: {e}"))?;
        total = total.saturating_add(raw.len() as u64);
        if total > ZIP_MAX_TOTAL_BYTES {
            return Err("扩展包解压后超过 4 MiB".into());
        }
        let text = String::from_utf8(raw)
            .map_err(|_| format!("文件「{name}」不是 UTF-8 文本，扩展包只接受文本文件"))?;
        files.insert(name, text);
    }
    if !files.contains_key("manifest.json") {
        return Err("扩展包缺少根目录下的 manifest.json".into());
    }
    Ok(ExtensionZip { files })
}

#[tauri::command]
fn read_extension_zip(path: String) -> Result<ExtensionZip, String> {
    let file = PathBuf::from(&path);
    if !file.is_absolute() {
        return Err("扩展包路径必须是绝对路径".into());
    }
    read_extension_zip_files(&file)
}

/// Open http(s) / mailto in the system browser (OAuth authorize URL, help links).
#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let Some(target) = openable_external_url(&url) else {
        return Err("只能打开 http、https 或 mailto 链接".into());
    };
    open_with_system(target).map_err(|error| format!("无法打开链接: {error}"))
}

fn openable_external_url(url: &str) -> Option<&str> {
    let target = url.trim();
    if target.is_empty() || target.chars().any(|ch| ch.is_control() || ch.is_whitespace()) {
        return None;
    }
    let lower = target.to_ascii_lowercase();
    if let Some(address) = lower.strip_prefix("mailto:") {
        if address.is_empty() {
            return None;
        }
        return Some(target);
    }
    let scheme_len = if lower.starts_with("https://") {
        "https://".len()
    } else if lower.starts_with("http://") {
        "http://".len()
    } else {
        return None;
    };
    let rest = &target[scheme_len..];
    if rest.is_empty() || rest.starts_with('/') || rest.starts_with('.') {
        return None;
    }
    Some(target)
}

fn open_with_system(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

const GH_STATUS_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);
const GH_STAR_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);

/// GitHub 仓库地址；star 引导与更新源指向同一个仓库。
fn github_repo_slug() -> &'static str {
    "zyw/v5notes"
}

#[derive(serde::Serialize)]
struct GithubStarStatus {
    /// 本机 gh CLI 已登录，可以在应用内直接 star。
    gh_available: bool,
    /// 已 star 过该仓库（含 gh 探测与本地记忆）。
    starred: bool,
}

/// 借用用户本机 gh CLI 的登录凭据查询 star 状态；不需要应用自己持有 token。
/// 任何失败或超时都按「gh 不可用」处理，前端回退到系统浏览器。
#[tauri::command]
async fn github_star_status() -> GithubStarStatus {
    tauri::async_runtime::spawn_blocking(probe_github_star_status)
        .await
        .unwrap_or(GithubStarStatus {
            gh_available: false,
            starred: false,
        })
}

/// 应用内直接 star：复用 gh CLI 凭据，成功返回 true。
#[tauri::command]
async fn github_star() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| gh_star_repo(github_repo_slug()))
        .await
        .map_err(|error| error.to_string())?
}

fn gh_candidates() -> [&'static str; 4] {
    // GUI 应用继承的 PATH 通常不含 Homebrew 路径，依次探测常见安装位置。
    if cfg!(target_os = "macos") {
        ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh", "gh"]
    } else {
        ["gh", "/usr/local/bin/gh", "/opt/homebrew/bin/gh", "/usr/bin/gh"]
    }
}

fn spawn_gh_program(program: &str, args: &[&str]) -> Result<std::process::Child, std::io::Error> {
    use std::process::Stdio;
    let mut command = Command::new(program);
    command
        .args(args)
        .env("GH_PROMPT_DISABLED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    command.spawn()
}

fn spawn_gh(args: &[&str]) -> Result<(&'static str, std::process::Child), String> {
    let mut last_error: Option<String> = None;
    for program in gh_candidates() {
        if program.starts_with('/') && !std::path::Path::new(program).is_file() {
            continue;
        }
        match spawn_gh_program(program, args) {
            Ok(child) => return Ok((program, child)),
            Err(error) => last_error = Some(error.to_string()),
        }
    }
    Err(last_error.unwrap_or_else(|| "gh not found".into()))
}

fn wait_with_timeout(
    mut child: std::process::Child,
    timeout: std::time::Duration,
) -> Result<bool, String> {
    let deadline = std::time::Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status.success()),
            Ok(None) => {
                if std::time::Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("gh timed out".into());
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            Err(error) => return Err(error.to_string()),
        }
    }
}

fn probe_github_star_status() -> GithubStarStatus {
    // GET user/starred/{repo}：204 表示已 star，404 表示未 star；已 star 时必然已认证，直接短路。
    let endpoint = format!("user/starred/{}", github_repo_slug());
    let Ok((program, child)) = spawn_gh(&["api", &endpoint]) else {
        return GithubStarStatus {
            gh_available: false,
            starred: false,
        };
    };
    match wait_with_timeout(child, GH_STATUS_TIMEOUT) {
        Ok(true) => GithubStarStatus {
            gh_available: true,
            starred: true,
        },
        Ok(false) => {
            let gh_available = spawn_gh_program(program, &["auth", "status"])
                .ok()
                .and_then(|auth_child| wait_with_timeout(auth_child, GH_STATUS_TIMEOUT).ok())
                .unwrap_or(false);
            GithubStarStatus {
                gh_available,
                starred: false,
            }
        }
        Err(_) => GithubStarStatus {
            gh_available: false,
            starred: false,
        },
    }
}

fn gh_star_repo(slug: &str) -> Result<bool, String> {
    let endpoint = format!("user/starred/{slug}");
    let (_, child) = spawn_gh(&["api", "-X", "PUT", &endpoint])?;
    wait_with_timeout(child, GH_STAR_TIMEOUT)
}

/// Session tokens stored in a local `0600` secrets file (`secrets/session.json`)
/// inside the app config directory (no OS keychain prompts). One entry per
/// account label; both tokens share a serialized payload so they rotate
/// together. Username stays client-side — it is not a secret.
#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct KeychainPayload {
    token: String,
    #[serde(rename = "refreshToken")]
    refresh_token: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct KeychainArgs {
    account: String,
    /// "get" | "set" | "delete"
    operation: String,
    #[serde(default)]
    token: String,
    #[serde(default)]
    refresh_token: String,
}

fn load_session_secrets_map(
    path: &std::path::Path,
) -> Result<std::collections::HashMap<String, KeychainPayload>, String> {
    let Some(raw) = secrets::read_secret_file(path)? else {
        return Ok(std::collections::HashMap::new());
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(std::collections::HashMap::new());
    }
    serde_json::from_str(trimmed).map_err(|e| format!("解析本地会话凭据失败: {e}"))
}

fn save_session_secrets_map(
    path: &std::path::Path,
    map: &std::collections::HashMap<String, KeychainPayload>,
) -> Result<(), String> {
    if map.is_empty() {
        return secrets::delete_secret_file(path);
    }
    let json = serde_json::to_string(map).map_err(|e| e.to_string())?;
    secrets::write_secret_file(path, &json)
}

#[tauri::command]
fn keychain(app: tauri::AppHandle, args: KeychainArgs) -> Result<Option<KeychainPayload>, String> {
    if args.account.is_empty() || args.account.contains(['/', '\\', '\0']) {
        return Err("invalid keychain account".into());
    }
    let root = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法获取应用配置目录: {e}"))?;
    let path = secrets::session_secrets_file(&root);
    match args.operation.as_str() {
        "get" => {
            let map = load_session_secrets_map(&path).unwrap_or_default();
            Ok(map.get(&args.account).cloned())
        }
        "set" => {
            let mut map = load_session_secrets_map(&path).unwrap_or_default();
            let payload = KeychainPayload {
                token: args.token,
                refresh_token: args.refresh_token,
            };
            // Empty access token means nothing worth keeping: drop the entry.
            if payload.token.is_empty() {
                if map.remove(&args.account).is_some() {
                    save_session_secrets_map(&path, &map)?;
                }
                return Ok(None);
            }
            map.insert(args.account, payload.clone());
            save_session_secrets_map(&path, &map)?;
            Ok(Some(payload))
        }
        "delete" => {
            // Missing entry is fine — clearing an already-cleared session.
            if let Ok(mut map) = load_session_secrets_map(&path) {
                if map.remove(&args.account).is_some() {
                    let _ = save_session_secrets_map(&path, &map);
                }
            }
            Ok(None)
        }
        other => Err(format!("unknown keychain operation: {other}")),
    }
}

// ---------------------------------------------------------------------------
// 在线升级
//
// 检查、下载、安装分三步，由 `app_update_check` / `app_update_download` /
// `app_update_install` 分别驱动。下载的字节留在 AppState 里直到安装，
// 这样「稍后重启」不会丢掉已下载的包；取消下载只递增 generation，
// 迟到的下载结果不会覆盖新的检查结果。
// ---------------------------------------------------------------------------

/// 只接受 https 更新端点。非法或空值回退到内置的更新端点。
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn https_update_feed(value: &str) -> Option<&str> {
    let target = value.trim();
    let rest = target.strip_prefix("https://")?;
    if rest.is_empty() || rest.chars().any(|ch| ch.is_whitespace() || ch.is_control()) {
        return None;
    }
    Some(target)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[derive(Default)]
struct HeldUpdate {
    update: Mutex<Option<tauri_plugin_updater::Update>>,
    bytes: Mutex<Option<Vec<u8>>>,
    generation: AtomicU64,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
impl HeldUpdate {
    fn store(&self, update: tauri_plugin_updater::Update) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        *self.bytes.lock().expect("update bytes") = None;
        *self.update.lock().expect("update") = Some(update);
    }

    fn clone_update(&self) -> Option<tauri_plugin_updater::Update> {
        self.update.lock().expect("update").clone()
    }

    fn store_bytes(&self, bytes: Vec<u8>) {
        *self.bytes.lock().expect("update bytes") = Some(bytes);
    }

    fn take_bytes(&self) -> Option<Vec<u8>> {
        self.bytes.lock().expect("update bytes").take()
    }

    fn clear(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        *self.update.lock().expect("update") = None;
        *self.bytes.lock().expect("update bytes") = None;
    }

    fn cancel_download(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        *self.bytes.lock().expect("update bytes") = None;
    }

    fn current_generation(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
    }
}

/// 检查结果回给前端的形状。字段在移动端 stub 里不被读取。
#[allow(dead_code)]
#[derive(serde::Serialize)]
struct UpdateOffer {
    version: String,
    notes: String,
    date: Option<String>,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[derive(Clone, serde::Serialize)]
struct UpdateProgress {
    received: usize,
    total: Option<u64>,
}

/// V5NOTES_UPDATE_FEED 指向自建镜像时使用；值不是 https 就忽略。
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn feed_override() -> Option<String> {
    let value = std::env::var("V5NOTES_UPDATE_FEED").ok()?;
    let endpoint = https_update_feed(&value)?;
    if endpoint == UPDATE_FEED {
        return None;
    }
    Some(endpoint.to_string())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
async fn app_update_check(app: tauri::AppHandle) -> Result<Option<UpdateOffer>, String> {
    use tauri_plugin_updater::UpdaterExt;

    let mut builder = app.updater_builder();
    if let Some(endpoint) = feed_override() {
        let url = endpoint
            .parse()
            .map_err(|_| "更新地址无效".to_string())?;
        builder = builder
            .endpoints(vec![url])
            .map_err(|error| error.to_string())?;
    }
    let update = builder
        .build()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| error.to_string())?;
    let Some(update) = update else {
        app.state::<HeldUpdate>().clear();
        return Ok(None);
    };
    let date = update
        .raw_json
        .get("pub_date")
        .and_then(|value| value.as_str())
        .map(str::to_string);
    let offer = UpdateOffer {
        version: update.version.clone(),
        notes: update.body.clone().unwrap_or_default(),
        date,
    };
    app.state::<HeldUpdate>().store(update);
    Ok(Some(offer))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
async fn app_update_download(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Emitter;

    let (generation, update) = {
        let held = app.state::<HeldUpdate>();
        (held.current_generation(), held.clone_update())
    };
    let update = update.ok_or_else(|| "没有待下载的更新".to_string())?;
    let progress = app.clone();
    let bytes = update
        .download(
            move |chunk, total| {
                let _ = progress.emit(
                    "update-download-progress",
                    UpdateProgress {
                        received: chunk,
                        total,
                    },
                );
            },
            || {},
        )
        .await
        .map_err(|error| error.to_string())?;
    let held = app.state::<HeldUpdate>();
    if held.current_generation() != generation {
        return Err("下载已取消".into());
    }
    held.store_bytes(bytes);
    Ok(())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn app_update_install(app: tauri::AppHandle) -> Result<(), String> {
    let held = app.state::<HeldUpdate>();
    let update = held
        .clone_update()
        .ok_or_else(|| "没有待安装的更新".to_string())?;
    let bytes = held
        .take_bytes()
        .ok_or_else(|| "更新包还没有下载完成".to_string())?;
    update.install(bytes).map_err(|error| error.to_string())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn app_update_close(app: tauri::AppHandle) {
    app.state::<HeldUpdate>().clear();
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn app_update_cancel(app: tauri::AppHandle) {
    app.state::<HeldUpdate>().cancel_download();
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn app_update_check() -> Result<Option<UpdateOffer>, String> {
    Err("此平台不支持应用内更新".into())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn app_update_download() -> Result<(), String> {
    Err("此平台不支持应用内更新".into())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
fn app_update_install() -> Result<(), String> {
    Err("此平台不支持应用内更新".into())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
fn app_update_close() {}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
fn app_update_cancel() {}

#[tauri::command]
fn update_host_os() -> &'static str {
    if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

/// Restores the macOS Dock icon from the bundled icns. Needed at startup and
/// after switching ActivationPolicy from Accessory back to Regular, when macOS
/// otherwise resets the Dock tile to the generic `exec` binary icon in dev mode.
#[cfg(target_os = "macos")]
fn apply_macos_dock_icon() {
    use objc2::{AllocAnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    let mtm = unsafe { MainThreadMarker::new_unchecked() };
    let app = NSApplication::sharedApplication(mtm);
    let data = NSData::with_bytes(include_bytes!("../icons/icon.icns"));
    if let Some(icon) = NSImage::initWithData(NSImage::alloc(), &data) {
        unsafe { app.setApplicationIconImage(Some(&icon)) };
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn show_main_window(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
        let _ = app.run_on_main_thread(apply_macos_dock_icon);
        let _ = app.show();
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn hide_main_window_to_tray(window: &tauri::Window) {
    let _ = window.hide();
    #[cfg(target_os = "macos")]
    let _ = window
        .app_handle()
        .set_activation_policy(tauri::ActivationPolicy::Accessory);
}

#[tauri::command]
fn exit_app(app: tauri::AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn show_main_window_cmd(app: tauri::AppHandle) {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    show_main_window(&app);
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let _ = app;
}

fn normalize_color_mode(mode: &str) -> Option<&'static str> {
    match mode.trim() {
        "system" => Some("system"),
        "light" => Some("light"),
        "dark" => Some("dark"),
        _ => None,
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
struct TrayMenuHandles {
    autostart: CheckMenuItem<tauri::Wry>,
    mode_system: CheckMenuItem<tauri::Wry>,
    mode_light: CheckMenuItem<tauri::Wry>,
    mode_dark: CheckMenuItem<tauri::Wry>,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
impl TrayMenuHandles {
    fn set_autostart_checked(&self, enabled: bool) {
        let _ = self.autostart.set_checked(enabled);
    }

    fn set_color_mode(&self, mode: &str) {
        let _ = self.mode_system.set_checked(mode == "system");
        let _ = self.mode_light.set_checked(mode == "light");
        let _ = self.mode_dark.set_checked(mode == "dark");
    }
}

#[tauri::command]
fn autostart_is_supported() -> bool {
    !cfg!(any(target_os = "android", target_os = "ios"))
}

#[tauri::command]
fn autostart_is_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        app.autolaunch()
            .is_enabled()
            .map_err(|error| error.to_string())
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = app;
        Ok(false)
    }
}

#[tauri::command]
fn set_autostart_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let autolaunch = app.autolaunch();
        let result = if enabled {
            autolaunch.enable()
        } else {
            autolaunch.disable()
        };
        result.map_err(|error| error.to_string())?;
        if let Some(handles) = app.try_state::<TrayMenuHandles>() {
            handles.set_autostart_checked(enabled);
        }
        let _ = app.emit_to("main", "autostart-changed", enabled);
        Ok(())
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, enabled);
        Err("此平台不支持开机启动".into())
    }
}

#[tauri::command]
fn sync_tray_color_mode(app: tauri::AppHandle, mode: String) -> Result<(), String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let canonical = normalize_color_mode(&mode)
            .ok_or_else(|| format!("不支持的色模式: {mode}"))?;
        if let Some(handles) = app.try_state::<TrayMenuHandles>() {
            handles.set_color_mode(canonical);
        }
        Ok(())
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, mode);
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = tauri::Builder::default()
        // single-instance must be registered first so a second launch exits before other plugins run.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name("v5notes-vault")
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());

    #[cfg(any(target_os = "android", target_os = "ios"))]
    let builder = tauri::Builder::default();

    let app = builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(ai::AiRuntimeState::default())
        .manage(mcp::McpRuntimeState::default())
        .manage(search_index::SearchIndexState::default())
        .invoke_handler(tauri::generate_handler![
            allow_vault_directory,
            read_extension_zip,
            open_external_url,
            github_star_status,
            github_star,
            keychain,
            update_host_os,
            app_update_check,
            app_update_download,
            app_update_install,
            app_update_close,
            app_update_cancel,
            exit_app,
            show_main_window_cmd,
            autostart_is_supported,
            autostart_is_enabled,
            set_autostart_enabled,
            sync_tray_color_mode,
            ai::ai_provider_list,
            ai::ai_provider_save,
            ai::ai_provider_delete,
            ai::ai_provider_import_json,
            ai::ai_provider_probe_local,
            ai::ai_provider_parse_file,
            ai::ai_provider_fetch_models,
            ai::ai_provider_probe_models,
            ai::ai_provider_probe_model,
            ai::ai_behavior_get,
            ai::ai_behavior_save,
            ai::ai_chat_stream_start,
            ai::ai_chat_stream_cancel,
            mcp::mcp_get_status,
            mcp::mcp_save_settings,
            mcp::mcp_toggle_http,
            mcp::mcp_get_token,
            mcp::mcp_reset_token,
            mcp::mcp_set_vault_access,
            mcp::mcp_list_audit,
            mcp::mcp_clear_audit,
            mcp::mcp_list_pending_approvals,
            mcp::mcp_respond_approval,
            search_index::vault_search_sync_index,
            search_index::vault_search_sync_paths,
            search_index::vault_search_query,
            search_index::vault_search_attachment_refs,
            search_index::vault_search_rebuild,
            search_index::vault_search_stats,
            search_index::vault_search_close,
            direct_transfer::vault_http_put_bytes,
            direct_transfer::vault_http_get_bytes
        ])
        .setup(|app| {
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                let show = MenuItem::with_id(app, "show", "显示窗口", true, None::<&str>)?;
                let sep1 = PredefinedMenuItem::separator(app)?;
                let mode_system = CheckMenuItem::with_id(app, "color-mode-system", "跟随系统", true, true, None::<&str>)?;
                let mode_light = CheckMenuItem::with_id(app, "color-mode-light", "浅色", true, false, None::<&str>)?;
                let mode_dark = CheckMenuItem::with_id(app, "color-mode-dark", "深色", true, false, None::<&str>)?;
                let appearance_sub = Submenu::with_id_and_items(
                    app,
                    "appearance",
                    "外观",
                    true,
                    &[&mode_system, &mode_light, &mode_dark],
                )?;
                let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);
                let autostart = CheckMenuItem::with_id(app, "autostart", "开机启动", true, autostart_enabled, None::<&str>)?;
                let check_update = MenuItem::with_id(app, "check-update", "检查更新…", true, None::<&str>)?;
                let open_settings = MenuItem::with_id(app, "open-settings", "打开设置…", true, None::<&str>)?;
                let sep2 = PredefinedMenuItem::separator(app)?;
                let quit = MenuItem::with_id(app, "quit", "退出 V5Notes Vault", true, None::<&str>)?;
                let menu = Menu::with_items(
                    app,
                    &[
                        &show,
                        &sep1,
                        &appearance_sub,
                        &autostart,
                        &check_update,
                        &open_settings,
                        &sep2,
                        &quit,
                    ],
                )?;

                // macOS menu bar uses a template mono glyph; Windows/Linux need a colored icon.
                #[cfg(target_os = "macos")]
                let tray_icon = Image::from_bytes(include_bytes!("../icons/tray-mono.png"))?;
                #[cfg(not(target_os = "macos"))]
                let tray_icon = Image::from_bytes(include_bytes!("../icons/tray.png"))?;

                let tray = TrayIconBuilder::with_id("main-tray")
                    .icon(tray_icon)
                    .icon_as_template(cfg!(target_os = "macos"))
                    .tooltip("V5Notes Vault")
                    .menu(&menu)
                    .show_menu_on_left_click(cfg!(target_os = "macos"))
                    .on_menu_event(|app, event| match event.id().as_ref() {
                        "show" => show_main_window(app),
                        id @ ("color-mode-system" | "color-mode-light" | "color-mode-dark") => {
                            let mode = match id {
                                "color-mode-light" => "light",
                                "color-mode-dark" => "dark",
                                _ => "system",
                            };
                            if let Some(handles) = app.try_state::<TrayMenuHandles>() {
                                handles.set_color_mode(mode);
                            }
                            let _ = app.emit_to("main", "tray-color-mode-changed", mode);
                        }
                        "autostart" => {
                            let autolaunch = app.autolaunch();
                            let current = autolaunch.is_enabled().unwrap_or(false);
                            let target = !current;
                            let ok = if target {
                                autolaunch.enable().is_ok()
                            } else {
                                autolaunch.disable().is_ok()
                            };
                            let final_state = if ok { target } else { current };
                            if let Some(handles) = app.try_state::<TrayMenuHandles>() {
                                handles.set_autostart_checked(final_state);
                            }
                            if ok {
                                let _ = app.emit_to("main", "autostart-changed", final_state);
                            }
                        }
                        "check-update" => {
                            show_main_window(app);
                            let _ = app.emit_to("main", "tray-check-update", ());
                        }
                        "open-settings" => {
                            show_main_window(app);
                            let _ = app.emit_to("main", "tray-open-settings", ());
                        }
                        "quit" => {
                            if app.emit_to("main", "app-exit-requested", ()).is_err() {
                                app.exit(0);
                            }
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        #[cfg(not(target_os = "macos"))]
                        match event {
                            TrayIconEvent::Click {
                                button: MouseButton::Left,
                                button_state: MouseButtonState::Up,
                                ..
                            }
                            | TrayIconEvent::DoubleClick {
                                button: MouseButton::Left,
                                ..
                            } => {
                                show_main_window(tray.app_handle());
                            }
                            _ => {}
                        }
                        #[cfg(target_os = "macos")]
                        let _ = (tray, event);
                    })
                    .build(app)?;
                app.manage(TrayMenuHandles {
                    autostart,
                    mode_system,
                    mode_light,
                    mode_dark,
                });
                app.manage(tray);
                app.manage(HeldUpdate::default());
                #[cfg(target_os = "macos")]
                apply_macos_dock_icon();
            }
            // Linux / Windows debug builds can register the scheme at runtime.
            // macOS registers via the packaged Info.plist after install/bundle.
            #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = app.deep_link().register_all();
            }
            let autostart_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                mcp::maybe_autostart_http(autostart_handle).await;
            });
            telemetry::send_event(app.handle(), "launch");
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    hide_main_window_to_tray(window);
                }
            }
            #[cfg(any(target_os = "android", target_os = "ios"))]
            let _ = (window, event);
        })
        .build(tauri::generate_context!())
        .expect("failed to start V5Notes Vault");

    app.run(|app_handle, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            show_main_window(app_handle);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app_handle, event);
    });
}

#[cfg(test)]
mod extension_zip_tests {
    use super::{read_extension_zip_files, zip_entry_name_ok};

    /// 用最小的 stored（不压缩）zip 造一个包，避免测试依赖压缩实现。
    fn write_zip(path: &std::path::Path, entries: &[(&str, &[u8])]) {
        let mut body = Vec::new();
        let mut central = Vec::new();
        for (name, data) in entries {
            let offset = body.len() as u32;
            let crc = crc32(data);
            body.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
            body.extend_from_slice(&20u16.to_le_bytes());
            body.extend_from_slice(&0u16.to_le_bytes());
            body.extend_from_slice(&0u16.to_le_bytes());
            body.extend_from_slice(&0u16.to_le_bytes());
            body.extend_from_slice(&0u16.to_le_bytes());
            body.extend_from_slice(&crc.to_le_bytes());
            body.extend_from_slice(&(data.len() as u32).to_le_bytes());
            body.extend_from_slice(&(data.len() as u32).to_le_bytes());
            body.extend_from_slice(&(name.len() as u16).to_le_bytes());
            body.extend_from_slice(&0u16.to_le_bytes());
            body.extend_from_slice(name.as_bytes());
            body.extend_from_slice(data);

            central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
            central.extend_from_slice(&20u16.to_le_bytes());
            central.extend_from_slice(&20u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&crc.to_le_bytes());
            central.extend_from_slice(&(data.len() as u32).to_le_bytes());
            central.extend_from_slice(&(data.len() as u32).to_le_bytes());
            central.extend_from_slice(&(name.len() as u16).to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u32.to_le_bytes());
            central.extend_from_slice(&offset.to_le_bytes());
            central.extend_from_slice(name.as_bytes());
        }
        let central_offset = body.len() as u32;
        let mut out = body;
        out.extend_from_slice(&central);
        let central_size = central.len() as u32;
        out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&central_size.to_le_bytes());
        out.extend_from_slice(&central_offset.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        std::fs::write(path, out).unwrap();
    }

    fn crc32(data: &[u8]) -> u32 {
        let mut crc = 0xffff_ffffu32;
        for byte in data {
            crc ^= *byte as u32;
            for _ in 0..8 {
                crc = if crc & 1 == 1 { (crc >> 1) ^ 0xedb8_8320 } else { crc >> 1 };
            }
        }
        !crc
    }

    fn temp_zip(name: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(name);
        let _ = std::fs::remove_file(&path);
        path
    }

    #[test]
    fn accepts_flat_text_package() {
        let path = temp_zip("v5notes-ext-ok.zip");
        write_zip(&path, &[
            ("manifest.json", b"{\"id\":\"demo\"}"),
            ("main.js", b"module.exports = class {}"),
        ]);
        let zip = read_extension_zip_files(&path).unwrap();
        assert_eq!(zip.files.len(), 2);
        assert!(zip.files.contains_key("manifest.json"));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn requires_root_manifest() {
        let path = temp_zip("v5notes-ext-no-manifest.zip");
        write_zip(&path, &[("main.js", b"x")]);
        assert!(read_extension_zip_files(&path).unwrap_err().contains("manifest.json"));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn rejects_nested_and_traversing_names() {
        let path = temp_zip("v5notes-ext-nested.zip");
        write_zip(&path, &[
            ("manifest.json", b"{}"),
            ("dist/main.js", b"x"),
        ]);
        assert!(read_extension_zip_files(&path).unwrap_err().contains("文件名不合法"));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn rejects_non_utf8_payload() {
        let path = temp_zip("v5notes-ext-binary.zip");
        write_zip(&path, &[
            ("manifest.json", b"{}"),
            ("main.js", &[0xff, 0xfe, 0x00]),
        ]);
        assert!(read_extension_zip_files(&path).unwrap_err().contains("UTF-8"));
        let _ = std::fs::remove_file(&path);
    }

    /// 仓库里随源码保存的测试包：导入流程用它验证端到端行为。
    #[test]
    fn reads_the_shipped_import_test_zip() {
        let zip_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../src/plugin-host/samples/import-test.zip");
        let zip = read_extension_zip_files(&zip_path).unwrap();
        assert_eq!(
            zip.files.keys().cloned().collect::<Vec<_>>(),
            vec!["main.js".to_string(), "manifest.json".to_string()]
        );
        assert!(zip.files["manifest.json"].contains("\"id\": \"import-test\""));
        assert!(zip.files["main.js"].contains("module.exports"));
    }

    #[test]
    fn entry_name_rules() {
        assert!(zip_entry_name_ok("manifest.json"));
        assert!(zip_entry_name_ok("main.js"));
        assert!(!zip_entry_name_ok(""));
        assert!(!zip_entry_name_ok(".."));
        assert!(!zip_entry_name_ok(".hidden"));
        assert!(!zip_entry_name_ok("a/b.js"));
        assert!(!zip_entry_name_ok("a\\b.js"));
    }
}

#[cfg(all(test, not(any(target_os = "android", target_os = "ios"))))]
mod update_tests {
    use super::https_update_feed;

    #[test]
    fn accepts_only_https_update_feeds() {
        assert_eq!(
            https_update_feed(" https://kingfisher-api.v5ai.xin/v1/releases/v5notes_vault/tauri/{{target}}/{{arch}}/{{current_version}} "),
            Some("https://kingfisher-api.v5ai.xin/v1/releases/v5notes_vault/tauri/{{target}}/{{arch}}/{{current_version}}")
        );
        assert_eq!(https_update_feed("http://example.com/latest.json"), None);
        assert_eq!(https_update_feed("https://"), None);
        assert_eq!(https_update_feed("https://example.com/a b.json"), None);
        assert_eq!(https_update_feed("https://example.com/\u{7}"), None);
    }
}

#[cfg(test)]
mod tray_settings_tests {
    use super::normalize_color_mode;

    #[test]
    fn normalizes_supported_color_modes() {
        assert_eq!(normalize_color_mode("system"), Some("system"));
        assert_eq!(normalize_color_mode(" light "), Some("light"));
        assert_eq!(normalize_color_mode("dark"), Some("dark"));
        assert_eq!(normalize_color_mode("auto"), None);
        assert_eq!(normalize_color_mode(""), None);
    }
}
