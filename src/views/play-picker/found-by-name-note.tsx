import { useT } from "@/lib/i18n";
import { COPY_FOUND_BY_NAME, FOUND_BY_NAME } from "@/lib/streams/title-imdb-lookup";

/** `ofCopies`: nothing but copies on a home server was found that way. */
export function FoundByNameNote({ ofCopies = false }: { ofCopies?: boolean }) {
  const t = useT();
  return (
    <p className="rounded-2xl bg-elevated/50 px-4 py-2.5 text-[13px] text-ink-muted ring-1 ring-edge-soft">
      {t(ofCopies ? COPY_FOUND_BY_NAME : FOUND_BY_NAME)}
    </p>
  );
}
