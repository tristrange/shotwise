-- Tighten automatic-goal transitions without changing rows, permissions or
-- the append and restore RPC contracts. Apply before deploying the client.
create or replace function private.insert_automatic_goal(u uuid,p jsonb) returns void language plpgsql set search_path='' as $$
declare
  old jsonb;
  eid uuid;
  median_p80 numeric;
  raw_estimate numeric;
begin
  if not private.valid_automatic_goal(p)
    or (p->>'reason'='refit' and p->>'formulaVersion'<>'adaptive-2')
  then raise exception 'Invalid automatic goal'; end if;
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
    if p->>'reason'='increase' then
      select percentile_cont(0.5) within group (order by (e->>'p80')::numeric)::numeric
        into median_p80 from jsonb_array_elements(p->'evidence') e;
      raw_estimate := round(median_p80);
      if median_p80 < (old->>'valueM')::numeric + greatest(3, (old->>'valueM')::numeric * 0.03)
        or ((p->>'valueM')::numeric <> raw_estimate and (
          (p->>'unconstrainedValueM')::numeric is distinct from raw_estimate
          or (p->>'valueM')::numeric > raw_estimate
        ))
      then raise exception 'Invalid automatic goal increase'; end if;
    end if;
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

create or replace function private.append_automatic_goals(p_expected_version bigint,p_events jsonb,p_expected_owner uuid) returns void
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.lock_owner(); e jsonb;
begin
  if p_expected_owner is distinct from u then raise exception 'Owner conflict'; end if;
  if p_expected_version is null or p_expected_version<>(select version from private.versions where owner_id=u) then raise exception 'Automatic goal conflict'; end if;
  if not coalesce(jsonb_typeof(p_events)='array' and jsonb_array_length(p_events) between 1 and 20000,false) then raise exception 'Invalid automatic goals'; end if;
  for e in select value from jsonb_array_elements(p_events) loop
    -- Restrict new refits to one transition from a legacy series. Restore
    -- still replays immutable histories through insert_automatic_goal.
    if e->>'reason'='refit' and exists (
      select 1
      from public.automatic_goal_history prior
      where prior.owner_id=u and prior.club=e->>'club' and
        prior.equipment_id is not distinct from (e->>'equipmentId')::uuid and
        prior.data->>'formulaVersion'='adaptive-2'
    ) then raise exception 'Invalid automatic goal refit transition'; end if;
    perform private.insert_automatic_goal(u,e);
  end loop;
  perform private.bump(u);
end $$;
