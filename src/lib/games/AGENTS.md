# src/lib/games

TypeScript side of the games room: data loading, native command calls and view state. Views are in `src/views/games/` (~374 files), native code in `src-tauri/src/games/` (its own AGENTS.md covers commands, error codes and the review/apply pattern).

## Where to look

| Area                     | Library                                                                | Views                                                               |
| ------------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Launchers and library    | `launchers.ts`, `launcher-*.ts`, `library-management.ts`, `steam-*.ts` | `game-launchers.tsx`, `game-library*.tsx`                           |
| Emulation                | `emulation.ts`, `embedded-emulation.ts`, `rom-*.ts`                    | `game-emulation.tsx`, `game-retro-player.tsx` (`retro-player.html`) |
| Minecraft                | `minecraft-*.ts`                                                       | `game-minecraft.tsx`, `minecraft-*.tsx`                             |
| Sims / Stardew / WoW     | `sims*.ts`, `stardew.ts`, `wow-addon*.ts`                              | `game-sims-*.tsx`, `game-stardew-*.tsx`, `game-wow-addon*.tsx`      |
| Cloud and debrid         | `cloud-*.ts`, `magnet*.ts`, `torbox-download-recovery.ts`              | `game-cloud.tsx`                                                    |
| Downloads and queue      | `transfers.ts`, `download-*.ts`, `torrents.ts`                         | `game-downloads.tsx`, `game-download-*.tsx`                         |
| Public sources           | `source-*.ts`                                                          | `game-source-*.tsx`                                                 |
| Setup, archives, patches | `setup*.ts`, `archive*.ts`, `patching.ts`                              | `game-setup*.tsx`, `game-archive*.tsx`, `game-patch.tsx`            |
| Metadata and art         | `igdb-*.ts`, `source-artwork*.ts`, `metadata-store.ts`, `hero-art.ts`  | `game-art.tsx`, `game-artwork-picker.tsx`                           |
| Per-game companions      | `dota-data.ts`, `deadlock-data.ts`, `eve.ts`, `osrs.ts`, `pokemon*.ts` | matching `game-*.tsx`                                               |

## Conventions

- Access to the games room is gated by `GameAccessProvider` (`src/views/games/game-access-context.tsx`, mounted in `src/App.tsx`).
- Map native error codes to i18n keys in one function per family (pattern: `minecraftInstanceError` in `minecraft-instances.ts`, which returns keys like `games.minecraft.creation.versionError`). How a user cancel shows differs per family: Minecraft maps `instance_canceled` to an empty string, `battlenet-account.ts` returns `null`; `archives.ts`, `saves.ts`, `setup.ts`, `sims.ts` keep `*_canceled` in a set of silent codes.
- Long-running commands take the `profile` and an `operationId` (`archives.ts`, `minecraft-instances.ts`, `minecraft-java.ts`, `minecraft-launch.ts`); keep the id to cancel that operation and never reuse it for another.
- Third-party game APIs identify as `Harbor<Name>/1.0 (+https://harborcommunity.site)` (`eve.ts`, `osrs.ts`, `key-prices.ts`).
- The native side is the compile-time Rust feature `games` (`src-tauri/Cargo.toml`, on by default).

## Tests

- Tests are per topic, not per module: 240 `tests/games-<topic>.test.*` files cover the ~405 modules here. Run the ones for your area directly, for example `node --import ./scripts/node-test-environment.mjs --experimental-loader ./scripts/node-test-loader.mjs --test tests/games-minecraft-*.test.ts`.
- Fixtures are in `tests/fixtures/games/`.
