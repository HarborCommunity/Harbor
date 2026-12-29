import { useEffect, useRef, useState } from "react";
import { emitListToast } from "@/components/lists/list-toast";
import { bigPictureOpens } from "@/lib/big-picture-links";
import type { MetaType } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import { linkRefusal, type LinkTarget } from "@/lib/link-refusal";
import { requestEditProfile } from "@/lib/social/open-profile";
import { useProfiles } from "@/lib/profiles";
import { currentAuthor } from "@/lib/theme-auth";
import { useView } from "@/lib/view";

function parseDeepLinkEpisode(videoId?: string): { season: number; episode: number } | undefined {
  if (!videoId) return undefined;
  const parts = videoId.split(":");
  if (parts.length < 3) return undefined;
  const season = Number(parts[parts.length - 2]);
  const episode = Number(parts[parts.length - 1]);
  if (!Number.isFinite(season) || !Number.isFinite(episode)) return undefined;
  return { season, episode };
}

/**
 * Opens what somebody has opened Harbor with, or opens while it runs: a link or a video file. When
 * Harbor first asks who is watching, or for a password, it waits for the answer. `where` says who
 * and what is there then, because not every link may open everywhere.
 */
export function useOpenedLinks(where: { kid: boolean; coveredOnTv: boolean }): void {
  const { setView, openMeta, openPlayer, openList, openPerson, openManga, openEBook } = useView();
  const { pickerOpen } = useProfiles();
  const [begun, setBegun] = useState(!pickerOpen);
  if (!begun && !pickerOpen) setBegun(true);
  const t = useT();
  const now = useRef({ ...where, t });
  now.current = { ...where, t };
  useEffect(() => {
    if (!begun) return;
    const stops: (() => void)[] = [];
    let gone = false;
    const refuses = (target: LinkTarget): boolean => {
      const reason = linkRefusal(target, now.current);
      if (reason) emitListToast(now.current.t(reason), "error");
      return reason !== null;
    };
    const failed = () => emitListToast(now.current.t("Could not open link."), "error");
    void import("@/lib/deep-link").then(
      ({
        startDeepLinkBridge,
        clearPendingDeepLink,
        onDeepLinkInstall,
        onDeepLinkOpen,
        onDeepLinkOpenList,
        onDeepLinkOpenMusic,
        onOpenLocalFile,
        onOpenProfileEdit,
        isProfileEditUrl,
      }) => {
        if (gone) return;
        stops.push(
          onDeepLinkInstall((rawUrl) => {
            if (window.__harborInstallerOpen) return;
            if (isProfileEditUrl(rawUrl)) return;
            if (refuses("page")) {
              // Else the page for add-ons would ask about it the next time somebody opens it.
              clearPendingDeepLink();
              return;
            }
            setView("addons");
          }),
          onDeepLinkOpen(({ type, id, videoId }) => {
            if (refuses(type === "manga" || type === "ebook" ? "page" : "title")) return;
            if (bigPictureOpens(type)) return;
            if (type === "person") {
              const personId = Number(id);
              if (Number.isInteger(personId) && personId > 0) openPerson(personId);
              return;
            }
            if (type === "manga") {
              openManga(id);
              return;
            }
            if (type === "ebook") {
              openEBook(id);
              return;
            }
            const hint = parseDeepLinkEpisode(videoId);
            openMeta(
              { id, type: type as MetaType, name: "" },
              hint ? { episodeHint: hint } : undefined,
            );
          }),
          onDeepLinkOpenList(({ handle, listId }) => {
            if (!refuses("page")) openList(handle, listId);
          }),
          onDeepLinkOpenMusic((link) => {
            if (refuses("page")) return;
            setView("music");
            void Promise.all([
              import("@/lib/music/navigation"),
              import("@/lib/music/deep-link"),
            ]).then(([{ requestMusicSearch }, { musicDeepLinkQuery }]) =>
              requestMusicSearch(musicDeepLinkQuery(link)),
            );
          }),
          onOpenProfileEdit(() => {
            if (refuses("page")) return;
            const handle = currentAuthor()?.handle;
            if (handle) requestEditProfile(handle);
          }),
          onOpenLocalFile((path) => {
            const name = (path.replace(/\\/g, "/").split("/").pop() || "Video").replace(
              /\.[^.]+$/,
              "",
            );
            openPlayer({
              meta: { id: `local:${path}`, type: "movie", name },
              url: path,
              title: name,
              notWebReady: true,
            });
          }),
        );
        // Last, because it hands out at once what has started Harbor.
        void startDeepLinkBridge(failed).then((stop) => (gone ? stop() : stops.push(stop)));
      },
    );
    return () => {
      gone = true;
      for (const stop of stops) stop();
    };
  }, [begun, setView, openMeta, openPlayer, openList, openPerson, openManga, openEBook]);
}
