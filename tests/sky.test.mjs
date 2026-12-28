import assert from "node:assert/strict";
import test from "node:test";
import { predicting } from "../site/predict.js";
import { isDark, sun } from "../site/sky.js";

const near = (got, hour, minute) => assert.ok(Math.abs(got - (hour * 60 + minute)) < 6, `${got / 60}`);

test("knows when it is dark in London, in winter and in summer time", () => {
  const winter = sun(new Date("2026-12-28T12:00:00Z"));
  near(winter.rise, 8, 6);
  near(winter.set, 15, 58);
  const summer = sun(new Date("2026-06-21T12:00:00Z"));
  near(summer.rise, 4, 43);
  near(summer.set, 21, 21);
  assert.equal(isDark(23 * 60, new Date("2026-12-28T23:00:00Z")), true);
  assert.equal(isDark(12 * 60, new Date("2026-12-28T12:00:00Z")), false);
});

test("predicts only at the times the model learned from", () => {
  assert.deepEqual([35, 36, 137, 138].map((slot) => predicting({ slot })), [false, true, true, false]);
});
