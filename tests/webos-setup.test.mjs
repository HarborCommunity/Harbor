import assert from "node:assert/strict";
import { hkdfSync, createDecipheriv } from "node:crypto";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { hookHarness } from "./helpers/hook-harness.ts";
import { loadSource } from "./helpers/load-source.ts";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsx from "react/jsx-runtime";
import { BpConnectQr } from "../src/views/big-picture/bp-connect-parts.tsx";
import * as codes from "../src/lib/tv-handoff/handoff-code.ts";
import * as protocol from "../src/lib/tv-handoff/handoff-protocol.ts";
import { createHandoffSession } from "../src/lib/tv-handoff/handoff-session.ts";
import { createHandoffClient } from "../src/lib/tv-handoff/handoff-client.ts";
import { startHandoffHost } from "../src/lib/tv-handoff/handoff-host.ts";
import { startMailbox } from "../src/lib/tv-handoff/handoff-mailbox.ts";
import { handoffCipher } from "../src/lib/tv-handoff/handoff-crypto.ts";

const code = "ABCD1234EFGH5678";

async function until(ready) {
  for (let i = 0; i < 20000; i++) {
    if (ready()) return;
    await setImmediate();
  }
  assert.fail("expected mailbox state was never reached");
}

function site(t) {
  const rooms = new Map();
  const polls = new Set();
  const requests = [];
  const logs = [];
  for (const method of ["log", "warn", "error", "info", "debug"]) {
    t.mock.method(console, method, (...args) => logs.push(args));
  }
  let online = true;
  const reply = (status, body) => new Response(body && JSON.stringify(body), { status });
  function wake() {
    for (const poll of polls) poll();
  }
  function drop(id) {
    rooms.delete(id);
    wake();
  }
  t.mock.method(globalThis, "fetch", async (input, init) => {
    requests.push({ url: String(input), ...init });
    if (!online) throw new TypeError("offline");
    const url = new URL(input);
    const [, id, name] = /^\/themes\/api\/tv\/v1\/([a-f0-9]{32})(?:\/(tv|phone))?$/.exec(
      url.pathname,
    );
    const room = rooms.get(id);
    if (init.method === "PUT") {
      if (room) return reply(409);
      const expiresAt = Date.now() + 660000;
      rooms.set(id, { tv: [], phone: [], expiresAt });
      return reply(201, { expiresAt });
    }
    if (init.method === "DELETE") {
      drop(id);
      return reply(204);
    }
    if (!room) return reply(404);
    const box = room[name];
    if (init.method === "POST") {
      const { data } = JSON.parse(init.body);
      if (box.length >= 64 || data.length > 16384) return reply(429);
      box.push({ n: box.length + 1, data });
      wake();
      return reply(204);
    }
    const after = Number(url.searchParams.get("after"));
    return new Promise((resolve, reject) => {
      const end = (response) => {
        polls.delete(poll);
        clearTimeout(timer);
        init.signal.removeEventListener("abort", abort);
        if (response) resolve(response);
        else reject(new TypeError("disconnected"));
      };
      const abort = () => end();
      const poll = (timeout = false) => {
        if (!online) return abort();
        if (rooms.get(id) !== room || Date.now() >= room.expiresAt) return end(reply(404));
        if (timeout || box.length > after) end(reply(200, { messages: box.slice(after) }));
      };
      const timer = setTimeout(() => poll(true), 20000);
      polls.add(poll);
      init.signal.addEventListener("abort", abort);
      poll();
    });
  });
  return {
    requests,
    logs,
    rooms,
    polls,
    drop,
    wake,
    network(up) {
      online = up;
      wake();
    },
    phone(token) {
      const p = createHandoffClient(token);
      t.after(() => p.close());
      return p;
    },
    host(options = {}) {
      const host = startHandoffHost({
        steps: protocol.HANDOFF_STEPS,
        onChange() {},
        onPayload() {},
        ...options,
      });
      t.after(() => host.stop());
      return host;
    },
  };
}

