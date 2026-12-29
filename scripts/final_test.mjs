// The final test: 4 to 31 January 2027, on predictions logged before the outcome was known. Run once.
//   DATABASE_URL=... node scripts/final_test.mjs
import { writeFileSync } from "node:fs";
import { outcomes, score } from "../site/live/score.js";
import { readings, withDb } from "../site/live/store.js";

const FROM = "2027-01-04";
const TO = "2027-02-01"; // not included
const DRAWS = 1000;

/** A repeatable random number generator, so the range doesn't change between runs. */
export function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How much closer the model's chances are than the rule's, resampling whole days. */
export function gain(found, random = seeded(0)) {
  const days = new Map();
  for (const o of found) {
    const day = days.get(o.day) ?? { model: 0, rule: 0 };
    day.model += (o.model - o.empty) ** 2;
    day.rule += (o.rule - o.empty) ** 2;
    days.set(o.day, day);
  }
  const daily = [...days.values()];
  const of = (list) => 1 - list.reduce((n, d) => n + d.model, 0) / list.reduce((n, d) => n + d.rule, 0);
  const draws = Array.from({ length: DRAWS }, () => of(daily.map(() => daily[Math.floor(random() * daily.length)])))
    .sort((a, b) => a - b);
  return {
    gain: of(daily), low: draws[Math.floor(DRAWS * 0.025)], high: draws[Math.ceil(DRAWS * 0.975) - 1],
    days_better: daily.filter((d) => d.model < d.rule).length, days: daily.length,
  };
}

if (import.meta.filename === process.argv[1]) {
  if (Date.now() < Date.parse(`${TO}T01:10:00Z`)) throw new Error("The test weeks aren't over yet.");
  const { rows, versions } = await withDb(async (db) => ({
    rows: await readings(db, FROM, TO),
    versions: (await db.query(
      `select distinct model_version, usual_version from readings
       where read_at >= $1::date::timestamp at time zone 'Europe/London'
         and read_at < $2::date::timestamp at time zone 'Europe/London'`, [FROM, TO],
    )).rows,
  }));
  if (versions.length !== 1) throw new Error(`The model or usual patterns changed: ${JSON.stringify(versions)}`);
  const results = [30, 60].map((minutes) => {
    const found = outcomes(rows, minutes).filter((o) => o.day < TO);
    const against_rule = gain(found);
    return { minutes, from: FROM, to: TO, ...versions[0], ...score(found), against_rule, passed: against_rule.low > 0 };
  });
  const text = JSON.stringify(results, null, 2);
  writeFileSync(new URL("../models/final_test.json", import.meta.url), `${text}\n`, { flag: "wx" });
  console.log(text);
}
