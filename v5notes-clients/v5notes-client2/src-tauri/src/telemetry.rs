use sha2::{Digest, Sha256};
use std::{fs, path::PathBuf, time::Duration};
use tauri::Manager;

const COLLECT_URL: &str = "https://kingfisher-api.v5ai.xin/v1/collect/app";
const APP_SLUG: &str = "v5notes_cloud";

fn get_or_create_device_hash(dir: PathBuf) -> String {
    let salt_file = dir.join(".telemetry_salt");
    let salt = fs::read_to_string(&salt_file)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            let generated = uuid::Uuid::new_v4().to_string();
            let _ = fs::create_dir_all(&dir);
            let _ = fs::write(&salt_file, &generated);
            generated
        });
    let mut hasher = Sha256::new();
    hasher.update(format!("{APP_SLUG}-device-v1:{salt}:{}", std::env::consts::OS));
    hex::encode(hasher.finalize())
}

/// event_type: install | launch | heartbeat | feature_use
pub fn send_event(app: &tauri::AppHandle, event_type: &'static str) {
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        // TODO: 若应用内有「匿名遥测」开关，关闭时在此 return
        let Ok(client) = reqwest::Client::builder()
            .user_agent(concat!("V5Notes Cloud/", env!("CARGO_PKG_VERSION")))
            .timeout(Duration::from_secs(4))
            .build()
        else {
            return;
        };

        let payload = serde_json::json!({
            "app_slug": APP_SLUG,
            "device_hash": get_or_create_device_hash(dir),
            "os": std::env::consts::OS, // macos / windows / linux / ios / android
            "app_version": env!("CARGO_PKG_VERSION"),
            "event_type": event_type,
            "daily_uses": 1
        });
        let _ = client.post(COLLECT_URL).json(&payload).send().await;
    });
}

#[cfg(test)]
mod tests {
    use super::get_or_create_device_hash;

    #[test]
    fn creates_persistent_sha256_device_hash() {
        let dir = std::env::temp_dir().join(format!("v5notes-cloud-telemetry-test-{}", uuid::Uuid::new_v4()));
        let first = get_or_create_device_hash(dir.clone());
        let second = get_or_create_device_hash(dir.clone());
        assert_eq!(first, second);
        assert_eq!(first.len(), 64);
        assert!(dir.join(".telemetry_salt").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
