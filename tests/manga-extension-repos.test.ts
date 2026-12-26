import assert from "node:assert/strict";
import test from "node:test";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";

type Element = { type: unknown; props: Record<string, any> };

const element = (type: unknown, props: Record<string, any>): Element => ({ type, props });

/** Every element a view returned, outermost first. */
function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== "object") return [];
  const one = node as Element;
  return [one, ...nodes(one.props.children)];
}

function text(node: unknown): string {
  if (Array.isArray(node)) return node.map(text).join("");
  if (typeof node === "string") return node;
  return node && typeof node === "object" ? text((node as Element).props.children) : "";
}

test("extension repositories come only from the user", async () => {
  const added: string[] = [];
  const panel = hookHarness(
    "src/views/manga/manga-sources-panel/suwayomi/extension-repos.tsx",
    "ExtensionRepos",
    {
      "react/jsx-runtime": { jsx: element, jsxs: element },
      "lucide-react": { Library: "Library", Loader2: "Loader2", Plus: "Plus", Trash2: "Trash2" },
      "@/lib/i18n": { useT: () => (key: string) => key },
      "../shared": { CARD: "card", INPUT: "input" },
      "@/lib/manga/sources/suwayomi/provider": {
        reposSupported: async () => true,
        listExtensionRepos: async () => [],
        addExtensionRepo: async (_config: unknown, url: string) => added.push(url),
      },
    },
  );
  const props = { config: { baseUrl: "http://srv" }, onChanged: () => {} };
  const render = () => nodes(panel.render(props));
  render();
  await flushPromises();
  const buttons = render().filter((n) => n.type === "button");
  assert.deepEqual(buttons.map(text), ["Add"], "no repository is offered");
  const input = render().find((n) => n.type === "input")!;
  assert.equal(new URL(input.props.placeholder).host, "example.com");

  input.props.onChange({ target: { value: "https://mine.test/index.min.json" } });
  render()
    .find((n) => n.type === "button")!
    .props.onClick();
  await flushPromises();
  assert.deepEqual(added, ["https://mine.test/index.min.json"]);
});
