import { invoke } from "@tauri-apps/api/core";

type DocumentEntry = { name: string; uri: string; isDirectory: boolean };

export function pickBookFolder() {
  return invoke<{ uri?: string; name?: string }>("android_system", {
    request: { action: "pickBookFolder" },
  });
}

export function forgetBookFolder(uri: string) {
  return invoke("android_system", { request: { action: "forgetBookFolder", uri } });
}

// Document IDs need not contain a filename or extension. Keep the display name
// in a fragment for volume titles and format selection, outside the provider URI.
export function bookEntry({ name, uri, isDirectory }: DocumentEntry) {
  return {
    name,
    isDirectory,
    isFile: !isDirectory,
    path: isDirectory ? uri : `${uri}#${encodeURIComponent(name)}`,
  };
}

export function bookFileUri(path: string): string {
  return path.startsWith("content://") ? path.split("#", 1)[0] : path;
}

export function bookFileName(path: string): string {
  if (path.startsWith("content://") && path.includes("#"))
    return decodeURIComponent(path.slice(path.indexOf("#") + 1));
  return path.split(/[\\/]/).at(-1) ?? path;
}

export async function readBookFolder(dir: string) {
  if (dir.startsWith("content://")) {
    const { entries } = await invoke<{ entries: DocumentEntry[] }>("android_system", {
      request: { action: "listBookFolder", uri: dir },
    });
    return entries.map(bookEntry);
  }
  const { readDir } = await import("@tauri-apps/plugin-fs");
  return readDir(dir);
}
