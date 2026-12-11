-- A1.1: bind weather writes to the session metadata they were sampled for.
--
-- A snapshot is only meaningful while the session's date, time and recognized
-- venue are unchanged. The client marks such snapshots stale and re-enriches
-- them, but the write itself must also be safe against stale in-flight results:
-- save_session_weather now rejects any snapshot whose sessionLocal/venueId no
-- longer match the current session row ('Weather conflict'), in addition to the
-- existing per-snapshot revision check. Snapshots gain an optional venueId
-- field (older snapshots and backups without it stay valid).
--
-- Deployment (owner action, database-first release order): apply to hosted
-- Supabase BEFORE merging the client that sends venueId, e.g.
--   supabase link --project-ref <ref> && supabase db push
-- or via the dashboard SQL editor. Local: `npx supabase migration up`.
-- This migration is additive/replacement-only: no rows are rewritten, and
-- restore of older backups (snapshots without venueId) keeps working because
-- the field is optional in validation and the binding check applies only to
-- RPC writes, not to restore.

-- Optional venueId on snapshots: null or a registry slug. Legacy snapshots
-- (key absent) remain valid.
create or replace function private.valid_weather_snapshot(w jsonb) returns boolean language plpgsql immutable set search_path='' as $$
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
   and (coalesce(w->'venueId','null'::jsonb)='null'::jsonb or (jsonb_typeof(w->'venueId')='string' and (w->>'venueId') ~ '^[a-z0-9][a-z0-9-]{0,59}$'))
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

-- Idempotent upsert bound to the session metadata: null revision creates
-- (revision 0); an integer revision must match the stored one and is bumped by
-- one. One dataset bump per write. NEW: the snapshot's sessionLocal
-- date/time and venueId must equal the session row's current values, so a
-- stale in-flight result for an edited session is rejected ('Weather
-- conflict') instead of overwriting with weather sampled for old inputs.
create or replace function private.save_session_weather(p_snapshot jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid:=private.lock_owner();
 sid uuid;
 existing public.session_weather%rowtype;
 saved jsonb;
begin
 if not coalesce(jsonb_typeof(p_snapshot)='object' and jsonb_typeof(p_snapshot->'sessionId')='string' and (p_snapshot->>'sessionId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$', false) then raise exception 'Invalid weather snapshot'; end if;
 sid:=(p_snapshot->>'sessionId')::uuid;
 if not exists(select 1 from public.sessions where owner_id=u and id=sid) then raise exception 'Unknown session'; end if;
 -- Input binding: reject snapshots sampled for session metadata that no
 -- longer matches the session row (concurrent date/time/venue edit).
 if not exists(
   select 1 from public.sessions s
   where s.owner_id=u and s.id=sid
     and s.data->>'date' = p_snapshot->'sessionLocal'->>'date'
     and coalesce(s.data->>'time','') = coalesce(p_snapshot->'sessionLocal'->>'time','')
     and coalesce(s.data->>'venueId','') = coalesce(p_snapshot->>'venueId','')
 ) then raise exception 'Weather conflict: session metadata changed since the request'; end if;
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
