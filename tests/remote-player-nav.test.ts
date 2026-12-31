import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";
import { injectHostNav } from "../src/lib/remote/inject-host-nav.ts";

test("phone wakes the hidden transport and reaches the subtitle action without a mouse", () => {
  Object.assign(globalThis, {
    HTMLTextAreaElement: window.HTMLTextAreaElement,
    HTMLInputElement: window.HTMLInputElement,
  });
  const player = document.createElement("div");
  player.setAttribute("data-harbor-player", "");
  player.innerHTML =
    "<button data-player-play-pause></button><button></button><div data-player-autosync><button></button><button data-autosync-primary></button></div>";
  document.body.append(player);
  const buttons = Array.from(player.querySelectorAll("button"));
  const [play, , header, action] = buttons;
  for (const [i, el] of buttons.entries()) {
    const rect = new window.DOMRect(200, [650, 400, 50, 130][i], 90, 40);
    el.getBoundingClientRect = () => rect;
    el.getClientRects = () => [rect] as unknown as DOMRectList;
    el.scrollIntoView = () => {};
  }
  let wakes = 0;
  const wake = () => {
    wakes++;
    document.documentElement.setAttribute("data-player-chrome-visible", "");
  };
  window.addEventListener("harbor:controller-activity", wake);
  document.documentElement.setAttribute("data-player-chrome-mounted", "");
  let clicks = 0;
  play.onclick = action.onclick = () => {
    clicks++;
  };
  try {
    play.focus();
    injectHostNav("select");
    assert.equal(wakes, 1);
    assert.equal(clicks, 0);
    play.blur();
    injectHostNav("up");
    assert.equal(document.activeElement, action);
    assert.equal(action.dataset.tvFocused, "true");
    injectHostNav("up");
    assert.equal(document.activeElement, header);
    injectHostNav("down");
    assert.equal(document.activeElement, action);
    injectHostNav("select");
    assert.equal(clicks, 1);
  } finally {
    window.removeEventListener("harbor:controller-activity", wake);
    document.documentElement.removeAttribute("data-player-chrome-mounted");
    document.documentElement.removeAttribute("data-player-chrome-visible");
    player.remove();
  }
});
