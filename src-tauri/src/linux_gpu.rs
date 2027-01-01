use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LinuxGpuInfo {
    pub id: String,
    pub name: String,
    pub vendor: String,
    pub driver: String,
    pub render_node: String,
}

#[derive(Debug, Clone)]
struct GpuDevice {
    info: LinuxGpuInfo,
    vendor_id: String,
    device_id: String,
}

fn settings_path() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("HARBOR_SETTINGS_PATH") {
        if !path.is_empty() {
            return Some(PathBuf::from(path));
        }
    }
    let base = std::env::var_os("XDG_DATA_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME")
                .filter(|value| !value.is_empty())
                .map(|home| PathBuf::from(home).join(".local").join("share"))
        })?;
    Some(base.join("app.harbor").join("settings.json"))
}

fn is_pci_address(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 12
        && bytes[4] == b':'
        && bytes[7] == b':'
        && bytes[10] == b'.'
        && bytes[..4].iter().all(u8::is_ascii_hexdigit)
        && bytes[5..7].iter().all(u8::is_ascii_hexdigit)
        && bytes[8..10].iter().all(u8::is_ascii_hexdigit)
        && bytes[11].is_ascii_hexdigit()
}

fn selected_setting() -> Option<String> {
    let raw = std::fs::read_to_string(settings_path()?).ok()?;
    let parsed: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let value = parsed.get("linuxGpu")?.as_str()?.trim();
    if value.is_empty() || value.eq_ignore_ascii_case("auto") || !is_pci_address(value) {
        return None;
    }
    Some(value.to_ascii_lowercase())
}

