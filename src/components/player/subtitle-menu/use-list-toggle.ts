import { useState } from "react";

export function useListToggle(name: "bySource" | "fullFilenames") {
  const key = `harbor.subtitles.${name}`;
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setOn(!on);
    try {
      if (on) localStorage.removeItem(key);
      else localStorage.setItem(key, "1");
    } catch {
      // The choice still applies until the menu closes.
    }
  };
  return [on, toggle] as const;
}
