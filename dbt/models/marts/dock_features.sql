{% set earlier_days -%}
    (partition by c.dock_id, s.slot_of_day, s.weekday >= 6 order by c.slot_at
        rows between {{ var('usual_days') }} preceding and 1 preceding)
{%- endset %}
{% set by_dock = "(partition by counts.dock_id order by counts.slot_at)" %}
-- What was known at each slot, and what happened 30 and 60 minutes later.
-- Only bikes_in_30 and bikes_in_60 may look past slot_at.
with counts as (
    select
        c.dock_id,
        c.slot_at,
        c.bikes,
        c.spaces,
        s.london_date,
        s.slot_of_day,
        s.weekday,
        -- Averages over earlier days only, so today never feeds its own "usual".
        {{ mean('c.bikes') }} over {{ earlier_days }} as usual_bikes,
        {{ mean('case when c.bikes = 0 then 1.0 when c.bikes > 0 then 0.0 end') }} over {{ earlier_days }}
            as usual_empty,
        count(c.bikes) over {{ earlier_days }} as usual_days
    from {{ ref('dock_counts_10min') }} as c
    inner join {{ ref('slots') }} as s on c.slot_at = s.slot_at
),

near as (
    select
        n.dock_id,
        c.slot_at,
        {{ mean('c.bikes') }} as near_bikes
    from {{ ref('near_docks') }} as n
    inner join {{ ref('dock_counts_10min') }} as c on n.near_dock_id = c.dock_id
    group by 1, 2
),

lagged as (
    select
        counts.*,
        near.near_bikes,
        counts.bikes - lag(counts.bikes, 1) over {{ by_dock }} as change_10,
        counts.bikes - lag(counts.bikes, 3) over {{ by_dock }} as change_30,
        counts.bikes - lag(counts.bikes, 6) over {{ by_dock }} as change_60,
        {% for minutes in [30, 60] %}
        {% set steps = minutes // 10 %}
        lead(counts.usual_bikes, {{ steps }}) over {{ by_dock }} - counts.usual_bikes as usual_change_{{ minutes }},
        lead(counts.usual_empty, {{ steps }}) over {{ by_dock }} as usual_empty_{{ minutes }},
        lag(counts.bikes, {{ 144 - steps }}) over {{ by_dock }} as yesterday_{{ minutes }},
        lead(counts.bikes, {{ steps }}) over {{ by_dock }} as bikes_in_{{ minutes }}{{ "," if not loop.last }}
        {% endfor %}
    from counts
    left join near on counts.dock_id = near.dock_id and counts.slot_at = near.slot_at
)

select *
from lagged
where bikes is not null
    and usual_days >= 5
    and slot_of_day between 36 and 137 -- 6:00 to 22:50