test("Crockford codes have 80 random bits and only the fragment supplies a code", () => {
  assert.match(codes.mintHandoffToken(), /^[0-9A-HJKMNP-TV-Z]{16}$/);
  assert.equal(codes.formatHandoffCode(code), "ABCD 1234 EFGH 5678");
  assert.equal(codes.isHandoffCode("ABCD 1234 EFGU 5678"), false);
  assert.equal(codes.isHandoffCode("ABCD 1234 EFGH"), false);
  const { window } = new JSDOM("", { url: codes.SETUP_PAGE + "?setup=" + code });
  const before = globalThis.window;
  globalThis.window = window;
  try {
    assert.equal(codes.readHandoffCodeFromLocation(), null);
    window.location.hash = "abcd-1234-efgh-5678";
    assert.equal(codes.readHandoffCodeFromLocation(), code);
    assert.equal(window.location.href, codes.SETUP_PAGE);
    window.history.replaceState(null, "", codes.SETUP_PAGE + "/#" + code);
    assert.equal(codes.readHandoffCodeFromLocation(), code);
    assert.equal(window.location.href, codes.SETUP_PAGE + "/");
    window.location.hash = "bad";
    assert.equal(codes.readHandoffCodeFromLocation(), null);
    assert.equal(window.location.hash, "");
  } finally {
    globalThis.window = before;
    window.close();
  }
});

test("Connect shows the short address while the QR uses HTTPS", () => {
  const markup = renderToStaticMarkup(jsx.jsx(BpConnectQr, { codeDisplay: code }));
  assert.match(markup, />harborcommunity\.site\/themes\/api\/tv</);
  assert.equal(codes.handoffUrl(code), "https://harborcommunity.site/themes/api/tv#" + code);
});

test("manual entry waits for a full code, then starts setup with the normalized value", () => {
  const accepted = [];
  const hook = hookHarness("src/views/mobile/onboard/setup-states.tsx", "SetupNoToken", {
    "react/jsx-runtime": jsx,
    "@/lib/tv-handoff/handoff-code": codes,
    "lucide-react": {},
    "@/lib/i18n": { useT: () => (key) => key },
    "@/lib/use-reduced-motion": {},
    "./setup-boat": {},
    "./setup-marks": {},
    "./setup-shell": { SetupShell: "main" },
    "./setup-ui": {
      SetupField: "input",
      SetupButton: "button",
      SetupForm: "form",
      SetupHeading: "h1",
    },
  });
  const render = () =>
    hook.render({ chrome: { setupOnly: true }, onCode: (value) => accepted.push(value) });
  assert.equal(render().props.action.props.disabled, true);
  render().props.children[1].props.children.props.onChange("abcd 1234 efgh");
  render().props.children[1].props.onSubmit();
  assert.deepEqual(accepted, []);
  render().props.children[1].props.children.props.onChange("abcd 1234 efgh 5678");
  assert.equal(render().props.action.props.disabled, false);
  render().props.action.props.onClick();
  assert.deepEqual(accepted, [code]);
  hook.unmount();
});

test("website sign-in leaves the phone account untouched", async () => {
  const api = loadSource("src/views/mobile/onboard/setup-harbor.tsx", {
    "react/jsx-runtime": jsx,
    react: {},
    "@/lib/i18n": {},
    "@/lib/account/client": {
      postJson: async (path, body) => {
        assert.equal(path, "/identity/api/login");
        assert.deepEqual(body, { username: "viewer", password: "example" });
        return { token: "testToken", refresh: "testRefresh", user: { username: "viewer" } };
      },
    },
    "./setup-shell": {},
    "./setup-slipway": {},
    "./setup-ui": {},
  });
  const result = await api.requestTvSession("signin", "viewer", "example");
  assert.deepEqual(result.session, {
    handle: "viewer",
    session: "testToken",
    refresh: "testRefresh",
  });
});

