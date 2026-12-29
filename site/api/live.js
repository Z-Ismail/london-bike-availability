// The live results, for the accuracy page. Kept for half an hour, so visitors don't keep the database awake.
import { summary, withDb } from "../live/store.js";

export async function GET() {
  try {
    return Response.json(await withDb(summary), {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=1800" },
    });
  } catch (error) {
    console.error(error);
    return Response.json({ error: "The live results can't be read right now." }, {
      status: 503, headers: { "Cache-Control": "public, max-age=0, s-maxage=60" },
    });
  }
}
