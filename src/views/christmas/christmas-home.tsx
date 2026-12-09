import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { CHRISTMAS_HOME_PICKS } from "@/lib/christmas";
import { isChristmasSeason } from "@/lib/christmas-season";
import { useOnboarding } from "@/lib/onboarding";
import { useSettings } from "@/lib/settings";
import { nextSpooktoberDateCheck } from "@/lib/spooktober-season";
import type { HomeRow } from "@/views/home/home-types";
import { ChristmasInvitation } from "./christmas-entry";

const NO_ROWS: HomeRow[] = [];
const HOME_ROWS: HomeRow[] = [
  {
    key: "christmas-picks",
    type: "movie",
    name: "Christmas Picks",
    metas: [...CHRISTMAS_HOME_PICKS],
    page: 1,
    hasMore: false,
    noDedup: true,
  },
];

const Section = lazy(() =>
  import("./christmas-view").then((module) => ({ default: module.ChristmasView })),
);

export type ChristmasSection = {
  /** True while the Christmas page covers Home. */
  open: boolean;
  invitation: ReactNode | undefined;
  placement: "small" | "below-hero";
  /** The hand-picked row Home shows in season; empty when Christmas is switched off. */
  homeRows: HomeRow[];
  surface: ReactNode;
};

/** December's seasonal section: the Home invitation and the page it opens over Home. */
export function useChristmasSection(active: boolean): ChristmasSection {
  const { isDismissed, dismiss } = useOnboarding();
  const { settings, update } = useSettings();
  const banner = settings.christmasBanner ?? "small";
  const [available, setAvailable] = useState(isChristmasSeason);
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const close = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLButtonElement>("[data-christmas-invitation]")
        ?.focus({ preventScroll: true }),
    );
  }, []);
  const openSection = useCallback(() => {
    setOpened(true);
    setOpen(true);
  }, []);
  // Stable element identity, so the memoized Home does not re-render with this hook's owner.
  const invitation = useMemo(
    () =>
      available && banner !== "disabled" ? (
        <ChristmasInvitation
          collapsed={banner === "small" && isDismissed("christmas")}
          onDismiss={() => {
            dismiss("christmas");
            update({ christmasBanner: "small" });
          }}
          onOpen={openSection}
        />
      ) : undefined,
    [available, banner, isDismissed, dismiss, update, openSection],
  );
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const now = new Date(),
        inSeason = isChristmasSeason(now);
      setAvailable(inSeason);
      if (!inSeason) setOpen(false);
      timer = setTimeout(check, nextSpooktoberDateCheck(now));
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return {
    open,
    invitation,
    placement: banner === "below-hero" ? "below-hero" : "small",
    homeRows:
      available && banner !== "disabled" && settings.homeMode !== "classic" ? HOME_ROWS : NO_ROWS,
    surface: opened ? (
      <div className="christmas-surface" data-christmas-surface hidden={!open} inert={!open}>
        <Suspense fallback={null}>
          <Section active={active && open} onBack={close} />
        </Suspense>
      </div>
    ) : null,
  };
}
