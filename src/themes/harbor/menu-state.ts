import { activeLayout, getThemeById, type ThemeSettings } from "@/lib/theme";

/** How much room the side menu takes in the page: none, today's 72 px strip, or 240 px. */
export type SidebarRoom = "none" | "strip" | "open";

/** Harbor's own side menu. Kid profiles and every theme with another card style keep theirs. */
export function harborMenuActive(input: { theme: ThemeSettings; kid: boolean }): boolean {
  if (input.kid || input.theme.preset === "custom") return false;
  return (
    getThemeById(input.theme.preset)?.cardStyle === "harbor" &&
    activeLayout(input.theme) === "sidebar"
  );
}

/** Harbor's menu takes room only while it is pinned, and never in a window too narrow for it. */
export function sidebarRoom(input: {
  harborMenu: boolean;
  pinned: boolean;
  wide: boolean;
  sidebarCollapsed: boolean;
}): SidebarRoom {
  if (input.harborMenu) return input.pinned && input.wide ? "open" : "none";
  return input.sidebarCollapsed ? "strip" : "open";
}
