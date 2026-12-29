//! Auto-download while Harbor is closed.
//!
//! `harbor --watch-auto-download` is a second, tiny life of the same program: no window, no web
//! view, no Tauri. It sleeps until the next episode is due, starts Harbor with
//! `--background-check` and ends. That Harbor stays hidden, checks, downloads, quits, and its exit
//! starts the watcher again. So the watcher and Harbor never run side by side for long, and the
//! page stays the only place that knows how to find a source.

use std::fs::{File, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const WATCH_ARG: &str = "--watch-auto-download";
const BACKGROUND_ARG: &str = "--background-check";
const AUTOSTART_NAME: &str = "Harbor Auto-download";

const STATE_FILE: &str = "auto-download-watch.json";
const WATCHER_LOCK: &str = "auto-download-watch.lock";
const HARBOR_LOCK: &str = "harbor-running.lock";

const POLL: Duration = Duration::from_secs(30);
/// Leaves the login and the network some time.
const FIRST_START_AFTER_MS: u64 = 60_000;
/// Keeps a check that never reports a new time from starting Harbor over and over.
const RETRY_AFTER_MS: u64 = 60 * 60 * 1000;
/// The hidden page reports every 30 seconds, or every minute when the web view slows it down. One
/// that is silent for this long is broken and would stay unseen forever.
const PAGE_DEADLINE: Duration = Duration::from_secs(300);
const WINDOW_POLL: Duration = Duration::from_secs(1);

static DATA_DIR: OnceLock<PathBuf> = OnceLock::new();
static BACKGROUND: AtomicBool = AtomicBool::new(false);
/// Seconds since the page last reported. Counted, not read from a clock, which goes on in standby.
static PAGE_SILENT: AtomicU64 = AtomicU64::new(0);
static HELD: AtomicBool = AtomicBool::new(false);
static RUNNING_LOCK: Mutex<Option<File>> = Mutex::new(None);
static STATE_WRITE: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct WatchState {
    enabled: bool,
    due_ms: Option<u64>,
    last_start_ms: Option<u64>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as u64)
}

/// The same folder as Tauri's `app_data_dir`, for the times there is no app to ask.
fn data_dir_for(identifier: &str) -> Option<PathBuf> {
    Some(dirs::data_dir()?.join(identifier))
}

fn read_state(dir: &Path) -> WatchState {
    std::fs::read(dir.join(STATE_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn update_state(dir: &Path, change: impl FnOnce(&mut WatchState)) -> Result<(), String> {
    let _guard = STATE_WRITE.lock().map_err(|error| error.to_string())?;
    let before = read_state(dir);
    let mut state = before;
    change(&mut state);
    if state == before {
        return Ok(());
    }
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let bytes = serde_json::to_vec(&state).map_err(|error| error.to_string())?;
    let staged = dir.join(format!("{STATE_FILE}.tmp"));
    std::fs::write(&staged, bytes).map_err(|error| error.to_string())?;
    std::fs::rename(&staged, dir.join(STATE_FILE)).map_err(|error| error.to_string())
}

/// `None` when another process holds it. The system frees it when its owner ends, even in a crash.
fn take_lock(dir: &Path, name: &str) -> Option<File> {
    std::fs::create_dir_all(dir).ok()?;
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join(name))
        .ok()?;
    file.try_lock().ok()?;
    Some(file)
}

/// When the watcher may start Harbor, or `None` when it has nothing to wait for.
fn start_at(state: WatchState, watching_since_ms: u64) -> Option<u64> {
    if !state.enabled {
        return None;
    }
    // The last start is always before this watch. A later time comes from a clock that was wrong.
    let after_last = state
        .last_start_ms
        .map_or(0, |last| last.min(watching_since_ms) + RETRY_AFTER_MS);
    Some(
        state
            .due_ms?
            .max(after_last)
            .max(watching_since_ms + FIRST_START_AFTER_MS),
    )
}

/// An AppImage runs from a mount that is gone after it ends; the file itself is in `APPIMAGE`.
fn program() -> Option<PathBuf> {
    if cfg!(target_os = "linux") {
        if let Some(image) = std::env::var_os("APPIMAGE") {
            return Some(image.into());
        }
    }
    std::env::current_exe().ok()
}

fn start(arg: &str) -> std::io::Result<()> {
    let program = program().ok_or(std::io::ErrorKind::NotFound)?;
    let mut command = std::process::Command::new(program);
    command
        .arg(arg)
        .current_dir(std::env::temp_dir())
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        command.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    command.spawn().map(|_| ())
}

#[cfg(windows)]
fn on_battery() -> bool {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut status = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut status) }.is_ok() && status.ACLineStatus == 0
}

