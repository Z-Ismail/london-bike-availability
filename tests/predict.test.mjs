import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { emptyChance, inputsFor, londonClock, parseLive } from "../site/predict.js";

const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));

for (const minutes of [30, 60]) {
  test(`gives Python's answer, ${minutes} minutes ahead`, () => {
    const model = json(`../site/data/model_${minutes}.json`);
    const cases = json(`../models/cases_${minutes}.json`);
    assert.equal(cases.length, 500);
    for (const { inputs, empty } of cases) {
      const x = Object.fromEntries(model.inputs.map((name, i) => [name, inputs[i]]));
      assert.ok(Math.abs(emptyChance(model, x) - empty) < 1e-4, JSON.stringify({ x, empty }));
    }
  });
}

test("uses London time, including summer time", () => {
  assert.deepEqual(londonClock(new Date("2026-07-06T07:01:00Z")), { slot: 49, weekday: 1 });
  assert.deepEqual(londonClock(new Date("2026-12-06T08:10:00Z")), { slot: 49, weekday: 7 });
});

test("leaves closed docks out", () => {
  const dock = (id, over) => ({
    id: `BikePoints_${id}`,
    additionalProperties: Object.entries({
      Installed: "true", Locked: "false", NbBikes: "2", NbEmptyDocks: "9", ...over,
    }).map(([key, value]) => ({ key, value })),
  });
  const live = parseLive([dock(1), dock(2, { Locked: "true" }), dock(3, { NbBikes: "0", NbEmptyDocks: "0" })]);
  assert.deepEqual([...live], [["1", { bikes: 2, spaces: 9 }]]);
});

test("a real dock gets sensible inputs", () => {
  const info = json("../site/data/docks.json");
  const packed = readFileSync(new URL("../site/data/usual.bin", import.meta.url));
  assert.equal(packed.length, info.docks.length * 2 * info.slots * 2);
  const live = new Map(info.docks.map((d) => [d.id, { bikes: 4, spaces: 10 }]));
  const x = inputsFor(info, packed, live, 0, { slot: 50, weekday: 2 }, 30);
  assert.equal(x.near_bikes, 4);
  assert.ok(x.usual_bikes >= 0 && x.usual_empty_30 >= 0 && x.usual_empty_30 <= 1);
});
