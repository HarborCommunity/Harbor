import assert from "node:assert/strict";
import test from "node:test";
import {
  ACCOUNT,
  answersWith,
  hiccups,
  holds,
  inNuvio,
  settled,
  url,
  withNuvio,
} from "./helpers/addon-accounts";

const { installFromUrl, SignInNeededError, uninstallAddon, setAddonEnabled } =
  await import("../src/lib/addon-store.ts");
const { addAddonToNuvio, deleteAddonFromNuvio, pullAddonsFromNuvio, switchNuvioAddon } =
  await import("../src/lib/nuvio/nuvio-sync.ts");
const { signOutNuvio } = await import("../src/lib/nuvio/nuvio-auth.ts");
const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");

const aWhile = async () => {
  for (let i = 0; i < 100; i++) await new Promise((next) => setImmediate(next));
};

/** `inNuvio`, and whose slot each change was sent to. It takes none while `takesChanges` is off. */
function nuvio(held: string[], known: string[]) {
  const account = inNuvio(held, known);
  const more = Object.assign(account, {
    sent: [] as string[],
    silent: () => (account.hiccup = hiccups["an answer 503"]),
    /** The next change arrives late. */
    late: false,
  });
  const answers = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (String(input).includes("/rpc/sync_push_addons")) {
      if (more.late) {
        more.late = false;
        await aWhile();
      }
      if (!account.takesChanges) return new Response("", { status: 503 });
      const { p_profile_id, p_addons } = JSON.parse(String(init?.body));
      const names = p_addons.map((a: { name: string }) => a.name).join(" ");
      const whose = loadNuvioState().session?.user.id === ACCOUNT ? "" : "other ";
      more.sent.push(`${whose}${p_profile_id}: ${names}`);
    }
    return answers(input, init);
  }) as typeof fetch;
  return more;
}
const shown = async (slot?: number) => (await pullAddonsFromNuvio(slot)).map((a) => a.name);
/** Another device puts its list there. */
const otherDevice = (...ids: string[]) =>
  fetch("https://made-up/rest/v1/rpc/sync_push_addons", {
    method: "POST",
    body: JSON.stringify({
      p_profile_id: 1,
      p_addons: ids.map((id) => ({ url: url(id), name: id, enabled: true })),
    }),
  });

for (const missing of ["list", "change"]) {
  test(`an add-on waits while Nuvio does not take the ${missing}, and is handed in once`, async () => {
    const account = nuvio(["a", "phone"], ["a"]);
    if (missing === "list") account.silent();
    else account.takesChanges = false;
    assert.equal((await installFromUrl(url("new"))).syncedToStremio, false);
    assert.ok(account.onThisPc().includes("new"), "it is there meanwhile");

    account.takesChanges = true;
    assert.deepEqual(await shown(), ["a", "phone", "new"]);
    await settled();
    assert.deepEqual(account.ids(), ["a", "phone", "new"]);

    await otherDevice("phone");
    assert.deepEqual(await shown(), ["phone"], "one that was handed in may be removed elsewhere");
    await settled();
    assert.deepEqual(account.ids(), ["phone"]);
  });
}

test("an add-on that is removed while it waits is not handed in", async () => {
  const account = nuvio(["a", "b"], ["a", "b"]);
  account.silent();
  await installFromUrl(url("new"));
  account.silent();
  await uninstallAddon("new", url("new"));
  assert.deepEqual(account.onThisPc(), ["a", "b"]);
  assert.deepEqual(await shown(), ["a", "b"]);

  account.silent();
  await installFromUrl(url("b"));
  account.silent();
  await assert.rejects(uninstallAddon("b", url("b")), "the account may still have this one");
  await settled();
  assert.deepEqual(account.sent, []);
});

test("an add-on that is removed while it is being handed in stays away", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  await installFromUrl(url("new"));
  account.late = true;
  await shown();
  await uninstallAddon("new", url("new"));
  await aWhile();
  assert.deepEqual(account.sent, ["1: a new", "1: a"]);
  assert.deepEqual(account.ids(), ["a"]);
});

test("an add-on reaches the account when nothing can be stored here", async (t) => {
  const account = nuvio(["a"], ["a"]);
  const { setItem } = Object.getPrototypeOf(localStorage);
  t.mock.method(Object.getPrototypeOf(localStorage), "setItem", (key: string, value: string) => {
    if (key.includes("addons")) throw new DOMException("full", "QuotaExceededError");
    setItem.call(localStorage, key, value);
  });
  assert.equal(await addAddonToNuvio(1, { url: url("new"), name: "new" }), true);
  assert.deepEqual(account.ids(), ["a", "new"]);
});