#[cfg(target_os = "macos")]
fn on_battery() -> bool {
    std::process::Command::new("/usr/bin/pmset")
        .args(["-g", "batt"])
        .output()
        .is_ok_and(|out| String::from_utf8_lossy(&out.stdout).contains("'Battery Power'"))
}

#[cfg(target_os = "linux")]
fn on_battery() -> bool {
    let Ok(supplies) = std::fs::read_dir("/sys/class/power_supply") else {
        return false;
    };
    supplies.flatten().any(|supply| {
        let is = |name: &str, value: &str| {
            std::fs::read_to_string(supply.path().join(name))
                .is_ok_and(|text| text.trim().eq_ignore_ascii_case(value))
        };
        // The battery of a mouse or a headset has the scope "Device".
        is("type", "Battery") && is("status", "Discharging") && !is("scope", "Device")
    })
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
fn on_battery() -> bool {
    false
}

fn watch(dir: &Path) {
    let Some(_watching) = take_lock(dir, WATCHER_LOCK) else {
        return;
    };
    let mut since = now_ms();
    loop {
        // The Harbor that is closing right now may still hold its lock on the first look.
        std::thread::sleep(POLL);
        if take_lock(dir, HARBOR_LOCK).is_none() {
            return;
        }
        let now = now_ms();
        since = since.min(now);
        let Some(at) = start_at(read_state(dir), since) else {
            return;
        };
        // A laptop waits for its charger: a download would empty the battery with nobody there.
        if now < at || on_battery() {
            continue;
        }
        if update_state(dir, |state| state.last_start_ms = Some(now)).is_ok() {
            let _ = start(BACKGROUND_ARG);
        }
        return;
    }
}

/// Runs the watcher when this process was started as one. Call before anything else starts.
pub fn try_run(identifier: impl FnOnce() -> String) -> bool {
    if std::env::args_os().nth(1).as_deref() != Some(std::ffi::OsStr::new(WATCH_ARG)) {
        return false;
    }
    if let Some(dir) = data_dir_for(&identifier()) {
        watch(&dir);
    }
    true
}

fn asks_for_background(args: &[String]) -> bool {
    args.iter().any(|arg| arg == BACKGROUND_ARG)
}

/// Marks Harbor as running, and hidden if the watcher started it.
pub fn prepare(identifier: &str) {
    let args: Vec<String> = std::env::args().skip(1).collect();
    BACKGROUND.store(asks_for_background(&args), Ordering::SeqCst);
    let Some(dir) = data_dir_for(identifier) else {
        return;
    };
    let dir = DATA_DIR.get_or_init(|| dir);
    if let Ok(mut lock) = RUNNING_LOCK.lock() {
        *lock = take_lock(dir, HARBOR_LOCK);
    }
}

pub fn in_background() -> bool {
    BACKGROUND.load(Ordering::SeqCst)
}

/// A second start by the watcher must not bring the open Harbor to the front.
#[cfg(not(debug_assertions))]
pub fn is_watcher_start(args: &[String]) -> bool {
    asks_for_background(args)
}

/// The user opened Harbor while it was working unseen: from here on it is a normal session.
pub fn show_requested(app: &AppHandle) {
    if BACKGROUND.swap(false, Ordering::SeqCst) {
        crate::announce_main_window(app);
    }
}

/// The window can be shown from many places, a click on a notification for example, so the window
/// itself decides: once it is on screen, this is a normal session.
fn still_hidden(app: &AppHandle) -> bool {
    let shown = app
        .get_webview_window("main")
        .is_some_and(|window| window.is_visible().unwrap_or(false));
    if shown {
        show_requested(app);
    }
    in_background()
}

/// Watches a hidden Harbor: notices when its window is shown, and ends it when its page never comes
/// up or breaks later. Showing a window sends no event of its own, and it does not always get the focus.
pub fn guard_background(app: &AppHandle) {
    std::thread::spawn(renew_autostart);
    if !in_background() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        while still_hidden(&app) {
            let silent = PAGE_SILENT.fetch_add(WINDOW_POLL.as_secs(), Ordering::SeqCst);
            if silent > PAGE_DEADLINE.as_secs() {
                eprintln!("[harbor::auto-download] the hidden page does not answer, closing");
                app.exit(0);
                return;
            }
            std::thread::sleep(WINDOW_POLL);
        }
    });
}