test("frame format, wrong keys, tampering, replay and reflection", async () => {
  const tv = await handoffCipher(code, "tv");
  const phone = await handoffCipher(code.toLowerCase(), "phone");
  const wrong = await handoffCipher("0" + code.slice(1), "tv");
  const derive = (info, n) => Buffer.from(hkdfSync("sha256", code, "harbor tv setup v1", info, n));
  assert.equal(tv.room, derive("room", 16).toString("hex"));
  assert.equal(phone.room, tv.room);
  assert.notEqual(wrong.room, tv.room);
  const msg = { t: "harborSetup", nonce: "test" };
  const first = await phone.seal(msg);
  const raw = Buffer.from(first, "base64url");
  const aes = createDecipheriv("aes-256-gcm", derive("to-tv", 32), raw.subarray(0, 12));
  aes.setAAD(Buffer.from("harbor tv setup v1|" + tv.room + "|tv"));
  aes.setAuthTag(raw.subarray(-16));
  const decoded = JSON.parse(Buffer.concat([aes.update(raw.subarray(12, -16)), aes.final()]));
  assert.deepEqual(decoded, { from: decoded.from, seq: 1, msg });
  assert.equal(await phone.open(first), null);
  assert.equal(await wrong.open(first), null);
  raw[14] ^= 1;
  assert.equal(await tv.open(raw.toString("base64url")), null);
  assert.deepEqual(await tv.open(first), { from: decoded.from, raw: JSON.stringify(msg) });
  assert.equal(await tv.open(first), null);
  const older = await phone.seal(msg);
  assert.ok(await tv.open(await phone.seal(msg)));
  assert.equal(await tv.open(older), null);
  assert.ok(await phone.open(await tv.seal(msg)));
});

test("only the bound phone delivers steps, and secrets stay off the wire and logs", async (t) => {
  const net = site(t);
  const applied = [];
  let finishes = 0;
  const host = net.host({ onPayload: (p) => applied.push(p), onFinish: () => finishes++ });
  await until(() => net.polls.size === 1);
  const token = host.token();
  const bad = net.phone(token[0] === "A" ? "B" + token.slice(1) : "A" + token.slice(1));
  await until(() => bad.state().lastReject === "expired");
  const phone = net.phone(token);
  await until(() => phone.state().bound);
  const other = net.phone(token);
  await until(() => other.state().lastReject === "boundElsewhere");
  const steps = [
    { step: "tmdb", key: "tmdbExample123" },
    { step: "stremio", authKey: "stremioExample123", label: "privateLabel" },
    {
      step: "harbor",
      session: "sessionExample123",
      handle: "privateHandle",
      refresh: "refreshExample123",
    },
  ];
  assert.equal((await other.deliver(steps[0])).reason, "boundElsewhere");
  assert.equal((await other.finish()).reason, "boundElsewhere");
  assert.equal((await phone.deliver({ step: "tmdb", key: "?" })).reason, "badPayload");
  assert.deepEqual(applied, []);
  for (const payload of steps) assert.deepEqual(await phone.deliver(payload), { ok: true });
  assert.equal((await phone.deliver(steps[0])).reason, "stepDone");
  assert.deepEqual(applied, steps);
  assert.deepEqual(await phone.finish(), { ok: true });
  assert.deepEqual(await phone.finish(), { ok: true });
  assert.equal(finishes, 1);
  assert.equal(host.offer().state, "complete");
  for (const req of net.requests) {
    assert.equal(req.credentials, "omit");
    assert.match(
      req.url,
      /^https:\/\/harborcommunity\.site\/themes\/api\/tv\/v1\/[0-9a-f]{32}(?:\/(?:tv|phone)(?:\?after=\d+)?)?$/,
    );
    if (req.method === "POST") assert.deepEqual(Object.keys(JSON.parse(req.body)), ["data"]);
  }
  const wire = JSON.stringify([net.requests, net.logs]);
  for (const secret of [token, ...steps.flatMap(({ step, ...data }) => Object.values(data))]) {
    assert.ok(!wire.includes(secret));
  }
  host.stop();
  await until(() => net.polls.size === 0 && !net.rooms.size);
  assert.equal(net.requests.filter((r) => r.method === "DELETE").length, 1);
  await until(() => phone.state().lastReject === "expired");
});

