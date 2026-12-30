import { isDark, londonMinutes } from "./sky.js";

const $ = (selector) => document.querySelector(selector);
const pct = (n) => `${Math.round(n * 100)}%`;
const day = (iso, back = 0) => new Date(Date.parse(iso) - back * 864e5)
  .toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

document.documentElement.classList.toggle("night", isDark(londonMinutes(new Date()), new Date()));

const response = await fetch("data/results.json");
const results = await response.json();
const ways = [
  ["This page", "model"], ["Bikes now, plus the usual change", "rule"], ["Going by the fewest bikes now", "fewest_bikes_now"],
].map(([name, key]) => {
  const row = document.createElement("div");
  row.className = "way";
  const title = document.createElement("h2");
  const value = document.createElement("b");
  title.append(name, value);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 350 56");
  svg.setAttribute("role", "img");
  svg.append(...Array.from({ length: 100 }, (_, i) => {
    const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot.setAttribute("cx", 7 + (i % 25) * 14);
    dot.setAttribute("cy", 7 + Math.floor(i / 25) * 14);
    dot.setAttribute("r", 5);
    return dot;
  }));
  row.append(title, svg);
  $("#ways").append(row);
  return { key, value, svg };
});

function show(which) {
  const result = results[which];
  for (const { key, value, svg } of ways) {
    const right = Math.round(result[key].warnings_right * 100);
    value.textContent = `${right}%`;
    svg.setAttribute("aria-label", `${right} of 100 warnings were right`);
    [...svg.children].forEach((dot, i) => dot.classList.toggle("hit", i < right));
  }
  const near = result.calibration.reduce((a, b) => (Math.abs(b.said - 0.15) < Math.abs(a.said - 0.15) ? b : a));
  $("#hard").textContent = `Running out is hard to call. Only ${(result.test.empty * 100).toFixed(1)}% of docks with a bike were empty ${result.minutes} minutes later.`;
  $("#face").textContent = `The percentages can be taken at face value. When it put the chance of a bike at ${pct(1 - near.said)}, there was one ${pct(1 - near.happened)} of the time.`;
  $("#when").textContent = `Tested on ${day(result.test.from)} to ${day(result.test.to, 1)}, at docks that still had a bike. Those weeks also guided some choices along the way, so this isn’t the final test. That will use later weeks, once.`;
  document.querySelectorAll(".ahead button").forEach((b, i) => b.setAttribute("aria-pressed", String(i === which)));
}

document.querySelectorAll(".ahead button").forEach((button, i) => button.addEventListener("click", () => { show(i); showLive(i); }));
show(0);

let live;
function showLive(which) {
  if (!live?.readings) return;
  const minutes = results[which].minutes;
  const time = new Date(live.latest).toLocaleString("en-GB", {
    day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London",
  });
  const weeks = live.weeks.filter((w) => w.minutes === minutes && w.model_warnings_right !== null);
  $("#live-now").textContent = weeks.length
    ? `Share of warnings that were right, ${minutes} minutes ahead. The last reading was on ${time}.`
    : `The page started saving its predictions on ${day(live.since)}. The first results will show here the next morning.`;
  $("#live table").hidden = !weeks.length;
  $("#live tbody").replaceChildren(...weeks.map((w) => {
    const row = document.createElement("tr");
    row.append(...[day(w.starts).replace(/ \d{4}$/, ""), pct(w.model_warnings_right), pct(w.rule_warnings_right)].map((text) => {
      const cell = document.createElement("td");
      cell.textContent = text;
      return cell;
    }));
    return row;
  }));
  const christmas = weeks.some((w) => w.starts === "2026-12-28");
  $("#live-how").textContent = "Every 15 minutes the page’s predictions are saved, then checked against the count nearest the arrival time."
    + (christmas ? " The model doesn’t know about holidays, so it warned too often in the week of 28 December." : "");
  $("#live").hidden = false;
}

// The rest of the page works without this, so a failure only leaves the live part out.
const answer = await fetch("api/live").catch(() => null);
if (answer?.ok) {
  live = await answer.json();
  showLive([...document.querySelectorAll(".ahead button")].findIndex((b) => b.getAttribute("aria-pressed") === "true"));
}
