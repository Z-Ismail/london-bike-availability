import { emptyChance, inputsFor, londonClock, parseLive } from "./predict.js";

const $ = (selector) => document.querySelector(selector);
const LIVE = "https://api.tfl.gov.uk/BikePoint";
const REFRESH_MS = 60_000;

const get = async (url, kind = "json") => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response[kind]();
};

const state = { index: null, live: null, readAt: 0, minutes: 30 };
let info, packed, models;

const percent = (p) => (p > 0.99 ? "Over 99%" : p < 0.01 ? "Under 1%" : `${Math.round(p * 100)}%`);
const bikes = (n) => (n === 1 ? "1 bike" : `${n || "No"} bikes`);

function metres(a, b) {
  return 1000 * Math.hypot(111.2 * (a.lat - b.lat), 69.3 * (a.lon - b.lon));
}

function chanceAt(index, clock) {
  if (!state.live.has(info.docks[index].id)) return null;
  const x = inputsFor(info, packed, state.live, index, clock, state.minutes);
  return 1 - emptyChance(models[state.minutes], x);
}

function show() {
  if (state.index === null || !state.live) return;
  const dock = info.docks[state.index];
  const now = state.live.get(dock.id);
  const clock = londonClock(new Date());
  const open = clock.slot >= 36 && clock.slot <= 137;
  const arrive = new Date(Date.now() + state.minutes * 60_000).toLocaleTimeString("en-GB", {
    timeZone: "Europe/London", hour: "2-digit", minute: "2-digit",
  });
  $("#answer").hidden = false;
  $("#place").textContent = dock.name;
  $("#others").hidden = true;
  const known = now && open;
  $("#chance").hidden = $(".bar").hidden = !known;
  if (!now) {
    $("#now").textContent = "This dock looks closed right now, so there's no prediction.";
    return;
  }
  const read = new Date(state.readAt).toLocaleTimeString("en-GB", {
    timeZone: "Europe/London", hour: "2-digit", minute: "2-digit",
  });
  $("#now").textContent = `${bikes(now.bikes)} there at ${read}.`;
  if (!open) {
    $("#now").textContent += " Predictions run from 6am to 11pm.";
    return;
  }
  const chance = chanceAt(state.index, clock);
  $("#chance strong").textContent = percent(chance);
  $("#chance span").textContent = `chance of a bike at ${arrive}`;
  $(".bar i").style.width = `${chance * 100}%`;
  $("#answer").classList.toggle("low", chance < 0.7);

  if (chance >= 0.95) return;
  const others = info.docks
    .map((d, i) => ({ d, i, far: metres(dock, d) }))
    .filter((o) => o.i !== state.index && o.far < 800 && state.live.has(o.d.id))
    .map((o) => ({ ...o, chance: chanceAt(o.i, clock) }))
    .filter((o) => o.chance > chance)
    .sort((a, b) => a.far - b.far)
    .slice(0, 3);
  if (!others.length) return;
  $("#others").hidden = false;
  $("#others ul").replaceChildren(
    ...others.map((o) => {
      const button = document.createElement("button");
      button.type = "button";
      const name = document.createElement("span");
      name.textContent = o.d.name;
      const value = document.createElement("b");
      value.textContent = percent(o.chance);
      const detail = document.createElement("small");
      detail.textContent = `${Math.round(o.far / 10) * 10} m away, ${bikes(state.live.get(o.d.id).bikes)} now`;
      button.append(name, value, detail);
      button.addEventListener("click", () => choose(o.i));
      const item = document.createElement("li");
      item.append(button);
      return item;
    }),
  );
}

function choose(index) {
  state.index = index;
  $("#dock").value = info.docks[index].name;
  closeMatches();
  history.replaceState(null, "", `#${info.docks[index].id}`);
  show();
}

// Dock search
let matches = [];
let picked = 0;

function closeMatches() {
  matches = [];
  $("#matches").hidden = true;
  $("#dock").setAttribute("aria-expanded", "false");
  $("#dock").removeAttribute("aria-activedescendant");
}

function drawMatches() {
  $("#matches").hidden = !matches.length;
  $("#dock").setAttribute("aria-expanded", String(matches.length > 0));
  $("#matches").replaceChildren(
    ...matches.map((index, i) => {
      const item = document.createElement("li");
      item.id = `match-${i}`;
      item.role = "option";
      item.ariaSelected = String(i === picked);
      item.textContent = info.docks[index].name;
      item.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        choose(index);
      });
      return item;
    }),
  );
  if (matches.length) $("#dock").setAttribute("aria-activedescendant", `match-${picked}`);
}

