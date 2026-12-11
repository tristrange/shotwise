-- W1 session weather snapshots (roadmap §15, ADR-0010): one owner-scoped,
-- versioned weather record per session, separate from raw shot measurements.
-- Clients can select only their own rows and cannot write tables directly;
-- save_session_weather is an invoker RPC over a definer implementation that
-- reuses the per-owner lock and bumps the dataset version once per write.
create table public.session_weather (
  session_id uuid not null,
  owner_id uuid not null,
  data jsonb not null,
  primary key(owner_id, session_id),
  foreign key(owner_id, session_id) references public.sessions(owner_id, id) on delete cascade
);
alter table public.session_weather enable row level security;
revoke all on public.session_weather from public, anon, authenticated;
grant select on public.session_weather to authenticated;
create policy owner_read on public.session_weather for select to authenticated using ((select auth.uid()) = owner_id);

-- Structural validation of a v1 snapshot. Numbers must be jsonb numbers or
-- null; strings/enums are pattern checked. Derived wind components and air
-- density are intentionally NOT stored here — they are computed in the client
-- domain layer from these raw conditions.
create function private.valid_weather_snapshot(w jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare
 k text;
begin
 if not coalesce(jsonb_typeof(w)='object'
   and (w->>'schemaVersion')='1'
   and jsonb_typeof(w->'sessionId')='string' and (w->>'sessionId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
   and jsonb_typeof(w->'requestKey')='string' and length(w->>'requestKey') between 1 and 300
   and (w->>'provider')='open-meteo'
   and (w->>'sourceKind') in ('archive-reanalysis','forecast-past-days')
   and jsonb_typeof(w->'sourceDataset')='string' and length(w->>'sourceDataset')<=120
   and jsonb_typeof(w->'providerGrid')='object'
   and jsonb_typeof(w->'providerGrid'->'lat')='number' and (w->'providerGrid'->>'lat')::double precision between -90 and 90
   and jsonb_typeof(w->'providerGrid'->'lon')='number' and (w->'providerGrid'->>'lon')::double precision between -180 and 180
   and (w->'providerGrid'->'elevationM'='null'::jsonb or jsonb_typeof(w->'providerGrid'->'elevationM')='number')
   and jsonb_typeof(w->'retrievedAtUtc')='string'
   and jsonb_typeof(w->'preliminary')='boolean'
   and (w->>'temporalResolutionMin')='60'
   and jsonb_typeof(w->'windowUtc')='array' and jsonb_array_length(w->'windowUtc')=2
   and jsonb_typeof(w->'windowUtc'->0)='string' and jsonb_typeof(w->'windowUtc'->1)='string'
   and (w->>'method') in ('instant-interpolated','date-daily')
   and (w->'observationTimeUtc'='null'::jsonb or jsonb_typeof(w->'observationTimeUtc')='string')
   and jsonb_typeof(w->'sessionLocal')='object'
   and (w->'sessionLocal'->>'date') ~ '^\d{4}-\d{2}-\d{2}$'
   and (w->'sessionLocal'->'time'='null'::jsonb or (w->'sessionLocal'->>'time') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
   and jsonb_typeof(w->'sessionLocal'->'timeZone')='string' and length(w->'sessionLocal'->>'timeZone')<=60
   and (w->>'windReferenceHeightM')='10'
   and (w->'wind100m'='null'::jsonb or jsonb_typeof(w->'wind100m')='object')
   and (w->'daily'='null'::jsonb or jsonb_typeof(w->'daily')='object')
   and jsonb_typeof(w->'qualityFlags')='array' and jsonb_array_length(w->'qualityFlags')<=20
   and jsonb_typeof(w->'completeness')='number' and (w->>'completeness')::double precision between 0 and 1
   and jsonb_typeof(w->'sourceHash')='string' and length(w->>'sourceHash')<=100
   and (w->>'revision') ~ '^[0-9]+$', false)
 then return false; end if;
 -- scalar condition fields must exist and be jsonb numbers or null (an
 -- omitted key has jsonb_typeof NULL, which must be rejected, not skipped)
 for k in select unnest(array['temperatureC','relativeHumidityPct','surfacePressureHpa','mslPressureHpa','windSpeedMs','windFromDeg','windGustMs','precipitationMm']) loop
   if not (w ? k) or jsonb_typeof(w->k) not in ('number','null') then return false; end if;
 end loop;
 -- quality flags must be short strings
 if exists(select 1 from jsonb_array_elements(w->'qualityFlags') f where jsonb_typeof(f)<>'string' or length(f#>>'{}')>120) then return false; end if;
 if w->'wind100m'<>'null'::jsonb then
   if not ((w->'wind100m') ? 'speedMs') or jsonb_typeof(w->'wind100m'->'speedMs') not in ('number','null')
     or not ((w->'wind100m') ? 'fromDeg') or jsonb_typeof(w->'wind100m'->'fromDeg') not in ('number','null') then return false; end if;
 end if;
 -- same key-existence contract for the optional daily aggregates
 if w->'daily'<>'null'::jsonb then
   for k in select unnest(array['minTempC','maxTempC','meanTempC','totalPrecipitationMm','meanWindSpeedMs','dominantWindFromDeg','meanSurfacePressureHpa']) loop
     if not ((w->'daily') ? k) or jsonb_typeof(w->'daily'->k) not in ('number','null') then return false; end if;
   end loop;
 end if;
 return true;
exception when others then return false;
end $$;

-- Idempotent upsert: null revision creates (revision 0); an integer revision
-- must match the stored one and is bumped by one. One dataset bump per write.
create function private.save_session_weather(p_snapshot jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid:=private.lock_owner();
 sid uuid;
 existing public.session_weather%rowtype;
 saved jsonb;
begin
 if not coalesce(jsonb_typeof(p_snapshot)='object' and jsonb_typeof(p_snapshot->'sessionId')='string' and (p_snapshot->>'sessionId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$', false) then raise exception 'Invalid weather snapshot'; end if;
 sid:=(p_snapshot->>'sessionId')::uuid;
 if not exists(select 1 from public.sessions where owner_id=u and id=sid) then raise exception 'Unknown session'; end if;
 if p_snapshot->'revision'='null'::jsonb then
   if not private.valid_weather_snapshot(jsonb_set(p_snapshot,'{revision}','0'::jsonb)) then raise exception 'Invalid weather snapshot'; end if;
   if exists(select 1 from public.session_weather where owner_id=u and session_id=sid) then raise exception 'Weather conflict'; end if;
   saved:=jsonb_set(p_snapshot,'{revision}','0'::jsonb);
   insert into public.session_weather values(sid,u,saved);
 elsif (p_snapshot->>'revision') ~ '^[0-9]+$' and private.valid_weather_snapshot(p_snapshot) then
   select * into existing from public.session_weather where owner_id=u and session_id=sid for update;
   if not found or existing.data->>'revision'<>p_snapshot->>'revision' then raise exception 'Weather conflict'; end if;
   saved:=jsonb_set(p_snapshot,'{revision}',to_jsonb((existing.data->>'revision')::integer+1));
   update public.session_weather set data=saved where owner_id=u and session_id=sid;
 else
   raise exception 'Invalid weather snapshot';
 end if;
 perform private.bump(u);
 return saved;
end $$;
revoke all on function private.valid_weather_snapshot(jsonb),private.save_session_weather(jsonb) from public, anon, authenticated;
grant execute on function private.valid_weather_snapshot(jsonb),private.save_session_weather(jsonb) to authenticated;
create function public.save_session_weather(p_snapshot jsonb) returns jsonb language sql security invoker set search_path='' as $$ select private.save_session_weather(p_snapshot) $$;
revoke all on function public.save_session_weather(jsonb) from public, anon;
grant execute on function public.save_session_weather(jsonb) to authenticated;

-- Keep the existing paging implementation in place and add the new collection.
alter function private.dataset_page(text,integer,integer) rename to dataset_page_before_session_weather;
create or replace function private.dataset_page(p_table text,p_offset integer,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=private.owner(); result jsonb;
begin
  if p_table='sessionWeather' then
    if p_offset is null or p_limit is null or p_offset<0 or p_limit not between 1 and 1000 then raise exception 'Invalid page'; end if;
    select coalesce(jsonb_agg(x.data order by x.session_id),'[]') into result
      from (select session_id,data from public.session_weather where owner_id=u order by session_id offset p_offset limit p_limit) x;
    return result;
  end if;
  return private.dataset_page_before_session_weather(p_table,p_offset,p_limit);
end $$;

-- Keep the existing restore implementation in place and restore weather
-- snapshots after the sessions they reference.
alter function private.restore_backup(jsonb) rename to restore_backup_before_session_weather;
revoke all on function private.restore_backup_before_session_weather(jsonb) from public, anon, authenticated;
create or replace function private.restore_backup(p_dataset jsonb) returns void language plpgsql security definer set search_path='' as $$
declare u uuid:=private.lock_owner(); w jsonb; sid uuid;
begin
  if exists(select 1 from public.session_weather where owner_id=u) then raise exception 'Restore requires empty dataset'; end if;
  if p_dataset ? 'sessionWeather' and not coalesce(jsonb_typeof(p_dataset->'sessionWeather')='array' and jsonb_array_length(p_dataset->'sessionWeather')<=20000,false) then raise exception 'Invalid backup session weather'; end if;
  perform private.restore_backup_before_session_weather(p_dataset);
  if p_dataset ? 'sessionWeather' then
    if (select count(distinct (value->>'sessionId')) from jsonb_array_elements(p_dataset->'sessionWeather'))<>(select count(*) from jsonb_array_elements(p_dataset->'sessionWeather')) then raise exception 'Invalid backup session weather'; end if;
    for w in select value from jsonb_array_elements(p_dataset->'sessionWeather') loop
      sid:=(w->>'sessionId')::uuid;
      if not exists(select 1 from public.sessions where owner_id=u and id=sid) then raise exception 'Invalid backup session weather'; end if;
      if not private.valid_weather_snapshot(w) then raise exception 'Invalid backup session weather'; end if;
      insert into public.session_weather values(sid,u,w);
    end loop;
  end if;
end $$;
