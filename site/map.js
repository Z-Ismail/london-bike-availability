// A satellite photo of London with the docks on it. The photo is an image that moves; the docks are drawn on a canvas.

const WEST = -0.2425, NORTH = 51.5535, PER_LON = 69300 * 0.15, PER_LAT = 111200 * 0.15;
const WIDTH = 2600, HEIGHT = 1735;
export const METRE = 0.15;

/** Where a place is on the map. scripts/draw_map.py uses the same numbers. */
export const place = ({ lat, lon }) => ({ x: (lon - WEST) * PER_LON, y: (NORTH - lat) * PER_LAT });

const STREETS = {
  day: { lane: "#ffffffa0", road: "#fff3c8d0" },
  night: { lane: "#e09a4570", road: "#ffbb5c" },
};
const INK = {
  bike: "#3f7dff", none: "#ff5a1f", shut: "#a3aab8", ring: "#ffffff", name: "#ffffff", water: "#d3ecff", park: "#dcf6cc", halo: "#0b1020d0",
};
const PLACES = [
  ["River Thames", 51.5056, -0.0585, "water"], ["River Thames", 51.4842, -0.1655, "water"],
  ["Hyde Park", 51.5085, -0.1625, "park"], ["Regent's Park", 51.5312, -0.1570, "park"],
  ["Battersea Park", 51.4791, -0.1573, "park"], ["Victoria Park", 51.5367, -0.0388, "park"],
];

const still = matchMedia("(prefers-reduced-motion: reduce)");
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));

export class DockMap {
  constructor(box, docks, onPick) {
    this.box = box;
    this.canvas = box.querySelector("canvas");
    this.streets = box.querySelector(".streets");
    this.docks = docks.map((d) => ({ ...place(d), gone: 0, size: 0, seen: 0 }));
    this.wanted = docks.map(() => null);
    this.names = areaNames(docks);
    this.streetNames = docks.map((d) => ({ name: d.name.split(", ")[0], ...place(d), kind: "name" }));
    this.picked = 0;
    this.night = false;
    this.onPick = onPick;
    this.at = { x: WIDTH / 2, y: HEIGHT / 2, z: 1 };
    this.to = { ...this.at };
    this.cool = glow("63, 125, 255");
    this.warm = glow("255, 90, 31");
    this.listen();
    new ResizeObserver(() => this.resize()).observe(box);
    this.resize();
  }

  /** Loads the photo for this time of day, then the streets that go over it. */
  async loadPictures() {
    const time = this.night ? "night" : "day";
    if (this.loaded === time) return;
    this.loaded = time;
    const [photo, streets] = this.streets.children;
    photo.src = `data/${time}.webp`;
    await photo.decode();
    this.box.classList.add("ready");
    this.drawing ??= fetch("data/streets.svg").then((r) => (r.ok ? r.text() : Promise.reject(new Error("streets"))));
    const painted = (await this.drawing).replace(/"#(lane|road)"/g, (_, key) => `"${STREETS[time][key]}"`);
    URL.revokeObjectURL(streets.src);
    streets.src = URL.createObjectURL(new Blob([painted], { type: "image/svg+xml" }));
  }

  resize() {
    const { width, height } = this.box.getBoundingClientRect();
    const scale = Math.min(3, devicePixelRatio || 1);
    Object.assign(this, { width, height, scale });
    this.canvas.width = Math.round(width * scale);
    this.canvas.height = Math.round(height * scale);
    this.draw();
  }

  /** The zoom at which the whole city fits. */
  get far() { return Math.min(1, Math.max(this.width / 2100, this.height / 1500)); }

  look(x, y, z = this.to.z, jump = false) {
    this.to = { x: clamp(x, 0, WIDTH), y: clamp(y, 0, HEIGHT), z: clamp(z, Math.min(0.4, this.far), 3.2) };
    if (jump || still.matches) this.at = { ...this.to };
    this.wake();
  }

  zoom(by, px = this.width / 2, py = this.height / 2, jump = false) {
    const from = jump ? this.at : this.to;
    const z = clamp(from.z * by, Math.min(0.4, this.far), 3.2);
    const dx = px - this.width / 2, dy = py - this.height / 2;
    this.look(from.x + dx / from.z - dx / z, from.y + dy / from.z - dy / z, z, jump);
  }

  pick(index, z) {
    this.picked = index;
    const { x, y } = this.docks[index];
    this.look(x, y, z ?? Math.max(this.to.z, 1.1));
  }

  /** What each dock shows: the share of it that is orange, and how big it is. Null is a closed dock. */
  show(wanted) {
    this.wanted = wanted;
    this.wake();
  }