test("what waits takes nothing away that is added at the same time", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  await installFromUrl(url("one"));
  await Promise.all([shown(), installFromUrl(url("two")), shown(), installFromUrl(url("three"))]);
  await settled();
  assert.deepEqual(account.ids(), ["a", "one", "two", "three"]);
});

test("an add-on that is switched off while it waits is handed in switched off", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  await installFromUrl(url("new"));
  account.silent();
  setAddonEnabled(url("new"), false);
  await settled();
  assert.deepEqual(account.onThisPc(), ["a", "new off"]);
  await shown();
  await settled();
  assert.deepEqual(account.ids(), ["a", "new off"]);
});

test("an add-on waits for the slot and the account that it was added for", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  await installFromUrl(url("new"));
  assert.deepEqual(await shown(2), ["a"]);
  const mine = loadNuvioState();
  const { session } = mine;
  assert.ok(session);
  const user = { ...session.user, id: "22222222-2222-4222-8222-222222222222" };
  saveNuvioState({ ...mine, session: { ...session, user } });
  assert.deepEqual(await shown(), ["a"]);
  await settled();
  assert.deepEqual(account.sent, []);

  withNuvio();
  await shown();
  await settled();
  assert.deepEqual(account.sent, ["1: a new"]);
});

test("nothing is handed in to an account that somebody signs in to meanwhile", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  await installFromUrl(url("new"));
  const answers = globalThis.fetch;
  let lists = 0;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    // The first list is the one that the page asked for, the second belongs to the handing in.
    if (String(input).includes("/rest/v1/addons?") && ++lists === 2) {
      const mine = loadNuvioState();
      const { session } = mine;
      assert.ok(session);
      saveNuvioState({ ...mine, session: { ...session, user: { ...session.user, id: "other" } } });
    }
    return answers(input, init);
  }) as typeof fetch;
  await shown();
  await settled();
  assert.equal(lists, 2);
  assert.deepEqual(account.sent, []);
});

const isKept = (id: string) =>
  Object.keys(localStorage).some((name) =>
    `${name} ${localStorage.getItem(name)}`.includes(`${id}.example`),
  );

test("what waits does not stay here after signing out: an address can hold a key", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  await installFromUrl(url("new"));
  account.silent();
  setAddonEnabled(url("a"), false);
  await settled();
  assert.ok(isKept("new"));
  await signOutNuvio();
  localStorage.removeItem("harbor.addons.disabled.nuvio-1");
  assert.deepEqual([isKept("new"), isKept("a")], [false, false]);
});

test("nor does a change that had to let another one go first", async () => {
  const changes = {
    added: () => addAddonToNuvio(1, { url: url("second"), name: "second" }),
    switched: () => switchNuvioAddon(1, url("second"), false),
  };
  for (const [what, change] of Object.entries(changes)) {
    nuvio(["a"], ["a"]);
    const push = holds("/rpc/sync_push_addons");
    const first = addAddonToNuvio(1, { url: url("first"), name: "first" });
    const second = change();
    await settled();
    await signOutNuvio();
    push.letGo();
    await first;
    assert.equal(await second, false, what);
    assert.deepEqual([isKept("first"), isKept("second")], [false, false], what);
  }
});

test("a change in line stays when the sign-in runs out by itself", async () => {
  const changes = {
    added: () => addAddonToNuvio(1, { url: url("second"), name: "second" }),
    switched: () => switchNuvioAddon(1, url("a"), false),
  };
  const expected = { added: ["a", "first", "second"], switched: ["a off", "first"] };
  for (const [what, change] of Object.entries(changes)) {
    const account = nuvio(["a"], ["a"]);
    const push = holds("/rpc/sync_push_addons");
    const first = addAddonToNuvio(1, { url: url("first"), name: "first" });
    const second = change();
    await settled();
    saveNuvioState({ ...loadNuvioState(), session: null });
    push.letGo();
    await first;
    assert.equal(await second, false, what);
    withNuvio();
    await shown();
    await settled();
    assert.deepEqual(account.ids(), expected[what as keyof typeof expected]);
  }
});

