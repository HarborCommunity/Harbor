import { confirmAction, type ConfirmActionOptions } from "@/lib/confirm-action";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** AniList and MyAnimeList keep what somebody watched in the list entry itself, so every
 *  "Remove from list" says first that it goes too. */
export function listRemovalQuestion(
  t: Translate,
  service: "AniList" | "MyAnimeList",
): ConfirmActionOptions {
  return {
    title: t("Remove from {service}?", { service }),
    message: t(
      "{service} keeps your progress, score and notes in the list entry. Removing it deletes them too.",
      { service },
    ),
    confirmLabel: t("Remove from {service}", { service }),
    destructive: true,
  };
}

export function confirmListRemoval(
  t: Translate,
  service: "AniList" | "MyAnimeList",
): Promise<boolean> {
  return confirmAction(listRemovalQuestion(t, service));
}
