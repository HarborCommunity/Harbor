import { useEffect, useState } from "react";
import { emitListToast } from "@/components/lists/list-toast";
import { setWatchEnabled, watchStatus } from "@/lib/auto-download/watch";
import { useT } from "@/lib/i18n";
import { Switch } from "@/views/settings/plugins-panel/bits";

export function AutoDownloadWatchRow() {
  const t = useT();
  const [on, setOn] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    void watchStatus().then((status) => {
      if (live && status.supported) setOn(status.enabled);
    });
    return () => {
      live = false;
    };
  }, []);

  if (on == null) return null;

  const change = async (next: boolean) => {
    if (saving) return;
    setSaving(true);
    setOn(next);
    try {
      await setWatchEnabled(next);
    } catch {
      setOn(!next);
      emitListToast(
        t("Could not save automatic download settings. Your previous settings were kept."),
        "error",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex items-center gap-4 border-t border-edge-soft px-6 py-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[14px] font-medium text-ink">
          {t("Keep checking when Harbor is closed")}
        </span>
        <span className="text-[12.5px] leading-snug text-ink-muted">
          {t(
            "When an episode is out, Harbor starts in the background, downloads it and closes again. This also works after you restart your computer.",
          )}
        </span>
      </div>
      <Switch
        value={on}
        label={t("Keep checking when Harbor is closed")}
        onChange={(next) => void change(next)}
      />
    </div>
  );
}
