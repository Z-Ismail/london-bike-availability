# Plan

**Question:** you will reach a London cycle hire dock in 30 or 60 minutes. What is the chance it has a bike?

The answer is a probability, not a yes or no. Docks rarely run out, so a yes/no answer would hide
how sure the model is.

## Steps

1. **Load** past bike counts from the CityBikes archive, and live counts from TfL.
2. **Prepare** one row per dock every 10 minutes in dbt. The same SQL runs on DuckDB for tests and on
   Snowflake for the full history.
3. **Train** on the past and test on later weeks. The model has to beat simple rules, such as "bikes
   now, plus the usual change at this time".
4. **Serve** the chance of a bike on a page that works on a phone.
5. **Check** every live prediction against what happened, and publish the result each week.
6. **Refresh** each dock's usual pattern every week, and replace the model only when a new one is better.

## Rules for a fair test

- Every input must have been known at the moment of the prediction.
- 1 October to 12 November 2026 was used while exploring the idea, so it can guide choices but
  can't be the final test.

## The final test

The archive stops on 13 November 2026, so the final test uses the page's own log. Each prediction is
saved before anyone knows the answer.

- It covers 4 to 31 January 2027. The model and the usual patterns stay the same until it ends.
- It passes if the model's chances are closer to what happened than the simple rule's, at both 30 and
  60 minutes, and the lower end of the 95% range is above zero. The range comes from resampling whole days.
- `scripts/final_test.mjs` holds these rules. It refuses to run early, or if anything changed part-way.
- It runs once, and the result is published whichever way it goes.
- January is a quiet month for bikes, so the result speaks for winter only.
