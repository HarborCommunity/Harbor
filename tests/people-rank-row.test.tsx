import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { evaluateModule } from "./helpers/module-dom.ts";

const part = (name: string) => () => <div data-part={name} />;
const { PersonRankRow } = evaluateModule("src/views/people/person-rank-row.tsx", {
  "lucide-react": { ChevronDown: part("arrow") },
  "@/components/poster": { Poster: part("poster") },
  "@/lib/i18n": { useT: () => (text: string) => text },
  "@/lib/people-rankings": { isHarborExplanation: () => true },
  "./rank-ledger": { RankLedger: part("ledger") },
  "./rank-numeral": { RankNumeral: part("numeral") },
  "./person-score": { PersonScore: part("score") },
  "./person-medals": { PersonMedals: part("medals") },
  "./person-known-strip": { PersonKnownStrip: part("titles") },
  "./movement-delta": { MovementDelta: part("delta") },
  "./people-utils": { DEPT_LABEL: { Acting: "Actor" }, profilePhoto: () => undefined },
});

const person = {
  id: 1,
  rank: 1,
  name: "Philip Seymour Hoffman",
  department: "Acting",
  profilePath: null,
  score: 90,
  avgRating: 7.1,
  ratedTitles: 40,
  acclaimedCount8: 5,
  majorAwardWins: 12,
  majorAwardNoms: 9,
  leadRoles: 82,
  awardsDataMissing: false,
  topTitles: [],
};
const draw = (more: Partial<typeof person> = {}) => {
  const html = renderToStaticMarkup(
    <PersonRankRow
      person={{ ...person, ...more }}
      source="harbor"
      topScore={100}
      expanded={false}
      onToggle={() => {}}
      onOpenPerson={() => {}}
      onOpenMeta={() => {}}
    />,
  );
  return new JSDOM(html).window.document;
};

for (const awardsDataMissing of [false, true]) {
  test(`a dot between two facts never gets a line of its own (awards missing: ${awardsDataMissing})`, () => {
    const facts = draw({ awardsDataMissing }).querySelector("p")!;
    assert.equal(facts.childNodes.length, 3);
    // The line breaks between its children, so each of them has to say something.
    for (const child of facts.childNodes) assert.match(child.textContent ?? "", /\p{L}/u);
  });
}

test("a name is shown whole, and the card's own width decides what stands beside it", () => {
  for (const rank of [1, 60]) {
    const document = draw({ rank });
    const name = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === person.name,
    )!;
    assert.ok(!name.classList.contains("truncate"));
    const beside = document.querySelector("[data-part='titles']")!.parentElement!;
    const conditions = [...beside.classList].filter((name) => name.includes(":"));
    assert.ok(conditions.length > 0);
    // The window says nothing about the room: the side menu and the zoom take some of it.
    for (const condition of conditions) assert.ok(condition.startsWith("@"), condition);
  }
});
