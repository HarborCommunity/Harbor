import { usePinnedCatalogRows } from "./home/hooks/use-pinned-rows";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackToTop } from "@/components/back-to-top";
import { CatalogRows } from "@/components/catalog/catalog-rows";
import { CatalogCustomizeBar } from "@/components/catalog/customize-bar";
import { CinemaHero } from "@/components/cinema-hero";
import { NothingCame } from "@/components/nothing-came";
import { Row, ScrollRootContext } from "@/components/row";
import { PickCard } from "@/components/pick-card";
import { TmdbNudge } from "@/components/nudge";
import { blackAndWhitePage } from "@/lib/black-and-white";
import { topMovies, type Meta } from "@/lib/cinemeta";
import { addonOnlyMetadata } from "@/lib/metadata-policy";
import { useHideAnimeMetas, useHideAnimeRows } from "@/lib/anime-hide";
import { recentlyPlayed } from "@/lib/playback-history";
import { useT } from "@/lib/i18n";
import { listPager } from "@/lib/list-pager";
import {
  CATALOG_REQUEST_TIMEOUT_MS,
  upsertOrdered,
  withoutRepeats,
  withTimeout,
} from "@/lib/progressive-rows";
import { hasPageRowChanges, resetPageRows, usePageRows } from "@/lib/page-rows";
import { useTmdbPageSettings } from "@/lib/tmdb-page-settings";
import { useScrollMemory, useView } from "@/lib/view";
import { useLetterboxd } from "@/lib/stremboxd/provider";
import { buildLetterboxdHomeRows } from "@/lib/stremboxd/home-rails";
import { LetterboxdRowMenu } from "@/components/letterboxd/letterboxd-row-menu";
import type { HomeRow } from "./home/home-types";
import { useCollectionRowsForPage } from "@/lib/page-collection-rows";
import { buildMovieHero, HERO_POOL_TARGET, movieSpecs, rotateDaily } from "./movies/movie-specs";

const MAX_PER_ROW = 30;

// A stable array so memoizing CatalogRows is not defeated by a fresh literal on every render.
const MOVIE_RERUN_KEYS = ["coming-soon"];

type MovieRow = {
  key: string;
  title: string;
  metas: Meta[];
  limit?: number;
  page: number;
  hasMore: boolean;
  fetcher?: (page: number) => Promise<Meta[]>;
  variant?: "rank";
};