test("invalid frames cannot stall polling or reclaim a released offer", async (t) => {
  const net = site(t);
  const host = net.host();
  await until(() => net.polls.size === 1);
  const phone = net.phone(host.token());
  await until(() => phone.state().bound);
  const room = [...net.rooms.values()][0];
  const claim = room.tv[0].data;
  await phone.abandon();
  await until(() => host.offer().state === "open");
  for (const data of [claim, room.phone[0].data, claim.slice(0, -5) + "abcd"]) {
    room.tv.push({ n: room.tv.length + 1, data });
  }
  net.wake();
  const other = net.phone(host.token());
  await until(() => other.state().bound || !!other.state().lastReject);
  assert.equal(other.state().bound, true);
  assert.equal(room.phone.length, 3);
  assert.equal((await phone.finish()).reason, "boundElsewhere");
});

for (const box of ["tv", "phone"]) {
  test(`${box} backs off on 429 and 503, caps retries and resets after success`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
    const random = crypto.getRandomValues.bind(crypto);
    let attempts = 0;
    let failures = 0;
    // Keep the jitter at its midpoint except on the second capped retry.
    t.mock.method(crypto, "getRandomValues", (bytes) =>
      bytes.length === 1 ? bytes.fill(attempts === 7 ? 0 : 128) : random(bytes),
    );
    const methods = [];
    t.mock.method(globalThis, "fetch", async (_, init) => {
      if (init.method === "DELETE") return new Response(null, { status: 204 });
      methods.push(init.method);
      attempts++;
      if (attempts === 8) {
        return box === "tv"
          ? new Response(JSON.stringify({ expiresAt: Date.now() + 660000 }), { status: 201 })
          : new Response(JSON.stringify({ messages: [] }));
      }
      return new Response(null, { status: attempts % 2 ? 429 : 503 });
    });
    const mailbox = startMailbox(code, box, {
      online() {},
      offline: () => failures++,
      gone: assert.fail,
      receive: assert.fail,
    });
    t.after(() => mailbox.close());
    await until(() => failures === 1);
    for (const delay of [3000, 6000, 12000, 24000, 48000, 60000, 54000, 3000]) {
      const before = attempts;
      const failed = failures;
      t.mock.timers.tick(delay - 1);
      await setImmediate();
      assert.equal(attempts, before);
      t.mock.timers.tick(1);
      await until(() => failures === failed + 1);
    }
    assert.deepEqual(methods.slice(0, 8), Array(8).fill(box === "tv" ? "PUT" : "GET"));
    assert.deepEqual(methods.slice(8), ["GET", "GET"]);
    mailbox.close();
    t.mock.timers.tick(60000);
    assert.equal(attempts, 10);
  });
}

test("phone claim throttling survives a pause and a manual retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let claims = 0;
  t.mock.method(globalThis, "fetch", async (_, init) => {
    if (init.method === "POST") {
      claims++;
      return new Response(null, { status: 429 });
    }
    return new Promise((_, reject) =>
      init.signal.addEventListener("abort", () => reject(new Error("aborted"))),
    );
  });
  const phone = createHandoffClient(code);
  t.after(() => phone.close());
  await until(() => claims === 1 && phone.state().connection === "closed");
  phone.park();
  phone.unpark();
  t.mock.timers.tick(2600);
  await setImmediate();
  assert.equal(phone.state().connection, "closed");
  t.mock.timers.tick(800);
  await until(() => claims === 2 && phone.state().connection === "closed");
  t.mock.timers.tick(4900);
  await setImmediate();
  assert.equal(claims, 2);
  t.mock.timers.tick(1800);
  await until(() => claims === 3);
});

