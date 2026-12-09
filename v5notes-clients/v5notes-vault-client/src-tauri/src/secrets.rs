use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(unix)]
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// 返回本地凭据存储目录（`<app_config_dir>/secrets`）。
/// 在 Unix 上目录权限为 `0700`，凭据文件权限为 `0600`（仅当前系统用户可读），
/// 避免调用 macOS 系统钥匙串导致频繁弹出授权密码框。
pub fn secrets_dir(base_dir: &Path) -> PathBuf {
    base_dir.join("secrets")
}

pub fn session_secrets_file(base_dir: &Path) -> PathBuf {
    secrets_dir(base_dir).join("session.json")
}

pub fn ai_keys_file(base_dir: &Path) -> PathBuf {
    secrets_dir(base_dir).join("ai-keys.json")
}

pub fn mcp_token_file(base_dir: &Path) -> PathBuf {
    secrets_dir(base_dir).join("mcp-token")
}

fn ensure_secrets_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("创建本地凭据目录失败: {e}"))?;
    #[cfg(unix)]
    {
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

/// 读取本地凭据文件；文件不存在返回 `Ok(None)`。
pub fn read_secret_file(path: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(content) => Ok(Some(content)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("读取本地凭据文件失败: {e}")),
    }
}

/// 以 `0600` 权限原子写入本地凭据文件。
pub fn write_secret_file(path: &Path, content: &str) -> Result<(), String> {
    let dir = path
        .parent()
        .ok_or_else(|| "无效的凭据文件路径".to_string())?;
    ensure_secrets_dir(dir)?;

    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("secret");
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = dir.join(format!(".{file_name}.tmp.{}.{seq}", std::process::id()));

    let mut opts = OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    opts.mode(0o600);

    {
        let mut file = opts
            .open(&tmp_path)
            .map_err(|e| format!("写入本地凭据文件失败: {e}"))?;
        file.write_all(content.as_bytes())
            .map_err(|e| format!("写入本地凭据文件失败: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("刷盘本地凭据文件失败: {e}"))?;
    }

    #[cfg(unix)]
    {
        let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
    }

    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("保存本地凭据文件失败: {e}")
    })?;

    #[cfg(unix)]
    {
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }

    Ok(())
}

/// 删除本地凭据文件；文件本就不存在时静默成功。
pub fn delete_secret_file(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("删除本地凭据文件失败: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_reads_and_deletes_secret_file_with_0600_mode() {
        let dir = std::env::temp_dir().join(format!("v5notes-secrets-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let file = ai_keys_file(&dir);

        assert_eq!(read_secret_file(&file).unwrap(), None);
        write_secret_file(&file, "{\"p1\":\"sk-secret\"}").unwrap();
        assert_eq!(
            read_secret_file(&file).unwrap().as_deref(),
            Some("{\"p1\":\"sk-secret\"}")
        );

        #[cfg(unix)]
        {
            let file_mode = fs::metadata(&file).unwrap().permissions().mode() & 0o777;
            let dir_mode = fs::metadata(secrets_dir(&dir)).unwrap().permissions().mode() & 0o777;
            assert_eq!(file_mode, 0o600);
            assert_eq!(dir_mode, 0o700);
        }

        delete_secret_file(&file).unwrap();
        assert_eq!(read_secret_file(&file).unwrap(), None);
        let _ = fs::remove_dir_all(&dir);
    }
}
