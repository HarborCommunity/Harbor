import { useT } from "@/lib/i18n";
import type { exhaustedWords } from "@/views/play-picker/exhausted-words";

/** Why a source list of the player is empty. */
export function NothingFound({
  said: { headline, words, reasons },
}: {
  said: ReturnType<typeof exhaustedWords>;
}) {
  const t = useT();
  return (
    <div role="status" className="flex max-w-md flex-col gap-1.5 text-[13.5px] text-ink-muted">
      <p className="font-semibold text-ink">{headline}</p>
      <p>{words}</p>
      {reasons.length > 0 && (
        <>
          <p>{t("Often it is one of these:")}</p>
          <ul className="list-disc space-y-1 ps-5 text-start text-[13px]" dir="auto">
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
