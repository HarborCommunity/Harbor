/**
 * A film plays on when the page is loaded anew, and the new page has no player to stop it with.
 * The desktop side leaves alone what is not small and does not play.
 */
export async function endFilmOfPageBefore(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  for (const command of ["pip_window_exit", "window_pip_exit", "mpv_stop"])
    await invoke(command).catch(() => {});
}
