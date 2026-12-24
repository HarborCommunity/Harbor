import { confirmAction, type ConfirmActionOptions } from "@/lib/confirm-action";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** Simkl's only removal is from the whole library, watched history and rating included
 *  (`clearSimklStatus`), so every "Remove from list" says that first. */
export function simklRemovalQuestion(t: Translate): ConfirmActionOptions {
  return {
    title: t("Remove from Simkl?"),
    message: t(
      "Simkl has no way to take a title only off your list. This also deletes its watched history and your rating on Simkl.",
    ),
    confirmLabel: t("Remove from {service}", { service: "Simkl" }),
    destructive: true,
  };
}

export function confirmSimklRemoval(t: Translate): Promise<boolean> {
  return confirmAction(simklRemovalQuestion(t));
}