/// An installer is about to replace the program: leave nothing running from it.
pub fn hold() {
    HELD.store(true, Ordering::SeqCst);
}

/// Called last on the way out. A restart keeps Harbor open, so it needs no watcher.
pub fn hand_over(exit_code: i32) {
    if exit_code == tauri::RESTART_EXIT_CODE || HELD.load(Ordering::SeqCst) {
        return;
    }
    let Some(dir) = DATA_DIR.get() else {
        return;
    };
    if start_at(read_state(dir), 0).is_none() || !autostart_enabled() {
        return;
    }
    if let Ok(mut lock) = RUNNING_LOCK.lock() {
        lock.take();
    }
    if let Err(error) = start(WATCH_ARG) {
        eprintln!("[harbor::auto-download] watcher did not start: {error}");
    }
}

fn supported() -> bool {
    // A Flatpak would have to ask its portal for this, and cannot name its own program.
    std::env::var_os("FLATPAK_ID").is_none()
}

fn autostart() -> Result<auto_launch::AutoLaunch, String> {
    let program = program().ok_or("Harbor's own path is unknown")?;
    let program = program.to_str().ok_or("Harbor's path is not valid text")?;
    let mut builder = auto_launch::AutoLaunchBuilder::new();
    builder
        .set_app_name(AUTOSTART_NAME)
        .set_app_path(program)
        .set_args(&[WATCH_ARG]);
    #[cfg(windows)]
    builder.set_windows_enable_mode(auto_launch::WindowsEnableMode::CurrentUser);
    #[cfg(target_os = "macos")]
    builder.set_macos_launch_mode(auto_launch::MacOSLaunchMode::LaunchAgent);
    builder.build().map_err(|error| error.to_string())
}

/// Also false when the user switched it off in the Task Manager.
fn autostart_enabled() -> bool {
    autostart().is_ok_and(|entry| entry.is_enabled().unwrap_or(false))
}

/// The login entry names the file it was switched on with. An AppImage may have moved or have a
/// new name since. An entry that the user switched off stays off.
fn renew_autostart() {
    let on = DATA_DIR.get().is_some_and(|dir| read_state(dir).enabled);
    if cfg!(debug_assertions) || !on || !supported() {
        return;
    }
    if let Ok(entry) = autostart() {
        if entry.is_enabled().unwrap_or(false) {
            if let Err(error) = entry.enable() {
                eprintln!("[harbor::auto-download] login entry not renewed: {error}");
            }
        }
    }
}

