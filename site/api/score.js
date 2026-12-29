// Every night: check the last two days' predictions against what happened.
import { handleSchedule } from "@vercel/schedules";
import { prepare, scoreRecent, withDb } from "../live/store.js";

export const POST = handleSchedule(async () => {
  const saved = await withDb(async (db) => {
    await prepare(db);
    return scoreRecent(db, new Date());
  });
  console.log(`${saved.length} scores saved`);
});
