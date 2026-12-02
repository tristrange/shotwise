-- Each owner/club/equipment series has immutable, consecutively numbered events.
-- The last event is its active goal, so the state and its audit history commit together.
create table public.automatic_goal_history (
  owner_id uuid not null references auth.users(id) on delete cascade,
  club text not null,
  equipment_id uuid,
  revision integer not null,
  data jsonb not null,
  unique nulls not distinct (owner_id, club, equipment_id, revision)
);
alter table public.automatic_goal_history enable row level security;
revoke all on public.automatic_goal_history from public, anon, authenticated;
grant select on public.automatic_goal_history to authenticated;
create policy owner_read on public.automatic_goal_history for select to authenticated using ((select auth.uid()) = owner_id);

-- Keep the existing optimized paging and restore implementations in place.
alter function private.dataset_page(text,integer,integer) rename to dataset_page_before_automatic_goals;
create or replace function private.dataset_page(p_table text,p_offset integer,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=private.owner(); result jsonb;
begin
  if p_table is null or p_table not in ('automaticGoalHistory','shots') then
    return private.dataset_page_before_automatic_goals(p_table,p_offset,p_limit);
  end if;
  if p_offset is null or p_limit is null or p_offset<0 or p_limit not between 1 and 1000 then raise exception 'Invalid page'; end if;
  if p_table='shots' then
    -- Page before joining reviews. A new owner's row count can be severely
    -- underestimated until ANALYZE runs. Keep each lookup on the composite
    -- review key instead of allowing an owner-wide nested-loop join.
    with page as materialized (
      select id,owner_id,session_id,payload from public.shots
      where owner_id=u order by id offset p_offset limit p_limit
    )
    select coalesce(jsonb_agg(s.payload || jsonb_build_object('id',s.id,'sessionId',s.session_id,'review',r.state,'revision',r.revision) order by s.id),'[]'::jsonb) into result
    from page s join lateral (
      select state,revision from public.reviews r where r.owner_id=s.owner_id and r.shot_id=s.id offset 0
    ) r on true;
  else
    select coalesce(jsonb_agg(x.data order by x.club,x.equipment_id nulls first,x.revision),'[]'::jsonb) into result
    from (select club,equipment_id,revision,data from public.automatic_goal_history where owner_id=u order by club,equipment_id nulls first,revision offset p_offset limit p_limit) x;
  end if;
  return result;
end $$;
revoke all on function private.dataset_page(text,integer,integer) from public, anon, authenticated;
grant execute on function private.dataset_page(text,integer,integer) to authenticated;

create function private.valid_automatic_goal(p jsonb) returns boolean language plpgsql stable set search_path='' as $$
declare e jsonb; sid text; ids integer;
begin
  if not coalesce(jsonb_typeof(p)='object'
    and jsonb_typeof(p->'club')='string' and length(private.js_trim(p->>'club')) between 1 and 30 and p->>'club'=private.js_trim(p->>'club')
    and (p->'equipmentId'='null'::jsonb or (jsonb_typeof(p->'equipmentId')='string' and (p->>'equipmentId') ~ '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$'))
    and jsonb_typeof(p->'revision')='number' and (p->>'revision') ~ '^[1-9][0-9]*$' and (p->>'revision')::numeric <= 2147483647
    and jsonb_typeof(p->'valueM')='number' and (p->>'valueM') ~ '^[1-9][0-9]*$'
    and p->>'reason' in ('initial','established','increase') and p->>'status' in ('provisional','established')
    and p->>'formulaVersion'='adaptive-1' and jsonb_typeof(p->'recordedOn')='string' and (p->>'recordedOn') ~ '^\d{4}-\d{2}-\d{2}$'
    and jsonb_typeof(p->'boundary')='object' and jsonb_typeof(p->'boundary'->'date')='string' and (p->'boundary'->>'date') ~ '^\d{4}-\d{2}-\d{2}$'
    and (p->'boundary'->'time'='null'::jsonb or (jsonb_typeof(p->'boundary'->'time')='string' and (p->'boundary'->>'time') ~ '^\d{2}:\d{2}$'))
    and jsonb_typeof(p->'evidence')='array' and jsonb_array_length(p->'evidence') between 1 and 20000,false) then return false; end if;
  if to_char((p->>'recordedOn')::date,'YYYY-MM-DD')<>p->>'recordedOn' or to_char((p->'boundary'->>'date')::date,'YYYY-MM-DD')<>p->'boundary'->>'date' then return false; end if;
  if p->'boundary'->>'date' > p->>'recordedOn' then return false; end if;
  if (select count(distinct lower(value->>'sessionId')) from jsonb_array_elements(p->'evidence')) <> jsonb_array_length(p->'evidence') then return false; end if;
  if (select coalesce(sum((value->>'n')::numeric),0) from jsonb_array_elements(p->'evidence')) < 10 then return false; end if;
  if (p->>'reason' in ('established','increase') and p->>'status'<>'established') or (p->>'reason'='initial' and p->>'status'='provisional' and jsonb_array_length(p->'evidence')>=2 and (select sum((value->>'n')::numeric) from jsonb_array_elements(p->'evidence'))>=20) then return false; end if;
  if p->>'status'='established' and p->>'reason'<>'increase' and (jsonb_array_length(p->'evidence')<2 or (select sum((value->>'n')::numeric) from jsonb_array_elements(p->'evidence'))<20) then return false; end if;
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

-- Caller holds the owner lock. This helper is shared by normal appends and restore.
create function private.insert_automatic_goal(u uuid,p jsonb) returns void language plpgsql set search_path='' as $$
declare old jsonb; eid uuid;
begin
  if not private.valid_automatic_goal(p) then raise exception 'Invalid automatic goal'; end if;
  eid:=(p->>'equipmentId')::uuid;
  if eid is not null and not exists(select 1 from public.equipment where owner_id=u and id=eid) then raise exception 'Invalid automatic goal equipment'; end if;
  if exists(select 1 from jsonb_array_elements(p->'evidence') e where not exists(select 1 from public.sessions s where s.owner_id=u and s.id=(e->>'sessionId')::uuid)) then raise exception 'Invalid automatic goal session'; end if;
  -- Keep membership validation linear in the evidence and owner history even
  -- before PostgreSQL has row-count statistics for a large new import.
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
    if p->'boundary'->>'date' < old->'boundary'->>'date' or (p->'boundary'->>'date'=old->'boundary'->>'date' and old->'boundary'->>'time' is null and p->'boundary'->>'time' is not null) or (p->'boundary'->>'date'=old->'boundary'->>'date' and old->'boundary'->>'time' is not null and p->'boundary'->>'time' is not null and p->'boundary'->>'time'<old->'boundary'->>'time') then raise exception 'Invalid automatic goal boundary'; end if;
    if p->>'reason'='increase' and ((select percentile_cont(0.5) within group (order by (e->>'p80')::numeric) from jsonb_array_elements(p->'evidence') e) < (old->>'valueM')::numeric + greatest(3, (old->>'valueM')::numeric * 0.03) or (p->>'valueM')::numeric <> round((select percentile_cont(0.5) within group (order by (e->>'p80')::numeric)::numeric from jsonb_array_elements(p->'evidence') e))) then raise exception 'Invalid automatic goal increase'; end if;
    if p->>'reason'='increase' and exists(select 1 from jsonb_array_elements(p->'evidence') e where e->>'date' < old->'boundary'->>'date' or (e->>'date'=old->'boundary'->>'date' and (e->>'time' is null or old->'boundary'->>'time' is null or e->>'time'<=old->'boundary'->>'time')) or exists(select 1 from public.automatic_goal_history prior cross join lateral jsonb_array_elements(prior.data->'evidence') used where prior.owner_id=u and prior.club=p->>'club' and prior.equipment_id is not distinct from eid and lower(used->>'sessionId')=lower(e->>'sessionId'))) then raise exception 'Invalid automatic goal evidence'; end if;
    if not ((p->>'reason'='established' and old->>'status'='provisional' and p->>'status'='established' and (p->>'valueM')::numeric=(old->>'valueM')::numeric)
      or (p->>'reason'='increase' and old->>'status'='established' and p->>'status'='established' and (p->>'valueM')::numeric>(old->>'valueM')::numeric)) then raise exception 'Invalid automatic goal transition'; end if;
  end if;
  insert into public.automatic_goal_history(owner_id,club,equipment_id,revision,data) values(u,p->>'club',eid,(p->>'revision')::integer,p);
end $$;
revoke all on function private.valid_automatic_goal(jsonb),private.insert_automatic_goal(uuid,jsonb) from public, anon, authenticated;

create function private.append_automatic_goals(p_expected_version bigint,p_events jsonb,p_expected_owner uuid) returns void
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.lock_owner(); e jsonb;
begin
  if p_expected_owner is distinct from u then raise exception 'Owner conflict'; end if;
  if p_expected_version is null or p_expected_version<>(select version from private.versions where owner_id=u) then raise exception 'Automatic goal conflict'; end if;
  if not coalesce(jsonb_typeof(p_events)='array' and jsonb_array_length(p_events) between 1 and 20000,false) then raise exception 'Invalid automatic goals'; end if;
  for e in select value from jsonb_array_elements(p_events) loop perform private.insert_automatic_goal(u,e); end loop;
  perform private.bump(u);
end $$;
revoke all on function private.append_automatic_goals(bigint,jsonb,uuid) from public, anon, authenticated;
grant execute on function private.append_automatic_goals(bigint,jsonb,uuid) to authenticated;
create function public.append_automatic_goals(p_expected_version bigint,p_events jsonb,p_expected_owner uuid) returns void language sql security invoker set search_path='' as $$ select private.append_automatic_goals(p_expected_version,p_events,p_expected_owner) $$;
revoke all on function public.append_automatic_goals(bigint,jsonb,uuid) from public, anon;
grant execute on function public.append_automatic_goals(bigint,jsonb,uuid) to authenticated;

alter function private.restore_backup(jsonb) rename to restore_backup_before_automatic_goals;
revoke all on function private.restore_backup_before_automatic_goals(jsonb) from public, anon, authenticated;
create function private.restore_backup(p_dataset jsonb) returns void language plpgsql security definer set search_path='' as $$
declare u uuid:=private.lock_owner(); e jsonb;
begin
  if exists(select 1 from public.automatic_goal_history where owner_id=u) then raise exception 'Restore requires empty dataset'; end if;
  if p_dataset ? 'automaticGoalHistory' and not coalesce(jsonb_typeof(p_dataset->'automaticGoalHistory')='array' and jsonb_array_length(p_dataset->'automaticGoalHistory')<=200000,false) then raise exception 'Invalid backup automatic goals'; end if;
  perform private.restore_backup_before_automatic_goals(p_dataset);
  for e in select value from jsonb_array_elements(coalesce(p_dataset->'automaticGoalHistory','[]'::jsonb)) order by value->>'club',value->>'equipmentId', (value->>'revision')::integer loop
    perform private.insert_automatic_goal(u,e);
  end loop;
end $$;
revoke all on function private.restore_backup(jsonb) from public, anon, authenticated;
grant execute on function private.restore_backup(jsonb) to authenticated;
