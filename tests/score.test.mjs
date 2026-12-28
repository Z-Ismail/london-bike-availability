import assert from "node:assert/strict";
import test from "node:test";
import { outcomes, score } from "../scripts/score.mjs";

const at = (minute) => new Date(Date.UTC(2026, 11, 1, 8, minute)).toISOString();

test("pairs a prediction with the count half an hour later", () => {
  const rows = [
    { at: at(0), docks: { a: [2, 0.8, 0.4, 0.9, 0.5], b: [5, 0.1, 0.6, 0.2, 0.3], c: [0, 0.9, 0.9, 0.9, 0.9] } },
    { at: at(31), docks: { a: [0], b: [4], c: [0] } },
  ];
  const found = outcomes(rows, 30);
  // c was already empty, so it isn't a prediction worth scoring.
  assert.deepEqual(found, [{ model: 0.8, rule: 0.4, empty: 1 }, { model: 0.1, rule: 0.6, empty: 0 }]);
  const result = score(found);
  assert.equal(result.model.warnings_right, 1);
  assert.equal(result.rule.warnings_right, 0);
  assert.ok(Math.abs(result.model.brier - 0.025) < 1e-9);
});

test("skips predictions with no reading near the arrival time", () => {
  const rows = [{ at: at(0), docks: { a: [2, 0.8, 0.4, 0.9, 0.5] } }, { at: at(50), docks: { a: [0] } }];
  assert.deepEqual(outcomes(rows, 30), []);
});