  wake() { this.frame ??= requestAnimationFrame(() => this.step()); }

  step() {
    this.frame = null;
    let moving = false;
    const pace = still.matches ? 1 : 0.16;
    for (const key of ["x", "y", "z"]) {
      const gap = this.to[key] - this.at[key];
      const near = key === "z" ? 0.001 : 0.2;
      this.at[key] = Math.abs(gap) < near ? this.to[key] : this.at[key] + gap * pace;
      moving ||= Math.abs(gap) >= near;
    }
    this.docks.forEach((dock, i) => {
      const want = this.wanted[i];
      const target = { gone: want?.gone ?? 0, size: want?.size ?? 3.5, seen: want ? 1 : 0 };
      for (const key of ["gone", "size", "seen"]) {
        const gap = target[key] - dock[key];
        dock[key] = Math.abs(gap) < 0.01 ? target[key] : dock[key] + gap * pace;
        moving ||= Math.abs(gap) >= 0.01;
      }
    });
    this.draw();
    if (moving) this.wake();
  }

  draw() {
    const { x, y, z } = this.at;
    const left = this.width / 2 - x * z, top = this.height / 2 - y * z;
    // Moving a ready-made picture is quick. Once it stops, the browser redraws the streets sharply.
    this.streets.style.willChange = "transform";
    this.streets.style.transform = `translate(${left}px, ${top}px) scale(${z})`;
    clearTimeout(this.settle);
    this.settle = setTimeout(() => { this.streets.style.willChange = "auto"; }, 250);

    // From far out the photo speaks for itself. Up close it blurs, so the streets take over.
    const close = clamp((z - 0.9) / 0.9, 0, 1);
    this.streets.children[1].style.opacity = this.night ? 0.42 + 0.4 * close : 0.75 * close;

    const ink = INK;
    const pen = this.canvas.getContext("2d");
    pen.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    pen.clearRect(0, 0, this.width, this.height);

    const grow = clamp(0.1 + z * 0.85, 0.42, 1.5);
    const edge = clamp(z * 1.7, 0.7, 1.8);
    const circle = (px, py, r) => { pen.beginPath(); pen.arc(px, py, r, 0, 2 * Math.PI); pen.fill(); };
    if (this.night) {
      for (const dock of this.docks) {
        const r = (dock.size * 2.6 + 4) * grow, warm = dock.gone > 0.5;
        pen.globalAlpha = 0.55 * dock.seen;
        pen.drawImage(warm ? this.warm : this.cool, left + dock.x * z - r, top + dock.y * z - r, 2 * r, 2 * r);
      }
      pen.globalAlpha = 1;
    }
    this.docks.forEach((dock) => {
      const px = left + dock.x * z, py = top + dock.y * z, r = dock.size * grow;
      if (px < -30 || py < -30 || px > this.width + 30 || py > this.height + 30) return;
      pen.fillStyle = ink.ring;
      circle(px, py, r + edge);
      pen.fillStyle = dock.seen > 0.5 ? ink.bike : ink.shut;
      circle(px, py, r);
      if (dock.gone > 0.03) {
        pen.fillStyle = ink.none;
        pen.beginPath();
        pen.moveTo(px, py);
        pen.arc(px, py, r, -Math.PI / 2, -Math.PI / 2 + (dock.gone > 0.97 ? 2 : 2 * dock.gone) * Math.PI);
        pen.fill();
      }
    });
    this.writeNames(pen, ink, left, top, z);
    const pick = this.docks[this.picked];
    const px = left + pick.x * z, py = top + pick.y * z;
    for (const [colour, width] of [["#14161c", 8], [ink.ring, 4]]) {
      pen.strokeStyle = colour;
      pen.lineWidth = width;
      pen.beginPath();
      pen.arc(px, py, Math.max(17, pick.size * grow + 7), 0, 2 * Math.PI);
      pen.stroke();
    }
  }

  writeNames(pen, ink, left, top, z) {
    const used = [];
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.lineJoin = "round";
    pen.lineWidth = 4.5;
    pen.strokeStyle = ink.halo;
    // Up close, each dock is named after its street. Further out, areas are named instead.
    const docks = z > 1.7;
    const picked = this.docks[this.picked];
    if (!docks) used.push({ px: left + picked.x * z, py: top + picked.y * z, half: 30 });
    for (const { name, x, y, kind } of docks ? this.streetNames : this.names) {
      const px = left + x * z, py = top + y * z + (docks ? 21 : 0);
      if (px < -60 || py < -20 || px > this.width + 60 || py > this.height + 20) continue;
      pen.font = `${kind === "water" ? "italic " : ""}650 14px Archivo, "Arial Narrow", Arial, sans-serif`;
      const half = pen.measureText(name).width / 2 + 10;
      if (used.some((u) => Math.abs(u.px - px) < u.half + half + (docks ? 0 : 14) && Math.abs(u.py - py) < (docks ? 20 : 34))) continue;
      used.push({ px, py, half });
      pen.strokeText(name, px, py);
      pen.fillStyle = ink[kind];
      pen.fillText(name, px, py);
    }
  }