$("#dock").addEventListener("input", (event) => {
  if (!info) return;
  const words = event.target.value.toLowerCase().split(/\s+/).filter(Boolean);
  picked = 0;
  matches = words.length
    ? info.docks.flatMap((d, i) => (words.every((w) => d.name.toLowerCase().includes(w)) ? [i] : [])).slice(0, 6)
    : [];
  drawMatches();
});
$("#dock").addEventListener("keydown", (event) => {
  if (!matches.length) return;
  if (event.key === "ArrowDown") picked = (picked + 1) % matches.length;
  else if (event.key === "ArrowUp") picked = (picked - 1 + matches.length) % matches.length;
  else if (event.key === "Enter") choose(matches[picked]);
  else if (event.key === "Escape") closeMatches();
  else return;
  event.preventDefault();
  drawMatches();
});
$("#dock").addEventListener("blur", closeMatches);
$("#ask").addEventListener("submit", (event) => event.preventDefault());
for (const input of document.querySelectorAll("[name=minutes]")) {
  input.addEventListener("change", () => {
    state.minutes = Number(input.value);
    show();
  });
}

$("#locate").addEventListener("click", () => {
  if (!info) return;
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      const here = { lat: coords.latitude, lon: coords.longitude };
      const open = info.docks.map((d, i) => [metres(here, d), i]).filter(([, i]) => state.live?.has(info.docks[i].id));
      open.sort((a, b) => a[0] - b[0]);
      if (!open.length || open[0][0] > 5000) {
        $("#message").textContent = "There's no dock within 5 km of you. Search for one instead.";
      } else {
        $("#message").textContent = "";
        choose(open[0][1]);
      }
    },
    () => { $("#message").textContent = "I couldn't get your location. Search for a dock instead."; },
  );
});

async function refresh() {
  try {
    state.live = parseLive(await get(LIVE));
    state.readAt = Date.now();
    $("#message").textContent = "";
  } catch {
    $("#message").textContent = state.live
      ? "TfL's live counts aren't updating, so these are a little old."
      : "TfL's live counts aren't available. Try again in a minute.";
  }
  show();
}

function record(results) {
  const pct = (n) => `${Math.round(n * 100)}%`;
  const row = (name, key, ours) => {
    const tr = document.createElement("tr");
    if (ours) tr.className = "ours";
    const th = document.createElement("th");
    th.scope = "row";
    th.textContent = name;
    tr.append(th, ...results.map((r) => {
      const td = document.createElement("td");
      td.textContent = pct(r[key].warnings_right);
      return td;
    }));
    return tr;
  };
  const [half] = results;
  const day = (iso, back = 0) => new Date(Date.parse(iso) - back * 864e5)
    .toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  $("#record-lead").textContent =
    `Tested on ${day(half.test.from)} to ${day(half.test.to, 1)}, at docks that still had a bike. `
    + `Only ${(half.test.empty * 100).toFixed(1)}% of them were empty half an hour later, so running out is hard to call. This is how often each way of warning you was right.`;
  $("#record tbody").replaceChildren(
    row("Going by the fewest bikes now", "fewest_bikes_now"),
    row("Bikes now, plus the usual change", "rule"),
    row("This page", "model", true),
  );
  const near = half.calibration.reduce((a, b) => (Math.abs(b.said - 0.15) < Math.abs(a.said - 0.15) ? b : a));
  $("#record-note").textContent =
    `The percentages can be taken at face value: when it put the chance of a bike at ${pct(1 - near.said)}, there was one ${pct(1 - near.happened)} of the time.`;
  $("#record").hidden = false;
}


Promise.all([
  get("data/docks.json"), get("data/usual.bin", "arrayBuffer"),
  get("data/model_30.json"), get("data/model_60.json"), get("data/results.json"),
]).then(async ([docks, usual, m30, m60, results]) => {
  info = docks;
  packed = new Uint8Array(usual);
  models = { 30: m30, 60: m60 };
  record(results);
  $("#age").textContent = `Usual patterns use counts up to ${new Date(info.usual_up_to).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.`;
  const wanted = info.docks.findIndex((d) => d.id === location.hash.slice(1));
  await refresh();
  if (wanted >= 0) choose(wanted);
  setInterval(() => document.hidden || refresh(), REFRESH_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - state.readAt > REFRESH_MS) refresh();
  });
}).catch(() => { $("#message").textContent = "This page couldn't load its data. Try reloading."; });
