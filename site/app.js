import { emptyChance, inputsFor, londonClock, parseLive, predicting, usualAt } from "./predict.js";
import { DockMap, METRE, place } from "./map.js";
import { isDark, londonMinutes } from "./sky.js";

const $ = (selector) => document.querySelector(selector);
const LIVE = "https://api.tfl.gov.uk/BikePoint";
const REFRESH_MS = 60_000;
const FIRST_DOCK = "154"; // Waterloo Station 3
const SAFE = 0.95;
const FRAME_MS = 260;

const get = async (url, kind = "json") => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response[kind]();
};

const state = { index: null, live: null, readAt: 0, minutes: 30, replay: null, playing: null };
let info, packed, models, counts, map;

const percent = (p) => (p > 0.99 ? "Over 99%" : p < 0.01 ? "Under 1%" : `${Math.round(p * 100)}%`);
const many = (n, one, more) => (n === 1 ? `1 ${one}` : `${n || "No"} ${more}`);
const bikes = (n) => many(n, "bike", "bikes");
const time = (date) => date.toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
const slotTime = (s) => {
  const at = info.first_slot + s;
  return `${String(Math.floor(at / 6)).padStart(2, "0")}:${at % 6}0`;
};
const longDate = (iso) => new Date(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replace(",", "");

function metres(a, b) {
  const p = place(a), q = place(b);
  return Math.hypot(p.x - q.x, p.y - q.y) / METRE;
}

function chanceAt(index, clock, minutes = state.minutes) {
  if (!state.live.has(info.docks[index].id)) return null;
  return 1 - emptyChance(models[minutes], inputsFor(info, packed, state.live, index, clock, minutes));
}

/** The orange slice of a circle, as an SVG path. */
function slice(gone, r = 19) {
  if (gone < 0.01) return "";
  if (gone > 0.99) return `M0 ${-r}a${r} ${r} 0 1 1-.01 0z`;
  const turn = gone * 2 * Math.PI;
  return `M0 0V${-r}A${r} ${r} 0 ${gone > 0.5 ? 1 : 0} 1 ${r * Math.sin(turn)} ${-r * Math.cos(turn)}z`;
}

const sizeOf = (n) => Math.min(11, 3.5 + Math.sqrt(n) * 1.15);

// The map shows one of three things: a real day being replayed, the chances ahead, or the bikes there now.
function showMap(clock, open) {
  const dark = isDark(londonMinutes(new Date()), new Date());
  document.documentElement.classList.toggle("night", dark);
  map.night = dark;
  map.loadPictures().catch(() => {});

  const now = (bikesThere) => (bikesThere === null ? null : { gone: bikesThere ? 0 : 1, size: bikesThere ? sizeOf(bikesThere) : 6.5 });
  const key = [["", "Has bikes"], ["gone", "Empty"]];
  if (state.replay !== null) {
    map.show(info.docks.map((_, i) => now(countAt(i, state.replay))));
    $("#what").textContent = `Replay: ${longDate(info.replay_date)}`;
    $("#clock").textContent = slotTime(state.replay);
  } else if (!state.live) {
    map.show(info.docks.map(() => null));
    $("#what").textContent = $("#clock").textContent = "";
  } else if (open) {
    map.show(info.docks.map((_, i) => {
      const chance = chanceAt(i, clock);
      return chance === null ? null : { gone: 1 - chance, size: chance < 0.75 ? 9 : 7 };
    }));
    $("#what").textContent = `Chance of a bike in ${state.minutes} minutes`;
    $("#clock").textContent = time(new Date(Date.now() + state.minutes * 60_000));
    key.splice(0, 2, ["", "Bike"], ["half", "50:50"], ["gone", "No bike"]);
  } else {
    map.show(info.docks.map((d) => now(state.live.get(d.id)?.bikes ?? null)));
    $("#what").textContent = "Bikes there now";
    $("#clock").textContent = time(new Date(state.readAt));
  }
  $("#key").replaceChildren(...key.map(([kind, name]) => {
    const item = document.createElement("span");
    const dot = document.createElement("i");
    if (kind) dot.className = kind;
    item.append(dot, name);
    return item;
  }));
}

function countAt(index, slot) {
  const n = counts[index * info.slots + slot];
  return n === 255 ? null : n;
}

let racked = null;
function showRack(dock, now) {
  const total = now ? now.bikes + now.spaces : 0;
  const rack = $("#rack");
  rack.hidden = !total;
  const want = `${dock.id} ${now?.bikes} ${total}`;
  if (racked === want) return;
  const fresh = racked?.split(" ")[0] !== dock.id;
  racked = want;
  rack.classList.toggle("rolling", fresh);
  // Up to 16 to a row, in rows of equal length.
  rack.style.setProperty("--row", Math.max(9, Math.ceil(total / Math.ceil(total / 16))));
  rack.replaceChildren(...Array.from({ length: total }, (_, i) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    svg.setAttribute("viewBox", "0 0 34 30");
    use.setAttribute("href", i < now.bikes ? "#bike" : "#space");
    if (i < now.bikes) svg.style.setProperty("--n", now.bikes - i);
    else svg.style.animation = "none";
    svg.append(use);
    return svg;
  }));
}

