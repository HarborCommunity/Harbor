import { useDiscordLink } from "@/lib/discord/use-discord-link";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { discordCardChoice } from "@/lib/discord/account-link";
import { openUrl } from "@/lib/window";

const BUTTON = "min-h-11 shrink-0 rounded-full px-4 text-sm";

export function DiscordAccountRow() {
  const t = useT();
  const { update } = useSettings();
  const discord = useDiscordLink();
  const { phase, name, request } = discord;
  const start = async () => {
    const next = await discord.link();
    if (!next) return;
    update(discordCardChoice(true));
    openUrl(next.url);
  };
  const text = !discord.signedIn
    ? t("Sign in to your Harbor account to link Discord once for all your devices.")
    : phase === "waiting"
      ? t("Approve Harbor on the Discord page that opened. If it asks for a code, enter this one:")
      : phase === "failed"
        ? t("Discord didn't link. Try again.")
        : name
          ? t("Linked as {username}", { username: name })
          : t(
              "Link Discord once and it works on every device signed in to your Harbor account. Harbor's server keeps the permission, encrypted, until you unlink.",
            );
  return (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <div role="status" className="min-w-[14rem] flex-1 text-sm text-ink-muted">
        {text}
        {request && (
          <span dir="ltr" className="ms-2 select-text font-semibold tracking-[0.12em] text-ink">
            {request.userCode}
          </span>
        )}
      </div>
      {request && (
        <button
          type="button"
          className={`${BUTTON} bg-ink font-semibold text-canvas`}
          onClick={() => openUrl(request.url)}
        >
          {t("Open Discord")}
        </button>
      )}
      {discord.signedIn && !request && !name && (
        <button
          type="button"
          className={`${BUTTON} bg-ink font-semibold text-canvas`}
          disabled={phase === "busy"}
          onClick={() => void start()}
        >
          {t("Link Discord")}
        </button>
      )}
      {(request || name) && (
        <button
          type="button"
          className={`${BUTTON} bg-elevated text-ink`}
          disabled={phase === "busy"}
          onClick={() => (request ? discord.cancel() : void discord.unlink())}
        >
          {request ? t("Cancel") : t("Unlink")}
        </button>
      )}
    </div>
  );
}
