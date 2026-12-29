// London in 3D: a satellite photo, buildings standing on it, and a column for every dock.

import { addProtocol, Map as City, MercatorCoordinate, setWorkerUrl } from "./maplibre/maplibre-gl.mjs";
import { Columns } from "./columns.js";

setWorkerUrl(new URL("./maplibre/maplibre-gl-worker.mjs", import.meta.url).href);

// The corners of the two photos: scripts/build_city.py uses the same numbers.
const CLOSE = [-0.2425, 51.4495, 0.0076, 51.5535];
const WIDE = [-0.62, 51.29, 0.38, 51.71];
const corners = ([w, s, e, n]) => [[w, n], [e, n], [e, s], [w, s]];
const START = { zoom: 14.7, pitch: 57, bearing: -22 };
const FONT = ["Archivo"];

const PLACES = [
  ["River Thames", 51.5056, -0.0585, "water"], ["River Thames", 51.4842, -0.1655, "water"],
  ["Hyde Park", 51.5085, -0.1625, "park"], ["Regent's Park", 51.5312, -0.1570, "park"],
  ["Battersea Park", 51.4791, -0.1573, "park"], ["Victoria Park", 51.5367, -0.0388, "park"],
];

// The tiles are stored compressed, so they stay small on any web server.
addProtocol("city", async ({ url }, { signal }) => {
  const response = await fetch(new URL(url.replace("city://", "city/tiles/"), document.baseURI), { signal });
  if (response.status === 404) return { data: null };
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return { data: await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer() };
});

const still = matchMedia("(prefers-reduced-motion: reduce)");

function look(time, docks) {
  const night = time === "night";
  const text = { "text-color": "#fff", "text-halo-color": night ? "#080c18" : "#10151f", "text-halo-width": 1.6 };
  return {
    version: 8,
    "font-faces": { Archivo: new URL("fonts/archivo.woff2", document.baseURI).href },
    sources: {
      wide: { type: "image", url: `city/wide-${time}.webp`, coordinates: corners(WIDE) },
      close: { type: "image", url: `city/close-${time}.webp`, coordinates: corners(CLOSE) },
      city: { type: "vector", tiles: ["city://{z}/{x}/{y}.pbf"], minzoom: 11, maxzoom: 14, bounds: CLOSE },
      names: { type: "geojson", data: { type: "FeatureCollection", features: areaNames(docks) } },
    },
    light: { anchor: "map", position: [1.2, 205, 42], intensity: night ? 0.3 : 0.34, color: night ? "#e4e8f5" : "#fff6e4" },
    sky: night
      ? { "sky-color": "#070b16", "horizon-color": "#1a2440", "sky-horizon-blend": 0.6 }
      : { "sky-color": "#8fbbe3", "horizon-color": "#e3ebee", "sky-horizon-blend": 0.6 },
    layers: [
      { id: "ground", type: "background", paint: { "background-color": night ? "#0a0f1c" : "#6d705c" } },
      { id: "wide", type: "raster", source: "wide", paint: { "raster-fade-duration": 0 } },
      { id: "close", type: "raster", source: "close", paint: { "raster-fade-duration": 0 } },
      {
        id: "streets", type: "line", source: "city", "source-layer": "r",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": night ? ["match", ["get", "k"], [2, 3], "#ffb65a", "#d8924a"] : ["match", ["get", "k"], [2, 3], "#fff3cf", "#ffffff"],
          "line-opacity": night
            ? ["interpolate", ["linear"], ["zoom"], 11, 0.35, 15, ["match", ["get", "k"], [2, 3], 0.85, 0.4]]
            : ["interpolate", ["linear"], ["zoom"], 13, 0, 15.5, ["match", ["get", "k"], [2, 3], 0.75, 0.5]],
          "line-width": ["interpolate", ["exponential", 1.7], ["zoom"], 11, ["match", ["get", "k"], 3, 1.1, 2, 0.8, 0.4], 17, ["match", ["get", "k"], 3, 15, 2, 12, 7]],
        },
      },
      {
        id: "buildings", type: "fill-extrusion", source: "city", "source-layer": "b", minzoom: 12,
        paint: {
          "fill-extrusion-color": night
            ? ["interpolate", ["linear"], ["get", "h"], 0, "#4a4f5c", 40, "#646978", 120, "#9296a3", 300, "#d8d6d0"]
            : ["get", "c"],
          "fill-extrusion-height": ["get", "h"],
          "fill-extrusion-base": ["coalesce", ["get", "b"], 0],
          "fill-extrusion-vertical-gradient": true,
        },
      },
      {
        id: "street names", type: "symbol", source: "city", "source-layer": "r", minzoom: 15,
        layout: { "symbol-placement": "line", "text-field": ["get", "n"], "text-font": FONT, "text-size": 13, "symbol-spacing": 320, "text-pitch-alignment": "viewport" },
        paint: text,
      },
      {
        id: "names", type: "symbol", source: "names", maxzoom: 16.2,
        layout: { "text-field": ["get", "name"], "text-font": FONT, "text-size": ["interpolate", ["linear"], ["zoom"], 12, 12, 15, 16], "symbol-sort-key": ["get", "order"], "text-padding": 12 },
        paint: { ...text, "text-color": ["match", ["get", "kind"], "water", "#cfe9ff", "park", "#d9f5c6", "#ffffff"] },
      },
    ],
  };
}

