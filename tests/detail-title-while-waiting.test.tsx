import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";
import { titleLogoParts } from "./helpers/title-logo.ts";

const { TitlePlate } = evaluateModule("src/views/detail/title-plate.tsx", titleLogoParts());

test("a title whose details take long is named while one waits", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await withDomPage(async ({ document, render, act }) => {
    const name = () => document.querySelector("h1");
    await render(<TitlePlate title="Somewhere" loading />);
    await act(() => t.mock.timers.tick(1000));
    assert.ok(!name(), "a quick answer brings the logo, so the name would only flash");
    await act(() => t.mock.timers.tick(2000));
    assert.equal(name()?.textContent, "Somewhere");
    assert.ok(name()?.classList.contains("opacity-100"));
    await render(<TitlePlate title="Somewhere" logo="logo.png" loading={false} />);
    assert.ok(name()?.classList.contains("opacity-0"));
    await render(<TitlePlate title="Elsewhere" loading />);
    assert.ok(!name(), "the next title waits again");
  });
});
