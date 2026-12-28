{# DuckDB runs the tests, Snowflake runs the full history. Only these pieces differ. #}

{% macro slot_end(column) %}{{ return(adapter.dispatch('slot_end')(column)) }}{% endmacro %}

{# The end of the 10 minutes that a reading falls in, so a slot never holds a later reading. #}
{% macro duckdb__slot_end(column) -%}
    time_bucket(interval '10 minutes', {{ column }} - interval '1 microsecond') + interval '10 minutes'
{%- endmacro %}

{% macro snowflake__slot_end(column) -%}
    time_slice(dateadd('microsecond', -1, {{ column }})::timestamp_ntz, 10, 'MINUTE', 'END')
{%- endmacro %}

{% macro slot_spine(first, last) %}{{ return(adapter.dispatch('slot_spine')(first, last)) }}{% endmacro %}

{% macro duckdb__slot_spine(first, last) -%}
    select unnest(generate_series({{ first }}, {{ last }}, interval '10 minutes')) as slot_at
{%- endmacro %}

{% macro snowflake__slot_spine(first, last) -%}
    select dateadd('minute', 10 * row_number() over (order by seq4()) - 10, {{ first }})::timestamp_ntz
        as slot_at
    from table(generator(rowcount => 1000000))
    qualify slot_at <= {{ last }}
{%- endmacro %}

{% macro london_time(column) %}{{ return(adapter.dispatch('london_time')(column)) }}{% endmacro %}

{% macro duckdb__london_time(column) -%}
    timezone('Europe/London', timezone('UTC', {{ column }}))
{%- endmacro %}

{% macro snowflake__london_time(column) -%}
    convert_timezone('UTC', 'Europe/London', {{ column }})
{%- endmacro %}

{% macro last_known(column) %}{{ return(adapter.dispatch('last_known')(column)) }}{% endmacro %}
{% macro duckdb__last_known(column) %}last_value({{ column }} ignore nulls){% endmacro %}
{% macro snowflake__last_known(column) %}last_value({{ column }}) ignore nulls{% endmacro %}

{# Snowflake averages whole numbers to a fixed few decimal places, so it needs them as doubles. #}
{% macro mean(value) %}{{ return(adapter.dispatch('mean')(value)) }}{% endmacro %}
{% macro duckdb__mean(value) %}avg({{ value }}){% endmacro %}
{% macro snowflake__mean(value) %}avg(({{ value }})::double){% endmacro %}