const runsOut = () => saveNuvioState({ ...loadNuvioState(), session: null });
const signsInAgain = async () => {
  withNuvio();
  await shown();
  await settled();
};

test("what is changed after the sign-in ran out goes to the account at the next one", async () => {
  const changes: Record<string, [() => unknown, string[]]> = {
    removed: [() => uninstallAddon("new", url("new")), ["a"]],
    switched: [() => setAddonEnabled(url("new"), false), ["a", "new off"]],
    added: [() => installFromUrl(url("more")), ["a", "new", "more"]],
    "of the account": [() => setAddonEnabled(url("a"), false), ["a off", "new"]],
  };
  for (const [what, [change, expected]] of Object.entries(changes)) {
    const account = nuvio(["a"], ["a"]);
    account.silent();
    await installFromUrl(url("new"));
    runsOut();
    await change();
    await settled();
    assert.deepEqual(account.onThisPc(), expected, what);
    assert.deepEqual(account.sent, [], what);
    await signsInAgain();
    assert.deepEqual(account.ids(), expected, what);
  }
});

test("an add-on that is set up again after the sign-in ran out keeps only its new address", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  await installFromUrl(url("new"));
  runsOut();
  await installFromUrl(again("new", "two"), { replaceUrl: url("new") });
  await signsInAgain();
  assert.deepEqual(account.urls(), [url("a"), again("new", "two")]);
});

test("the change that finds the sign-in gone waits like the one after it", async () => {
  const account = nuvio(["a"], ["a"]);
  let isGone = true;
  answersWith((address, others) => {
    if (isGone && address.includes("/auth/v1/token")) return new Response("", { status: 400 });
    if (isGone && address.includes("/rest/v1/addons?")) return new Response("", { status: 401 });
    return others();
  });
  await installFromUrl(url("first"));
  assert.equal(loadNuvioState().session, null, "nobody is signed in any more");
  await installFromUrl(url("second"));
  isGone = false;
  await signsInAgain();
  assert.deepEqual(account.ids(), ["a", "first", "second"]);
});

test("an add-on of the account cannot be removed while the sign-in is gone, any other can", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  const isAboutSignIn = async () => {
    const error: Error = await uninstallAddon("a", url("a")).then(assert.fail, (e) => e);
    return error instanceof SignInNeededError && /sign-in has expired/.test(error.message);
  };
  assert.equal(await isAboutSignIn(), false, "it may answer in a moment");
  runsOut();
  assert.equal(await isAboutSignIn(), true);
  assert.deepEqual(account.onThisPc(), ["a"], "it is not said to be gone");
  assert.equal(await deleteAddonFromNuvio(1, url("only-stremio-has-it")), true);
});

test("a removal that is held up over a sign-out does not reach the account", async () => {
  const account = nuvio(["a", "gone"], ["a", "gone"]);
  const deleted: string[] = [];
  let letGo: () => void = () => {};
  const isLetGo = new Promise<void>((done) => (letGo = done));
  const answers = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") deleted.push(String(input));
    if (String(input).includes("/auth/v1/token") && (await isLetGo, true))
      return Response.json({ access_token: "newer", refresh_token: "made-up", expires_in: 3600 });
    const answer = await answers(input, init);
    // The key expires here, so the next request has to wait for another one.
    if (String(input).includes("/rest/v1/addons?") && !init?.method) {
      const state = loadNuvioState();
      if (state.session) saveNuvioState({ ...state, session: { ...state.session, expires_at: 1 } });
    }
    return answer;
  }) as typeof fetch;
  const removing = deleteAddonFromNuvio(1, url("gone"));
  await settled();
  await signOutNuvio();
  withNuvio();
  letGo();
  assert.equal(await removing, false);
  await settled();
  assert.deepEqual([deleted, account.sent], [[], []]);
});

test("a removal that is on its way at a sign-out brings back nothing that waited", async () => {
  const account = nuvio(["a", "gone"], ["a", "gone"]);
  account.silent();
  await installFromUrl(url("new"));
  const removal = holds("&url=eq.");
  const removing = deleteAddonFromNuvio(1, url("gone"));
  await settled();
  await signOutNuvio();
  withNuvio();
  removal.letGo();
  assert.equal(await removing, false);
  await settled();
  assert.deepEqual(account.sent, []);
  assert.equal(isKept("new"), false);
});

