-- The lags count rows, so a missing slot would quietly shift them in time.
select slot_at
from {{ ref('slots') }}
qualify lead(slot_at) over (order by slot_at) <> slot_at + interval '10 minutes'
