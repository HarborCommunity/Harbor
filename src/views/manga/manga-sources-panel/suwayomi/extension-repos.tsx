import { Library, Loader2, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  addExtensionRepo,
  listExtensionRepos,
  removeExtensionRepo,
  restoreExtensionRepo,
  type ExtensionRepo,
  type ServerConfig,
  type SuwayomiExtension,
} from "@/lib/manga/sources/suwayomi/provider";
import { bidiIsolate } from "@/lib/bidi";
import { useT } from "@/lib/i18n";
import { HoverTooltip } from "@/components/hover-tooltip";
import { CARD, INPUT } from "../shared";

function repoHost(indexUrl: string): string {
  try {
    const u = new URL(indexUrl);
    if (!/^(?:raw\.githubusercontent|(?:www\.)?github)\.com$/.test(u.host)) return u.host;
    return u.pathname.split("/").filter(Boolean).slice(0, 2).join("/");
  } catch {
    return indexUrl;
  }
}

/** An address can hold a key, so a repository without a name goes by its host. */
const repoName = (repo: ExtensionRepo) => repo.name || repoHost(repo.indexUrl);

const said = (e: unknown) => (e instanceof Error ? e.message : "");

/** A repository taken away and the installed extensions that got updates until then, if they were known. */
type Removal = { repo: ExtensionRepo; updated?: Set<string> };

