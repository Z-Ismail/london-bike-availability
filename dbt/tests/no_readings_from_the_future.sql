-- Reading a file's times in the wrong unit moves every date but leaves the row counts looking right.
select observed_at
from {{ ref('stg_dock_counts') }}
where cast(observed_at as date) > current_date + 1
