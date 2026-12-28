// When the sun rises and sets in London, so the map can be dark when London is.

const rad = Math.PI / 180;
const LAT = 51.51, LON = -0.12;

export function londonMinutes(date) {
  const [h, m] = date.toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" }).split(":");
  return Number(h) * 60 + Number(m);
}

/** Sunrise and sunset in minutes after midnight, London time. Good to a few minutes. */
export function sun(date) {
  const day = Math.floor((date - Date.UTC(date.getUTCFullYear(), 0, 0)) / 864e5);
  const tilt = -23.44 * Math.cos((2 * Math.PI * (day + 10)) / 365) * rad;
  const b = (2 * Math.PI * (day - 81)) / 364;
  const drift = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const half = Math.acos(
    (Math.sin(-0.833 * rad) - Math.sin(LAT * rad) * Math.sin(tilt)) / (Math.cos(LAT * rad) * Math.cos(tilt)),
  ) / rad * 4;
  const summer = (londonMinutes(date) - date.getUTCHours() * 60 - date.getUTCMinutes() + 1440) % 1440;
  const noon = 720 - LON * 4 - drift + summer;
  return { rise: noon - half, set: noon + half };
}

export function isDark(minutes, date) {
  const { rise, set } = sun(date);
  return minutes < rise || minutes >= set;
}
