# London Bike Availability Predictor

You're half an hour from a Santander Cycles dock that shows two bikes. Will one still be there when you arrive?

This predicts the chance that a dock will have a bike in 30 or 60 minutes. It learned from two years of
counts at about 800 London docks. The model runs inside the web page, using TfL's live counts, so there
is no server to look after.

The page is a 3D map of London. Each column is a dock: taller for more bikes, turning from blue to orange as
it gets likelier to run out. Between 11pm and 6am there are no predictions, so it replays the real counts from
Tuesday 10 November 2026 instead.

**Try it:** https://london-bike-availability.vercel.app

## How often is it right?

It was tested on 1 October to 12 November 2026, on weeks it hadn't trained on. The test covers docks that
still had a bike. Only 2.4% of those were empty 30 minutes later, so running out is hard to call.

| How you decide a dock will run out | Warnings that were right, 30 min | 60 min |
| --- | --- | --- |
| Fewest bikes now | 21% | 24% |
| Bikes now, plus the usual change at this time | 32% | 37% |
| **This model** | **37%** | **42%** |

Each method gives as many warnings as there were empty docks. Engineers call this precision at K.

- **It beat the best simple rule on all 43 test days.** Its chances were 4.6% closer to what happened at
  30 minutes, and 5.9% at 60. Engineers call this measure the Brier score.
- **Its percentages can be taken at face value.** When it gave an 85% chance of a bike, there was one 84% of the time.
- **This isn't the final test.** These weeks also guided some choices along the way. The final score will come
  from weeks after 13 November 2026, run once.

## How it works

1. **Load:** monthly counts come from the CityBikes archive: 29 million changes since November 2024.
2. **Prepare:** dbt turns them into 86.7 million rows, one per dock every 10 minutes. It leaves out times when
   the feed was down or a dock was closed.
3. **Train:** LightGBM starts from the simple rule's answer and learns where that rule goes wrong.
4. **Predict:** the trained model is exported as plain numbers, and the page runs it with a live reading from TfL.
5. **Score:** `scripts/collect.mjs` logs what the page would have said, and `scripts/score.mjs` checks it later.

## Choices and trade-offs

- **The page doesn't know the last hour.** Knowing it added less than one point, and would have needed a server
  running all day.
- **LightGBM over XGBoost.** They scored the same, and LightGBM trained about 18 times faster here.
- **Every input was known at the time.** A test changes all the future counts and checks that no past input moves.
- **The same SQL runs on DuckDB and Snowflake.** DuckDB makes tests free and quick. On Snowflake's smallest
  warehouse the full build took 85 seconds, and its row counts and column totals matched DuckDB's. The setup is in
  `infra/`, with a 5-credit monthly limit.
- **"Usual" gets old.** The archive is published monthly. With patterns four to six weeks old, warnings were right
  34% of the time, against 35% with fresh ones.

## Run it

```bash
pip install -e '.[dev]'
bikes download                                  # about 100 MB
bikes load
(cd dbt && dbt build --profiles-dir .)          # about 2 minutes, 10 GB of memory
bikes train
bikes page
python -m http.server --directory site 8000     # open http://localhost:8000
```

Tests: `pytest` and `node --test tests/*.test.mjs`. The second one checks that the browser gives the same
answers as Python.

The city itself is built once by `scripts/build_city.py`, which needs `pip install -e '.[map]'` and
[tippecanoe](https://github.com/felt/tippecanoe).

## Data

- Powered by TfL Open Data. Not run or endorsed by TfL.
- Bike-share data by CityBikes contributors and available from https://data.citybik.es, under the
  [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). The usual patterns and the replayed
  day in `site/data` are derived from it and are under the same licence.
- Satellite photo: contains modified Copernicus Sentinel data 2026, taken on 25 May.
- Buildings and streets: OpenStreetMap contributors and Overture Maps Foundation, under the same Open Database
  License. About half the buildings have no recorded height, so those borrow the middle height of their neighbours.
- The map is drawn with [MapLibre GL JS](https://maplibre.org). The typeface is Archivo, under the Open Font License.
