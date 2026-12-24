import test from "node:test";
import assert from "node:assert/strict";
import {
  inChristmas,
  giftStart,
  giftEnd,
  voteEnd,
  priorities,
} from "../../shared/holiday";
import { levelThreshold, computeXpProgress } from "../../shared/xp";
import { ballot, rankVotes, exportFeedback } from "../../shared/holidayBallot";
import { renderChristmas, site } from "../holiday/template";
import { existsSync } from "node:fs";
test("Central boundaries including midnight, Christmas Day and permanent expiry", () => {
  assert.equal(new Date(giftStart).toISOString(), "2026-12-24T06:00:00.000Z");
  assert.deepEqual(
    [
      giftStart - 1,
      giftStart,
      giftStart + 86400000,
      giftEnd - 1,
      giftEnd,
      giftEnd + 365 * 86400000,
    ].map(inChristmas),
    [false, true, true, true, false, false],
  );
  assert.equal(new Date(voteEnd).toISOString(), "2027-01-08T06:00:00.000Z");
  assert.equal(computeXpProgress(500).level, 4);
  assert.equal(levelThreshold(5), 700);
});
test("one to three valid distinct choices including Other, no impersonation fields", () => {
  for (const choices of [[], [1, 2, 3, 4], [0, 0], [9], [-1], [1.5], ["2"]])
    assert.ok(!ballot.safeParse({ choices, suggestion: "" }).success);
  assert.ok(
    !ballot.safeParse({ choices: [1], suggestion: "", userId: 99 }).success,
  );
  assert.ok(
    !ballot.safeParse({ choices: [1], suggestion: "x".repeat(751) }).success,
  );
  assert.equal(
    ballot.parse({ choices: [1, 4, 8], suggestion: "<x>\n" }).suggestion,
    "x",
  );
  assert.equal(priorities.length, 9);
});
test("aggregate by voters; escape CSV commands, quotes and commas", () => {
  const stats = rankVotes([{ choices: [0, 1] }, { choices: [1, 3] }]);
  assert.deepEqual(stats[0], {
    name: priorities[1][0],
    count: 2,
    percent: 100,
  });
  assert.equal(stats[1].percent, 50);
  assert.equal(
    exportFeedback([" =1", 'a,"b"']),
    `Suggestion\r\n"' =1"\r\n"a,""b"""`,
  );
});
test("email order, personalization, live targets, footer and shipped artwork", () => {
  const body = renderChristmas({
    copies: 3021,
    level: 14,
    badges: 22,
    sets: 39,
    completed: 2,
    totalXp: 6200,
  });
  const sections = [
    "christmas-2026.jpg",

    "YOUR YEAR IN THE VAULT",
    "3,021",
    "Completed sets",
    "Badges unlocked",
    "6,200",
    "Total Collector XP",
    "Look how far you've come",

    "A Christmas Gift",
    "+500 COLLECTOR XP",
    "CLAIM YOUR CHRISTMAS GIFT",
    "HELP SHAPE 2027",
    "A Personal Note From Josh",
    "{{UNSUBSCRIBE_URL}}",
  ];
  let last = -1;
  for (const text of sections) {
    const index = body.indexOf(text);
    assert.ok(index > last, text);
    last = index;
  }
  for (const path of ["/", "/roadmap", "/profile"])
    assert.ok(body.includes(`href="${site}${path}"`));
  for (const path of [
    "christmas-2026.jpg",
    "holiday-2026.png",
    "bangers.woff2",
  ])
    assert.ok(existsSync("client/public/email-assets/" + path));
});
test("empty collector sees welcoming copy instead of zero stats", () => {
  const body = renderChristmas({ copies: 0 });
  assert.ok(body.includes("YOUR ORIGIN STORY AWAITS"));
  assert.ok(!body.includes("Cards in your vault"));
  assert.ok(!body.includes("undefined"));
});

test("recap is personal only and omits zero metrics", () => {
  for (const copies of [0, 42]) {
    const html = renderChristmas({ copies, sets: 2, completed: 0, badges: 0, totalXp: 42, level: 1 });
    assert.doesNotMatch(html, /Registered collectors|Cards tracked|Catalog cards|Active subsets|Approved uploads|community totals|Our First Year Together|Completed sets|Badges unlocked/);
    assert.match(html, /11:59 PM Central Time/);
    assert.match(html, /only once/);
    assert.match(html, /would lead to building Marvelous Card Vault/);
    assert.equal(html.includes("YOUR YEAR IN THE VAULT"), copies > 0);
    assert.equal(html.includes("Total Collector XP"), copies > 0);
    assert.equal(html.includes("Your adventure is just beginning."), copies === 0);
  }
});

test('web gift is opt-in only for qualifying empty recaps', () => {
  const body = renderChristmas({ copies: 0, offer: true });
  for (const text of ['1 MONTH FREE', 'XMAS2026', 'January 7, 2027', '$5.00 USD per month', 'Payment method required', 'cancel before renewal', 'First-time subscribers', 'CLAIM MY FREE MONTH', `href="${site}/subscribe"`, '+500 COLLECTOR XP', 'HELP SHAPE 2027', '{{UNSUBSCRIBE_URL}}']) assert.ok(body.includes(text), text);
  assert.doesNotMatch(body, /YOUR ORIGIN STORY|Cards in your vault/);
  for (const other of [{copies:0}, {copies:0,offer:false}, {copies:1,offer:true}, {copies:5816,offer:true}]) {
    assert.doesNotMatch(renderChristmas(other), /XMAS2026|CLAIM MY FREE MONTH|\/subscribe"/);
  }
});
