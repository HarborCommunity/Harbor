import { useLayoutEffect, useRef } from "react";
import { useT } from "@/lib/i18n";
import { ROW_ACTION, ROW_ACTION_DANGER, ROW_ACTION_PRIMARY } from "./kit";
import type { PageActionReg } from "./page-actions";

export function SettingsFooter({ reg }: { reg: NonNullable<PageActionReg> }) {
  const t = useT();
  const leading = reg.actions.filter((a) => a.tone === "danger");
  const trailing = reg.actions.filter((a) => a.tone !== "danger");
  const cls = (tone?: string) =>
    tone === "primary" ? ROW_ACTION_PRIMARY : tone === "danger" ? ROW_ACTION_DANGER : ROW_ACTION;

  // The way back to the top lies in the same corner and stays above the foot, which takes a second
  // line where the words need one. On a phone the foot goes away with the page.
  const foot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = foot.current;
    const shell = el?.closest<HTMLElement>(".harbor-settings-shell");
    if (!el || !shell || typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(() => {
      const room = getComputedStyle(el).position === "sticky" ? el.offsetHeight : 0;
      shell.style.setProperty("--harbor-page-foot", `${room}px`);
    });
    sizes.observe(el);
    return () => {
      sizes.disconnect();
      shell.style.removeProperty("--harbor-page-foot");
    };
  }, []);

  return (
    <div ref={foot} className="hset-footer">
      {leading.map((a) => (
        <button
          key={a.id}
          type="button"
          onClick={a.onSelect}
          disabled={a.disabled}
          className={cls(a.tone)}
        >
          {a.icon}
          {t(a.label)}
        </button>
      ))}
      {reg.note && (
        <span className="hset-footer-note text-[15.5px] leading-snug text-ink-subtle">
          {t(reg.note)}
        </span>
      )}
      <div className="hset-footer-end">
        {trailing.map((a) => (
          <button
            key={a.id}
            type="button"
            onClick={a.onSelect}
            disabled={a.disabled}
            className={cls(a.tone)}
          >
            {a.icon}
            {t(a.label)}
          </button>
        ))}
      </div>
    </div>
  );
}