function verdictFor(chance, at) {
  if (chance >= SAFE) return `There should be a bike at ${at}`;
  if (chance >= 0.75) return `Probably a bike at ${at}`;
  if (chance >= 0.5) return `It could go either way by ${at}`;
  if (chance >= 0.25) return `Probably no bike by ${at}`;
  return `Don’t count on a bike at ${at}`;
}

function show() {
  const clock = londonClock(new Date());
  const open = predicting(clock);
  showMap(clock, open && state.live !== null);
  if (state.index === null) return;
  const dock = info.docks[state.index];
  const now = state.live?.get(dock.id);
  const [area, ...street] = dock.name.split(", ").reverse();
  $("#answer").hidden = false;
  $("#street").textContent = street.length ? street.reverse().join(", ") : area;
  $("#area").textContent = street.length ? area : "";
  showRack(dock, now);
  showReplay();
  $("#near").hidden = true;
  $("#asleep").hidden = open || !state.live;
  $("#forecast").hidden = !(open && now);
  if (!state.live) {
    $("#now").textContent = "";
    return;
  }
  $("#now").textContent = now
    ? `${bikes(now.bikes)} and ${many(now.spaces, "empty space", "empty spaces").toLowerCase()} at ${time(new Date(state.readAt))}`
    : "This dock looks closed right now, so there’s no prediction.";
  if (!open) {
    if (!now || now.bikes < 3) showNear("Docks nearby with bikes now", (i) => state.live.get(info.docks[i].id).bikes >= 5, () => "");
    return;
  }
  const chance = now ? chanceAt(state.index, clock) : 0;
  if (now) {
    for (const button of document.querySelectorAll("#times button")) {
      const minutes = Number(button.dataset.minutes);
      const there = chanceAt(state.index, clock, minutes);
      button.setAttribute("aria-pressed", String(minutes === state.minutes));
      button.querySelector("path").setAttribute("d", slice(1 - there));
      button.querySelector("b").textContent = percent(there);
      button.querySelector("small").textContent = `in ${minutes} minutes`;
    }
    $("#verdict").textContent = verdictFor(chance, time(new Date(Date.now() + state.minutes * 60_000)));
  }
  if (chance < SAFE) showNear("Safer docks nearby", (i) => chanceAt(i, clock) >= SAFE, (i) => percent(chanceAt(i, clock)));
}

function showNear(title, good, value) {
  const dock = info.docks[state.index];
  const found = info.docks
    .map((d, i) => ({ d, i, far: metres(dock, d) }))
    .filter((o) => o.i !== state.index && o.far < 800 && state.live.has(o.d.id) && good(o.i))
    .sort((a, b) => a.far - b.far)
    .slice(0, 3);
  $("#near").hidden = !found.length;
  $("#near h3").textContent = title;
  $("#near ul").replaceChildren(...found.map((o) => {
    const button = document.createElement("button");
    button.type = "button";
    for (const [tag, text] of [
      ["span", o.d.name],
      ["small", `${Math.round(o.far / 10) * 10} m away, ${bikes(state.live.get(o.d.id).bikes).toLowerCase()} now`],
      ["b", value(o.i)],
    ]) {
      const part = document.createElement(tag);
      part.textContent = text;
      button.append(part);
    }
    button.addEventListener("click", () => choose(o.i));
    const item = document.createElement("li");
    item.append(button);
    return item;
  }));
}