export class DockMap {
  constructor(box, docks, { index, night, onPick }) {
    this.box = box;
    this.docks = docks.map(() => ({ high: 0, gone: 0, seen: 0 }));
    this.places = docks;
    this.wanted = docks.map(() => null);
    this.night = night;
    this.picked = index;
    this.onPick = onPick;
    this.sign = box.querySelector("#flag");

    const middle = MercatorCoordinate.fromLngLat([-0.12, 51.505]);
    this.metre = middle.meterInMercatorCoordinateUnits();
    const spots = docks.map((d) => {
      const { x, y } = MercatorCoordinate.fromLngLat([d.lon, d.lat]);
      return { x: x - middle.x, y: y - middle.y };
    });
    this.columns = new Columns(spots, middle);
    this.columns.night = night ? 1 : 0;
    this.columns.onDraw = () => this.placeSign();

    this.narrow = box.clientWidth < 700;
    this.city = new City({
      container: box.querySelector("#city"),
      style: look(night ? "night" : "day", docks),
      center: [docks[index].lon, docks[index].lat],
      ...START,
      zoom: this.narrow ? 14.1 : START.zoom,
      minZoom: 11.4, maxZoom: 17.4, maxPitch: 68,
      maxBounds: [[-0.36, 51.40], [0.12, 51.61]],
      attributionControl: false,
      canvasContextAttributes: { antialias: devicePixelRatio < 2 },
      pixelRatio: Math.min(devicePixelRatio, 2),
      fadeDuration: 150,
    });
    this.ready = new Promise((done) => {
      this.city.once("load", () => {
        this.city.addLayer(this.columns, "street names");
        this.city.on("render", () => this.step());
        box.classList.add("ready");
        this.wake();
        done();
      });
    });
    this.city.on("click", (event) => {
      const found = this.near(event.point);
      if (found >= 0) this.onPick(found);
    });
    this.city.on("mousemove", (event) => {
      this.city.getCanvas().style.cursor = this.near(event.point) >= 0 ? "pointer" : "";
    });
    for (const kind of ["mousedown", "touchstart", "wheel"]) this.city.on(kind, () => { this.touring = false; });
  }

  setNight(night) {
    if (night === this.night) return;
    this.night = night;
    this.columns.night = night ? 1 : 0;
    this.city.setStyle(look(night ? "night" : "day", this.places), { diff: false });
    this.city.once("style.load", () => {
      this.city.addLayer(this.columns, "street names");
      this.wake();
    });
  }

  fly(options) { this.city[still.matches ? "jumpTo" : "flyTo"]({ essential: true, duration: 1600, ...options }); }

  pick(index) {
    this.touring = false;
    this.picked = index;
    const { lon, lat } = this.places[index];
    this.fly({ center: [lon, lat], zoom: Math.max(this.city.getZoom(), this.narrow ? 14.4 : START.zoom), pitch: Math.max(this.city.getPitch(), 45) });
  }

