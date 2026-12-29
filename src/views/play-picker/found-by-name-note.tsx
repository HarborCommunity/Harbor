import { useT } from "@/lib/i18n";
import { FOUND_BY_NAME } from "@/lib/streams/title-imdb-lookup";

export function FoundByNameNote() {
  const t = useT();
  return (
    <p className="rounded-2xl bg-elevated/50 px-4 py-2.5 text-[13px] text-ink-muted ring-1 ring-edge-soft">
      {t(FOUND_BY_NAME)}
    </p>
  );
}