export function ExtensionRepos({
  config,
  extensions,
  onChanged,
}: {
  config: ServerConfig;
  extensions: SuwayomiExtension[];
  onChanged: () => void;
}) {
  const t = useT();
  const [supported, setSupported] = useState(true);
  const [repos, setRepos] = useState<ExtensionRepo[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<Removal | null>(null);
  const busyRef = useRef(false);
  const undoRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonGone = useRef(false);
  /** A removal that failed, though perhaps only its answer got lost. */
  const doubtful = useRef<Removal | null>(null);
  const id = useId();
  const counts = useMemo(() => {
    const byRepo = new Map<string, { all: number; installed: number; updated: Set<string> }>();
    for (const { repo, installed, obsolete, pkgName } of extensions) {
      if (!repo) continue;
      const count = byRepo.get(repo) ?? { all: 0, installed: 0, updated: new Set() };
      count.all++;
      if (installed) count.installed++;
      if (installed && !obsolete) count.updated.add(pkgName);
      byRepo.set(repo, count);
    }
    return byRepo;
  }, [extensions]);

  /** What is wrong with the server itself, whatever it was asked. */
  const serverTrouble = (message: string): string | null => {
    if (message === "suwayomi_auth") return t("Wrong username or password");
    if (message === "suwayomi_graphql_unreachable") return t("Could not reach this server");
    return null;
  };

  const refresh = () => setReload((n) => n + 1);

  useEffect(() => {
    let cancelled = false;
    listExtensionRepos(config)
      .then((list) => {
        if (cancelled) return;
        const lists = (removal: Removal | null) =>
          list.some((r) => r.indexUrl === removal?.repo.indexUrl);
        const gone = lists(doubtful.current) ? null : doubtful.current;
        doubtful.current = null;
        if (gone) buttonGone.current = true;
        setRepos(list);
        setRemoved((now) => gone ?? (lists(now) ? null : now));
        setListError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        if (said(e) === "repos_unsupported") setSupported(false);
        else setListError(serverTrouble(said(e)) ?? t("Could not load this list."));
      });
    return () => {
      cancelled = true;
    };
  }, [config.baseUrl, config.auth?.username, config.auth?.password, reload]);

  const change = async (run: () => Promise<void>, failed: (message: string) => string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    let unchanged = false;
    try {
      await run();
    } catch (e) {
      const message = said(e);
      unchanged = message === "invalid_url" || message === "repos_unsupported";
      setError(serverTrouble(message) ?? failed(message));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
    if (unchanged) return;
    // Only the answer may have got lost, so a failure is followed by a look at the server as well.
    refresh();
    onChanged();
  };

  const adding = (run: () => Promise<boolean | null>, added: () => void) =>
    change(
      async () => {
        const brought = await run();
        added();
        if (brought === null)
          setError(t("The repository was added, but its extensions could not be read."));
        else if (!brought)
          setError(t("The repository was added, but it brings no new extensions."));
      },
      (message) =>
        message === "invalid_url"
          ? t("That does not look like a repository URL")
          : message === "repos_unsupported"
            ? t("This server is too old to add repos from Harbor")
            : t("The server could not load that repository"),
    );

  const add = async (value: string) => {
    if (!value.trim()) return;
    await adding(
      () => addExtensionRepo(config, value.trim()),
      // Another address may have been typed meanwhile.
      () => setUrl((now) => (now === value ? "" : now)),
    );
  };

  const remove = (repo: ExtensionRepo) => {
    const removal = { repo, updated: counts.get(repo.indexUrl)?.updated };
    return change(
      async () => {
        await removeExtensionRepo(config, repo.indexUrl).catch((e) => {
          doubtful.current = removal;
          throw e;
        });
        setRepos((now) => now.filter((r) => r.indexUrl !== repo.indexUrl));
        setRemoved(removal);
        buttonGone.current = true;
      },
      () => t("Couldn't remove. Try again."),
    );
  };

  const restore = (indexUrl: string) =>
    adding(
      // It may have brought nothing before either, so only extensions that could not be read count.
      async () => ((await restoreExtensionRepo(config, indexUrl)) === null ? null : true),
      () => {
        setRemoved(null);
        buttonGone.current = true;
      },
    );

  // The pressed button is gone after a removal or its undoing, so the keyboard needs a new place.
  useEffect(() => {
    if (busy || !buttonGone.current) return;
    buttonGone.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    if (undoRef.current) undoRef.current.focus();
    else panelRef.current?.focus({ preventScroll: true });
  }, [busy, removed]);

  // Another repository may bring the same extensions, so they only may stop getting updates.
  const affected = (installed: number) =>
    t("{n} installed extensions may get no more updates.", { n: installed });
  // An extension still names the repository taken away when no other one brings it.
  const left = extensions.filter(
    (e) =>
      e.installed &&
      e.repo === removed?.repo.indexUrl &&
      (removed?.updated?.has(e.pkgName) ?? true),
  ).length;

  if (!supported) return null;

  return (
    <div
      ref={panelRef}
      role="group"
      aria-label={t("Extension repositories")}
      tabIndex={-1}
      className={`flex flex-col gap-3 px-5 py-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${CARD}`}
    >
      <div className="flex items-center gap-2 text-ink-muted">
        <Library size={16} />
        <span className="text-[13.5px] font-semibold text-ink">{t("Extension repositories")}</span>
      </div>
      <p id="extension-repo-hint" className="text-[13px] leading-relaxed text-ink-muted">
        {t(
          "Paste the address of a repository's index file or its GitHub page. Only add repositories you trust.",
        )}
      </p>

      {listError && (
        <div role="alert" className="flex items-center gap-3 text-[13px] font-medium text-danger">
          <span>{listError}</span>
          <button
            type="button"
            onClick={() => {
              setError(null);
              refresh();
            }}
            className="h-9 shrink-0 rounded-lg bg-raised px-3 text-ink ring-1 ring-edge-soft transition-all hover:bg-elevated active:scale-95 motion-reduce:active:scale-100"
          >
            {t("Try again")}
          </button>
        </div>
      )}

      {repos.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {repos.map((r, i) => {
            const { all = 0, installed = 0, updated } = counts.get(r.indexUrl) ?? {};
            const losing = updated?.size ?? 0;
            return (
              <div
                key={r.indexUrl}
                className="flex items-center gap-3 rounded-xl bg-canvas px-3.5 py-2.5 ring-1 ring-edge-soft"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[14px] font-semibold text-ink">
                    <bdi>{repoName(r)}</bdi>
                  </span>
                  {r.name && (
                    <span className="truncate text-[12px] text-ink-subtle">
                      <bdi>{repoHost(r.indexUrl)}</bdi>
                    </span>
                  )}
                  {all > 0 && (
                    <span className="text-[12px] text-ink-subtle">
                      {t("{n} extensions", { n: all })}
                      {installed > 0 && ` · ${t("{n} installed", { n: installed })}`}
                    </span>
                  )}
                </span>
                {losing > 0 && (
                  <span id={`${id}-${i}`} hidden>
                    {affected(losing)}
                  </span>
                )}
                <HoverTooltip
                  label={affected(losing)}
                  disabled={losing === 0}
                  align="end"
                  className="shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => void remove(r)}
                    disabled={busy}
                    aria-label={t("Remove {name}", { name: repoName(r) })}
                    aria-describedby={losing > 0 ? `${id}-${i}` : undefined}
                    className="grid h-9 w-9 place-items-center rounded-lg bg-raised text-ink-subtle ring-1 ring-edge-soft transition-all hover:text-danger active:scale-95 disabled:opacity-50 motion-reduce:active:scale-100"
                  >
                    <Trash2 size={16} strokeWidth={2} />
                  </button>
                </HoverTooltip>
              </div>
            );
          })}
        </div>
      )}

      {removed && (
        <div role="status" className="flex items-center gap-3 text-[13px] text-ink-muted">
          <span id={`${id}-removed`} className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="break-words">
              {t("Removed {name}.", { name: bidiIsolate(repoName(removed.repo)) })}
            </span>
            {left > 0 && <span>{affected(left)}</span>}
          </span>
          <button
            ref={undoRef}
            type="button"
            aria-describedby={`${id}-removed`}
            onClick={() => void restore(removed.repo.indexUrl)}
            disabled={busy}
            className="h-9 shrink-0 rounded-lg bg-raised px-3 font-medium text-ink ring-1 ring-edge-soft transition-all hover:bg-elevated active:scale-95 disabled:opacity-50 motion-reduce:active:scale-100"
          >
            {t("Undo")}
          </button>
        </div>
      )}

      <div className="flex gap-2.5">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void add(url);
          }}
          placeholder="https://example.com/index.min.json"
          aria-label={t("Add a repository")}
          aria-describedby="extension-repo-hint"
          inputMode="url"
          autoCapitalize="off"
          spellCheck={false}
          className={`${INPUT} min-w-0 flex-1`}
        />
        <button
          type="button"
          onClick={() => void add(url)}
          disabled={busy || !url.trim()}
          className="flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-accent px-5 text-[14.5px] font-semibold text-canvas transition-all hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
        >
          {busy ? (
            <Loader2 size={17} className="animate-spin" />
          ) : (
            <Plus size={17} strokeWidth={2.4} />
          )}
          {t("Add")}
        </button>
      </div>

      {/* One message is enough when the change and the list fail for the same reason. */}
      {error && error !== listError && (
        <p role="alert" className="text-[13px] font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
