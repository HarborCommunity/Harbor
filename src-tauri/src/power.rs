#[cfg(windows)]
mod win {
    use std::sync::mpsc::{channel, Sender};
    use std::sync::OnceLock;
    use windows::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
    };

    static TX: OnceLock<Sender<Option<bool>>> = OnceLock::new();

    fn sender() -> &'static Sender<Option<bool>> {
        TX.get_or_init(|| {
            let (tx, rx) = channel::<Option<bool>>();
            std::thread::Builder::new()
                .name("harbor-power".into())
                .spawn(move || {
                    let mut held = None;
                    while let Ok(want) = rx.recv() {
                        if want == held {
                            continue;
                        }
                        let flags = match want {
                            Some(true) => ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED,
                            Some(false) => ES_CONTINUOUS | ES_SYSTEM_REQUIRED,
                            None => ES_CONTINUOUS,
                        };
                        unsafe { SetThreadExecutionState(flags) };
                        held = want;
                    }
                    unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
                })
                .ok();
            tx
        })
    }

    pub fn set(want: Option<bool>) {
        let _ = sender().send(want);
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_foundation::NSString;

    const IDLE_DISPLAY_SLEEP_DISABLED: u64 = 1 << 40;
    const IDLE_SYSTEM_SLEEP_DISABLED: u64 = 1 << 20;

    pub struct Token(Retained<AnyObject>);
    unsafe impl Send for Token {}

    pub fn begin(display: bool) -> Option<Token> {
        let cls = AnyClass::get(c"NSProcessInfo")?;
        unsafe {
            let info: *mut AnyObject = msg_send![cls, processInfo];
            let info = info.as_ref()?;
            let reason = NSString::from_str(super::reason(display));
            let mut opts: u64 = IDLE_SYSTEM_SLEEP_DISABLED;
            if display {
                opts |= IDLE_DISPLAY_SLEEP_DISABLED;
            }
            let token: Retained<AnyObject> =
                msg_send![info, beginActivityWithOptions: opts, reason: &*reason];
            Some(Token(token))
        }
    }

    pub fn end(token: Token) {
        let Some(cls) = AnyClass::get(c"NSProcessInfo") else {
            return;
        };
        unsafe {
            let info: *mut AnyObject = msg_send![cls, processInfo];
            let Some(info) = info.as_ref() else { return };
            let _: () = msg_send![info, endActivity: &*token.0];
        }
    }
}

#[cfg(target_os = "macos")]
static TOKEN: std::sync::Mutex<Option<(bool, mac::Token)>> = std::sync::Mutex::new(None);

#[cfg(target_os = "linux")]
mod linux {
    use std::collections::HashMap;

    use zbus::zvariant::{OwnedObjectPath, Value};

    const GNOME_DESTINATION: &str = "org.gnome.SessionManager";
    const GNOME_PATH: &str = "/org/gnome/SessionManager";
    const GNOME_INTERFACE: &str = "org.gnome.SessionManager";
    const SCREENSAVER_DESTINATION: &str = "org.freedesktop.ScreenSaver";
    const SCREENSAVER_PATH: &str = "/org/freedesktop/ScreenSaver";
    const SCREENSAVER_INTERFACE: &str = "org.freedesktop.ScreenSaver";
    const POWER_DESTINATION: &str = "org.freedesktop.PowerManagement";
    const POWER_PATH: &str = "/org/freedesktop/PowerManagement/Inhibit";
    const POWER_INTERFACE: &str = "org.freedesktop.PowerManagement.Inhibit";
    const PORTAL_DESTINATION: &str = "org.freedesktop.portal.Desktop";
    const PORTAL_PATH: &str = "/org/freedesktop/portal/desktop";
    const PORTAL_INHIBIT_INTERFACE: &str = "org.freedesktop.portal.Inhibit";
    const PORTAL_REQUEST_INTERFACE: &str = "org.freedesktop.portal.Request";
    const INHIBIT_SUSPEND: u32 = 4;
    const INHIBIT_IDLE: u32 = 8;

    fn flags(display: bool) -> u32 {
        if display {
            INHIBIT_SUSPEND | INHIBIT_IDLE
        } else {
            INHIBIT_SUSPEND
        }
    }

    pub enum Token {
        GnomeSession {
            connection: zbus::Connection,
            cookie: u32,
        },
        ScreenSaver {
            connection: zbus::Connection,
            cookie: u32,
        },
        PowerManagement {
            connection: zbus::Connection,
            cookie: u32,
        },
        Portal {
            connection: zbus::Connection,
            handle: OwnedObjectPath,
        },
    }

    pub async fn begin(display: bool) -> Option<Token> {
        let connection = zbus::Connection::session().await.ok()?;

        if std::env::var_os("FLATPAK_ID").is_some() {
            return begin_portal(&connection, display).await;
        }

        if let Some(token) = begin_gnome(&connection, display).await {
            return Some(token);
        }

        // The screen saver interface always keeps the screen on.
        let other = if display {
            begin_screensaver(&connection).await
        } else {
            begin_power_management(&connection).await
        };
        if other.is_some() {
            return other;
        }

        begin_portal(&connection, display).await
    }

