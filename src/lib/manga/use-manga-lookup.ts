import { useEffect, useRef, useState } from "react";
import type { MangaSummary } from "@/lib/manga/types";
import { useView } from "@/lib/view";

/**
 * Looks up the manga behind a title. The extensions can take a while, so whoever has left the page
 * or the part of it that asked is not pulled back, and of two titles only the last one opens.
 */
export function useMangaLookup() {
  const { topPath } = useView();
  const [looking, setLooking] = useState<string | null>(null);
  const pathRef = useRef<string | null>(null);
  const request = useRef(0);
  useEffect(() => {
    pathRef.current = topPath;
    return () => {
      pathRef.current = null;
    };
  }, [topPath]);

  const look = async (title: string, found: (manga: MangaSummary | null) => void) => {
    if (looking === title) return;
    setLooking(title);
    const mine = ++request.current;
    const manga = await import("@/lib/manga/open-resolve")
      .then(({ findMangaByTitle }) => findMangaByTitle(title))
      .catch(() => null);
    if (mine !== request.current) return;
    setLooking(null);
    if (pathRef.current === topPath) found(manga);
  };
  return { looking, look };
}
