select dock_id, slot_at
from {{ ref('dock_counts_10min') }}
group by 1, 2
having count(*) > 1