export function Movies({ active = true }: { active?: boolean }) {
  const settings = useTmdbPageSettings();
  const { openGrid } = useView();
  const t = useT();
  const letterboxd = useLetterboxd();
  const pageRows = usePageRows("movies");
  const [hero, setHero] = useState<Meta[]>([]);
  const [rows, setRows] = useState<MovieRow[]>([]);
  const [asked, setAsked] = useState<"waiting" | "came" | "failed">("waiting");
  const [attempt, setAttempt] = useState(0);
  const [letterboxdRows, setLetterboxdRows] = useState<HomeRow[]>([]);
  const rowsRef = useRef<MovieRow[]>([]);
  const loadingRef = useRef<Set<string>>(new Set());
  const scrollRef = useRef<HTMLElement>(null);
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);

  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  useScrollMemory("movies", scrollRef, active);

  useEffect(() => {
    if (!letterboxd.isActive) {
      setLetterboxdRows([]);
      return;
    }
    if (letterboxd.mode === "full" && !letterboxd.session) {
      setLetterboxdRows([]);
      return;
    }
    if (letterboxd.mode === "public" && !letterboxd.configSegment) {
      setLetterboxdRows([]);
      return;
    }
    let cancelled = false;
    buildLetterboxdHomeRows({
      configSegment: letterboxd.configSegment,
      selectedCatalogs: letterboxd.selectedCatalogs,
      hiddenCatalogs: letterboxd.hiddenCatalogs,
      catalogOrder: letterboxd.catalogOrder,
      session: letterboxd.session,
      listRefs: letterboxd.listRefs,
    })
      .then((rs) => {
        if (!cancelled) setLetterboxdRows(rs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    letterboxd.isActive,
    letterboxd.mode,
    letterboxd.configSegment,
    letterboxd.selectedCatalogs,
    letterboxd.hiddenCatalogs,
    letterboxd.catalogOrder,
    letterboxd.session,
    letterboxd.listRefs,
  ]);

  const scrollCb = useCallback((el: HTMLElement | null) => {
    (scrollRef as { current: HTMLElement | null }).current = el;
    setScrollEl(el);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setHero([]);
    setRows([]);
    setAsked("waiting");
    (async () => {
      const seen = recentlyPlayed();
      if (settings.tmdbKey) {
        const specs = movieSpecs(settings.tmdbKey, settings.region);
        const order = specs.map((spec) => spec.key);
        const heroDone = withTimeout(
          buildMovieHero(settings.tmdbKey, seen),
          CATALOG_REQUEST_TIMEOUT_MS,
        )
          .then((heroPool) => {
            if (!cancelled) setHero(heroPool);
          })
          .catch(() => {});
        const results = await Promise.allSettled(
          specs.map(async (spec) => {
            const metas = await withTimeout(spec.fetcher(1), CATALOG_REQUEST_TIMEOUT_MS);
            if (cancelled || metas.length === 0) return false;
            const row: MovieRow = {
              key: spec.key,
              title: spec.title,
              metas,
              page: 1,
              hasMore: !spec.noPaginate && metas.length >= 14,
              fetcher: spec.noPaginate ? undefined : spec.fetcher,
            };
            startTransition(() => setRows((current) => upsertOrdered(current, row, order)));
            // This row comes with Harbor, so it says nothing about the servers.
            return spec.key !== "black-and-white";
          }),
        );
        if (cancelled) return;
        if (results.some((result) => result.status === "fulfilled" && result.value)) {
          await heroDone;
          if (!cancelled) setAsked("came");
          return;
        }
      }
      const genreList = [
        "Action",
        "Drama",
        "Comedy",
        "Sci-Fi",
        "Thriller",
        "Horror",
        "Romance",
        "Animation",
        "Adventure",
        "Crime",
        "Mystery",
        "Fantasy",
        "Documentary",
      ];
      const [top, ...byGenre] = await Promise.all([
        withTimeout(topMovies(), CATALOG_REQUEST_TIMEOUT_MS).catch(() => [] as Meta[]),
        ...genreList.map((g) =>
          withTimeout(topMovies(g), CATALOG_REQUEST_TIMEOUT_MS).catch(() => [] as Meta[]),
        ),
      ]);
      if (cancelled) return;
      const nothing = [top, ...byGenre].every((list) => list.length === 0);
      setAsked(nothing && !addonOnlyMetadata() ? "failed" : "came");
      setHero(
        rotateDaily(
          top.filter((m) => m.background),
          HERO_POOL_TARGET,
          seen,
        ),
      );
      const built: MovieRow[] = [
        {
          key: "cinemeta-top",
          title: "Top Movies",
          metas: top,
          limit: MAX_PER_ROW,
          page: 1,
          hasMore: false,
          fetcher: listPager(top),
        },
      ];
      for (let i = 0; i < genreList.length; i++) {
        if (byGenre[i].length === 0) continue;
        built.push({
          key: `cinemeta-genre-${genreList[i].toLowerCase().replace(/[^a-z]/g, "")}`,
          title: `Top ${genreList[i]}`,
          metas: byGenre[i],
          limit: MAX_PER_ROW,
          page: 1,
          hasMore: false,
          fetcher: listPager(byGenre[i]),
        });
      }
      built.push({
        key: "black-and-white",
        title: "In Black and White",
        metas: await blackAndWhitePage(1),
        page: 1,
        hasMore: false,
        fetcher: blackAndWhitePage,
      });
      if (!cancelled) startTransition(() => setRows(built));
    })().catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [settings.tmdbKey, settings.region, attempt]);

  const loadMore = useCallback((rowKey: string) => {
    if (loadingRef.current.has(rowKey)) return;
    const row = rowsRef.current.find((r) => r.key === rowKey);
    if (!row || !row.fetcher || !row.hasMore || row.metas.length >= MAX_PER_ROW) return;
    loadingRef.current.add(rowKey);
    const next = row.page + 1;
    return row
      .fetcher(next)
      .then((more) => {
        setRows((rs) =>
          rs.map((r) => {
            if (r.key !== rowKey) return r;
            const ids = new Set(r.metas.map((m) => m.id));
            const fresh = more.filter((m) => !ids.has(m.id));
            const combined = [...r.metas, ...fresh];
            const reachedCap = combined.length >= MAX_PER_ROW;
            return {
              ...r,
              metas: reachedCap ? combined.slice(0, MAX_PER_ROW) : combined,
              page: next,
              hasMore: !reachedCap && more.length > 0,
            };
          }),
        );
      })
      .catch(() => {})
      .finally(() => {
        loadingRef.current.delete(rowKey);
      });
  }, []);

  const shownHero = useHideAnimeMetas(hero);
  const shownLetterboxdRows = useHideAnimeRows(letterboxdRows);
  const trendingMetas = useMemo(() => rows.find((r) => r.key === "trending")?.metas ?? [], [rows]);
  const shownTrending = useHideAnimeMetas(trendingMetas);
  const top10 = useMemo(() => shownTrending.slice(0, 10), [shownTrending]);

  const restRows = useMemo(() => {
    const { custom } = pageRows;
    return withoutRepeats(
      rows.filter((r) => r.key !== "trending" || top10.length === 0),
      custom,
      custom.hidden.includes("top10") ? hero : [...hero, ...top10],
    );
  }, [rows, hero, top10, pageRows.custom]);

  const movieCollections = useCollectionRowsForPage("movies");
  const collectionRows = useMemo<MovieRow[]>(
    () =>
      movieCollections
        .filter((c) => c.items.length > 0)
        .map((c) => ({
          key: `collection-${c.id}`,
          title: c.name,
          metas: c.items.map((it) => ({
            id: it.id,
            type: it.type,
            name: it.name,
            poster: it.poster,
          })),
          page: 1,
          hasMore: false,
        })),
    [movieCollections],
  );
  const pinnedRows = usePinnedCatalogRows("movies");
  const allRestRows = useMemo(
    () => [
      ...pinnedRows.map((row) => ({ ...row, title: row.name })),
      ...collectionRows,
      ...restRows,
    ],
    [pinnedRows, collectionRows, restRows],
  );
  const catalogRows = useMemo<MovieRow[]>(() => {
    if (top10.length < 10) return allRestRows;
    const trending = rows.find((r) => r.key === "trending");
    return [
      {
        key: "top10",
        title: "Top 10 Movies Today",
        metas: top10.slice(0, 10),
        page: 1,
        hasMore: false,
        fetcher: trending?.fetcher,
        variant: "rank",
      },
      ...allRestRows,
    ];
  }, [top10, rows, allRestRows]);

  return (
    <main ref={scrollCb} className="relative h-full overflow-y-auto overflow-x-hidden bg-canvas">
      <ScrollRootContext.Provider value={scrollEl}>
        {shownHero.length > 0 || asked === "waiting" ? (
          <CinemaHero slides={shownHero} eyebrow={t("Featured tonight")} />
        ) : (
          <div className="px-12 pt-28">
            {asked === "failed" && (
              <NothingCame
                title={t("Couldn't load movies")}
                onRetry={() => setAttempt((n) => n + 1)}
              />
            )}
          </div>
        )}
        <div className="relative flex w-full flex-col gap-12 px-12 pb-32 pt-12">
          <CatalogCustomizeBar
            editMode={pageRows.editMode}
            hasChanges={hasPageRowChanges(pageRows.custom)}
            onToggleEdit={() => pageRows.setEditMode((v) => !v)}
            onReset={() => pageRows.persist(resetPageRows())}
          />
          {!settings.tmdbKey && <TmdbNudge />}
          {shownLetterboxdRows.map((row, i) => {
            const catalogId = row.key.replace("letterboxd-", "");
            return (
              <Row
                key={row.key}
                title={
                  <>
                    {row.name}
                    <span className="ms-2 inline-flex items-center gap-1 rounded-full bg-amber-400/10 px-2 py-[2px] text-[10px] font-semibold uppercase tracking-wider text-amber-300/80">
                      Letterboxd
                    </span>
                  </>
                }
                titleExtra={
                  <LetterboxdRowMenu
                    canMoveUp={i > 0}
                    canMoveDown={i < shownLetterboxdRows.length - 1}
                    hidden={letterboxd.hiddenCatalogs.includes(catalogId)}
                    onMoveUp={() => letterboxd.moveCatalog(catalogId, -1)}
                    onMoveDown={() => letterboxd.moveCatalog(catalogId, 1)}
                    onToggleHidden={() => letterboxd.toggleHidden(catalogId)}
                  />
                }
                min={148}
                shape="portrait"
                scrollKey={`movies:${row.key}`}
                onViewAll={
                  row.fetcher
                    ? () => openGrid({ title: row.name, fetcher: row.fetcher!, initial: row.metas })
                    : undefined
                }
              >
                {row.metas.map((m) => (
                  <PickCard key={m.id} meta={m} />
                ))}
              </Row>
            );
          })}
          <CatalogRows
            rows={catalogRows}
            editMode={pageRows.editMode}
            custom={pageRows.custom}
            onPersist={pageRows.persist}
            scrollPrefix="movies"
            onLoadMore={loadMore}
            flagRerunKeys={MOVIE_RERUN_KEYS}
          />
        </div>
        <BackToTop scrollRef={scrollRef} />
      </ScrollRootContext.Provider>
    </main>
  );
}
