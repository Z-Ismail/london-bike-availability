// Compare logged predictions with what the docks showed 30 and 60 minutes later.
import { readdirSync, readFileSync } from "node:fs";

const MINUTE = 60_000;

/** Pair each prediction with the reading closest to its arrival time, at most 5 minutes off. */
export function outcomes(rows, minutes) {
  const times = rows.map((r) => Date.parse(r.at));
  const place = minutes === 30 ? 1 : 3;
  const found = [];
  let j = 0;
  rows.forEach((row, i) => {
    const target = times[i] + minutes * MINUTE;
    while (j + 1 < rows.length && Math.abs(times[j + 1] - target) <= Math.abs(times[j] - target)) j++;
    if (Math.abs(times[j] - target) > 5 * MINUTE) return;
    for (const [id, now] of Object.entries(row.docks)) {
      const later = rows[j].docks[id];
      if (now.length < 5 || now[0] === 0 || !later) continue;
      found.push({ model: now[place], rule: now[place + 1], empty: later[0] === 0 ? 1 : 0 });
    }
  });
  return found;
}

export function score(found) {
  const empties = found.reduce((n, o) => n + o.empty, 0);
  const of = (key) => {
    const top = [...found].sort((a, b) => b[key] - a[key]).slice(0, empties);
    return {
      warnings_right: empties ? top.reduce((n, o) => n + o.empty, 0) / empties : null,
      brier: found.reduce((n, o) => n + (o[key] - o.empty) ** 2, 0) / found.length,
    };
  };
  return { predictions: found.length, empties, model: of("model"), rule: of("rule") };
}

if (import.meta.filename === process.argv[1]) {
  const folder = process.argv[2] ?? "logs";
  const rows = readdirSync(folder).filter((f) => f.endsWith(".jsonl")).sort()
    .flatMap((f) => readFileSync(`${folder}/${f}`, "utf8").trim().split("\n").map((l) => JSON.parse(l)));
  for (const minutes of [30, 60]) {
    const found = outcomes(rows, minutes);
    console.log(minutes, found.length ? JSON.stringify(score(found)) : "nothing to score yet");
  }
}
