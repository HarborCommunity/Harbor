import assert from "node:assert/strict";
import test from "node:test";
import { EpisodeRatingBadge } from "../src/views/detail/episode-rating-badge.tsx";
import { withDomPage } from "./helpers/module-dom.ts";

test("an episode's rating stands beside its logo, whatever it is laid into", () =>
  withDomPage(async ({ document, render }) => {
    for (const isImdb of [true, false]) {
      await render(
        <span id="place">
          <EpisodeRatingBadge value={8.6} isImdb={isImdb} />
        </span>,
      );
      const place = document.querySelector("#place")!;
      assert.equal(place.children.length, 1);
      const [line] = place.children;
      assert.ok(line.querySelector("svg"));
      assert.equal(line.textContent!.replace("IMDb", ""), "8.6");
      assert.ok(line.classList.contains("flex"));
    }
  }));
