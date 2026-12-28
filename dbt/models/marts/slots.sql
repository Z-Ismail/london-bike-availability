-- Every 10 minutes, with London's clock and whether the feed was working.
with bounds as (
    select
        min({{ slot_end('observed_at') }}) as first_slot,
        max({{ slot_end('observed_at') }}) as last_slot
    from {{ ref('stg_dock_counts') }}
),

spine as (
    {{ slot_spine('(select first_slot from bounds)', '(select last_slot from bounds)') }}
),

readings as (
    select
        {{ slot_end('observed_at') }} as slot_at,
        count(*) as changes
    from {{ ref('stg_dock_counts') }}
    group by 1
),

clock as (
    select
        spine.slot_at,
        {{ london_time('spine.slot_at') }} as london_at,
        coalesce(readings.changes, 0) as changes
    from spine
    left join readings on spine.slot_at = readings.slot_at
)

select
    slot_at,
    london_at,
    cast(london_at as date) as london_date,
    extract(hour from london_at) * 6 + floor(extract(minute from london_at) / 10) as slot_of_day,
    -- 1 is Monday
    extract({{ 'dayofweekiso' if target.type == 'snowflake' else 'isodow' }} from london_at) as weekday,
    -- With 800 docks, half an hour without a single change means the feed was down.
    sum(changes) over (order by slot_at rows between 2 preceding and current row) > 0 as feed_working
from clock