test("offline recovery, lost rooms and manual restarts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const net = site(t);
  const phases = [];
  net.network(false);
  const host = net.host({ onStatus: (s) => phases.push(s), onChange: (o) => phases.push(o.state) });
  await until(() => phases.includes("offline"));
  net.network(true);
  t.mock.timers.tick(3000);
  await until(() => phases.includes("open"));
  const token = host.token();
  const phone = net.phone(token);
  await until(() => phone.state().bound);
  net.network(false);
  await until(() => phone.state().connection === "closed" && phases.at(-1) === "offline");
  net.network(true);
  t.mock.timers.tick(3000);
  await until(() => phone.state().bound);
  assert.equal(host.token(), token);
  assert.equal((await phone.deliver({ step: "tmdb", key: "testKey123" })).ok, true);
  net.drop([...net.rooms.keys()][0]);
  await until(
    () => phone.state().lastReject === "expired" && host.token() !== token && net.rooms.size,
  );
  const posts = net.requests.length;
  const refused = await phone.deliver({ step: "harbor", session: "testSession", handle: "test" });
  assert.equal(refused.reason, "expired");
  assert.ok(!net.requests.slice(posts).some((r) => r.method === "POST"));
  const fresh = host.token();
  host.restart();
  assert.notEqual(host.token(), fresh);
  assert.deepEqual(host.offer().done, ["tmdb"]);
  host.stop();
  t.mock.timers.tick(700000);
  assert.equal(net.rooms.size, 0);
});

test("a late scan cannot extend ten minutes and wrong claims still burn the offer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const net = site(t);
  const host = net.host();
  await until(() => net.polls.size === 1);
  const token = host.token();
  for (let i = 0; i < 29; i++) {
    t.mock.timers.tick(20000);
    await until(() => net.polls.size === 1);
  }
  t.mock.timers.tick(19999);
  const phone = net.phone(token);
  await until(() => phone.state().bound);
  assert.equal(host.offer().expiresAt, 600000);
  t.mock.timers.tick(1);
  await until(() => phone.state().lastReject === "expired" && host.token() !== token);
  const session = createHandoffSession(["tmdb"]);
  for (let i = 1; i < protocol.HANDOFF_MAX_FAILED_CLAIMS; i++) {
    assert.equal(session.claim("phone", "wrong").reason, "badToken");
  }
  assert.equal(session.claim("phone", "wrong").reason, "lockedOut");
  assert.equal(session.needsRemint(), true);
});

test("TV stall, cancellation and missing secure randomness", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const net = site(t);
  const globals = {
    window: new EventTarget(),
    document: new EventTarget(),
    globalThis: { crypto },
    crypto,
  };
  const hook = hookHarness(
    "src/lib/tv-handoff/use-tv-handoff.ts",
    "useTvHandoff",
    {
      "./handoff-code": codes,
      "./handoff-host": { startHandoffHost },
      "./handoff-qr": { buildHandoffQr: (text) => text },
      "./handoff-protocol": protocol,
    },
    globals,
  );
  const render = (active = true) => hook.render({ active, steps: ["tmdb"], onPayload() {} });
  t.after(() => hook.unmount());
  assert.equal(render().phase, "starting");
  await until(() => render().phase === "waiting");
  assert.equal(render().qr, codes.SETUP_PAGE + "#" + render().code);
  assert.equal(render().url, "harborcommunity.site/themes/api/tv");
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(20000);
    await until(() => net.polls.size === 1);
  }
  t.mock.timers.tick(5000);
  assert.equal(render().phase, "stalled");
  render(false);
  assert.equal(net.polls.size, 0);
  assert.equal(net.rooms.size, 0);
  globals.globalThis.crypto = { subtle: crypto.subtle };
  hook.unmount();
  const noRandom = t.mock.method(crypto, "getRandomValues", () => {
    throw new Error("no entropy");
  });
  assert.throws(() => codes.mintHandoffToken());
  render();
  assert.equal(render().phase, "off");
  assert.equal(render().code, null);
  noRandom.mock.restore();
});
