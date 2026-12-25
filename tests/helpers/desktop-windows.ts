import { emit } from "@tauri-apps/api/event";

/**
 * A desktop that does with the windows what src-tauri/src/pip.rs and pip_window.rs do: it shrinks
 * Harbor itself, or gives the film a window of its own.
 */
export function desktopWindows(own: string, small: string) {
  let size = own;
  let before: string | null = null;
  let floats = false;
  let unheard: string[] | null = null;
  const steps = async (count: number) => {
    for (let step = 0; step < count; step += 1) await new Promise((done) => setImmediate(done));
  };
  const says = (event: string) => (unheard ? unheard.push(event) : emit(event));
  const does: Record<string, () => Promise<unknown>> = {
    window_pip_enter: async () => {
      before = size;
      await steps(3);
      size = small;
      await says("pip://entered");
    },
    window_pip_exit: async () => {
      const had = before;
      before = null;
      await steps(1);
      size = had ?? "1280x800";
      await says("pip://exited");
    },
    pip_window_enter: async () => {
      floats = true;
      await says("pip://detached-entered");
    },
    pip_window_exit: async () => {
      if (!floats) return;
      floats = false;
      await says("pip://detached-exited");
    },
  };
  return {
    does,
    size: () => size,
    floats: () => floats,
    hearsNothing: () => (unheard = []),
    hearsAgain: async () => {
      const events = unheard!;
      unheard = null;
      for (const event of events) await emit(event);
    },
  };
}