for (const missing of ["list", "change"]) {
  test(`an add-on is switched off in the account when that did not take the ${missing} at first`, async () => {
    const account = nuvio(["a", "b"], ["a", "b"]);
    const silence = () => {
      if (missing === "list") account.silent();
      else account.takesChanges = false;
    };
    silence();
    setAddonEnabled(url("b"), false);
    await settled();
    assert.deepEqual(account.onThisPc(), ["a", "b off"]);
    assert.deepEqual(account.ids(), ["a", "b"]);

    account.takesChanges = true;
    await otherDevice("b", "phone");
    await shown();
    await settled();
    assert.deepEqual(account.ids(), ["b off", "phone"], "and nothing else of the account changes");

    silence();
    setAddonEnabled(url("b"), true);
    await settled();
    account.takesChanges = true;
    await shown();
    await settled();
    assert.deepEqual(account.ids(), ["b", "phone"]);
    const sent = account.sent.length;
    await shown();
    await settled();
    assert.equal(account.sent.length, sent, "nothing waits any longer");
  });
}

test("a switch that waits does not bring an add-on back that is gone from the account", async () => {
  const account = nuvio(["a", "b"], ["a", "b"]);
  account.silent();
  setAddonEnabled(url("b"), false);
  await settled();
  account.silent();
  setAddonEnabled(url("of-stremio"), false);
  await settled();
  await otherDevice("a");
  account.sent.length = 0;
  assert.deepEqual(await shown(), ["a"]);
  await settled();
  assert.deepEqual(account.sent, []);
  await otherDevice("a", "b");
  await shown();
  await settled();
  assert.deepEqual(account.ids(), ["a", "b"], "it was forgotten with the answer");
});

test("an add-on whose switch waits is not taken for one that never reached the account", async () => {
  const account = nuvio(["a", "b"], ["a"]);
  account.silent();
  setAddonEnabled(url("b"), false);
  await settled();
  account.silent();
  await assert.rejects(uninstallAddon("b", url("b")));
  await settled();
  await uninstallAddon("b", url("b"));
  assert.deepEqual(account.ids(), ["a"]);
});

/** Another address of the same add-on, as its configure page gives it. */
const again = (id: string, how: string) =>
  url(id).replace("/manifest.json", `/${how}/manifest.json`);

test("a new configuration takes the place of the old one in the account", async () => {
  const account = nuvio(["a", "b", "c"], ["a", "b", "c"]);
  await installFromUrl(url("b"));
  await installFromUrl(again("b", "two"), { replaceUrl: url("b") });
  assert.deepEqual(account.urls(), [url("a"), again("b", "two"), url("c")]);

  account.silent();
  await installFromUrl(again("b", "three"), { replaceUrl: again("b", "two") });
  account.silent();
  await installFromUrl(again("b", "four"), { replaceUrl: again("b", "three") });
  assert.deepEqual(await shown(), ["a", "b", "c"]);
  await settled();
  assert.deepEqual(account.urls(), [url("a"), again("b", "four"), url("c")]);

  account.silent();
  await installFromUrl(again("b", "five"), { replaceUrl: again("b", "four") });
  account.silent();
  await installFromUrl(again("b", "four"), { replaceUrl: again("b", "five") });
  await shown();
  await settled();
  assert.deepEqual(account.urls(), [url("a"), again("b", "four"), url("c")], "back to the first");
});

test("a second add-on of the same maker stays beside the first", async () => {
  const account = nuvio(["a", "b"], ["a", "b"]);
  await installFromUrl(url("b"));
  await installFromUrl(again("b", "two"), { newInstance: true });
  assert.deepEqual(account.urls(), [url("a"), url("b"), again("b", "two")]);
});

test("a new configuration that waits is removed together with the old one", async () => {
  const account = nuvio(["a", "b"], ["a", "b"]);
  await installFromUrl(url("b"));
  account.silent();
  await installFromUrl(again("b", "two"), { replaceUrl: url("b") });
  await uninstallAddon("b", again("b", "two"));
  assert.deepEqual(account.urls(), [url("a")]);
});

test("a configuration that the account has already leaves only itself there", async () => {
  const account = nuvio(["a", "b"], ["a", "b"]);
  await installFromUrl(url("b"));
  await installFromUrl(again("b", "two"), { newInstance: true });
  await installFromUrl(again("b", "two"), { replaceUrl: url("b") });
  assert.deepEqual(account.urls(), [url("a"), again("b", "two")]);
});
