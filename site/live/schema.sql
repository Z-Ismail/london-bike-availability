-- One row per 15-minute slot. The arrays line up: position i is always dock_ids[i].
create table if not exists readings (
    slot timestamptz primary key,        -- a repeated run can't count twice
    read_at timestamptz not null,
    changed_at timestamptz not null,     -- when the counts last differed from the reading before
    model_version text not null,
    usual_version text not null,         -- the last day in the usual patterns
    code_version text not null,
    dock_ids integer[] not null,
    bikes smallint[] not null,
    spaces smallint[] not null,
    -- Chances of an empty dock, in ten-thousandths. Null at night and for docks the model doesn't know.
    model_30 smallint[] not null,
    rule_30 smallint[] not null,
    model_60 smallint[] not null,
    rule_60 smallint[] not null
);

create table if not exists rejected_readings (
    read_at timestamptz primary key,
    reason text not null
);

create table if not exists scores (
    period text not null check (period in ('day', 'week')),
    starts date not null,                -- London time; weeks start on Monday
    minutes smallint not null,
    predictions integer not null,
    empties integer not null,
    expected_empties real not null,      -- how many the model said there would be
    model_warnings_right real,
    rule_warnings_right real,
    model_brier double precision not null,
    rule_brier double precision not null,
    scored_at timestamptz not null default now(),
    primary key (period, starts, minutes)
);
