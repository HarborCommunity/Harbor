import { useEffect, useState } from "react";
import { peekLogo, settleLogo, type SettledLogo } from "@/lib/logo-look-memory";

/** So long a logo that is there waits to be measured, which happens once in its life. */
const PATIENCE_MS = 1200;

/**
 * Which picture to show for a logo and what is known of it. A logo nothing is known of is measured once `there`
 * says that its picture has come. `onDark` when the ground under it is dark in light themes too.
 */
export function useSettledLogo(
  src: string | null,
  there: boolean,
  onDark = false,
): SettledLogo | undefined {
  const dark = onDark || document.documentElement.dataset.themeMode !== "light";
  const [answer, setAnswer] = useState<{ asked: string; logo: SettledLogo } | null>(null);
  const logo = src === null ? undefined : answer?.asked === src ? answer.logo : peekLogo(src, dark);
  const waiting = there && !logo;
  useEffect(() => {
    if (!waiting || src === null) return;
    let current = true;
    const settle = (settled: SettledLogo) => {
      if (current) setAnswer({ asked: src, logo: settled });
      current = false;
    };
    const timer = setTimeout(() => settle({ src, look: null }), PATIENCE_MS);
    void settleLogo(src, dark).then(settle);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [waiting, src, dark]);
  return logo;
}
