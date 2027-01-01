//! Harbor starts one at a time on Windows.
//!
//! The single-instance plugin tells a second Harbor to knock at the first one and leave. That
//! needs the first one to have its window: before that it either misses the knock, and two of them
//! stay, or has nothing to bring to the front and leaves as well, and none stays. A fast double
//! click does that, and so does somebody who opens Harbor again while it is still closing. So the
//! second one waits here until the window of the first one exists, or until the first one is gone.

use windows::{
    core::HSTRING,
    Win32::{
        Foundation::{CloseHandle, HANDLE, WAIT_ABANDONED, WAIT_OBJECT_0},
        System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject},
    },
};

/// A start that takes longer than this hangs, and must not keep Harbor closed for good.
const PATIENCE_MS: u32 = 20_000;

/// Held while Harbor starts, and again from the moment it closes. Windows frees it too when the program ends. It belongs to the thread
/// that took it, so it has to be dropped there.
pub struct StartLock(isize);

impl StartLock {
    pub fn take(identifier: &str) -> Option<Self> {
        Self::take_within(identifier, PATIENCE_MS)
    }

    fn take_within(identifier: &str, patience_ms: u32) -> Option<Self> {
        let name = HSTRING::from(format!("{identifier}-start"));
        // SAFETY: the name lives through the call, and the handle is closed below or on drop.
        unsafe {
            let mutex = CreateMutexW(None, false, &name).ok()?;
            let answer = WaitForSingleObject(mutex, patience_ms);
            // Abandoned: the one before ended in the middle of its start. It is ours now.
            if answer == WAIT_OBJECT_0 || answer == WAIT_ABANDONED {
                return Some(Self(mutex.0 as isize));
            }
            let _ = CloseHandle(mutex);
            None
        }
    }
}

/// Harbor closes: whoever starts it now waits until this one is gone. If one is waiting for its own
/// start already, nobody has to be held back.
pub fn hold_until_gone(identifier: &str) {
    std::mem::forget(StartLock::take_within(identifier, 0));
}

impl Drop for StartLock {
    fn drop(&mut self) {
        let mutex = HANDLE(self.0 as _);
        // SAFETY: the handle is ours and still open.
        unsafe {
            let _ = ReleaseMutex(mutex);
            let _ = CloseHandle(mutex);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{hold_until_gone, StartLock};
    use std::{sync::mpsc, thread, time::Duration};

    fn name(test: &str) -> String {
        format!("harbor-test-{test}-{}", std::process::id())
    }

    #[test]
    fn the_second_start_waits_for_the_first() {
        let name = name("waits");
        let first = StartLock::take(&name).unwrap();
        let (tell, told) = mpsc::channel();
        let second = thread::spawn(move || {
            let lock = StartLock::take(&name);
            tell.send(lock.is_some()).unwrap();
        });
        assert!(told.recv_timeout(Duration::from_millis(200)).is_err());
        drop(first);
        assert!(told.recv_timeout(Duration::from_secs(5)).unwrap());
        second.join().unwrap();
    }

    #[test]
    fn a_start_that_hangs_keeps_nobody_out_for_good() {
        let name = name("hangs");
        let _first = StartLock::take(&name).unwrap();
        let second = thread::spawn(move || StartLock::take_within(&name, 50).is_none());
        assert!(second.join().unwrap());
    }

    #[test]
    fn a_start_waits_for_a_harbor_that_closes() {
        let name = name("closes");
        let closing = name.clone();
        let (gone, wait) = mpsc::channel::<()>();
        let (tell, told) = mpsc::channel();
        let old = thread::spawn(move || {
            hold_until_gone(&closing);
            hold_until_gone(&closing);
            tell.send(()).unwrap();
            wait.recv().unwrap();
        });
        told.recv().unwrap();
        assert!(StartLock::take_within(&name, 50).is_none());
        gone.send(()).unwrap();
        old.join().unwrap();
        assert!(StartLock::take_within(&name, 1_000).is_some());
    }

    #[test]
    fn a_start_that_broke_off_is_no_obstacle() {
        let name = name("broke");
        let broken = name.clone();
        thread::spawn(move || std::mem::forget(StartLock::take(&broken).unwrap()))
            .join()
            .unwrap();
        assert!(StartLock::take_within(&name, 1_000).is_some());
    }
}
