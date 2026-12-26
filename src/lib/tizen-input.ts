type SamsungRemote = {
  getSupportedKeys(): { name: string; code: number }[];
  registerKey(name: string): void;
};

declare global {
  interface Window {
    tizen?: { tvinputdevice?: SamsungRemote };
  }
}

const playback = new Set([
  "MediaPlayPause",
  "MediaPlay",
  "MediaPause",
  "MediaStop",
  "MediaRewind",
  "MediaFastForward",
]);

export function registerTizenKeys(remote: SamsungRemote | undefined): Record<number, string> {
  // Samsung always delivers the arrows, OK and Return. Register only playback
  // buttons the panel supports, leaving volume and channel controls to the TV.
  const keys: Record<number, string> = { 10009: "Escape" };
  if (!remote) return keys;
  let supported;
  try {
    supported = remote.getSupportedKeys();
  } catch {
    return keys;
  }
  for (const { name, code } of supported) {
    if (!playback.has(name)) continue;
    try {
      remote.registerKey(name);
      keys[code] = name;
    } catch {
      // A key reserved by the OS must not block the other buttons or app startup.
    }
  }
  return keys;
}
