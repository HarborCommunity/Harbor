import { useRef, useState } from "react";
import { boatBuilt } from "./setup-boat";
import { SetupHarbor, type HarborSession } from "./setup-harbor";
import { SetupRecovery } from "./setup-recovery";
import {
  SetupConnecting,
  SetupDone,
  SetupExpired,
  SetupIdleHost,
  SetupNoToken,
  SetupUnreachable,
} from "./setup-states";
import { SetupStremio } from "./setup-stremio";
import { SetupTmdb } from "./setup-tmdb";
import { STEP_ORDER, type SetupStepId } from "./setup-wire";
import type { SetupChrome } from "./setup-shell";
import { useSetupLink } from "./use-setup-link";

type Pending = { code: string; session: HarborSession };

export function MobileOnboard({
  onExit,
  setupOnly = false,
  initialCode,
}: {
  onExit: () => void;
  setupOnly?: boolean;
  initialCode: string | null;
}) {
  const [token, setToken] = useState(initialCode);
  if (!token) {
    return (
      <SetupNoToken
        chrome={{ setupOnly, status: "unreachable", stepIndex: 0, stepCount: 0, built: 0 }}
        onCode={setToken}
      />
    );
  }
  return (
    <OnboardFlow
      setupOnly={setupOnly}
      token={token}
      onExit={onExit}
      onReset={() => setToken(null)}
    />
  );
}

function OnboardFlow({
  token,
  onExit,
  onReset,
  setupOnly,
}: {
  setupOnly: boolean;
  token: string;
  onReset: () => void;
  onExit: () => void;
}) {
  const link = useSetupLink(token);
  const [passed, setPassed] = useState<SetupStepId[]>([]);
  const [recovery, setRecovery] = useState<Pending | null>(null);

  const leave = async () => {
    await link.abandon();
    onExit();
  };

  // The TV drops a step out of `pending` the moment it lands. Recomputing the
  // queue from every offer would advance the phone off the success screen the
  // user is still reading, so the queue is taken once and held.
  const lockedQueue = useRef<SetupStepId[] | null>(null);
  const pending = link.armed ? link.offer?.pending : undefined;
  if (!lockedQueue.current && pending) {
    lockedQueue.current = STEP_ORDER.filter((s) => pending.includes(s));
  }
  const queue = lockedQueue.current ?? [];

  const active = queue.find((s) => !passed.includes(s)) ?? null;
  const stepCount = queue.length;
  const stepIndex = active ? queue.indexOf(active) : Math.max(stepCount - 1, 0);

  // Taken from this run's own confirmations, not from `passed`. A skipped step
  // must never build a piece of the boat, or the finish screen hands back a
  // whole one to somebody who set nothing up.
  const landed = queue.filter((s) => link.deliveryOf(s) === "confirmed").length;
  const chrome: SetupChrome = {
    setupOnly,
    status: link.status,
    idleHost: link.idleHost,
    stepIndex,
    stepCount,
    built: boatBuilt(landed, stepCount),
  };

  const [finishState, setFinishState] = useState<"idle" | "sending" | "failed" | "done">("idle");
  const finish = async () => {
    setFinishState("sending");
    const result = await link.finish();
    setFinishState(result.ok ? "done" : "failed");
  };
  const pass = (step: SetupStepId) => {
    if (stepIndex === stepCount - 1) {
      void finish();
      return;
    }
    setPassed((prev) => (prev.includes(step) ? prev : [...prev, step]));
  };

  if (finishState === "done") {
    return <SetupDone chrome={chrome} done={link.offer?.done ?? []} onExit={leave} />;
  }
  if (link.expired) return <SetupExpired chrome={chrome} onExit={onReset} />;
  if (finishState === "sending") return <SetupConnecting chrome={chrome} />;
  if (finishState === "failed" || (link.status === "unreachable" && !link.armed)) {
    return (
      <SetupUnreachable
        chrome={chrome}
        onRetry={
          finishState === "failed" && link.status === "connected"
            ? () => void finish()
            : () => {
                setFinishState("idle");
                link.reconnect();
              }
        }
        onExit={leave}
      />
    );
  }
  if (!link.armed) {
    return link.idleHost || link.busyElsewhere ? (
      <SetupIdleHost
        busyElsewhere={link.busyElsewhere}
        chrome={chrome}
        onRetry={link.reconnect}
        onExit={leave}
      />
    ) : (
      <SetupConnecting chrome={chrome} />
    );
  }

  if (recovery) {
    return (
      <SetupRecovery
        chrome={chrome}
        code={recovery.code}
        onContinue={() => {
          link.deliver({
            step: "harbor",
            session: recovery.session.session,
            handle: recovery.session.handle,
            refresh: recovery.session.refresh,
          });
          setRecovery(null);
        }}
      />
    );
  }

  if (active === "tmdb") {
    return (
      <SetupTmdb
        chrome={chrome}
        delivery={link.deliveryOf("tmdb")}
        reject={link.rejectOf("tmdb")}
        onDeliver={(key) => link.deliver({ step: "tmdb", key })}
        onRetry={() => link.resetDelivery("tmdb")}
        onSkip={() => pass("tmdb")}
        onContinue={() => pass("tmdb")}
      />
    );
  }

  if (active === "stremio") {
    return (
      <SetupStremio
        chrome={chrome}
        delivery={link.deliveryOf("stremio")}
        reject={link.rejectOf("stremio")}
        onDeliver={(authKey) => link.deliver({ step: "stremio", authKey })}
        onRetry={() => link.resetDelivery("stremio")}
        onSkip={() => pass("stremio")}
        onContinue={() => pass("stremio")}
      />
    );
  }

  if (active === "harbor") {
    return (
      <SetupHarbor
        chrome={chrome}
        delivery={link.deliveryOf("harbor")}
        reject={link.rejectOf("harbor")}
        onDeliver={(s) =>
          link.deliver({
            step: "harbor",
            session: s.session,
            handle: s.handle,
            refresh: s.refresh,
          })
        }
        onRecovery={(code, session) => setRecovery({ code, session })}
        onRetry={() => link.resetDelivery("harbor")}
        onSkip={() => pass("harbor")}
        onContinue={() => pass("harbor")}
      />
    );
  }

  return <SetupDone chrome={chrome} done={link.offer?.done ?? []} onExit={leave} />;
}
