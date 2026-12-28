-- The three closest docks to each dock. One degree is about 111 km north and 69 km east in London.
with pairs as (
    select
        a.dock_id,
        b.dock_id as near_dock_id,
        1000 * sqrt(
            power(111.2 * (a.latitude - b.latitude), 2) + power(69.3 * (a.longitude - b.longitude), 2)
        ) as metres
    from {{ ref('docks') }} as a
    inner join {{ ref('docks') }} as b on a.dock_id <> b.dock_id
)

select
    dock_id,
    near_dock_id,
    metres
from pairs
qualify row_number() over (partition by dock_id order by metres, near_dock_id) <= 3
