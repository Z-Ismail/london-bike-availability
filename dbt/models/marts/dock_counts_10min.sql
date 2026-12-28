-- What each dock showed at each slot. Counts are empty while the feed was down or the dock was closed.
with observed as (
    select
        dock_id,
        {{ slot_end('observed_at') }} as slot_at,
        bikes,
        spaces,
        observed_at
    from {{ ref('stg_dock_counts') }}
    qualify row_number() over (
        partition by dock_id, {{ slot_end('observed_at') }} order by observed_at desc
    ) = 1
),

filled as (
    select
        docks.dock_id,
        slots.slot_at,
        slots.feed_working,
        last_value(observed.bikes ignore nulls) over w as bikes,
        last_value(observed.spaces ignore nulls) over w as spaces,
        last_value(observed.observed_at ignore nulls) over w as changed_at
    from {{ ref('docks') }} as docks
    cross join {{ ref('slots') }} as slots
    left join observed on docks.dock_id = observed.dock_id and slots.slot_at = observed.slot_at
    window w as (
        partition by docks.dock_id order by slots.slot_at
        rows between unbounded preceding and current row
    )
),

judged as (
    select
        *,
        feed_working
        and bikes + spaces > 0
        and changed_at > slot_at - interval '{{ var("closed_after_hours") }} hours' as is_open
    from filled
)

select
    dock_id,
    slot_at,
    case when is_open then bikes end as bikes,
    case when is_open then spaces end as spaces
from judged