  listen() {
    const fingers = new Map();
    let far = 0;
    const spot = (event) => {
      const box = this.canvas.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    const middle = () => {
      const all = [...fingers.values()];
      const x = all.reduce((n, f) => n + f.x, 0) / all.length, y = all.reduce((n, f) => n + f.y, 0) / all.length;
      return { x, y, spread: all.length > 1 ? Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y) : 0 };
    };
    this.canvas.addEventListener("pointerdown", (event) => {
      if (!fingers.size) far = 0;
      this.canvas.setPointerCapture(event.pointerId);
      fingers.set(event.pointerId, spot(event));
      this.to = { ...this.at };
    });
    this.canvas.addEventListener("pointermove", (event) => {
      if (!fingers.has(event.pointerId)) {
        this.canvas.style.cursor = this.near(spot(event)) >= 0 ? "pointer" : "";
        return;
      }
      const before = middle();
      fingers.set(event.pointerId, spot(event));
      const now = middle();
      far += Math.hypot(now.x - before.x, now.y - before.y) + Math.abs(now.spread - before.spread);
      if (far < 6) return;
      if (before.spread && now.spread) this.zoom(now.spread / before.spread, now.x, now.y, true);
      this.look(this.at.x - (now.x - before.x) / this.at.z, this.at.y - (now.y - before.y) / this.at.z, this.at.z, true);
    });
    const lift = (event) => {
      const last = fingers.get(event.pointerId);
      fingers.delete(event.pointerId);
      if (!last || fingers.size || far >= 6 || event.type === "pointercancel") return;
      const index = this.near(last);
      if (index >= 0) this.onPick(index);
    };
    this.canvas.addEventListener("pointerup", lift);
    this.canvas.addEventListener("pointercancel", lift);
    this.canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      const { x, y } = spot(event);
      this.zoom(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0022)), x, y, true);
    }, { passive: false });
    this.canvas.addEventListener("keydown", (event) => {
      const by = { ArrowLeft: [-90, 0], ArrowRight: [90, 0], ArrowUp: [0, -90], ArrowDown: [0, 90] }[event.key];
      if (by) this.look(this.to.x + by[0] / this.to.z, this.to.y + by[1] / this.to.z);
      else if (event.key === "+" || event.key === "=") this.zoom(1.4);
      else if (event.key === "-") this.zoom(1 / 1.4);
      else return;
      event.preventDefault();
    });
  }

  near({ x, y }) {
    const { z } = this.at;
    const mx = this.at.x + (x - this.width / 2) / z, my = this.at.y + (y - this.height / 2) / z;
    let best = -1, reach = 26 / z;
    this.docks.forEach((d, i) => {
      const away = Math.hypot(d.x - mx, d.y - my);
      if (away < reach) [best, reach] = [i, away];
    });
    return best;
  }
}

function glow(rgb) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const pen = canvas.getContext("2d");
  const light = pen.createRadialGradient(32, 32, 4, 32, 32, 32);
  light.addColorStop(0, `rgba(${rgb}, .9)`);
  light.addColorStop(1, `rgba(${rgb}, 0)`);
  pen.fillStyle = light;
  pen.fillRect(0, 0, 64, 64);
  return canvas;
}

/** Names areas at the middle of their docks, busiest first. */
function areaNames(docks) {
  const areas = new Map();
  for (const dock of docks) {
    const name = dock.name.split(", ").at(-1);
    if (!areas.has(name)) areas.set(name, []);
    areas.get(name).push(place(dock));
  }
  const mean = (list, key) => list.reduce((n, p) => n + p[key], 0) / list.length;
  return [
    ...PLACES.map(([name, lat, lon, kind]) => ({ name, ...place({ lat, lon }), kind })),
    ...[...areas].filter(([name, all]) => all.length > 2 && !PLACES.some(([p]) => p === name)).sort((a, b) => b[1].length - a[1].length)
      .map(([name, all]) => ({ name, x: mean(all, "x"), y: mean(all, "y"), kind: "name" })),
  ];
}
