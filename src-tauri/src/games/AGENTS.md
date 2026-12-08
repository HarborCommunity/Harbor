# src-tauri/src/games

Native side of the games room: launcher scans (Steam, Battle.net, Ubisoft, itch), emulation and the embedded retro player (`retro-player.html`, `retro-player.js`, `retro-runtime.json` live here), Minecraft, The Sims, Stardew, WoW addons, Pokémon saves, achievements, shortcuts, cloud/debrid and public downloads, torrents, archives, installers, ROM patches and Hydra import. About 315 files; the TypeScript side is described in `src/lib/games/AGENTS.md`.

## Where to look

| Area                       | Files                                                                                                                          | Commands                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Command entry              | `mod.rs` (thin wrappers), `*_commands.rs`                                                                                      | listed in `../lib.rs`                                                    |
| Launchers                  | `launcher_scan.rs` (adapters via `#[path]`), `launcher_sessions.rs`, `launcher_itch.rs`, `steam_*.rs`, `battlenet_account*.rs` | `games_scan_launchers`, `games_launch_launcher_game`, `games_scan_steam` |
| Minecraft                  | `minecraft_*.rs` (41 files)                                                                                                    | `games_minecraft_*`                                                      |
| Sims / Stardew / WoW       | `sims_*.rs`, `stardew*.rs`, `wow_addon*.rs`                                                                                    | `games_sims_*`, `games_stardew_*`, `games_wow_addon_*`                   |
| Cloud and debrid           | `cloud_files.rs` (+7 `#[path]` submodules)                                                                                     | `games_cloud_*`                                                          |
| Public sources             | `source_*.rs`, `source_public_files.rs`                                                                                        | `games_source_*`                                                         |
| Torrents and transfers     | `p2p*.rs`, `transfers.rs`, `transfer_*.rs`, `download_*.rs`                                                                    | `games_start_torrent`, `games_add_transfer`                              |
| Archives / setup / patches | `archive*.rs`, `setup*.rs`, `patch*.rs`                                                                                        | `games_extract_archive`, `games_start_setup`, `games_write_patch`        |
| Background workers         | `steam_achievements.rs`, `archives.rs`, `hydra_import.rs` (re-exported in `mod.rs` as `try_run_*_worker`)                      | the binary re-enters itself as a worker from `../lib.rs`                 |

## Conventions

- Errors are short snake_case codes returned with `.map_err(|_| "code")`, prefixed by the owning family. The largest families are `sims_`, `archive_`, `instance_`, `wow_`, `stardew_`, `transfer_`, `mods_`, `public_`, `save_`, `runtime_`, `cloud_`, `torrent_`, `launcher_` and `launch_`. Inner error detail is dropped on purpose; a code the UI shows needs a TypeScript mapping.
- Destructive operations are two-phase: `*_review` returns a plan with a `token`, then `*_apply` consumes it or `*_discard` drops it (`games_minecraft_instance_export_review` / `_apply`, `games_minecraft_lifecycle_discard`, `games_sims_review` / `_apply`). New write paths follow the same shape.
- Long operations are keyed by `(profile, operation_id)` and cancelled with `cancel(&profile, &operation_id)`; network waits wrap in `minecraft_runtime::cancellable(&AtomicBool, future)`.
- Source and browser verification commands refuse any window other than `main` (`window.label() != "main"`).
- Fixed-provider downloads check a module-local host allowlist (`minecraft_runtime_data.rs`, `minecraft_pack.rs`, `modrinth.rs`, `sims_catalog.rs`, `sims_mts.rs`, `battlenet_account_policy.rs`); add a host to the owning list. User and debrid transfers (`games_add_transfer`) go through `transfer_protocol::validate_url`, which checks only scheme, host presence, credentials and length, because their hosts come from the provider. Redirects are disabled or capped with a host recheck.
- Resolve every user-supplied or archive path through a child-path helper before touching the filesystem (`save_files::safe_child`, `sims_files::ensure_child`; `relative` is still defined separately in 9 modules). Archive entries never escape their destination.
- Large files split into siblings pulled in with `#[path = "x_part.rs"] mod ...;` (`archive_decoder.rs`, `sims_store.rs`). Some are shared by two parents (`archive_decoder_limits.rs`, `vdf.rs`), so edits affect both.

## Tests

- Sibling `*_tests.rs` files are included with `#[cfg(test)] #[path = "x_tests.rs"] mod tests;`, sometimes chained (`archives_tests.rs`, `sims_tests.rs`). Binary fixtures are loaded with `include_bytes!` from `src-tauri/tests/fixtures/` and, for two Sims packages, the repo-root `tests/fixtures/games/sims/`.
- Fixtures canonicalize `HARBOR_GAME_TEST_ROOT` and refuse to delete anything outside it; parallel runs fail with `archive_busy` (setup in `../../AGENTS.md`).

## Anti-patterns

- Another User-Agent literal: about 10 exist already. Use `Harbor-Games/0.9 (https://harborcommunity.site)` (8 uses) unless the target needs its own.
- Another private `cancellable` (one already duplicates `minecraft_runtime::cancellable` in `minecraft_pack_install.rs`) or another `relative`; import the shared helpers named above.
- Returning raw `io::Error` or reqwest text to the frontend; it leaks local paths and URLs.
