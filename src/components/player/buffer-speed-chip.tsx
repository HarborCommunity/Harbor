import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";

async function getMpvProp<T>(name: string): Promise<T | null> {
  try {
    return await invoke<T>("mpv_get_property_node", { name });
  } catch {
    return null;
  }
}

function fmtSpeed(bps: number): string {
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
  if (bps >= 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return "0 KB/s";
}

export function BufferSpeedChip({ visible }: { visible: boolean }) {
  const { settings } = useSettings();
  const t = useT();
  const [speed, setSpeed] = useState<number | null>(null);

  useEffect(() => {
    if (!visible || !settings.mpvBufferSpeed) {
      setSpeed(null);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const cache = await getMpvProp<Record<string, unknown>>("demuxer-cache-state");
        let val = cache?.["raw-input-rate"];
        if (typeof val !== "number") {
          val = await getMpvProp<number>("cache-speed");
        }
        if (!cancelled) setSpeed(typeof val === "number" ? val : null);
      } catch {
        if (!cancelled) setSpeed(null);
      }
    };
    void poll();
    const id = window.setInterval(() => void poll(), 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [visible, settings.mpvBufferSpeed]);

  if (!visible || !settings.mpvBufferSpeed || speed == null || speed <= 0) return null;

  return (
    <div
      className="pointer-events-none absolute top-20 end-6 z-30 flex items-center gap-2 rounded-full border border-white/12 bg-black/80 py-1.5 ps-3 pe-3.5 shadow-[0_12px_32px_-14px_rgba(0,0,0,0.8),inset_0_1px_0_rgba(255,255,255,0.05)] backdrop-blur-2xl animate-in fade-in duration-300"
      role="status"
      aria-label={t("Buffer speed")}
    >
      <span className="text-[11.5px] font-semibold leading-none tabular-nums text-white/80">
        {fmtSpeed(speed)}
      </span>
    </div>
  );
}
