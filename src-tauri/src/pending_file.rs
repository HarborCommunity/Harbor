//! A video file that somebody opened with Harbor before its page could hear of it.

/// The page asks for the file once, when it has begun to listen. Until then a file waits here.
pub struct PendingFile {
    waiting: Option<String>,
    page_listens: bool,
}

impl PendingFile {
    pub const fn new() -> Self {
        Self {
            waiting: None,
            page_listens: false,
        }
    }

    // Android has no command line that brings a file.
    #[cfg_attr(mobile, allow(dead_code))]
    /// Gives the file back when the page listens and is to be told of it now.
    pub fn arrive(&mut self, path: String) -> Option<String> {
        if self.page_listens {
            return Some(path);
        }
        self.waiting = Some(path);
        None
    }

    /// The page listens from now on, and gets what has waited.
    pub fn take(&mut self) -> Option<String> {
        self.page_listens = true;
        self.waiting.take()
    }
}

#[cfg(test)]
mod tests {
    use super::PendingFile;

    #[test]
    fn a_file_opened_during_the_start_waits_for_the_page() {
        let mut file = PendingFile::new();
        assert_eq!(file.arrive("first.mkv".into()), None);
        assert_eq!(file.arrive("second.mkv".into()), None);
        assert_eq!(file.take().as_deref(), Some("second.mkv"));
        assert_eq!(file.take(), None);
    }

    #[test]
    fn a_file_opened_later_is_told_at_once_and_does_not_come_back() {
        let mut file = PendingFile::new();
        assert_eq!(file.take(), None);
        assert_eq!(file.arrive("film.mkv".into()).as_deref(), Some("film.mkv"));
        assert_eq!(file.take(), None);
    }
}