// The replay: one real day of counts at every dock
let charted = null;
function showReplay() {
  const slot = state.replay ?? Math.max(0, Math.min(info.slots - 1, londonClock(new Date()).slot - info.first_slot));
  $("#replay").hidden = false;
  $("#live").hidden = state.replay === null;
  $("#replay").classList.toggle("playing", state.playing !== null);
  $("#play span").textContent = state.playing !== null ? "Pause" : `Play ${longDate(info.replay_date).split(" ").slice(0, 3).join(" ")}`;
  if (charted !== state.index) {
    charted = state.index;
    const day = Array.from({ length: info.slots }, (_, s) => countAt(state.index, s));
    const top = Math.max(5, ...day);
    let bars = "", gone = "";
    day.forEach((n, s) => {
      if (n) bars += `M${s} 60v${(-56 * n) / top}h1.02V60z`;
      if (n === 0) gone += `M${s} 60v-5h1.02v5z`;
    });
    $("#bars").setAttribute("d", bars);
    $("#gone").setAttribute("d", gone);
  }
  const there = countAt(state.index, slot);
  $("#hand").hidden = state.replay === null;
  $("#hand").style.left = `${((slot + 0.5) / info.slots) * 100}%`;
  $("#slot").value = slot;
  const usual = usualAt(info, packed, state.index, false, info.first_slot + slot).empty;
  const words = there === null ? "No count" : bikes(there);
  $("#slot").setAttribute("aria-valuetext", `${slotTime(slot)}, ${words}`);
  $("#then").textContent = state.replay === null
    ? "The bars are the bikes at this dock through that day. Orange is when it was empty."
    : `${words} here at ${slotTime(slot)} that day.`
      + (usual === null ? "" : usual < 0.01 ? " It isn’t usually empty at this time."
        : ` It’s usually empty at this time on ${percent(usual)} of weekdays.`);
}

function seek(slot) {
  state.replay = slot;
  showMap();
  showReplay();
}

function pause() {
  clearInterval(state.playing);
  state.playing = null;
}

function play() {
  if (state.replay === null || state.replay >= info.slots - 1) state.replay = 0;
  map.look(1390, 800, map.far);
  state.playing = setInterval(() => {
    if (state.replay >= info.slots - 1) return backToNow();
    seek(state.replay + 1);
  }, FRAME_MS);
  seek(state.replay);
}

function backToNow() {
  pause();
  state.replay = null;
  show();
}

function choose(index, keepView = false) {
  state.index = index;
  $("#dock").value = "";
  closeMatches();
  history.replaceState(null, "", `#${info.docks[index].id}`);
  if (keepView) map.picked = index;
  else map.pick(index);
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
for (const button of document.querySelectorAll("#times button")) {
  button.addEventListener("click", () => {
    state.minutes = Number(button.dataset.minutes);
    backToNow();
  });
}
$("#play").addEventListener("click", () => {
  if (state.playing === null) return play();
  pause();
  showReplay();
});
$("#live").addEventListener("click", backToNow);
$("#slot").addEventListener("input", (event) => {
  pause();
  seek(Number(event.target.value));
});
$("#closer").addEventListener("click", () => map.zoom(1.5));
$("#further").addEventListener("click", () => map.zoom(1 / 1.5));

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

Promise.all([
  get("data/docks.json"), get("data/usual.bin", "arrayBuffer"), get("data/replay.bin", "arrayBuffer"),
  get("data/model_30.json"), get("data/model_60.json"),
]).then(async ([docks, usual, day, m30, m60]) => {
  info = docks;
  packed = new Uint8Array(usual);
  counts = new Uint8Array(day);
  models = { 30: m30, 60: m60 };
  map = new DockMap($("#map"), info.docks, (index) => choose(index, true));
  document.fonts.ready.then(() => map.wake());
  $("#replay-lead").textContent = `Watch bikes flow in and out of the City on ${longDate(info.replay_date)}, from real past counts.`;
  $("#age").textContent = `Usual patterns use counts up to ${longDate(info.usual_up_to)}.`;
  const find = (id) => info.docks.findIndex((d) => d.id === id);
  const wanted = Math.max(0, find(location.hash.slice(1)) >= 0 ? find(location.hash.slice(1)) : find(FIRST_DOCK));
  state.index = wanted;
  map.look(...Object.values(place(info.docks[wanted])), 1.1, true);
  map.picked = wanted;
  await refresh();
  // At night there is nothing to predict, so the page opens with the replay.
  if (!predicting(londonClock(new Date())) && !matchMedia("(prefers-reduced-motion: reduce)").matches) play();
  setInterval(() => document.hidden || refresh(), REFRESH_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - state.readAt > REFRESH_MS) refresh();
  });
}).catch(() => { $("#message").textContent = "This page couldn't load its data. Try reloading."; });