  zoom(by) { this.city.zoomTo(this.city.getZoom() + by, { duration: 300 }); }
  turn() { this.touring = false; this.city.easeTo({ bearing: this.city.getBearing() + 45, duration: 700 }); }

  /** Pulls back over central London and slowly circles it. */
  tour() {
    if (still.matches) return;
    this.fly({ center: [-0.112, 51.5095], zoom: this.narrow ? 13.2 : 13.9, pitch: 58, bearing: this.city.getBearing(), duration: 2600 });
    this.touring = true;
    this.tourFrom = performance.now() + 2700;
    this.wake();
  }

  /** What each column shows: its bikes, and how orange it is. Null is a closed dock. */
  show(wanted) {
    this.wanted = wanted;
    this.wake();
  }

  wake() {
    this.moving = true;
    this.city.triggerRepaint();
  }

  step() {
    const now = performance.now();
    const past = Math.min(100, now - (this.last ?? now));
    this.last = now;
    if (this.touring && now > this.tourFrom) this.city.setBearing(this.city.getBearing() + past * 0.0022);

    // Sizes are in pixels at the middle of the screen, so columns can be seen from any height.
    const metres = 40075016 * Math.cos(51.5 * Math.PI / 180) / (512 * 2 ** this.city.getZoom());
    const size = Math.max(3.4, Math.min(11, 3.4 + (this.city.getZoom() - 12) * 1.7));
    this.columns.radius = size * metres * this.metre;
    this.columns.tall = size * 0.42 * metres * this.metre;

    if (!this.moving) return;
    const pace = still.matches ? 1 : 1 - Math.exp(-past / 110);
    let moving = false;
    this.docks.forEach((dock, i) => {
      const want = this.wanted[i];
      // An empty dock keeps a short orange stump, so you can still find it.
      const target = { gone: want?.gone ?? 0, high: want ? 6 + want.bikes : 1.5, seen: want ? 1 : 0 };
      for (const key of ["gone", "high", "seen"]) {
        const gap = target[key] - dock[key];
        if (Math.abs(gap) < 0.005) dock[key] = target[key];
        else { dock[key] += gap * pace; moving = true; }
      }
    });
    this.columns.set(this.docks);
    this.moving = moving;
    if (moving) this.city.triggerRepaint();
  }

  /** The street sign stands on top of the chosen column. */
  placeSign() {
    const { clientWidth: width, clientHeight: height } = this.box;
    const at = this.columns.project(this.picked, this.docks[this.picked].high, width, height);
    this.sign.hidden = !at || at.x < -80 || at.x > width + 80 || at.y < -80 || at.y > height + 160;
    if (!this.sign.hidden) this.sign.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -100%)`;
  }

  near(point) {
    const { clientWidth: width, clientHeight: height } = this.box;
    let best = -1, reach = 22;
    this.docks.forEach((dock, i) => {
      const foot = this.columns.project(i, 0, width, height), top = this.columns.project(i, dock.high, width, height);
      if (!foot || !top || foot.x < -40 || foot.x > width + 40) return;
      const y = Math.max(Math.min(point.y, foot.y), top.y);
      const away = Math.hypot(point.x - (foot.x + top.x) / 2, point.y - y);
      if (away < reach) [best, reach] = [i, away];
    });
    return best;
  }
}

/** Names areas at the middle of their docks, busiest first. */
function areaNames(docks) {
  const areas = new Map();
  for (const dock of docks) {
    const name = dock.name.split(", ").at(-1);
    if (!areas.has(name)) areas.set(name, []);
    areas.get(name).push(dock);
  }
  const mean = (list, key) => list.reduce((n, d) => n + d[key], 0) / list.length;
  const at = (name, lat, lon, kind, order) => ({
    type: "Feature", properties: { name, kind, order }, geometry: { type: "Point", coordinates: [lon, lat] },
  });
  return [
    ...PLACES.map(([name, lat, lon, kind]) => at(name, lat, lon, kind, 0)),
    ...[...areas].filter(([name, all]) => all.length > 2 && !PLACES.some(([p]) => p === name))
      .map(([name, all]) => at(name, mean(all, "lat"), mean(all, "lon"), "area", 100 - all.length)),
  ];
}
