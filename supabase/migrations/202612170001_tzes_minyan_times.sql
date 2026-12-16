begin;

create or replace function app_private.solar_rule_valid(rule jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case
    when jsonb_typeof(rule) = 'object'
      and rule->>'event' in ('sunrise', 'sunset', 'tzes')
      and jsonb_typeof(rule->'offsetMinutes') = 'number'
    then offset_minutes = trunc(offset_minutes) and abs(offset_minutes) <= 1440
    else false
  end
  from (
    select case when jsonb_typeof(rule->'offsetMinutes') = 'number'
      then (rule->>'offsetMinutes')::numeric end as offset_minutes
  ) parsed;
$$;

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
        raise exception 'Choose Netz, Shkiah, or Tzes and enter a whole-minute offset from -1440 to 1440.' using errcode = '22023';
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

commit;
