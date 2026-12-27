import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { LinuxGpuInfo } from "@/lib/generated/linux-gpu-ipc";
import { isLinuxDesktop } from "@/lib/platform";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";
import { Section } from "../shared";
import { SButton, SRow } from "../ui";
import { Check, Cpu, RotateCw } from "../icons";
import { isTauri } from "../player-panel/internals";

export function LinuxGpuSection() {
  const { settings, update } = useSettings();
  const t = useT();
  const [gpus, setGpus] = useState<LinuxGpuInfo[]>([]);
  const [restarting, setRestarting] = useState(false);

  useEffect(() => {
    if (!isTauri || !isLinuxDesktop()) return;
    let active = true;
    void invoke<LinuxGpuInfo[]>("linux_gpus")
      .then((list) => {
        if (active) setGpus(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!isTauri || !isLinuxDesktop()) return null;

  const selected = settings.linuxGpu || "auto";
  const restart = async () => {
    setRestarting(true);
    // Let the settings autosave reach settings.json before the process exits.
    await new Promise((resolve) => window.setTimeout(resolve, 500));
    try {
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch {
      setRestarting(false);
    }
  };

  const check = (active: boolean) => (
    <span className="grid h-11 w-6 shrink-0 place-items-center">
      {active && <Check size={18} strokeWidth={2.6} className="text-accent" />}
    </span>
  );

  return (
    <Section
      title={t("Graphics card")}
      subtitle={t("Choose which graphics card Harbor and the player use. Restart Harbor to apply.")}
    >
      <SRow
        title={t("Automatic")}
        description={t("Let the system pick the graphics card.")}
        leading={<Cpu size={18} strokeWidth={2} />}
        selected={selected === "auto"}
        trailing={check(selected === "auto")}
        onClick={() => update({ linuxGpu: "auto" })}
      />
      {gpus.map((gpu) => {
        const active = selected === gpu.id;
        return (
          <SRow
            key={gpu.id}
            title={gpu.name}
            description={[gpu.driver, gpu.renderNode || gpu.id, gpu.id].join(" · ")}
            leading={<Cpu size={18} strokeWidth={2} />}
            selected={active}
            trailing={check(active)}
            onClick={() => update({ linuxGpu: gpu.id })}
          />
        );
      })}
      {gpus.length > 0 && (
        <div className="flex justify-end px-1 py-2">
          <SButton variant="secondary" onClick={() => void restart()} disabled={restarting}>
            <RotateCw size={16} strokeWidth={2.2} />
            {t("Restart Harbor")}
          </SButton>
        </div>
      )}
    </Section>
  );
}
