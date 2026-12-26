import { AdultFilterNotice } from "@/components/adult-filter-notice";
import { MediaStartPage } from "@/components/media-start-page";

export function EBookSetup({ onSetup, hiddenCount }: { onSetup: () => void; hiddenCount: number }) {
  return (
    <main data-ebook-page className="media-start-scroll pt-24">
      <div className="px-12">
        <AdultFilterNotice count={hiddenCount} />
      </div>
      <MediaStartPage kind="ebook" onSetup={onSetup} />
    </main>
  );
}
