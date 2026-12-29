import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "../site/node_modules/@electric-sql/pglite/dist/index.js";
import { gain } from "../scripts/final_test.mjs";
import { fetchFeed } from "../site/live/feed.js";
import { outcomes, score, warningsRight, weekOf } from "../site/live/score.js";
import { pageData, prepare, record, scoreRecent, summary } from "../site/live/store.js";

const page = pageData();
const at = (text) => new Date(`2027-01-${text}:00Z`); // winter, so London is on UTC

/** A feed like TfL's, where every dock has the same counts unless told otherwise. */
const feed = (bikes, { rename = {}, docks = page.info.docks, change = {} } = {}) => docks.map((dock) => ({
  id: `BikePoints_${dock.id}`,
  additionalProperties: Object.entries({
    Installed: "true", Locked: "false", NbBikes: String(change[dock.id] ?? bikes), NbEmptyDocks: "9",
  }).map(([key, value]) => ({ key: rename[key] ?? key, value })),
}));

const database = async () => {
  const db = new PGlite();
  await prepare(db);
  await prepare(db); // safe to repeat
  return db;
};
const count = async (db, table) => (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n;

test("saves one reading per 15 minutes, with what the page says and which version said it", async () => {
  const db = await database();
  assert.deepEqual(await record(db, feed(2), at("05T08:01"), page), { saved: page.info.docks.length });
  assert.ok((await record(db, feed(3), at("05T08:14"), page)).repeated);
  assert.ok((await record(db, feed(4), at("05T08:16"), page)).saved);
  const { rows } = await db.query("select * from readings order by slot");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].slot.toISOString(), "2027-01-05T08:00:00.000Z");
  assert.equal(rows[0].bikes[0], 2);
  assert.equal(rows[0].usual_version, page.info.usual_up_to);
  assert.match(rows[0].model_version, /^[0-9a-f]{12}$/);
  assert.ok(rows[0].model_30.every((p) => p >= 0 && p <= 10_000));
});

test("keeps the counts at night, without predictions", async () => {
  const db = await database();
  await record(db, feed(2), at("05T03:00"), page);
  const { rows: [row] } = await db.query("select bikes, model_30 from readings");
  assert.equal(row.bikes[0], 2);
  assert.ok(row.model_30.every((p) => p === null));
});

test("sets bad readings aside and says why", async () => {
  const db = await database();
  const why = async (payload, time) => (await record(db, payload, at(time), page)).rejected;
  assert.match(await why(feed(2, { rename: { NbBikes: "Bikes" } }), "05T08:00"), /no NbBikes/);
  assert.match(await why(feed(2, { rename: { Locked: "IsLocked" } }), "05T08:01"), /no Locked/);
  assert.match(await why(feed(2, { docks: page.info.docks.slice(0, 100) }), "05T08:02"), /only 100 of/);
  assert.match(await why({ message: "busy" }, "05T08:03"), /not a list/);
  assert.equal(await count(db, "readings"), 0);
  assert.equal(await count(db, "rejected_readings"), 4);
});

test("notices when the counts stop changing, and when they start again", async () => {
  const db = await database();
  assert.ok((await record(db, feed(2), at("05T08:00"), page)).saved);
  assert.ok((await record(db, feed(2), at("05T08:15"), page)).saved);
  assert.match((await record(db, feed(2), at("05T08:45"), page)).rejected, /stopped changing/);
  assert.ok((await record(db, feed(3), at("05T09:00"), page)).saved);
});

test("tries TfL three times", async () => {
  let calls = 0;
  const get = async () => (++calls < 3 ? { ok: false, status: 500 } : { ok: true, json: async () => [] });
  assert.deepEqual(await fetchFeed(get, 0), []);
  assert.equal(calls, 3);
  await assert.rejects(fetchFeed(async () => ({ ok: false, status: 503 }), 0), /503/);
});

const row = (time, bikes, model, rule = model) => ({
  read_at: at(time), dock_ids: [1, 2, 3], bikes, model_30: model, rule_30: rule, model_60: model, rule_60: rule,
});

test("pairs a prediction with the count half an hour later", () => {
  const found = outcomes([
    row("05T08:00", [2, 5, 0], [8000, 1000, 9000], [4000, 6000, 9000]),
    row("05T08:31", [0, 4, 0], [null, null, null]),
  ], 30);
  // The third dock was already empty, so it isn't a prediction worth scoring.
  assert.deepEqual(found.map(({ model, rule, empty }) => [model, rule, empty]), [[0.8, 0.4, 1], [0.1, 0.6, 0]]);
  const result = score(found);
  assert.equal(result.model_warnings_right, 1);
  assert.equal(result.rule_warnings_right, 0);
  assert.ok(Math.abs(result.model_brier - 0.025) < 1e-9);
});

test("skips predictions with no reading within 5 minutes of the arrival time", () => {
  assert.equal(outcomes([row("05T08:00", [2, 2, 2], [1, 1, 1]), row("05T08:36", [0, 0, 0], [1, 1, 1])], 30).length, 0);
});

test("shares the credit between tied warnings", () => {
  const found = [{ m: 0.5, empty: 1 }, { m: 0.5, empty: 0 }, { m: 0.1, empty: 0 }];
  assert.equal(warningsRight(found, "m"), 0.5);
});

test("scores finished days and their weeks, the same way every time", async () => {
  assert.equal(weekOf("2027-01-10"), "2027-01-04");
  assert.equal(weekOf("2027-01-11"), "2027-01-11");
  const db = await database();
  const empty = { [page.info.docks[0].id]: 0 };
  await record(db, feed(1), at("10T08:00"), page);
  await record(db, feed(1, { change: empty }), at("10T08:30"), page);
  await record(db, feed(2), at("11T08:00"), page);
  await record(db, feed(3), at("11T08:30"), page);
  await record(db, feed(2), at("12T08:00"), page); // today, so not scored yet
  await record(db, feed(3), at("12T08:30"), page);
  await scoreRecent(db, at("12T09:00"));
  await scoreRecent(db, at("12T09:05"));
  const { rows } = await db.query("select period, starts::text, predictions, empties from scores order by 1, 2");
  const n = page.info.docks.length;
  assert.deepEqual(rows, [
    { period: "day", starts: "2027-01-10", predictions: n, empties: 1 },
    { period: "day", starts: "2027-01-11", predictions: n, empties: 0 },
    { period: "week", starts: "2027-01-04", predictions: n, empties: 1 },
    { period: "week", starts: "2027-01-11", predictions: n, empties: 0 },
  ]);
  const result = await summary(db);
  assert.equal(result.readings, 6);
  assert.deepEqual(result.weeks.map((w) => w.starts), ["2027-01-11", "2027-01-04"]);
});

test("the final test's range is above zero only when the model is better on most days", () => {
  const days = (model) => Array.from({ length: 28 }, (_, i) => ({ day: `d${i}`, model: model(i), rule: 0.3, empty: 0 }));
  const better = gain(days(() => 0.2));
  assert.ok(better.low > 0);
  assert.equal(better.days_better, 28);
  assert.ok(gain(days((i) => (i % 2 ? 0.2 : 0.4))).low < 0);
});
