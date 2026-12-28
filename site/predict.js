// Runs the trained model in the browser. tests/predict.test.mjs checks it against Python.

const logit = (p) => Math.log(p / (1 - p));

// Python rounds halves to the even number, and the rule's table was built that way.
function roundHalfEven(x) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export function ruleChance(model, x) {
  const { bikes, slot_of_day: slot } = x;
  const change = x[`usual_change_${model.minutes}`] ?? 0;
  const expected = Math.min(40, Math.max(-8, roundHalfEven((bikes + change) * 2)));
  const key = `${expected},${Math.floor(slot / 18)},${bikes === 0 ? 1 : 0}`;
  const p = model.rule.chance[key] ?? model.rule.average;
  return Math.min(1 - 1e-6, Math.max(1e-6, p));
}

/** The chance that the dock is empty. Missing inputs are null. */
export function emptyChance(model, x) {
  const values = model.inputs.map((name) => x[name] ?? null);
  let sum = logit(ruleChance(model, x));
  for (const tree of model.trees) {
    let node = tree[0];
    while (node.length > 1) {
      const [input, threshold, left, right, missingLeft] = node;
      const v = values[input];
      node = tree[(v === null ? missingLeft : v <= threshold) ? left : right];
    }
    sum += node[0];
  }
  return 1 / (1 + Math.exp(-sum));
}

/** London's weekday (1 is Monday) and 10-minute slot, rounded up as in training. */
export function londonClock(date) {
  const at = new Date(Math.ceil(date.getTime() / 600000) * 600000);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(at).map((p) => [p.type, p.value]),
  );
  return {
    slot: Number(parts.hour) * 6 + Math.floor(Number(parts.minute) / 10),
    weekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday) + 1,
  };
}

/** Whether there are predictions at this time. The model learned from 6am to 11pm only. */
export const predicting = ({ slot }) => slot >= 36 && slot <= 137;

/** The usual count and share of days empty, for one dock, kind of day and slot. */
export function usualAt(info, packed, dockIndex, weekend, slot) {
  const s = slot - info.first_slot;
  if (s < 0 || s >= info.slots) return { bikes: null, empty: null };
  const at = ((dockIndex * 2 + (weekend ? 1 : 0)) * info.slots + s) * 2;
  const read = (i, scale) => (packed[i] === 255 ? null : packed[i] / scale);
  return { bikes: read(at, 4), empty: read(at + 1, 250) };
}

/** Everything the model needs for one dock, from the live counts and the usual pattern. */
export function inputsFor(info, packed, live, index, clock, minutes) {
  const dock = info.docks[index];
  const now = live.get(dock.id);
  const weekend = clock.weekday >= 6;
  const usual = usualAt(info, packed, index, weekend, clock.slot);
  const later = usualAt(info, packed, index, weekend, clock.slot + minutes / 10);
  const near = dock.near.map((id) => live.get(id)).filter(Boolean);
  return {
    bikes: now.bikes,
    spaces: now.spaces,
    near_bikes: near.length ? near.reduce((n, d) => n + d.bikes, 0) / near.length : null,
    usual_bikes: usual.bikes,
    [`usual_change_${minutes}`]:
      usual.bikes === null || later.bikes === null ? null : later.bikes - usual.bikes,
    [`usual_empty_${minutes}`]: later.empty,
    slot_of_day: clock.slot,
    weekday: clock.weekday,
  };
}

/** TfL's feed as a map of open docks. */
export function parseLive(payload) {
  const live = new Map();
  for (const dock of payload) {
    const p = Object.fromEntries(dock.additionalProperties.map((a) => [a.key, a.value]));
    if (p.Installed !== "true" || p.Locked === "true") continue;
    const bikes = Number(p.NbBikes);
    const spaces = Number(p.NbEmptyDocks);
    if (bikes + spaces > 0) live.set(dock.id.replace("BikePoints_", ""), { bikes, spaces });
  }
  return live;
}
