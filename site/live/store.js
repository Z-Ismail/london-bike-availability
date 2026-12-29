// Everything that touches the database.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { changedAt, parseLive, problem, reading } from "./feed.js";
import { addDays, dayOf, outcomes, score, weekOf } from "./score.js";

const file = (path) => readFileSync(new URL(path, import.meta.url));

export async function withDb(work) {
  // Say outright that the certificate must be checked, so a driver update can't loosen it.
  const url = process.env.DATABASE_URL.replace("sslmode=require", "sslmode=verify-full");
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    return await work(db);
  } finally {
    await db.end();
  }
}

/** Create any missing tables. Safe to run every time. */
export async function prepare(db) {
  for (const statement of file("schema.sql").toString().split(/;\s*$/m)) {
    if (statement.trim()) await db.query(statement);
  }
}

/** What the page is using now, with a version for each part. */
export function pageData() {
  const texts = [file("../data/model_30.json"), file("../data/model_60.json")];
  const info = JSON.parse(file("../data/docks.json"));
  return {
    info,
    packed: file("../data/usual.bin"),
    models: texts.map((text) => JSON.parse(text)),
    versions: {
      model_version: createHash("sha256").update(texts[0]).update(texts[1]).digest("hex").slice(0, 12),
      usual_version: info.usual_up_to,
      code_version: (process.env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 12),
    },
  };
}

const COLUMNS = [
  "slot", "read_at", "changed_at", "model_version", "usual_version", "code_version",
  "dock_ids", "bikes", "spaces", "model_30", "rule_30", "model_60", "rule_60",
];

/** Save one reading, or say why it was set aside. */
export async function record(db, payload, at, page) {
  const reject = async (reason) => {
    await db.query("insert into rejected_readings values ($1, $2) on conflict do nothing", [at, reason]);
    return { rejected: reason };
  };
  const live = Array.isArray(payload) ? parseLive(payload) : new Map();
  const wrong = problem(payload, live, page.info);
  if (wrong) return reject(wrong);

  const row = { ...reading(live, at, page), ...page.versions };
  const { rows: [previous] } = await db.query(
    "select changed_at, dock_ids, bikes, spaces from readings order by slot desc limit 1",
  );
  row.changed_at = changedAt(row, previous);
  if (!row.changed_at) return reject("the counts have stopped changing");

  const { rows } = await db.query(
    `insert into readings (${COLUMNS.join(", ")}) values (${COLUMNS.map((_, i) => `$${i + 1}`).join(", ")})
     on conflict (slot) do nothing returning slot`,
    COLUMNS.map((name) => row[name]),
  );
  return rows.length ? { saved: row.dock_ids.length } : { repeated: row.slot };
}

/** Readings on London days `from` up to but not including `to`, plus the outcomes just after midnight. */
export async function readings(db, from, to) {
  const { rows } = await db.query(
    `select read_at, dock_ids, bikes, model_30, rule_30, model_60, rule_60 from readings
     where read_at >= $1::date::timestamp at time zone 'Europe/London'
       and read_at < ($2::date::timestamp at time zone 'Europe/London') + interval '70 minutes'
     order by read_at`,
    [from, to],
  );
  return rows;
}

/** Score the last two finished days, and the weeks they fall in. Running it again gives the same rows. */
export async function scoreRecent(db, now) {
  const today = dayOf(now);
  const days = [addDays(today, -2), addDays(today, -1)];
  const rows = await readings(db, weekOf(days[0]), today);
  const saved = [];
  for (const minutes of [30, 60]) {
    const found = outcomes(rows, minutes).filter((o) => o.day < today);
    const periods = [
      ...days.map((day) => ["day", day, (o) => o.day === day]),
      ...new Set(days.map(weekOf)).values().map((week) => ["week", week, (o) => weekOf(o.day) === week]),
    ];
    for (const [period, starts, inside] of periods) {
      const part = found.filter(inside);
      if (!part.length) continue;
      const result = { period, starts, minutes, ...score(part) };
      const names = Object.keys(result);
      await db.query(
        `insert into scores (${names.join(", ")}) values (${names.map((_, i) => `$${i + 1}`).join(", ")})
         on conflict (period, starts, minutes) do update set scored_at = now(),
         ${names.slice(3).map((n) => `${n} = excluded.${n}`).join(", ")}`,
        Object.values(result),
      );
      saved.push(result);
    }
  }
  return saved;
}

/** What the accuracy page shows. */
export async function summary(db) {
  const { rows: [recorded] } = await db.query(
    "select count(*)::int as readings, min(read_at) as since, max(read_at) as latest from readings",
  );
  const { rows: weeks } = await db.query(
    `select starts::text, minutes, predictions, empties, model_warnings_right, rule_warnings_right,
       model_brier, rule_brier
     from scores where period = 'week' order by starts desc, minutes limit 16`,
  );
  return { ...recorded, weeks };
}
