-- ADR-0008 (approved 2026-12-05): bag-aware automatic iron goals, formula
-- version 'adaptive-2'. Adds the 'refit' ledger reason — an explicit, one-time
-- bag-aware methodology refit of an established goal — and accepts
-- formulaVersion 'adaptive-2' alongside legacy 'adaptive-1'.
--
-- Rules preserved: a refit never lowers a valid established goal
-- (valueM >= previous valueM — the established goal is a lower bound for a
-- methodology change; only an evidence-quality 'recalibration' may decrease).
-- The club's independent raw estimate is preserved in the optional
-- unconstrainedValueM. All pre-existing reasons, events, formula versions and
-- backups remain valid; this migration only widens validation and never
-- rewrites recorded rows.
--
-- Database-first sequencing: validation-only change, no recorded rows touched.

create or replace function private.valid_automatic_goal(p jsonb) returns boolean language plpgsql stable set search_path='' as $$
declare e jsonb; sid text; ids integer;
begin
  if not coalesce(jsonb_typeof(p)='object'
    and jsonb_typeof(p->'club')='string' and length(private.js_trim(p->>'club')) between 1 and 30 and p->>'club'=private.js_trim(p->>'club')
    and (p->'equipmentId'='null'::jsonb or (jsonb_typeof(p->'equipmentId')='string' and (p->>'equipmentId') ~ '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$'))
    and jsonb_typeof(p->'revision')='number' and (p->>'revision') ~ '^[1-9][0-9]*$' and (p->>'revision')::numeric <= 2147483647
    and jsonb_typeof(p->'valueM')='number' and (p->>'valueM') ~ '^[1-9][0-9]*$'
    and (not (p ? 'unconstrainedValueM') or (jsonb_typeof(p->'unconstrainedValueM')='number' and (p->>'unconstrainedValueM') ~ '^[1-9][0-9]*$'))
    and p->>'reason' in ('initial','established','increase','recalibration','constraint','refit') and p->>'status' in ('provisional','established')
    and p->>'formulaVersion' in ('adaptive-1','adaptive-2') and jsonb_typeof(p->'recordedOn')='string' and (p->>'recordedOn') ~ '^\d{4}-\d{2}-\d{2}$'
    and jsonb_typeof(p->'boundary')='object' and jsonb_typeof(p->'boundary'->'date')='string' and (p->'boundary'->>'date') ~ '^\d{4}-\d{2}-\d{2}$'
    and (p->'boundary'->'time'='null'::jsonb or (jsonb_typeof(p->'boundary'->'time')='string' and (p->'boundary'->>'time') ~ '^\d{2}:\d{2}$'))
    and jsonb_typeof(p->'evidence')='array' and jsonb_array_length(p->'evidence') between 1 and 20000,false) then return false; end if;
  if to_char((p->>'recordedOn')::date,'YYYY-MM-DD')<>p->>'recordedOn' or to_char((p->'boundary'->>'date')::date,'YYYY-MM-DD')<>p->'boundary'->>'date' then return false; end if;
  if p->'boundary'->>'date' > p->>'recordedOn' then return false; end if;
  if (select count(distinct lower(value->>'sessionId')) from jsonb_array_elements(p->'evidence')) <> jsonb_array_length(p->'evidence') then return false; end if;
  if (select coalesce(sum((value->>'n')::numeric),0) from jsonb_array_elements(p->'evidence')) < 10 then return false; end if;
  -- 'recalibration' (evidence-quality correction), 'constraint' (ordering
  -- repair) and 'refit' (bag-aware methodology refit) are established-status
  -- events exempt from the two-visit/20-carry minimum, because corrected,
  -- clamped or refitted evidence can legitimately shrink.
  if (p->>'reason' in ('established','increase','recalibration','constraint','refit') and p->>'status'<>'established') or (p->>'reason'='initial' and p->>'status'='provisional' and jsonb_array_length(p->'evidence')>=2 and (select sum((value->>'n')::numeric) from jsonb_array_elements(p->'evidence'))>=20) then return false; end if;
  if p->>'status'='established' and p->>'reason' not in ('increase','recalibration','constraint','refit') and (jsonb_array_length(p->'evidence')<2 or (select sum((value->>'n')::numeric) from jsonb_array_elements(p->'evidence'))<20) then return false; end if;
  if p->>'reason'='increase' and (jsonb_array_length(p->'evidence')<>3 or exists(select 1 from jsonb_array_elements(p->'evidence') x where (x->>'n')::numeric<10)) then return false; end if;
  for e in select value from jsonb_array_elements(p->'evidence') loop
    if not coalesce(jsonb_typeof(e)='object' and jsonb_typeof(e->'sessionId')='string' and (e->>'sessionId') ~ '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$'
      and jsonb_typeof(e->'date')='string' and (e->>'date') ~ '^\d{4}-\d{2}-\d{2}$'
      and (e->'time'='null'::jsonb or (jsonb_typeof(e->'time')='string' and (e->>'time') ~ '^\d{2}:\d{2}$'))
      and jsonb_typeof(e->'n')='number' and (e->>'n') ~ '^[1-9][0-9]*$' and (e->>'n')::numeric <= 20000
      and jsonb_typeof(e->'p80')='number' and (e->>'p80')::numeric > 0
      and jsonb_typeof(e->'shotIds')='array' and jsonb_array_length(e->'shotIds')=(e->>'n')::integer,false) then return false; end if;
    if to_char((e->>'date')::date,'YYYY-MM-DD')<>e->>'date' then return false; end if;
    if e->>'date' > p->'boundary'->>'date' or (e->>'date'=p->'boundary'->>'date' and p->'boundary'->>'time' is not null and (e->>'time' is null or e->>'time'>p->'boundary'->>'time')) then return false; end if;
    select count(distinct lower(value#>>'{}')) into ids from jsonb_array_elements(e->'shotIds');
    if ids<>(e->>'n')::integer or exists(select 1 from jsonb_array_elements(e->'shotIds') v where jsonb_typeof(v)<>'string' or (v#>>'{}') !~ '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$') then return false; end if;
  end loop;
  return true;
exception when others then return false;
end $$;

create or replace function private.insert_automatic_goal(u uuid,p jsonb) returns void language plpgsql set search_path='' as $$
declare old jsonb; eid uuid;
begin
  if not private.valid_automatic_goal(p) then raise exception 'Invalid automatic goal'; end if;
  eid:=(p->>'equipmentId')::uuid;
  if eid is not null and not exists(select 1 from public.equipment where owner_id=u and id=eid) then raise exception 'Invalid automatic goal equipment'; end if;
  if exists(select 1 from jsonb_array_elements(p->'evidence') e where not exists(select 1 from public.sessions s where s.owner_id=u and s.id=(e->>'sessionId')::uuid)) then raise exception 'Invalid automatic goal session'; end if;
  if exists (
    select sid::uuid, (visit->>'sessionId')::uuid
    from jsonb_array_elements(p->'evidence') visit
    cross join lateral jsonb_array_elements_text(visit->'shotIds') sid
    except
    select s.id, s.session_id from public.shots s where s.owner_id=u
  ) then raise exception 'Invalid automatic goal shot'; end if;
  select data into old from public.automatic_goal_history where owner_id=u and club=p->>'club' and equipment_id is not distinct from eid order by revision desc limit 1;
  if old is null then
    if (p->>'revision')::integer<>1 or p->>'reason'<>'initial' then raise exception 'Automatic goal conflict'; end if;
  else
    if (p->>'revision')::integer<>(old->>'revision')::integer+1 then raise exception 'Automatic goal conflict'; end if;
    if p->'boundary'->>'date' < old->'boundary'->>'date' or (p->'boundary'->>'date'=old->'boundary'->>'date' and old->'boundary'->'time' is null and p->'boundary'->'time' is not null) or (p->'boundary'->>'date'=old->'boundary'->>'date' and old->'boundary'->'time' is not null and p->'boundary'->'time' is not null and p->'boundary'->>'time'<old->'boundary'->>'time') then raise exception 'Invalid automatic goal boundary'; end if;
    -- ADR-0007 §2: a chain-clamped increase keeps the raw median-of-P80 in
    -- unconstrainedValueM and may record a lower clamped valueM.
    if p->>'reason'='increase' and ((select percentile_cont(0.5) within group (order by (e->>'p80')::numeric) from jsonb_array_elements(p->'evidence') e) < (old->>'valueM')::numeric + greatest(3, (old->>'valueM')::numeric * 0.03) or ((p->>'valueM')::numeric <> round((select percentile_cont(0.5) within group (order by (e->>'p80')::numeric) from jsonb_array_elements(p->'evidence') e)) and ((p->>'unconstrainedValueM')::numeric <> round((select percentile_cont(0.5) within group (order by (e->>'p80')::numeric) from jsonb_array_elements(p->'evidence') e)) or (p->>'valueM')::numeric > (p->>'unconstrainedValueM')::numeric))) then raise exception 'Invalid automatic goal increase'; end if;
    if p->>'reason'='increase' and exists(select 1 from jsonb_array_elements(p->'evidence') e where e->>'date' < old->'boundary'->>'date' or (e->>'date'=old->'boundary'->>'date' and (e->>'time' is null or old->'boundary'->'time' is null or e->>'time'<=old->'boundary'->>'time')) or exists(select 1 from public.automatic_goal_history prior cross join lateral jsonb_array_elements(prior.data->'evidence') used where prior.owner_id=u and prior.club=p->>'club' and prior.equipment_id is not distinct from eid and lower(used->>'sessionId')=lower(e->>'sessionId'))) then raise exception 'Invalid automatic goal evidence'; end if;
    if not ((p->>'reason'='established' and old->>'status'='provisional' and p->>'status'='established' and (p->>'valueM')::numeric=(old->>'valueM')::numeric)
      or (p->>'reason'='increase' and old->>'status'='established' and p->>'status'='established' and (p->>'valueM')::numeric>(old->>'valueM')::numeric)
      or (p->>'reason'='recalibration' and old->>'status'='established' and p->>'status'='established')
      or (p->>'reason'='constraint' and old->>'status'='established' and p->>'status'='established' and (p->>'valueM')::numeric>=(old->>'valueM')::numeric)
      -- ADR-0008: a bag-aware refit is a methodology transition on an
      -- established goal; it never lowers it (valueM >= previous valueM).
      or (p->>'reason'='refit' and old->>'status'='established' and p->>'status'='established' and (p->>'valueM')::numeric>=(old->>'valueM')::numeric)) then raise exception 'Invalid automatic goal transition'; end if;
  end if;
  insert into public.automatic_goal_history(owner_id,club,equipment_id,revision,data) values(u,p->>'club',eid,(p->>'revision')::integer,p);
end $$;
