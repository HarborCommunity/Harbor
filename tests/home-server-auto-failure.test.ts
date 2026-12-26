import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  homeServerAutoPreference,
  homeServerPlayFailure,
} from "../src/views/play-picker/home-server-auto.ts";

test("an automatic home-server failure excludes that connection and lets selection continue", () => {
  assert.deepEqual(homeServerPlayFailure(true, "jellyfin"), {
    excludeConnectionId: "jellyfin",
    retrySelection: true,
    cancelAuto: false,
    reportError: false,
  });
});

test("an automatic failure without a connection settles the server step instead of looping", () => {
  assert.deepEqual(homeServerPlayFailure(true, null), {
    excludeConnectionId: null,
    retrySelection: false,
    cancelAuto: false,
    reportError: false,
  });
});

test("a manual home-server pick reports the failure without excluding the server", () => {
  assert.deepEqual(homeServerPlayFailure(false, "jellyfin"), {
    excludeConnectionId: null,
    retrySelection: false,
    cancelAuto: true,
    reportError: true,
  });
});

test("a preferred server excluded for this picker no longer blocks another active copy", () => {
  assert.deepEqual(homeServerAutoPreference("preferred", ["preferred", "other"]), {
    preferredMediaServerId: null,
  });
  assert.deepEqual(homeServerAutoPreference("preferred", ["other"]), {
    preferredMediaServerId: "preferred",
  });
  assert.deepEqual(homeServerAutoPreference(null, ["other"]), {
    preferredMediaServerId: null,
  });
});

test("the picker passes automatic server failures into source selection", () => {
  const picker = readFileSync(new URL("../src/views/play-picker.tsx", import.meta.url), "utf8");
  assert.match(picker, /excludeConnectionIds: excludedServerIds/);
  assert.match(picker, /setFailedHomeServerIds\(\(ids\) =>/);
  assert.match(picker, /homeServerPlayFailure\(auto, copy\.connectionId\)/);
  assert.match(picker, /setHomeServerSettledKey\(outcome\.retrySelection \? null : scopeKey\)/);
  assert.match(
    picker,
    /homeServerAutoPreference\(settings\.preferredMediaServerId, excludedServerIds\)/,
  );
});