fn read_trimmed(path: &Path) -> Option<String> {
    std::fs::read_to_string(path)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn pci_ids_path() -> Option<PathBuf> {
    [
        "/usr/share/hwdata/pci.ids",
        "/usr/share/misc/pci.ids",
        "/usr/share/pci.ids",
    ]
    .iter()
    .map(PathBuf::from)
    .find(|path| path.is_file())
}

fn pci_name_lookup(vendor_id: &str, device_id: &str) -> Option<(String, String)> {
    let text = std::fs::read_to_string(pci_ids_path()?).ok()?;
    let mut vendor_name: Option<String> = None;
    let mut device_name: Option<String> = None;
    let mut in_vendor = false;
    for line in text.lines() {
        if line.starts_with('#') || line.is_empty() {
            continue;
        }
        if !line.starts_with('\t') {
            let Some(prefix) = line.get(..4) else {
                if in_vendor {
                    break;
                }
                continue;
            };
            if in_vendor && !prefix.eq_ignore_ascii_case(vendor_id) {
                break;
            }
            if prefix.eq_ignore_ascii_case(vendor_id) {
                in_vendor = true;
                vendor_name = Some(
                    line.get(4..)
                        .unwrap_or_default()
                        .trim()
                        .to_string(),
                );
            }
            continue;
        }
        if !in_vendor {
            continue;
        }
        let Some(rest) = line.strip_prefix('\t') else {
            continue;
        };
        if rest.starts_with('\t') {
            continue;
        }
        let Some(prefix) = rest.get(..4) else {
            continue;
        };
        if prefix.eq_ignore_ascii_case(device_id) {
            let name = rest.get(4..).unwrap_or_default().trim().to_string();
            if !name.is_empty() {
                device_name = Some(name);
            }
            break;
        }
    }
    vendor_name.zip(device_name)
}

fn friendly_vendor(vendor_id: &str, fallback: &str) -> String {
    match vendor_id.to_ascii_lowercase().as_str() {
        "1002" => "AMD".to_string(),
        "10de" => "NVIDIA".to_string(),
        "8086" => "Intel".to_string(),
        _ => fallback
            .split('[')
            .next()
            .unwrap_or(fallback)
            .trim()
            .to_string(),
    }
}

fn detect_gpu_devices() -> Vec<GpuDevice> {
    let Ok(entries) = std::fs::read_dir("/sys/class/drm") else {
        return Vec::new();
    };
    let mut gpus: Vec<GpuDevice> = Vec::new();
    for entry in entries.flatten() {
        let card = entry.file_name().to_string_lossy().to_string();
        let Some(suffix) = card.strip_prefix("card") else {
            continue;
        };
        if suffix.is_empty() || !suffix.chars().all(|ch| ch.is_ascii_digit()) {
            continue;
        }
        let device = entry.path().join("device");
        if !device.join("vendor").is_file() {
            continue;
        }
        let vendor_raw = read_trimmed(&device.join("vendor")).unwrap_or_default();
        let device_raw = read_trimmed(&device.join("device")).unwrap_or_default();
        let vendor_id = vendor_raw
            .trim_start_matches("0x")
            .to_ascii_lowercase();
        let device_id = device_raw
            .trim_start_matches("0x")
            .to_ascii_lowercase();
        let uevent = std::fs::read_to_string(device.join("uevent")).unwrap_or_default();
        let pci_address = uevent
            .lines()
            .find_map(|line| line.strip_prefix("PCI_SLOT_NAME="))
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
            .or_else(|| {
                std::fs::read_link(&device)
                    .ok()
                    .and_then(|target| target.file_name().map(|name| name.to_string_lossy().to_string()))
                    .filter(|value| is_pci_address(value))
            });
        let Some(pci_address) = pci_address else {
            continue;
        };
        if !is_pci_address(&pci_address) {
            continue;
        }
        let pci_address = pci_address.to_ascii_lowercase();
        let driver = std::fs::read_link(device.join("driver"))
            .ok()
            .and_then(|target| target.file_name().map(|name| name.to_string_lossy().to_string()))
            .unwrap_or_else(|| "unknown".to_string());
        let render_node = std::fs::read_dir(device.join("drm"))
            .ok()
            .and_then(|nodes| {
                nodes.flatten().find_map(|node| {
                    let name = node.file_name().to_string_lossy().to_string();
                    name.starts_with("renderD")
                        .then(|| format!("/dev/dri/{name}"))
                })
            })
            .unwrap_or_default();
        let lookup = pci_name_lookup(&vendor_id, &device_id);
        let vendor = friendly_vendor(
            &vendor_id,
            lookup
                .as_ref()
                .map(|(vendor, _)| vendor.as_str())
                .unwrap_or(&vendor_id),
        );
        let name = match lookup {
            Some((_, device)) if !device.is_empty() => format!("{vendor} {device}"),
            _ => format!("{vendor} {}:{}", vendor_id, device_id),
        };
        gpus.push(GpuDevice {
            info: LinuxGpuInfo {
                id: pci_address,
                name,
                vendor,
                driver,
                render_node,
            },
            vendor_id,
            device_id,
        });
    }
    gpus.sort_by(|a, b| a.info.id.cmp(&b.info.id));
    gpus
}

/// Applies the saved graphics-card choice before GTK/EGL initializes.
pub fn configure_linux_gpu() {
    let Some(selected) = selected_setting() else {
        return;
    };
    let gpus = detect_gpu_devices();
    let Some(gpu) = gpus
        .iter()
        .find(|gpu| gpu.info.id.eq_ignore_ascii_case(&selected))
    else {
        eprintln!(
            "[harbor::linux_gpu] selected GPU {selected} was not found; using automatic selection"
        );
        return;
    };
    let pci = gpu.info.id.replace(':', "_").replace('.', "_");
    let dri_prime = format!("pci-{pci}");
    let vulkan_device = format!("{}:{}!", gpu.vendor_id, gpu.device_id);
    std::env::set_var("DRI_PRIME", &dri_prime);
    std::env::set_var("MESA_VK_DEVICE_SELECT", &vulkan_device);
    eprintln!(
        "[harbor::linux_gpu] using {} ({}) DRI_PRIME={} MESA_VK_DEVICE_SELECT={}",
        gpu.info.name, gpu.info.id, dri_prime, vulkan_device
    );
}

/// The selected GPU's render node, so VA-API decode runs on the same card.
pub fn selected_vaapi_device() -> Option<String> {
    let selected = selected_setting()?;
    detect_gpu_devices()
        .into_iter()
        .find(|gpu| gpu.info.id.eq_ignore_ascii_case(&selected))
        .map(|gpu| gpu.info.render_node)
        .filter(|node| !node.is_empty())
}

#[tauri::command]
pub fn linux_gpus() -> Vec<LinuxGpuInfo> {
    detect_gpu_devices()
        .into_iter()
        .map(|gpu| gpu.info)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::is_pci_address;

    #[test]
    fn validates_pci_addresses() {
        assert!(is_pci_address("0000:03:00.0"));
        assert!(is_pci_address("0000:0b:00.0"));
        assert!(!is_pci_address("auto"));
        assert!(!is_pci_address("0000:03:00"));
        assert!(!is_pci_address("0000:03:00.0/evil"));
    }
}

#[cfg(test)]
mod ipc_tests {
    use super::LinuxGpuInfo;
    use ts_rs::TS;

    #[test]
    fn export_bindings() {
        let cfg = ts_rs::Config::default();
        let decls = [LinuxGpuInfo::decl(&cfg)];
        crate::ipc_bindings::check("linux-gpu-ipc.ts", "src/linux_gpu.rs", &decls);
    }
}
