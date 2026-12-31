use std::fs::File;

use parking_lot::RwLock;

#[derive(Debug)]
pub(crate) struct OpenedFile {
    pub file: RwLock<Option<File>>,
}

impl OpenedFile {
    pub fn new(f: File) -> Self {
        #[cfg(windows)]
        mark_sparse(&f);
        Self {
            file: RwLock::new(Some(f)),
        }
    }

    pub fn new_dummy() -> Self {
        Self {
            file: RwLock::new(None),
        }
    }

    pub fn take(&self) -> anyhow::Result<Option<File>> {
        let mut f = self.file.write();
        Ok(f.take())
    }

    pub fn take_clone(&self) -> anyhow::Result<Self> {
        let f = self.take()?;
        Ok(Self {
            file: RwLock::new(f),
        })
    }
}

/// Lets Windows give a file disk space only where something was written, as Unix does by itself.
/// Otherwise the full length is taken at once, and writing the end first fills all before it
/// with zeros. FAT drives cannot do this, there the file stays as it was. Upstream since 9.1.
#[cfg(windows)]
fn mark_sparse(file: &File) {
    use std::{ffi::c_void, os::windows::io::AsRawHandle, ptr::null_mut};

    const FSCTL_SET_SPARSE: u32 = 0x000900C4;

    #[link(name = "kernel32")]
    extern "system" {
        fn DeviceIoControl(
            device: *mut c_void,
            code: u32,
            input: *const c_void,
            input_size: u32,
            output: *mut c_void,
            output_size: u32,
            returned: *mut u32,
            overlapped: *mut c_void,
        ) -> i32;
    }

    let mut returned = 0;
    let marked = unsafe {
        DeviceIoControl(
            file.as_raw_handle(),
            FSCTL_SET_SPARSE,
            null_mut(),
            0,
            null_mut(),
            0,
            &mut returned,
            null_mut(),
        )
    };
    if marked == 0 {
        tracing::debug!(error = %std::io::Error::last_os_error(), "could not mark a file as sparse");
    }
}
