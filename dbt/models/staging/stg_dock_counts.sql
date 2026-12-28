select
    nuid as dock_id,
    name as dock_name,
    latitude,
    longitude,
    bikes,
    free as spaces,
    "timestamp" as observed_at
from {{ source('raw', 'dock_counts') }}
where bikes >= 0
    and free >= 0
    and "timestamp" >= {{ "'" ~ var('start_at') ~ "'" }}::timestamp
qualify row_number() over (partition by nuid, "timestamp" order by bikes, free) = 1
