import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { HARBOR_DISCORD_INVITE } from "@/lib/config/endpoints";

test("Join in the account settings opens the server the readme invites to", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const invites = new Set(readme.match(/https:\/\/discord\.gg\/[\w-]+/g));
  assert.deepEqual([...invites], [HARBOR_DISCORD_INVITE]);
});
