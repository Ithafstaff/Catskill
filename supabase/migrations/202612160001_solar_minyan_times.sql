begin;

create or replace function app_private.solar_rule_valid(rule jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case
    when jsonb_typeof(rule) = 'object'
      and rule->>'event' in ('sunrise', 'sunset')
      and jsonb_typeof(rule->'offsetMinutes') = 'number'
    then offset_minutes = trunc(offset_minutes) and abs(offset_minutes) <= 1440
    else false
  end
  from (
    select case when jsonb_typeof(rule->'offsetMinutes') = 'number'
      then (rule->>'offsetMinutes')::numeric end as offset_minutes
  ) parsed;
$$;
revoke all on function app_private.solar_rule_valid(jsonb) from public, anon, authenticated;

create or replace function app_private.validate_schedules(schedules jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare schedule jsonb;
begin
  if jsonb_typeof(schedules) is distinct from 'array' then
    raise exception 'Schedules must be an array.' using errcode = '22023';
  end if;
  if jsonb_array_length(schedules) > 100 then
    raise exception 'A location may have at most 100 schedules.' using errcode = '22023';
  end if;
  for schedule in select value from jsonb_array_elements(schedules) loop
    perform app_private.validate_text_fields(schedule, array[
      'id','prayerType','customPrayerName','scheduleType','shabbosPeriod','occasion',
      'seasonalPattern','timeType','startTime','timeDescription','notes'
    ], 4000);
    if schedule->>'timeType' = 'solar' then
      if not app_private.solar_rule_valid(schedule->'solarRule') then
        raise exception 'Choose Netz or Shkiah and enter a whole-minute offset from -1440 to 1440.' using errcode = '22023';
      end if;
    elsif schedule ? 'solarRule' then
      raise exception 'Choose a solar time before setting a solar offset.' using errcode = '22023';
    end if;
    if schedule ? 'daysOfWeek' then
      if jsonb_typeof(schedule->'daysOfWeek') <> 'array' then
        raise exception 'Schedule days must be an array.' using errcode = '22023';
      end if;
      if jsonb_array_length(schedule->'daysOfWeek') > 6 or exists(
        select 1 from jsonb_array_elements(schedule->'daysOfWeek') day
        where day::text not in ('0','1','2','3','4','5')
      ) then
        raise exception 'Schedule days must be weekdays from 0 through 5.' using errcode = '22023';
      end if;
    end if;
  end loop;
end $$;

create or replace function app_private.schedule_valid(s jsonb) returns boolean language sql immutable set search_path = '' as $$
select coalesce(
  s->>'prayerType' in ('Shacharis','Mincha','Maariv','Kabbalas Shabbos','Musaf','Selichos','Other')
  and (s->>'prayerType' <> 'Other' or length(trim(s->>'customPrayerName')) > 0)
  and case s->>'scheduleType'
    when 'weekly' then jsonb_typeof(s->'daysOfWeek') = 'array' and jsonb_array_length(s->'daysOfWeek') > 0
      and not exists(select 1 from jsonb_array_elements(s->'daysOfWeek') d where d::text not in ('0','1','2','3','4','5'))
    when 'shabbos' then length(trim(s->>'shabbosPeriod')) > 0
    when 'yom-tov' then length(trim(s->>'occasion')) > 0
    when 'seasonal' then length(trim(s->>'seasonalPattern')) > 0
    else false end
  and case s->>'timeType'
    when 'fixed' then s->>'startTime' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    when 'variable' then length(trim(s->>'timeDescription')) > 0
    when 'solar' then app_private.solar_rule_valid(s->'solarRule')
    else false end, false)
$$;

-- Both writers project schedule JSON through the same explicit field allowlist.
-- Update that projection in place, keeping each writer's authorization,
-- version locking, and publishing behavior. Abort if either definition differs.
do $$
declare
  writer regprocedure;
  definition text;
  allowlist constant text := $fields$array['prayerType','customPrayerName','scheduleType','daysOfWeek','shabbosPeriod','occasion','seasonalPattern','timeType','startTime','timeDescription','notes']$fields$;
  updated_allowlist constant text := replace(allowlist, $fields$'notes']$fields$, $fields$'notes','solarRule']$fields$);
begin
  foreach writer in array array[
    'app_private.save_listing(jsonb,uuid,uuid,timestamptz,boolean,text)'::regprocedure,
    'public.admin_save_listing(jsonb,uuid,uuid,timestamptz,boolean,text,text)'::regprocedure
  ] loop
    definition := pg_get_functiondef(writer);
    if (length(definition) - length(replace(definition, allowlist, ''))) = length(allowlist) then
      execute replace(definition, allowlist, updated_allowlist);
    elsif (length(definition) - length(replace(definition, updated_allowlist, ''))) <> length(updated_allowlist) then
      raise exception 'Unexpected schedule field allowlist in %', writer;
    end if;
  end loop;
end
$$;

commit;
