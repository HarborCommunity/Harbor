import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const { useReadyEpisodeNotices } = await import("@/lib/auto-download/ready");
const { closingWorkDone } = await import("@/lib/auto-download/closing-work");
const { enqueueDownload } = await import("@/lib/download/downloads-store");
const { ListToastHost } = await import("@/components/lists/list-toast");

let background = true;
const sent: string[] = [];

/** A computer, where Harbor can be started unseen. */
function computer() {
  const callbacks: ((event: unknown) => void)[] = [];
  Object.assign(window, {
    __TAURI_OS_PLUGIN_INTERNALS__: { platform: "windows" },
    __TAURI_INTERNALS__: {
      transformCallback: (receive: (event: unknown) => void) => callbacks.push(receive) - 1,
      unregisterCallback() {},
      invoke: async (command: string, args: Record<string, never>) => {
        if (command === "auto_download_watch_status")
          return { supported: true, enabled: true, background };
        if (command === "plugin:notification|is_permission_granted") return true;
        if (command === "send_clickable_notification") sent.push(args.body);
        if (command === "download_start") {
          const { id } = args.onEvent as { id: number };
          callbacks[id]({ index: 0, message: { kind: "done", received: 1 } });
        }
      },
    },
  });
}

function Notices() {
  useReadyEpisodeNotices(false);
  return <ListToastHost />;
}

async function finishEpisode(episode: number) {
  await act(async () => {
    await enqueueDownload({
      meta: { id: "tt1", type: "series", name: "Show" },
      episode: { season: 1, episode } as never,
      url: `https://example.test/${episode}.mkv`,
      destinationPath: `/downloads/${episode}.mkv`,
      auto: true,
    });
    await new Promise((done) => setTimeout(done, 20));
    await closingWorkDone();
  });
}

test("a Harbor started unseen sends a notification although its page says it is in front", async () => {
  // This is what WebView2 reports for a window that was never shown.
  document.hasFocus = () => true;
  const toast = () => document.querySelector('[role="status"], [role="alert"]')?.textContent;
  const view = await renderElement(<Notices />);
  try {
    computer();
    await finishEpisode(1);
    assert.deepEqual(sent.splice(0), ["S1E1 is ready to watch"]);
    assert.equal(toast(), undefined);

    background = false;
    await finishEpisode(2);
    assert.deepEqual(sent, [], "once it is open, it says so inside the app");
    assert.equal(toast(), "Show: S1E2 is ready to watch");
  } finally {
    await view.unmount();
  }
});
