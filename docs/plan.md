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
5. **Score** every live prediction against what happened, and publish the result.

## Rules for a fair test

- Every input must have been known at the moment of the prediction.
- The final test uses weeks that no earlier step has looked at, and runs once.
- 1 October to 12 November 2026 was used while exploring the idea, so it can guide choices but
  can't be the final test.
