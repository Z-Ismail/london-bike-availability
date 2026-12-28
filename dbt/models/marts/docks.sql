select
    dock_id,
    dock_name,
    latitude,
    longitude
from {{ ref('stg_dock_counts') }}
qualify row_number() over (partition by dock_id order by observed_at desc) = 1
