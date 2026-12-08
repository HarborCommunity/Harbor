# src-tauri/src/games

Native side of the games room: launcher scans, emulation, Minecraft, The Sims, Stardew, WoW addons, cloud/debrid and public downloads, torrents, archives, installers, ROM patches and Hydra import. About 315 files; the TypeScript side is described in `src/lib/games/AGENTS.md`.

## Where to look

| Area                       | Files                                                                                                      | Commands                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Command entry              | `mod.rs` (thin wrappers), `*_commands.rs`                                                                  | listed in `../lib.rs`                                                    |
| Launchers                  | `launcher_scan.rs` (adapters via `#[path]`), `launcher_sessions.rs`, `steam_*.rs`, `battlenet_account*.rs` | `games_scan_launchers`, `games_launch_launcher_game`, `games_scan_steam` |
| Minecraft                  | `minecraft_*.rs` (~60 files)                                                                               | `games_minecraft_*`                                                      |
| Sims / Stardew / WoW       | `sims_*.rs`, `stardew*.rs`, `wow_addon*.rs`                                                                | `games_sims_*`, `games_stardew_*`, `games_wow_addon_*`                   |
| Cloud and debrid           | `cloud_files.rs` (+7 `#[path]` submodules)                                                                 | `games_cloud_*`                                                          |
| Public sources             | `source_*.rs`, `source_public_files.rs`                                                                    | `games_source_*`                                                         |
| Torrents and transfers     | `p2p*.rs`, `transfers.rs`, `transfer_*.rs`, `download_*.rs`                                                | `games_start_torrent`, `games_add_transfer`                              |
| Archives / setup / patches | `archive*.rs`, `setup*.rs`, `patch*.rs`                                                                    | `games_extract_archive`, `games_start_setup`, `games_write_patch`        |
| Background workers         | `try_run_achievement_worker`, `try_run_archive_worker`, `try_run_hydra_import_worker`                      | the binary re-enters itself as a worker from `../lib.rs`                 |

## Conventions

- Errors are short snake_case codes (`instance_network`, `source_verify_failed`, `download_storage_unavailable`) returned with `.map_err(|_| "code")`, prefixed by the owning family (`instance_`, `runtime_`, `java_`, `setup_`, `archive_`, `cloud_`, `source_`, `public_`, `sims_`, `save_`, `launcher_`, `download_`, `patch_`, `wow_addons_`). Inner error detail is dropped on purpose. A code the UI shows needs a TypeScript mapping.
- Destructive operations are two-phase: `*_review` returns a plan with a `token`, then `*_apply` consumes it or `*_discard` drops it (`games_minecraft_instance_export_review` / `_apply`, `games_minecraft_lifecycle_discard`, `games_sims_review` / `_apply`). New write paths follow the same shape.
- Long operations are keyed by `(profile, operation_id)` and cancelled with `cancel(&profile, &operation_id)`; network waits wrap in `cancellable(&AtomicBool, future)` (`minecraft_runtime.rs`).
- Source and browser verification commands refuse any window other than `main` (`window.label() != "main"`).
- Every download validates its URL against a module-local host allowlist (`minecraft_runtime_data.rs`, `minecraft_pack.rs`, `modrinth.rs`, `sims_catalog.rs`, `sims_mts.rs`, `battlenet_account_policy.rs`). Add a host to the owning module's list; never fetch an unvalidated URL. Redirects are disabled or capped with a host recheck.
- Resolve every user-supplied or archive path through the module's child-path helper (`safe_child`, `ensure_child`, `relative`) before touching the filesystem. Archive entries never escape their destination.
- Large files split into siblings pulled in with `#[path = "x_part.rs"] mod ...;` (`archive_decoder.rs`, `sims_store.rs`). Some are shared by two parents (`archive_decoder_limits.rs`, `vdf.rs`), so edits affect both.

## Tests

- Sibling `*_tests.rs` files are included with `#[cfg(test)] #[path = "x_tests.rs"] mod tests;`, sometimes chained (`archives_tests.rs`, `sims_tests.rs`). Binary fixtures are under `src-tauri/tests/fixtures/` and loaded with `include_bytes!`.
- Fixtures canonicalize `HARBOR_GAME_TEST_ROOT` and refuse to delete anything outside it; parallel runs fail with `archive_busy` (setup in `../../AGENTS.md`).

## Anti-patterns

- Adding another inline User-Agent literal: about 20 variants already exist. Reuse the one in the module you are editing.
- Copying `cancellable` or a path helper into a new module instead of importing an existing one.
- Returning raw `io::Error` or reqwest text to the frontend; it leaks local paths and URLs.