    async fn begin_power_management(connection: &zbus::Connection) -> Option<Token> {
        let proxy = zbus::Proxy::new(connection, POWER_DESTINATION, POWER_PATH, POWER_INTERFACE)
            .await
            .ok()?;
        let cookie = proxy
            .call("Inhibit", &("Harbor", super::reason(false)))
            .await
            .ok()?;

        Some(Token::PowerManagement {
            connection: connection.clone(),
            cookie,
        })
    }

    async fn begin_gnome(connection: &zbus::Connection, display: bool) -> Option<Token> {
        let proxy = zbus::Proxy::new(connection, GNOME_DESTINATION, GNOME_PATH, GNOME_INTERFACE)
            .await
            .ok()?;
        let cookie = proxy
            .call(
                "Inhibit",
                &("Harbor", 0u32, super::reason(display), flags(display)),
            )
            .await
            .ok()?;

        Some(Token::GnomeSession {
            connection: connection.clone(),
            cookie,
        })
    }

    async fn begin_screensaver(connection: &zbus::Connection) -> Option<Token> {
        let proxy = zbus::Proxy::new(
            connection,
            SCREENSAVER_DESTINATION,
            SCREENSAVER_PATH,
            SCREENSAVER_INTERFACE,
        )
        .await
        .ok()?;
        let cookie = proxy
            .call("Inhibit", &("Harbor", super::reason(true)))
            .await
            .ok()?;

        Some(Token::ScreenSaver {
            connection: connection.clone(),
            cookie,
        })
    }

    async fn begin_portal(connection: &zbus::Connection, display: bool) -> Option<Token> {
        let proxy = zbus::Proxy::new(
            connection,
            PORTAL_DESTINATION,
            PORTAL_PATH,
            PORTAL_INHIBIT_INTERFACE,
        )
        .await
        .ok()?;
        let options = HashMap::from([("reason", Value::from(super::reason(display)))]);
        let handle = proxy
            .call("Inhibit", &("", flags(display), options))
            .await
            .ok()?;

        Some(Token::Portal {
            connection: connection.clone(),
            handle,
        })
    }

    pub async fn end(token: Token) {
        match token {
            Token::GnomeSession { connection, cookie } => {
                if let Ok(proxy) =
                    zbus::Proxy::new(&connection, GNOME_DESTINATION, GNOME_PATH, GNOME_INTERFACE)
                        .await
                {
                    let _ = proxy.call::<_, _, ()>("Uninhibit", &(cookie,)).await;
                }
            }
            Token::ScreenSaver { connection, cookie } => {
                if let Ok(proxy) = zbus::Proxy::new(
                    &connection,
                    SCREENSAVER_DESTINATION,
                    SCREENSAVER_PATH,
                    SCREENSAVER_INTERFACE,
                )
                .await
                {
                    let _ = proxy.call::<_, _, ()>("UnInhibit", &(cookie,)).await;
                }
            }
            Token::PowerManagement { connection, cookie } => {
                if let Ok(proxy) =
                    zbus::Proxy::new(&connection, POWER_DESTINATION, POWER_PATH, POWER_INTERFACE)
                        .await
                {
                    let _ = proxy.call::<_, _, ()>("UnInhibit", &(cookie,)).await;
                }
            }
            Token::Portal { connection, handle } => {
                if let Ok(proxy) = zbus::Proxy::new(
                    &connection,
                    PORTAL_DESTINATION,
                    handle.as_str(),
                    PORTAL_REQUEST_INTERFACE,
                )
                .await
                {
                    let _ = proxy.call::<_, _, ()>("Close", &()).await;
                }
            }
        }
    }
}

#[cfg(target_os = "linux")]
static TOKEN: tokio::sync::Mutex<Option<(bool, linux::Token)>> =
    tokio::sync::Mutex::const_new(None);

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn reason(display: bool) -> &'static str {
    if display {
        "Harbor playback"
    } else {
        "Harbor download"
    }
}

/// `display` is false for work that nobody watches: the system stays awake, the screen may go off.
#[tauri::command]
pub async fn power_inhibit(on: bool, display: Option<bool>) {
    let want = on.then_some(display.unwrap_or(true));
    #[cfg(target_os = "macos")]
    {
        let mut guard = TOKEN.lock().unwrap();
        if guard.as_ref().map(|(display, _)| *display) != want {
            if let Some((_, token)) = guard.take() {
                mac::end(token);
            }
            *guard = want.and_then(|display| Some((display, mac::begin(display)?)));
        }
    }
    #[cfg(target_os = "linux")]
    {
        let mut guard = TOKEN.lock().await;
        if guard.as_ref().map(|(display, _)| *display) != want {
            if let Some((_, token)) = guard.take() {
                linux::end(token).await;
            }
            if let Some(display) = want {
                *guard = linux::begin(display).await.map(|token| (display, token));
            }
        }
    }
    #[cfg(windows)]
    {
        win::set(want);
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        let _ = want;
    }
}
