// Every 15 minutes: save the live counts and what the page would say about them.
import { handleSchedule } from "@vercel/schedules";
import { fetchFeed } from "../live/feed.js";
import { pageData, prepare, record, withDb } from "../live/store.js";

const page = pageData();

export const POST = handleSchedule(async () => {
  const payload = await fetchFeed();
  const at = new Date();
  const result = await withDb(async (db) => {
    await prepare(db);
    return record(db, payload, at, page);
  });
  console.log(at.toISOString(), JSON.stringify(result));
  // Fail the run, so that a bad reading shows up in the logs as an error.
  if (result.rejected) throw new Error(`Reading set aside: ${result.rejected}`);
});
