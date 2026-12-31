use librqbit::{
    create_torrent, AddTorrent, AddTorrentOptions, CreateTorrentOptions, Session, SessionOptions,
};
use std::fs;
use std::os::windows::{ffi::OsStrExt, fs::FileExt};
use std::path::{Path, PathBuf};
use windows::{core::PCWSTR, Win32::Storage::FileSystem::GetCompressedFileSizeW};

const EPISODE: usize = 32 * 1024 * 1024;
const WRITTEN: usize = 64 * 1024;
const LITTLE: u64 = 1024 * 1024;

struct Folder(PathBuf);

impl Folder {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("harbor-{name}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn on_disk(path: &Path) -> u64 {
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut high = 0;
    let low = unsafe { GetCompressedFileSizeW(PCWSTR(wide.as_ptr()), Some(&mut high)) };
    ((high as u64) << 32) | low as u64
}

fn write_at_the_end(path: &Path) {
    let file = fs::OpenOptions::new().write(true).open(path).unwrap();
    let written = file
        .seek_write(&vec![7; WRITTEN], (EPISODE - WRITTEN) as u64)
        .unwrap();
    assert_eq!(written, WRITTEN);
}

/// A season of two episodes, added the way a stream is, with only the second one chosen.
async fn season_with_the_second_chosen(cache: &Folder) -> (PathBuf, PathBuf) {
    let source = Folder::new("cache-file-source");
    let season = source.0.join("Season 01");
    fs::create_dir_all(&season).unwrap();
    for name in ["E01.mkv", "E02.mkv"] {
        fs::write(season.join(name), vec![1; EPISODE]).unwrap();
    }
    let torrent = create_torrent(
        &season,
        CreateTorrentOptions {
            name: None,
            piece_length: Some(1024 * 1024),
        },
    )
    .await
    .unwrap();
    let handle = {
        let session = Session::new_with_opts(
            cache.0.clone(),
            SessionOptions {
                disable_dht: true,
                disable_dht_persistence: true,
                listen_port_range: None,
                enable_upnp_port_forwarding: false,
                ..Default::default()
            },
        )
        .await
        .unwrap();
        let handle = session
            .add_torrent(
                AddTorrent::TorrentFileBytes(torrent.as_bytes().unwrap()),
                Some(AddTorrentOptions {
                    overwrite: true,
                    paused: true,
                    skip_initial_check: true,
                    only_files: Some(vec![1]),
                    output_folder: Some(cache.0.to_string_lossy().into_owned()),
                    ..Default::default()
                }),
            )
            .await
            .unwrap()
            .into_handle()
            .unwrap();
        handle.wait_until_initialized().await.unwrap();
        session.stop().await;
        handle
    };
    let names = handle
        .with_metadata(|m| {
            m.file_infos
                .iter()
                .map(|file| cache.0.join(&file.relative_filename))
                .collect::<Vec<_>>()
        })
        .unwrap();
    (names[0].clone(), names[1].clone())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_film_takes_from_the_disk_only_what_was_downloaded() {
    let cache = Folder::new("cache-file");
    let (_, chosen) = season_with_the_second_chosen(&cache).await;

    assert_eq!(fs::metadata(&chosen).unwrap().len(), EPISODE as u64);
    assert!(on_disk(&chosen) < LITTLE, "{} bytes", on_disk(&chosen));

    // The end of a film is asked for first. Windows would fill everything before it with zeros.
    write_at_the_end(&chosen);
    assert!(on_disk(&chosen) < LITTLE, "{} bytes", on_disk(&chosen));
    let read = fs::read(&chosen).unwrap();
    assert!(read[..EPISODE - WRITTEN].iter().all(|byte| *byte == 0));
    assert!(read[EPISODE - WRITTEN..].iter().all(|byte| *byte == 7));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_episode_before_the_chosen_one_is_not_filled_up() {
    let cache = Folder::new("cache-file-neighbour");
    let (before, _) = season_with_the_second_chosen(&cache).await;

    // A piece can begin in the last bytes of the file before the chosen one.
    write_at_the_end(&before);
    assert!(on_disk(&before) < LITTLE, "{} bytes", on_disk(&before));
}
