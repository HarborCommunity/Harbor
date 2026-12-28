/** Keep transport query parameters separate from Stremio resource paths. */
export function addonBaseUrl(transportUrl: string): string {
  // A plugin addon is served by the app, not over HTTP: its transport URL is already the key
  // every lookup uses, and `plugin:` in the authority is not a valid host:port pair for URL.
  if (transportUrl.startsWith("harbor-plugin://")) return transportUrl;
  const url = new URL(transportUrl);
  url.pathname = url.pathname.replace(/\/manifest\.json\/?$/i, "").replace(/\/+$/, "");
  url.hash = "";
  return url.toString().replace(/^(https?:\/\/[^/?#]+)\/(?=[?#]|$)/, "$1");
}

/**
 * resourcePath is an already encoded, relative Stremio resource path. Its types and ids may come from
 * another add-on, so a ".." in it, which would lead out of the folder of this one, is left out.
 */
export function addonResourceUrl(transportUrl: string, resourcePath: string): string {
  const url = new URL(addonBaseUrl(transportUrl));
  // An address drops tabs and line breaks, so ".<tab>." would become "..".
  const path = resourcePath.replace(/[\t\n\r]/g, "").replace(/^\/+/, "");
  const inside = path
    .split(/[\\/]/)
    .filter((part) => !/^(?:\.|%2e){1,2}$/i.test(part))
    .join("/");
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${inside}`;
  return url.toString();
}
