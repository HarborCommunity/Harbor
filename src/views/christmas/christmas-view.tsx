import { useCallback, useEffect, useRef, useState } from "react";
import { BackToTop } from "@/components/back-to-top";
import { PickCard } from "@/components/pick-card";
import { Row, ScrollRootContext, usePosterRow } from "@/components/row";
import { CHRISTMAS_ROWS, christmasPick, christmasRowPage } from "@/lib/christmas";
import { useInstallFeatures, useInstallFeaturesReady } from "@/lib/features/install";
import { useT } from "@/lib/i18n";
import { useSectionBack } from "@/lib/section-back";
import { nextSpooktoberDateCheck } from "@/lib/spooktober-season";
import { useScrollMemory, useView } from "@/lib/view";
import { SpooktoberMusicProvider } from "@/views/spooktober/spooktober-playlist";
import { ChristmasAdvent } from "./christmas-advent";
import { ChristmasHills, ChristmasSnowfall, ChristmasTree } from "./christmas-art";
import { ChristmasMusic, ChristmasPlaylistPage } from "./christmas-music";
import { ChristmasPick } from "./christmas-pick";
import "./christmas-view.css";

/** The local date: read when the page is shown, at midnight and when the window comes back. */
function useToday(active: boolean): Date {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const now = new Date();
      // The same day keeps the same value, so a window coming back does not redraw every row.
      setToday((shown) => (shown.toDateString() === now.toDateString() ? shown : now));
      timer = setTimeout(check, nextSpooktoberDateCheck(now));
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [active]);
  return today;
}

type ChristmasViewProps = { active: boolean; onBack: () => void };

export function ChristmasView(props: ChristmasViewProps) {
  const features = useInstallFeatures();
  const music = useInstallFeaturesReady() && features.music;
  // The playlists play through the same source, playlist and connection flows as the Music view.
  return music ? (
    <SpooktoberMusicProvider active={props.active}>
      <ChristmasContent {...props} music />
    </SpooktoberMusicProvider>
  ) : (
    <ChristmasContent {...props} music={false} />
  );
}

function ChristmasContent({ active, onBack, music }: ChristmasViewProps & { music: boolean }) {
  const t = useT();
  const { openGrid, openMeta } = useView();
  const today = useToday(active);
  const sizing = usePosterRow(180);
  const scrollRef = useRef<HTMLElement>(null);
  const [playlist, setPlaylist] = useState<string | null>(null);
  const closePlaylist = useCallback(() => {
    setPlaylist(null);
    requestAnimationFrame(() =>
      scrollRef.current
        ?.querySelector<HTMLElement>(`[data-christmas-mix="${playlist}"]`)
        ?.focus({ preventScroll: true }),
    );
  }, [playlist]);
  const leave = useCallback(() => {
    // A visit from Home starts at the top, where today's door is; a title's page returns here.
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
    onBack();
  }, [onBack]);
  useSectionBack(leave, active && !playlist);
  useScrollMemory("christmas", scrollRef, active);
  useEffect(() => {
    const scroller = scrollRef.current;
    if (active && scroller && !scroller.contains(document.activeElement))
      scroller.focus({ preventScroll: true });
  }, [active]);

  const filmRow = (row: (typeof CHRISTMAS_ROWS)[number]) => (
    <Row
      key={row.id}
      title={t(row.title)}
      {...sizing}
      scrollKey={`christmas:${row.id}`}
      onViewAll={() =>
        openGrid({
          title: t(row.title),
          fetcher: (page) => christmasRowPage(row.id, page),
          initial: row.metas,
          initialPage: 1,
        })
      }
    >
      {row.metas.map((meta) => (
        <PickCard key={meta.id} meta={meta} />
      ))}
    </Row>
  );
  return (
    <>
      <main
        ref={scrollRef}
        className="christmas-view harbor-scroll"
        tabIndex={-1}
        aria-label={t("christmas.title")}
        // Covered, not unmounted, while a playlist is open: the page keeps its scroll position.
        data-covered={playlist ? "" : undefined}
        inert={!!playlist}
      >
        <ScrollRootContext.Provider value={scrollRef}>
          <header className="christmas-hero" data-tauri-drag-region>
            <span className="christmas-hero-scene" aria-hidden="true">
              <ChristmasSnowfall className="christmas-hero-snow" />
              <ChristmasHills className="christmas-hero-hills" />
            </span>
            <div className="christmas-hero-layout" data-tauri-drag-region>
              <div className="christmas-hero-copy">
                <h1>{t("christmas.title")}</h1>
                <p>{t("christmas.tagline")}</p>
              </div>
              <div className="christmas-hero-stage">
                <ChristmasPick meta={christmasPick(today)} onOpen={openMeta} />
                <ChristmasTree className="christmas-hero-tree christmas-hero-tree-far" />
                <ChristmasTree className="christmas-hero-tree christmas-hero-tree-mid" />
                <ChristmasTree className="christmas-hero-tree christmas-hero-tree-near" />
              </div>
            </div>
          </header>
          <div className="christmas-rows">
            <ChristmasAdvent date={today} onOpen={openMeta} />
            {CHRISTMAS_ROWS.slice(0, 1).map(filmRow)}
            {music && <ChristmasMusic onOpen={setPlaylist} />}
            {CHRISTMAS_ROWS.slice(1).map(filmRow)}
          </div>
          <BackToTop scrollRef={scrollRef} />
        </ScrollRootContext.Provider>
      </main>
      {music && playlist && (
        <ChristmasPlaylistPage playlistId={playlist} active={active} onBack={closePlaylist} />
      )}
    </>
  );
}
