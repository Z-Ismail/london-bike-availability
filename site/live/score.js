// Compare each prediction with what the dock showed 30 or 60 minutes later.
import { SCALE } from "./feed.js";

const MINUTE = 60_000;
const DAY = 86_400_000;
export const NEAR_ENOUGH = 5 * MINUTE;

const londonDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", dateStyle: "short" });
export const dayOf = (date) => londonDay.format(date);
export const addDays = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
export const weekOf = (day) => addDays(day, -((new Date(day).getUTCDay() + 6) % 7));

/** Pair each prediction with the reading closest to its arrival time, at most 5 minutes off. */
export function outcomes(rows, minutes) {
  const found = [];
  let j = 0;
  for (const row of rows) {
    const target = row.read_at.getTime() + minutes * MINUTE;
    const off = (k) => Math.abs(rows[k].read_at.getTime() - target);
    while (j + 1 < rows.length && off(j + 1) <= off(j)) j++;
    if (off(j) > NEAR_ENOUGH) continue;
    const later = new Map(rows[j].dock_ids.map((id, i) => [id, rows[j].bikes[i]]));
    const day = dayOf(row.read_at);
    row.dock_ids.forEach((id, i) => {
      const model = row[`model_${minutes}`][i];
      // A dock that is already empty isn't a prediction worth scoring.
      if (model === null || row.bikes[i] === 0 || !later.has(id)) return;
      found.push({
        day, model: model / SCALE, rule: row[`rule_${minutes}`][i] / SCALE, empty: later.get(id) === 0 ? 1 : 0,
      });
    });
  }
  return found;
}

/** Give as many warnings as there were empty docks. What share were right? Ties share the credit. */
export function warningsRight(found, key) {
  const n = found.reduce((sum, o) => sum + o.empty, 0);
  if (!n) return null;
  const sorted = [...found].sort((a, b) => b[key] - a[key]);
  const line = sorted[n - 1][key];
  let above = 0, rightAbove = 0, tied = 0, rightTied = 0;
  for (const o of sorted) {
    if (o[key] > line) { above++; rightAbove += o.empty; }
    else if (o[key] === line) { tied++; rightTied += o.empty; }
    else break;
  }
  return (rightAbove + ((n - above) * rightTied) / tied) / n;
}

const mean = (found, value) => found.reduce((sum, o) => sum + value(o), 0) / found.length;

export function score(found) {
  return {
    predictions: found.length,
    empties: found.reduce((sum, o) => sum + o.empty, 0),
    expected_empties: found.reduce((sum, o) => sum + o.model, 0),
    model_warnings_right: warningsRight(found, "model"),
    rule_warnings_right: warningsRight(found, "rule"),
    model_brier: mean(found, (o) => (o.model - o.empty) ** 2),
    rule_brier: mean(found, (o) => (o.rule - o.empty) ** 2),
  };
}
