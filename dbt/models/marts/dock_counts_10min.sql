{% set so_far -%}
    (partition by docks.dock_id order by slots.slot_at rows between unbounded preceding and current row)
{%- endset %}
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
        {{ last_known("observed.bikes") }} over {{ so_far }} as bikes,
        {{ last_known("observed.spaces") }} over {{ so_far }} as spaces,
        {{ last_known("observed.observed_at") }} over {{ so_far }} as changed_at
    from {{ ref('docks') }} as docks
    cross join {{ ref('slots') }} as slots
    left join observed on docks.dock_id = observed.dock_id and slots.slot_at = observed.slot_at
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
