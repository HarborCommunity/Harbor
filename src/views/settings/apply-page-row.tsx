import { Monitor } from "lucide-react";
import { useState } from "react";
import { emitListToast } from "@/components/lists/list-toast";
import { useT } from "@/lib/i18n";
import { useSyncTools } from "@/lib/settings-sync/use-sync-tools";
import { ApplyToAllDialog } from "./account/sync-tab";
import { ROW_ACTION, SettingRow } from "./kit";
import { PAGE_SETTINGS } from "./page-settings";
import type { SectionId } from "./shared";

const CORE_PAGES: ReadonlyArray<SectionId> = [
  "language",
  "subtitles",
  "library",
  "player",
  "streaming",
  "trackers",
];

/** Says on a phone that follows the computer why some rows of a page do not change. */
export function CoreFromComputerNote({ section }: { section: SectionId }) {
  const t = useT();
  const sync = useSyncTools();
  if (!sync.computerDecides || !CORE_PAGES.includes(section)) return null;
  return (
    <p className="mb-6 flex items-start gap-3 rounded-2xl bg-elevated px-4 py-3 text-[13.5px] leading-relaxed text-ink-muted">
      <Monitor size={18} className="mt-0.5 shrink-0" aria-hidden />
      {t("sync.corePage")}
    </p>
  );
}

/** Ends every settings page whose settings each kind of device keeps for itself. */
export function ApplyPageRow({ section, title }: { section: SectionId; title: string }) {
  const t = useT();
  const sync = useSyncTools();
  const [asking, setAsking] = useState<"all" | "computers" | null>(null);
  const keys = PAGE_SETTINGS[section];
  if (!keys || !sync.canApply) return null;
  return (
    <div className="mt-10 border-t border-edge-soft pt-4">
      <SettingRow
        label={t("Use this page on all your devices")}
        desc={t(
          "Covers everything under {page}. Computers, phones and TVs keep these settings separately.",
          { page: title },
        )}
      >
        {sync.canUndo && (
          <button
            type="button"
            className={ROW_ACTION}
            onClick={() => {
              sync.undoApply();
              emitListToast(t("Settings restored"));
            }}
          >
            {t("Undo")}
          </button>
        )}
        {sync.canApplyToComputers && (
          <button type="button" className={ROW_ACTION} onClick={() => setAsking("computers")}>
            {t("sync.toComputers")}
          </button>
        )}
        <button type="button" className={ROW_ACTION} onClick={() => setAsking("all")}>
          {t("Apply to all devices")}
        </button>
      </SettingRow>
      <ApplyToAllDialog
        open={asking !== null}
        computers={asking === "computers"}
        onClose={() => setAsking(null)}
        onApply={() => {
          setAsking(null);
          if (asking === "computers") {
            if (sync.applyAll(keys, ["desktop"])) emitListToast(t("sync.toComputersDone"));
          } else if (sync.applyAll(keys)) emitListToast(t("Applied to all devices"));
        }}
      />
    </div>
  );
}
