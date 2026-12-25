import { confirmDialog } from "./dialog";
import type { useT } from "./i18n";

type Translate = ReturnType<typeof useT>;

export function trackerRemovalMessage(t: Translate, title: string, tracker: string) {
  const name = title || t("Untitled");
  return tracker === "AniList"
    ? t(
        "Remove {title} from AniList? This clears saved progress and removes it from your custom lists.",
        { title: name },
      )
    : t("Remove {title} from {tracker}? This clears your saved progress.", {
        title: name,
        tracker,
      });
}

export function confirmTrackerRemoval(t: Translate, title: string, tracker: string) {
  return confirmDialog(trackerRemovalMessage(t, title, tracker));
}

export function trackerRemovalError(t: Translate, tracker: string) {
  return t("Could not remove this title from {tracker}. Try again.", { tracker });
}