fn app_dir() -> Result<&'static PathBuf, String> {
    DATA_DIR
        .get()
        .ok_or("Harbor's data folder is unknown".into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchStatus {
    supported: bool,
    enabled: bool,
    background: bool,
}

#[tauri::command]
pub async fn auto_download_watch_status() -> Result<WatchStatus, String> {
    let supported = supported();
    Ok(WatchStatus {
        supported,
        enabled: supported && read_state(app_dir()?).enabled && autostart_enabled(),
        background: in_background(),
    })
}

#[tauri::command]
pub async fn auto_download_watch_set(enabled: bool) -> Result<(), String> {
    if !supported() {
        return Err("not available in this build".into());
    }
    let entry = autostart()?;
    if enabled {
        entry.enable().map_err(|error| error.to_string())?;
    } else if entry.is_enabled().unwrap_or(true) {
        entry.disable().map_err(|error| error.to_string())?;
    }
    update_state(app_dir()?, |state| state.enabled = enabled)
}

#[tauri::command]
pub async fn auto_download_watch_due(due_ms: Option<u64>) -> Result<(), String> {
    update_state(app_dir()?, |state| state.due_ms = due_ms)
}

/// The part of the page that checks and ends the hidden run is still at work.
#[tauri::command]
pub async fn auto_download_background_alive() {
    PAGE_SILENT.store(0, Ordering::SeqCst);
}

/// The hidden check and its downloads are done. Does nothing once the user opened the window.
#[tauri::command]
pub async fn auto_download_background_done(app: AppHandle) -> Result<(), String> {
    if !still_hidden(&app) {
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || crate::tray::dispatch(&app, "tray_quit"))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("harbor-watch-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    const ON: WatchState = WatchState {
        enabled: true,
        due_ms: Some(5_000_000),
        last_start_ms: None,
    };

    #[test]
    fn waits_for_nothing_when_off_or_without_a_time() {
        assert_eq!(start_at(WatchState::default(), 0), None);
        assert_eq!(
            start_at(
                WatchState {
                    enabled: false,
                    ..ON
                },
                0
            ),
            None
        );
        assert_eq!(start_at(WatchState { due_ms: None, ..ON }, 0), None);
    }

    #[test]
    fn starts_when_due_but_not_right_after_login_or_the_last_try() {
        assert_eq!(start_at(ON, 0), Some(5_000_000));
        assert_eq!(
            start_at(ON, 6_000_000),
            Some(6_000_000 + FIRST_START_AFTER_MS)
        );
        let tried = WatchState {
            last_start_ms: Some(4_900_000),
            ..ON
        };
        assert_eq!(start_at(tried, 4_950_000), Some(4_900_000 + RETRY_AFTER_MS));
    }

    #[test]
    fn a_last_start_in_the_future_delays_by_an_hour_at_most() {
        let wrong = WatchState {
            last_start_ms: Some(900_000_000),
            ..ON
        };
        assert_eq!(start_at(wrong, 6_000_000), Some(6_000_000 + RETRY_AFTER_MS));
    }

    #[test]
    fn state_survives_a_round_trip_and_a_broken_file_means_off() {
        let dir = folder("state");
        update_state(&dir, |state| *state = ON).unwrap();
        update_state(&dir, |state| state.last_start_ms = Some(7)).unwrap();
        assert_eq!(
            read_state(&dir),
            WatchState {
                last_start_ms: Some(7),
                ..ON
            }
        );
        std::fs::write(dir.join(STATE_FILE), b"{ broken").unwrap();
        assert_eq!(read_state(&dir), WatchState::default());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_lock_has_one_owner_and_is_free_after_it() {
        let dir = folder("lock");
        let first = take_lock(&dir, HARBOR_LOCK);
        assert!(first.is_some());
        assert!(take_lock(&dir, HARBOR_LOCK).is_none());
        drop(first);
        assert!(take_lock(&dir, HARBOR_LOCK).is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_the_watcher_argument_means_background() {
        assert!(asks_for_background(&[
            "harbor".into(),
            BACKGROUND_ARG.into()
        ]));
        assert!(!asks_for_background(&[
            "harbor".into(),
            "harbor://detail".into()
        ]));
    }
}
