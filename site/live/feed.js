// Read TfL's live counts, and refuse any reading that can't be trusted.
import { emptyChance, inputsFor, londonClock, parseLive, predicting, ruleChance } from "../predict.js";

const URL = "https://api.tfl.gov.uk/BikePoint";
const NEEDED = ["Installed", "Locked", "NbBikes", "NbEmptyDocks"];
const FROZEN_AFTER = 30 * 60_000; // the same limit as in training
const SCALE = 10_000;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

export async function fetchFeed(get = fetch, pause = 5000) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await get(URL, {
        headers: { "User-Agent": "bikes/0.1" }, signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`TfL answered ${response.status}`);
      return await response.json();
    } catch (error) {
      if (attempt === 3) throw error;
      await wait(pause);
    }
  }
}

/** Why this reading can't be used, or null if it can. A renamed field would otherwise look like no docks. */
export function problem(payload, live, info) {
  if (!Array.isArray(payload)) return "the feed is not a list";
  const seen = new Set(payload.flatMap((d) => (d.additionalProperties ?? []).map((p) => p.key)));
  const missing = NEEDED.filter((key) => !seen.has(key));
  if (missing.length) return `the feed has no ${missing.join(", ")}`;
  const known = info.docks.filter((d) => live.has(d.id)).length;
  if (known < info.docks.length * 0.9) return `only ${known} of ${info.docks.length} docks are listed`;
  return null;
}

/** When the counts last changed, or null if they have been the same for too long to be real. */
export function changedAt(row, previous) {
  const same = previous
    && row.dock_ids.length === previous.dock_ids.length
    && row.dock_ids.every((id, i) => id === previous.dock_ids[i]
      && row.bikes[i] === previous.bikes[i] && row.spaces[i] === previous.spaces[i]);
  if (!same) return row.read_at;
  return row.read_at - previous.changed_at > FROZEN_AFTER ? null : previous.changed_at;
}

/** Every dock's counts, with what the page would have said. It runs the page's own code. */
export function reading(live, at, { info, packed, models }) {
  const clock = londonClock(at);
  const place = new Map(info.docks.map((dock, i) => [dock.id, i]));
  const ids = [...live.keys()].sort((a, b) => a - b);
  const row = {
    slot: new Date(Math.floor(at / 900_000) * 900_000),
    read_at: at,
    dock_ids: ids.map(Number),
    bikes: ids.map((id) => live.get(id).bikes),
    spaces: ids.map((id) => live.get(id).spaces),
  };
  for (const model of models) {
    const chances = ids.map((id) => {
      if (!predicting(clock) || !place.has(id)) return [null, null];
      const x = inputsFor(info, packed, live, place.get(id), clock, model.minutes);
      return [emptyChance(model, x), ruleChance(model, x)].map((p) => Math.round(p * SCALE));
    });
    row[`model_${model.minutes}`] = chances.map((c) => c[0]);
    row[`rule_${model.minutes}`] = chances.map((c) => c[1]);
  }
  return row;
}

export { parseLive, SCALE };
