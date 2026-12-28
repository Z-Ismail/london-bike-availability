// Take one live reading and log it with what the page would have said.
// Run every 10 minutes. Uses the page's own code, so the score is for what people saw.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { emptyChance, inputsFor, londonClock, parseLive, ruleChance } from "../site/predict.js";

const data = new URL("../site/data/", import.meta.url);
const json = (name) => JSON.parse(readFileSync(new URL(name, data)));

export function reading(payload, at, info, packed, models) {
  const live = parseLive(payload);
  const clock = londonClock(at);
  const docks = {};
  info.docks.forEach((dock, i) => {
    const now = live.get(dock.id);
    if (!now) return;
    docks[dock.id] = [now.bikes];
    if (clock.slot < 36 || clock.slot > 137) return;
    for (const model of models) {
      const x = inputsFor(info, packed, live, i, clock, model.minutes);
      docks[dock.id].push(+emptyChance(model, x).toFixed(4), +ruleChance(model, x).toFixed(4));
    }
  });
  return { at: at.toISOString(), docks };
}

if (import.meta.filename === process.argv[1]) {
  const folder = process.argv[2] ?? "logs";
  const response = await fetch("https://api.tfl.gov.uk/BikePoint", { headers: { "User-Agent": "bikes/0.1" } });
  if (!response.ok) throw new Error(`TfL answered ${response.status}`);
  const at = new Date();
  const row = reading(
    await response.json(), at, json("docks.json"), readFileSync(new URL("usual.bin", data)),
    [json("model_30.json"), json("model_60.json")],
  );
  mkdirSync(folder, { recursive: true });
  appendFileSync(`${folder}/${row.at.slice(0, 10)}.jsonl`, `${JSON.stringify(row)}\n`);
  console.log(`${row.at}: ${Object.keys(row.docks).length} docks`);
}
