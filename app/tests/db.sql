\set ON_ERROR_STOP on
begin;
create function pg_temp.assert_true(b boolean, msg text) returns void language plpgsql as $$ begin if not coalesce(b,false) then raise exception 'assertion failed: %',msg; end if; end $$;
create function pg_temp.measurements(carry jsonb) returns jsonb language sql as $$ select jsonb_object_agg(k,case when k='carryRange' then carry else 'null'::jsonb end) from unnest(array['carryRange','flatCarryRange','carryPremium','flatCarryPremium','totalRange','flatTotalRange','totalPremium','flatTotalPremium','apexRange','apexPremium','speedRange','speedPremium','launchRange','launchPremium','launchDirection','fromCentre','curve','proximity','target','strokesGained']) k $$;
create function pg_temp.input() returns jsonb language sql as $$ select jsonb_build_object('filename','synthetic.csv','date','2026-11-16','time',null,'venue','','notes','','confirmedFull',true,'allowSameDay',false,'preview',jsonb_build_object('originalBase64',encode(convert_to(E'Shot #,Club,Carry Dist. Range (m)\n1,7i,0\n2,PW,','utf8'),'base64'),'fileHash',encode(extensions.digest(convert_to(E'Shot #,Club,Carry Dist. Range (m)\n1,7i,0\n2,PW,','utf8'),'sha256'),'hex'),'contentHash',encode(extensions.digest(convert_to('[["Carry Dist. Range (m)","Club","Shot #"],[["0","7i","1"],["","PW","2"]]]','utf8'),'sha256'),'hex'),'headers',jsonb_build_array('Shot #','Club','Carry Dist. Range (m)'),'parserVersion','inrange-1','shots',jsonb_build_array(jsonb_build_object('rowIndex',1,'sourceNumber','1','recordedClub','7i','raw',jsonb_build_object('Club','7i','Shot #','1','Carry Dist. Range (m)','0'),'measurements',pg_temp.measurements('0'::jsonb)),jsonb_build_object('rowIndex',2,'sourceNumber','2','recordedClub','PW','raw',jsonb_build_object('Club','PW','Shot #','2','Carry Dist. Range (m)',''),'measurements',pg_temp.measurements('null'::jsonb))))) $$;
select pg_temp.assert_true(private.canonical_hash(jsonb_build_object('headers',jsonb_build_array('Shot #','Club','Carry Dist. Range (m)','é, "q"','😀',''),'shots',jsonb_build_array(jsonb_build_object('raw',jsonb_build_object('Shot #','1','Club','7i','Carry Dist. Range (m)','0','é, "q"',' space, "quote" 😀 ','😀','x','','y')))))='3da08ca998e072b767b78862874591f18d03f73d20ce3b6390d9c8dcfcd83809','JS canonical UTF-16 and escaping');
select pg_temp.assert_true(not private.valid_shot(jsonb_set(pg_temp.input()->'preview'->'shots'->0,'{measurements}',(pg_temp.input()->'preview'->'shots'->0->'measurements')-'curve')),'missing measurement rejected');
select pg_temp.assert_true(not private.valid_shot(jsonb_set(pg_temp.input()->'preview'->'shots'->0,'{measurements,carryRange}','-1')),'negative carry rejected');
select pg_temp.assert_true(not private.valid_shot(jsonb_set(pg_temp.input()->'preview'->'shots'->0,'{sourceNumber}','"different"')),'source number mismatch rejected');
select pg_temp.assert_true(not private.valid_shot(jsonb_set(pg_temp.input()->'preview'->'shots'->0,'{recordedClub}','"other"')),'club mismatch rejected');
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select pg_temp.assert_true(public.dataset_version()=0,'initial version');
do $$ declare bad jsonb:=pg_temp.input(); begin bad:=jsonb_set(bad,'{preview,originalBase64}',to_jsonb(encode(convert_to('synthetic','utf8'),'base64'))); bad:=jsonb_set(bad,'{preview,fileHash}',to_jsonb(encode(extensions.digest(convert_to('synthetic','utf8'),'sha256'),'hex'))); begin perform public.commit_import(bad); raise exception 'non-CSV accepted'; exception when raise_exception then if sqlerrm='non-CSV accepted' then raise; end if; end; end $$;
select public.commit_import(pg_temp.input());
select pg_temp.assert_true(public.dataset_version()=1,'import version');
select pg_temp.assert_true((public.commit_import(pg_temp.input())->>'duplicate')::boolean,'duplicate');
select pg_temp.assert_true(public.dataset_version()=1,'duplicate version');
do $$ declare i jsonb:=pg_temp.input(); begin i:=jsonb_set(i,'{preview,originalBase64}',to_jsonb(encode(convert_to(E'Shot #,Club,Carry Dist. Range (m)\r\n1,7i,0\r\n2,PW,','utf8'),'base64'))); i:=jsonb_set(i,'{preview,fileHash}',to_jsonb(encode(extensions.digest(convert_to(E'Shot #,Club,Carry Dist. Range (m)\r\n1,7i,0\r\n2,PW,','utf8'),'sha256'),'hex'))); if not (public.commit_import(i)->>'duplicate')::boolean then raise exception 'content duplicate missed'; end if; i:=jsonb_set(i,'{preview,contentHash}',to_jsonb(repeat('f',64))); begin perform public.commit_import(i); raise exception 'invalid content accepted'; exception when raise_exception then if sqlerrm='invalid content accepted' then raise; end if; end; end $$;

select pg_temp.assert_true((select count(*)=2 from jsonb_array_elements(public.dataset_page('shots',0,100))) ,'two shots');
select pg_temp.assert_true((select count(*)=1 from jsonb_array_elements(public.dataset_page('shots',0,100)) s where s->'review'->>'intent'='full') ,'wedge intent');
select pg_temp.assert_true((select count(*)=1 from jsonb_array_elements(public.dataset_page('shots',0,100)) s where s->'measurements'->'carryRange'='0'::jsonb) ,'zero retained');
do $$ begin begin insert into public.sessions values(gen_random_uuid(),auth.uid(),'{}'); raise exception 'direct write allowed'; exception when insufficient_privilege then null; end; end $$;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.assert_true(public.dataset_page('shots',0,100)='[]'::jsonb,'other owner isolation');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
create temp table saved as select jsonb_build_object('version',public.dataset_version(),'sessions',public.dataset_page('sessions',0,100),'shots',public.dataset_page('shots',0,100),'imports',public.dataset_page('imports',0,100),'events',public.dataset_page('events',0,100)) as dataset;
do $$ declare s jsonb; r jsonb; id text; begin s:=public.dataset_page('shots',0,100)->0; id:=s->>'id'; r:=jsonb_set(s->'review','{contact}','"typical"'); perform public.apply_reviews(jsonb_build_array(jsonb_build_object('shotId',id,'expectedRevision',0,'review',r))); if (select revision from public.reviews where shot_id=id::uuid)<>1 then raise exception 'revision'; end if; perform public.undo_reviews(jsonb_build_array(jsonb_build_object('shotId',id,'expectedRevision',1))); if (select revision from public.reviews where shot_id=id::uuid)<>2 then raise exception 'undo revision'; end if; begin perform public.apply_reviews(jsonb_build_array(jsonb_build_object('shotId',id,'expectedRevision',0,'review',r))); raise exception 'stale accepted'; exception when raise_exception then if sqlerrm='stale accepted' then raise; end if; end; end $$;
do $$ declare shots jsonb:=public.dataset_page('shots',0,100); first_shot jsonb:=shots->0; second_shot jsonb:=shots->1; r jsonb:=jsonb_set(first_shot->'review','{contact}','"mishit"'); current_rev integer:=(first_shot->>'revision')::integer; begin
 begin perform public.apply_reviews(jsonb_build_array(jsonb_build_object('shotId',first_shot->>'id','expectedRevision',current_rev,'review',r),jsonb_build_object('shotId',second_shot->>'id','expectedRevision',999,'review',r))); raise exception 'batch accepted'; exception when raise_exception then if sqlerrm='batch accepted' then raise; end if; end;
 if (select revision from public.reviews where shot_id=(first_shot->>'id')::uuid)<>current_rev then raise exception 'batch did not roll back'; end if;
 end $$;
do $$ declare sess jsonb:=public.dataset_page('sessions',0,100)->0; begin perform public.update_session(jsonb_set(sess,'{archived}','true')); if not ((public.dataset_page('sessions',0,100)->0->>'archived')::boolean) then raise exception 'archive failed'; end if; begin perform public.update_session(sess); raise exception 'stale session accepted'; exception when raise_exception then if sqlerrm='stale session accepted' then raise; end if; end; end $$;
-- W0 venue registry: venueId is optional, validated, storable, clearable and restored.
do $$ declare sess jsonb; begin
 sess:=public.dataset_page('sessions',0,100)->0;
 perform public.update_session(jsonb_set(sess,'{venueId}','"cph-driving-range"'));
 if (public.dataset_page('sessions',0,100)->0->>'venueId')<>'cph-driving-range' then raise exception 'venueId not stored'; end if;
 sess:=public.dataset_page('sessions',0,100)->0;
 begin perform public.update_session(jsonb_set(sess,'{venueId}','"Bad ID"')); raise exception 'invalid venueId accepted'; exception when raise_exception then if sqlerrm='invalid venueId accepted' then raise; end if;
 perform public.update_session(jsonb_set(sess,'{venueId}','null'::jsonb));
 if (public.dataset_page('sessions',0,100)->0->'venueId') is distinct from 'null'::jsonb then raise exception 'venueId not cleared'; end if;
 sess:=public.dataset_page('sessions',0,100)->0;
 perform public.update_session(jsonb_set(sess,'{venueId}','"cph-driving-range"'));
end; end $$;
-- W0: legacy sessions whose JSON has no venueId key at all (pre-migration
-- backups) stay valid for update_session; the key must not be required.
do $$ declare sess jsonb; begin
 sess:=(public.dataset_page('sessions',0,100)->0) - 'venueId';
 if sess ? 'venueId' then raise exception 'venueId key present unexpectedly'; end if;
 perform public.update_session(sess);
 if (public.dataset_page('sessions',0,100)->0) ? 'venueId' then raise exception 'venueId key reintroduced'; end if;
 begin perform public.update_session(jsonb_set(sess,'{venueId}','"Bad ID"')); raise exception 'invalid venueId accepted'; exception when raise_exception then if sqlerrm='invalid venueId accepted' then raise; end if; end;
 perform public.update_session(jsonb_set(public.dataset_page('sessions',0,100)->0,'{venueId}','"cph-driving-range"'));
end $$;
-- W0 venueId import validation. Runs as postgres so private.canonical_hash is
-- callable; auth.uid() still comes from the jwt claim, and the positive import
-- uses a dedicated owner so owner 1111 keeps exactly one session (shot_at
-- resolves shots by row index over the caller's sessions, so a second session
-- under owner 1111 would make the later equipment probes flaky).
set local role postgres;
do $$ declare i jsonb; begin
 i:=jsonb_set(pg_temp.input(),'{venueId}','"Bad ID"');
 begin perform public.commit_import(i); raise exception 'import with invalid venueId accepted'; exception when raise_exception then if sqlerrm='import with invalid venueId accepted' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','99999999-9999-4999-8999-999999999999',true);
create temp table venue_import as
with p as (
  select jsonb_set(jsonb_set(jsonb_set(jsonb_set(pg_temp.input()->'preview',
    '{originalBase64}',to_jsonb(encode(convert_to(E'Shot #,Club,Carry Dist. Range (m)\n1,7i,5\n2,PW,','utf8'),'base64'))),
    '{fileHash}',to_jsonb(encode(extensions.digest(convert_to(E'Shot #,Club,Carry Dist. Range (m)\n1,7i,5\n2,PW,','utf8'),'sha256'),'hex'))),
    '{shots,0,raw,Carry Dist. Range (m)}','"5"'),
    '{shots,0,measurements,carryRange}','5') as p
)
select jsonb_set(jsonb_set(jsonb_set(jsonb_set(pg_temp.input(),'{preview}',p),'{date}','"2026-11-17"'),'{venueId}','"cph-driving-range"'),'{preview,contentHash}',to_jsonb(private.canonical_hash(p))) as input from p;
select pg_temp.assert_true((public.commit_import(input)->>'duplicate')='false','distinct export flagged duplicate') from venue_import;
select pg_temp.assert_true((select count(*)=1 from jsonb_array_elements(public.dataset_page('sessions',0,100)) s where s->>'venueId'='cph-driving-range' and s->>'date'='2026-11-17'),'import venueId missing');
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
-- W1 session weather: owner-scoped snapshots with revision-checked upsert.
create function pg_temp.weather_snapshot(sid uuid, rev jsonb) returns jsonb language sql as $$
 select jsonb_build_object(
  'schemaVersion',1,'sessionId',sid,'requestKey','open-meteo|archive-reanalysis|55.64025,12.57255|2026-11-15T23:00:00.000Z|2026-11-17T00:00:00.000Z|vars',
  'provider','open-meteo','sourceKind','archive-reanalysis','sourceDataset','ERA5 / ERA5-Land / ECMWF IFS best-match reanalysis',
  'providerGrid',jsonb_build_object('lat',55.641476,'lon',12.596349,'elevationM',1.0),
  'retrievedAtUtc','2026-12-11T12:00:00.000Z','preliminary',false,'temporalResolutionMin',60,
  'windowUtc',jsonb_build_array('2026-11-15T23:00:00.000Z','2026-11-17T00:00:00.000Z'),
  'method','date-daily','observationTimeUtc',null,
  'sessionLocal',jsonb_build_object('date','2026-11-16','time',null,'timeZone','Europe/Copenhagen'),
  'venueId','cph-driving-range',
  'temperatureC',4.2,'relativeHumidityPct',88,'surfacePressureHpa',1039.4,'mslPressureHpa',1039.5,
  'windSpeedMs',1.74,'windFromDeg',288,'windGustMs',4.3,'precipitationMm',0,'windReferenceHeightM',10,
  'wind100m',jsonb_build_object('speedMs',2.29,'fromDeg',290),
  'daily',null,'qualityFlags',jsonb_build_array(),'completeness',1,'sourceHash','0123456789abcdef','revision',rev) $$;
select pg_temp.assert_true(public.dataset_page('sessionWeather',0,100)='[]'::jsonb,'fresh account has no weather');
do $$ declare sid uuid; saved jsonb; begin
 select id into sid from public.sessions where data->>'date'='2026-11-16' limit 1;
 saved:=public.save_session_weather(pg_temp.weather_snapshot(sid,null));
 if (saved->>'revision')<>'0' then raise exception 'weather create revision'; end if;
 if (select count(*) from jsonb_array_elements(public.dataset_page('sessionWeather',0,100)))<>1 then raise exception 'weather not paged'; end if;
 saved:=public.save_session_weather(pg_temp.weather_snapshot(sid,'0'::jsonb));
 if (saved->>'revision')<>'1' then raise exception 'weather update revision'; end if;
 begin perform public.save_session_weather(pg_temp.weather_snapshot(sid,'0'::jsonb)); raise exception 'stale weather accepted'; exception when raise_exception then if sqlerrm='stale weather accepted' then raise; end if; end;
 begin perform public.save_session_weather(pg_temp.weather_snapshot(sid,'5'::jsonb)); raise exception 'unknown revision accepted'; exception when raise_exception then if sqlerrm='unknown revision accepted' then raise; end if; end;
 begin perform public.save_session_weather(jsonb_set(pg_temp.weather_snapshot(sid,null),'{provider}','"other"')); raise exception 'invalid snapshot accepted'; exception when raise_exception then if sqlerrm='invalid snapshot accepted' then raise; end if; end;
 begin perform public.save_session_weather(pg_temp.weather_snapshot(gen_random_uuid(),null)); raise exception 'unknown session accepted'; exception when raise_exception then if sqlerrm='unknown session accepted' then raise; end if; end;
 -- omitted condition fields must be rejected, not skipped (jsonb_typeof of a
 -- missing key is SQL NULL, which previously slipped through the check)
 begin perform public.save_session_weather((pg_temp.weather_snapshot(sid,null)) - 'temperatureC'); raise exception 'omitted scalar accepted'; exception when raise_exception then if sqlerrm='omitted scalar accepted' then raise; end if; end;
 begin perform public.save_session_weather(jsonb_set(pg_temp.weather_snapshot(sid,null),'{wind100m}','{}'::jsonb)); raise exception 'omitted wind100m field accepted'; exception when raise_exception then if sqlerrm='omitted wind100m field accepted' then raise; end if; end;
 begin perform public.save_session_weather(jsonb_set(pg_temp.weather_snapshot(sid,null),'{daily}','{"minTempC":1}'::jsonb)); raise exception 'omitted daily field accepted'; exception when raise_exception then if sqlerrm='omitted daily field accepted' then raise; end if; end;
 -- A1.1 input binding: snapshots whose session inputs no longer match the
 -- session row are rejected as conflicts, so stale in-flight results can
 -- never overwrite weather sampled for old metadata.
 begin perform public.save_session_weather(jsonb_set(pg_temp.weather_snapshot(sid,null),'{venueId}','"other-venue"')); raise exception 'mismatched venueId accepted'; exception when raise_exception then if sqlerrm='mismatched venueId accepted' then raise; end if; end;
 begin perform public.save_session_weather(jsonb_set(pg_temp.weather_snapshot(sid,null),'{sessionLocal,date}','"2026-11-15"')); raise exception 'mismatched date accepted'; exception when raise_exception then if sqlerrm='mismatched date accepted' then raise; end if; end;
 begin perform public.save_session_weather(jsonb_set(pg_temp.weather_snapshot(sid,null),'{sessionLocal,time}','"16:00"')); raise exception 'mismatched time accepted'; exception when raise_exception then if sqlerrm='mismatched time accepted' then raise; end if; end;
 begin perform public.save_session_weather((pg_temp.weather_snapshot(sid,null)) - 'venueId'); raise exception 'unbound venueId accepted'; exception when raise_exception then if sqlerrm='unbound venueId accepted' then raise; end if; end;
 begin perform public.save_session_weather(jsonb_set(pg_temp.weather_snapshot(sid,null),'{venueId}','null'::jsonb)); raise exception 'null venueId accepted for venue session'; exception when raise_exception then if sqlerrm='null venueId accepted for venue session' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.assert_true(public.dataset_page('sessionWeather',0,100)='[]'::jsonb,'weather owner isolation');
select pg_temp.assert_true(not exists(select 1 from public.session_weather where owner_id=auth.uid()),'weather isolation table');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);

update saved set dataset=jsonb_build_object('version',public.dataset_version(),'sessions',public.dataset_page('sessions',0,100),'shots',public.dataset_page('shots',0,100),'imports',public.dataset_page('imports',0,100),'events',public.dataset_page('events',0,100),'sessionWeather',public.dataset_page('sessionWeather',0,100));
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select public.restore_backup(dataset) from saved;
select pg_temp.assert_true(jsonb_array_length(public.dataset_page('shots',0,100))=(select jsonb_array_length(dataset->'shots') from saved),'restore same IDs');
select pg_temp.assert_true((select dataset->'events'=public.dataset_page('events',0,100) from saved),'restore undo markers');
select pg_temp.assert_true((select count(*) from jsonb_array_elements(public.dataset_page('sessions',0,100)) s where s->>'venueId'='cph-driving-range' and s->>'date'='2026-11-16')=1,'restore keeps venueId');
select pg_temp.assert_true((select count(*) from jsonb_array_elements(public.dataset_page('sessionWeather',0,100)) w where w->>'provider'='open-meteo' and (w->>'revision')='1')=1,'restore keeps weather snapshot');
do $$ begin begin perform public.restore_backup((select dataset from saved)); raise exception 'nonempty accepted'; exception when raise_exception then if sqlerrm='nonempty accepted' then raise; end if; end; end $$;

-- Roadmap row 3: equipment persistence. Owner A keeps its imported dataset; owner C
-- is a second seeded account; owners D/E/F are empty restore targets. All writes are
-- rolled back with the surrounding transaction.
create function pg_temp.must_fail(p_sql text, expected_message text default null) returns void language plpgsql as $$
begin
 begin execute p_sql;
 exception when others then
  if expected_message is not null and sqlerrm<>expected_message then raise; end if;
  return;
 end;
 raise exception 'expected rejection: %',p_sql;
end $$;
create function pg_temp.shot_at(row_index integer) returns jsonb language sql as $$
 select shot from jsonb_array_elements(public.dataset_page('shots',0,100)) shot
 where (shot->>'rowIndex')::integer = row_index
$$;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
create temp table eq_ctx(owner text primary key, session_id text, shot_1 text, shot_2 text);
insert into eq_ctx select 'A',pg_temp.shot_at(1)->>'sessionId',pg_temp.shot_at(1)->>'id',pg_temp.shot_at(2)->>'id';
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select pg_temp.assert_true(public.dataset_page('equipment',0,100)='[]'::jsonb,'fresh account has no equipment');
select pg_temp.assert_true(public.dataset_page('equipmentAssignments',0,100)='[]'::jsonb,'fresh account has no assignments');
select public.commit_import(pg_temp.input());
insert into eq_ctx select 'C',pg_temp.shot_at(1)->>'sessionId',pg_temp.shot_at(1)->>'id',pg_temp.shot_at(2)->>'id';

-- Create equipment: nullable optionals, initial revision, same label twice, one bump per write.
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $$ declare v0 bigint:=public.dataset_version(); e jsonb; begin
 perform public.save_equipment(jsonb_build_object('id','aaaaaaaa-0000-4000-8000-000000000001','inrangeLabel','7i','name','Lab 7i A','manufacturer',null,'loft',null,'status','in-bag','acquiredOn',null,'retiredOn',null,'revision',null));
 if public.dataset_version()<>v0+1 then raise exception 'equipment create version'; end if;
 perform public.save_equipment(jsonb_build_object('id','aaaaaaaa-0000-4000-8000-000000000002','inrangeLabel','7i','name','Lab 7i B','manufacturer','Mizuno','loft',null,'status','in-bag','acquiredOn','2025-01-01','retiredOn',null,'revision',null));
 if public.dataset_version()<>v0+2 then raise exception 'second equipment create version'; end if;
 select value into e from jsonb_array_elements(public.dataset_page('equipment',0,100)) value where value->>'id'='aaaaaaaa-0000-4000-8000-000000000001';
 if e is null then raise exception 'equipment missing from snapshot'; end if;
 if e->>'inrangeLabel'<>'7i' or e->>'name'<>'Lab 7i A' or e->>'status'<>'in-bag' then raise exception 'equipment snapshot fields'; end if;
 if e->'manufacturer' is distinct from 'null'::jsonb or e->'loft' is distinct from 'null'::jsonb or e->'acquiredOn' is distinct from 'null'::jsonb or e->'retiredOn' is distinct from 'null'::jsonb then raise exception 'nullable optionals'; end if;
 if e->>'revision' !~ '^[0-9]+$' then raise exception 'equipment revision'; end if;
 if (select count(*) from jsonb_array_elements(public.dataset_page('equipment',0,100)) value where value->>'inrangeLabel'='7i')<2 then raise exception 'same label twice rejected'; end if;
 perform pg_temp.must_fail(format('select public.save_equipment(%L::jsonb)',jsonb_set(e,'{revision}','null')), 'Equipment conflict');
 if public.dataset_version()<>v0+2 then raise exception 'rejected duplicate equipment bumped version'; end if;
end $$;

-- Metadata update, retirement, stale-revision rejection without mutation or bump.
do $$ declare e jsonb; u jsonb; rev integer; v0 bigint; begin
 select value into e from jsonb_array_elements(public.dataset_page('equipment',0,100)) value where value->>'id'='aaaaaaaa-0000-4000-8000-000000000001';
 rev:=(e->>'revision')::integer; v0:=public.dataset_version();
 perform public.save_equipment(jsonb_build_object('id',e->>'id','inrangeLabel',e->>'inrangeLabel','name',e->>'name','manufacturer',e->'manufacturer','loft',e->'loft','status','retired','acquiredOn','2025-01-01','retiredOn','2026-02-01','revision',rev));
 if public.dataset_version()<>v0+1 then raise exception 'equipment update version'; end if;
 select value into u from jsonb_array_elements(public.dataset_page('equipment',0,100)) value where value->>'id'=e->>'id';
 if u->>'status'<>'retired' or u->>'retiredOn'<>'2026-02-01' or (u->>'revision')::integer<>rev+1 then raise exception 'equipment update fields'; end if;
 v0:=public.dataset_version();
 perform pg_temp.must_fail(format('select public.save_equipment(%L::jsonb)',jsonb_build_object('id',e->>'id','inrangeLabel',e->>'inrangeLabel','name',e->>'name','manufacturer',e->'manufacturer','loft',e->'loft','status','in-bag','acquiredOn',e->'acquiredOn','retiredOn',e->'retiredOn','revision',rev)));
 if public.dataset_version()<>v0 then raise exception 'stale equipment bumped version'; end if;
 select value into u from jsonb_array_elements(public.dataset_page('equipment',0,100)) value where value->>'id'=e->>'id';
 if u->>'status'<>'retired' then raise exception 'stale equipment mutated state'; end if;
end $$;

-- Assign, verify assignment snapshot, clear with null equipmentId.
do $$ declare v0 bigint; sid text; shot text; eid text; begin
 select session_id,shot_1 into sid,shot from eq_ctx where owner='A';
 select value->>'id' into eid from jsonb_array_elements(public.dataset_page('equipment',0,100)) value where value->>'id'='aaaaaaaa-0000-4000-8000-000000000002';
 v0:=public.dataset_version();
 perform public.assign_equipment(jsonb_build_object('expectedVersion',v0,'sessionId',sid,'clubLabel','7i','equipmentId',eid,'shotIds',jsonb_build_array(shot)));
 if public.dataset_version()<>v0+1 then raise exception 'assignment version'; end if;
 if not exists(select 1 from jsonb_array_elements(public.dataset_page('equipmentAssignments',0,100)) value where value->>'shotId'=shot and value->>'equipmentId'=eid and value->>'clubLabel'='7i') then raise exception 'assignment missing from snapshot'; end if;
 v0:=public.dataset_version();
 perform public.assign_equipment(jsonb_build_object('expectedVersion',v0,'sessionId',sid,'clubLabel','7i','equipmentId',null,'shotIds',jsonb_build_array(shot)));
 if public.dataset_version()<>v0+1 then raise exception 'assignment clear version'; end if;
 if exists(select 1 from jsonb_array_elements(public.dataset_page('equipmentAssignments',0,100)) value where value->>'shotId'=shot) then raise exception 'clear left assignment'; end if;
 v0:=public.dataset_version();
 perform pg_temp.must_fail(format('select public.assign_equipment(%L::jsonb)',jsonb_build_object(
   'expectedVersion',v0,'sessionId',sid,'clubLabel','PW','equipmentId',eid,'shotIds',jsonb_build_array(pg_temp.shot_at(2)->>'id')
 )), 'Equipment label conflict');
 if public.dataset_version()<>v0 then raise exception 'rejected equipment label bumped version'; end if;
end $$;

-- Stale preview rejected; a batch containing a foreign shot fails atomically.
do $$ declare v0 bigint; sid text; s1 text; before_count integer; eid text; begin
 select session_id,shot_1 into sid,s1 from eq_ctx where owner='A';
 select value->>'id' into eid from jsonb_array_elements(public.dataset_page('equipment',0,100)) value where value->>'id'='aaaaaaaa-0000-4000-8000-000000000002';
 v0:=public.dataset_version();
 perform pg_temp.must_fail(format('select public.assign_equipment(%L::jsonb)',jsonb_build_object('expectedVersion',v0-1,'sessionId',sid,'clubLabel','7i','equipmentId',eid,'shotIds',jsonb_build_array(s1))));
 if public.dataset_version()<>v0 then raise exception 'stale assignment bumped version'; end if;
 before_count:=(select count(*) from jsonb_array_elements(public.dataset_page('equipmentAssignments',0,100)) value);
 perform pg_temp.must_fail(format('select public.assign_equipment(%L::jsonb)',jsonb_build_object('expectedVersion',v0,'sessionId',sid,'clubLabel','7i','equipmentId',eid,'shotIds',jsonb_build_array(s1,(select shot_1 from eq_ctx where owner='C')))));
 perform pg_temp.must_fail(format('select public.assign_equipment(%L::jsonb)',jsonb_build_object('expectedVersion',v0,'sessionId',sid,'clubLabel','7i','equipmentId',eid,'shotIds',jsonb_build_array(s1,(select shot_2 from eq_ctx where owner='A')))));
 if public.dataset_version()<>v0 then raise exception 'failed assignment bumped version'; end if;
 if (select count(*) from jsonb_array_elements(public.dataset_page('equipmentAssignments',0,100)) value)<>before_count then raise exception 'assignment did not roll back'; end if;
 if exists(select 1 from jsonb_array_elements(public.dataset_page('equipmentAssignments',0,100)) value where value->>'shotId'=s1) then raise exception 'partial assignment persisted'; end if;
end $$;

-- Deterministic paging of both equipment collections inside the snapshot.
do $$ declare sid text; s1 text; s2 text; eid text; full_eq jsonb; full_as jsonb; second_shot jsonb:=pg_temp.shot_at(2); v0 bigint; begin
 select session_id,shot_1,shot_2 into sid,s1,s2 from eq_ctx where owner='A';
 select value->>'id' into eid from jsonb_array_elements(public.dataset_page('equipment',0,100)) value where value->>'id'='aaaaaaaa-0000-4000-8000-000000000002';
 perform public.save_equipment(jsonb_build_object('id','aaaaaaaa-0000-4000-8000-000000000003','inrangeLabel','PW','name','Lab PW','manufacturer',null,'loft',null,'status','in-bag','acquiredOn',null,'retiredOn',null,'revision',null));
 perform public.apply_reviews(jsonb_build_array(jsonb_build_object(
   'shotId',s2,'expectedRevision',(second_shot->>'revision')::integer,
   'review',jsonb_set(second_shot->'review','{club}',jsonb_build_object('kind','corrected','club','7i'))
 )));
 v0:=public.dataset_version();
 perform public.assign_equipment(jsonb_build_object('expectedVersion',v0,'sessionId',sid,'clubLabel','7i','equipmentId',eid,'shotIds',jsonb_build_array(s1,s2)));
 if public.dataset_version()<>v0+1 then raise exception 'batch assignment version'; end if;
 full_eq:=public.dataset_page('equipment',0,100);
 if jsonb_array_length(full_eq)<>3 then raise exception 'equipment count'; end if;
 if (public.dataset_page('equipment',0,1)||public.dataset_page('equipment',1,1)||public.dataset_page('equipment',2,1)) is distinct from full_eq then raise exception 'equipment paging not deterministic'; end if;
 full_as:=public.dataset_page('equipmentAssignments',0,100);
 if jsonb_array_length(full_as)<>2 then raise exception 'assignment count'; end if;
 if (public.dataset_page('equipmentAssignments',0,1)||public.dataset_page('equipmentAssignments',1,1)) is distinct from full_as then raise exception 'assignment paging not deterministic'; end if;
end $$;

-- Direct writes to the public tables are not granted; RLS keeps readers owner-scoped.
do $$ begin
 begin insert into public.equipment default values; raise exception 'equipment insert allowed'; exception when insufficient_privilege then null; end;
 begin delete from public.equipment; raise exception 'equipment delete allowed'; exception when insufficient_privilege then null; end;
 begin insert into public.equipment_assignments default values; raise exception 'assignment insert allowed'; exception when insufficient_privilege then null; end;
 begin delete from public.equipment_assignments; raise exception 'assignment delete allowed'; exception when insufficient_privilege then null; end;
end $$;

-- Wrong-owner references: equipment, session and shot ids must all belong to the caller.
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
do $$ declare v0 bigint:=public.dataset_version(); sid_c text; shot_c text; sid_a text; shot_a text; eid_c text; eid_a text:='aaaaaaaa-0000-4000-8000-000000000002'; begin
 select session_id,shot_1 into sid_c,shot_c from eq_ctx where owner='C';
 select session_id,shot_1 into sid_a,shot_a from eq_ctx where owner='A';
 perform public.save_equipment(jsonb_build_object('id','cccccccc-0000-4000-8000-000000000001','inrangeLabel','7i','name','Lab 7i C','manufacturer',null,'loft',null,'status','in-bag','acquiredOn',null,'retiredOn',null,'revision',null));
 select value->>'id' into eid_c from jsonb_array_elements(public.dataset_page('equipment',0,100)) value where value->>'id'='cccccccc-0000-4000-8000-000000000001';
 if exists(select 1 from jsonb_array_elements(public.dataset_page('equipment',0,100)) value where value->>'id'=eid_a) then raise exception 'cross-owner equipment visible'; end if;
 perform pg_temp.must_fail(format('select public.assign_equipment(%L::jsonb)',jsonb_build_object('expectedVersion',public.dataset_version(),'sessionId',sid_c,'clubLabel','7i','equipmentId',eid_a,'shotIds',jsonb_build_array(shot_c))));
 perform pg_temp.must_fail(format('select public.assign_equipment(%L::jsonb)',jsonb_build_object('expectedVersion',public.dataset_version(),'sessionId',sid_a,'clubLabel','7i','equipmentId',eid_c,'shotIds',jsonb_build_array(shot_c))));
 perform pg_temp.must_fail(format('select public.assign_equipment(%L::jsonb)',jsonb_build_object('expectedVersion',public.dataset_version(),'sessionId',sid_c,'clubLabel','7i','equipmentId',eid_c,'shotIds',jsonb_build_array(shot_a))));
 perform pg_temp.must_fail(format('select public.save_equipment(%L::jsonb)',jsonb_build_object('id',eid_a,'inrangeLabel','7i','name','hijack','manufacturer',null,'loft',null,'status','in-bag','acquiredOn',null,'retiredOn',null,'revision',0)));
 if public.dataset_version()<>v0+1 then raise exception 'isolation probes mutated version'; end if;
 if exists(select 1 from jsonb_array_elements(public.dataset_page('equipmentAssignments',0,100)) value) then raise exception 'isolation probe created assignment'; end if;
 if (select count(*) from public.equipment)<>1 or exists(select 1 from public.equipment_assignments) then raise exception 'direct select leaked another owner'; end if;
end $$;

-- Check the foreign keys independently of RPC validation and RLS.
reset role;
do $$ declare owner_c uuid:='33333333-3333-4333-8333-333333333333'; begin
 begin
  insert into public.equipment_assignments(shot_id,owner_id,equipment_id,club_label)
  values((select shot_1::uuid from eq_ctx where owner='C'),owner_c,'aaaaaaaa-0000-4000-8000-000000000002','7i');
  raise exception 'cross-owner equipment foreign key accepted';
 exception when foreign_key_violation then null; end;
 begin
  insert into public.equipment_assignments(shot_id,owner_id,equipment_id,club_label)
  values((select shot_1::uuid from eq_ctx where owner='A'),owner_c,'cccccccc-0000-4000-8000-000000000001','7i');
  raise exception 'cross-owner shot foreign key accepted';
 exception when foreign_key_violation then null; end;
end $$;
set local role authenticated;

-- Keep the original assignment after a later club correction creates a mismatch.
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $$ declare s jsonb:=pg_temp.shot_at(1); begin
 perform public.apply_reviews(jsonb_build_array(jsonb_build_object(
   'shotId',s->>'id','expectedRevision',(s->>'revision')::integer,
   'review',jsonb_set(s->'review','{club}',jsonb_build_object('kind','corrected','club','PW'))
 )));
 if not exists(select 1 from jsonb_array_elements(public.dataset_page('equipmentAssignments',0,100)) value where value->>'shotId'=s->>'id' and value->>'clubLabel'='7i') then raise exception 'mismatched assignment not retained'; end if;
end $$;

-- Snapshot both backup shapes from owner A: v1 without equipment arrays, v2 with them.
create temp table eq_backup as select
 jsonb_build_object('version',public.dataset_version(),'sessions',public.dataset_page('sessions',0,100),'shots',public.dataset_page('shots',0,100),'imports',public.dataset_page('imports',0,100),'events',public.dataset_page('events',0,100)) as v1,
 jsonb_build_object('version',public.dataset_version(),'sessions',public.dataset_page('sessions',0,100),'shots',public.dataset_page('shots',0,100),'imports',public.dataset_page('imports',0,100),'events',public.dataset_page('events',0,100),'equipment',public.dataset_page('equipment',0,100),'equipmentAssignments',public.dataset_page('equipmentAssignments',0,100)) as v2;

-- v1 restore: empty equipment collections, original IDs and CSV provenance intact.
select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',true);
select public.restore_backup(v1) from eq_backup;
do $$ declare b jsonb; begin select v1 into b from eq_backup;
 perform pg_temp.assert_true(public.dataset_page('equipment',0,100)='[]'::jsonb,'v1 restore equipment empty');
 perform pg_temp.assert_true(public.dataset_page('equipmentAssignments',0,100)='[]'::jsonb,'v1 restore assignments empty');
 perform pg_temp.assert_true(b->'sessions'=public.dataset_page('sessions',0,100),'v1 restore sessions');
 perform pg_temp.assert_true(b->'shots'=public.dataset_page('shots',0,100),'v1 restore shot IDs');
 perform pg_temp.assert_true(b->'imports'=public.dataset_page('imports',0,100),'v1 restore CSV provenance');
 perform pg_temp.assert_true(b->'events'=public.dataset_page('events',0,100),'v1 restore events');
end $$;

-- v2 restore: equipment, assignments and the awaiting-review mismatch round-trip.
select set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555555',true);
select public.restore_backup(v2) from eq_backup;
do $$ declare b jsonb; begin select v2 into b from eq_backup;
 perform pg_temp.assert_true(b->'equipment'=public.dataset_page('equipment',0,100),'v2 restore equipment');
 perform pg_temp.assert_true(b->'equipmentAssignments'=public.dataset_page('equipmentAssignments',0,100),'v2 restore assignments');
 perform pg_temp.assert_true(b->'shots'=public.dataset_page('shots',0,100),'v2 restore shots');
 perform pg_temp.assert_true(b->'imports'=public.dataset_page('imports',0,100),'v2 restore CSV provenance');
 if not exists(select 1 from jsonb_array_elements(public.dataset_page('equipmentAssignments',0,100)) a where a->>'clubLabel'='7i' and a->>'shotId'=pg_temp.shot_at(1)->>'id' and pg_temp.shot_at(1)->'review'->'club'->>'club'='PW') then raise exception 'mismatch awaiting review not preserved'; end if;
end $$;

-- A v2 restore rejects tampered shot provenance and rolls back equipment too.
select set_config('request.jwt.claim.sub','77777777-7777-4777-8777-777777777777',true);
do $$ declare b jsonb; begin
 select jsonb_set(v2,'{shots,0,recordedClub}','"different"') into b from eq_backup;
 perform pg_temp.must_fail(format('select public.restore_backup(%L::jsonb)',b));
 select jsonb_set(v2,'{equipment,0,revision}','"0"') into b from eq_backup;
 perform pg_temp.must_fail(format('select public.restore_backup(%L::jsonb)',b));
 perform pg_temp.must_fail('select public.restore_backup((select v2 - ''equipmentAssignments'' from eq_backup))');
 if public.dataset_version()<>0 or public.dataset_page('equipment',0,100)<>'[]'::jsonb or public.dataset_page('sessions',0,100)<>'[]'::jsonb then raise exception 'invalid v2 restore left partial state'; end if;
end $$;

-- An account holding only equipment is not empty for restore.
select set_config('request.jwt.claim.sub','66666666-6666-4666-8666-666666666666',true);
do $$ declare v0 bigint; begin
 perform public.save_equipment(jsonb_build_object('id','ffffffff-0000-4000-8000-000000000001','inrangeLabel','7i','name','Lab only','manufacturer',null,'loft',null,'status','in-bag','acquiredOn',null,'retiredOn',null,'revision',null));
 v0:=public.dataset_version();
 perform pg_temp.must_fail('select public.restore_backup((select v1 from eq_backup))');
 if public.dataset_version()<>v0 then raise exception 'rejected restore bumped version'; end if;
 perform pg_temp.assert_true(public.dataset_page('equipment',0,100)<>'[]'::jsonb,'equipment-only account lost equipment');
end $$;

-- A restored club at the revision limit reports the limit without writing.
select set_config('request.jwt.claim.sub','77777777-7777-4777-8777-777777777777',true);
do $$ declare club jsonb; v0 bigint; begin
 perform public.restore_backup((select jsonb_set(v2,'{equipment,0,revision}','2147483647') from eq_backup));
 club:=public.dataset_page('equipment',0,1)->0;
 v0:=public.dataset_version();
 begin
  perform public.save_equipment(jsonb_set(club,'{name}','"Revised"'));
  raise exception 'equipment revision limit write accepted';
 exception when raise_exception then
  if sqlerrm<>'Equipment revision limit reached' then raise; end if;
 end;
 if public.dataset_version()<>v0 or public.dataset_page('equipment',0,1)->0 is distinct from club then raise exception 'revision limit write mutated data'; end if;
end $$;

-- User-entered reference values (roadmap §7.5 personal references): owner-scoped,
-- revisioned, one per club+metric (case-insensitive club), separate from shots.
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select pg_temp.assert_true(public.dataset_page('userReferenceValues',0,100)='[]'::jsonb,'fresh account has no reference values');
do $$ declare v0 bigint; r jsonb; rev integer; begin
 v0:=public.dataset_version();
 r:=public.save_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000001','club','7i','metric','carry','valueM',142,'note','Fitting session','revision',null));
 if public.dataset_version()<>v0+1 then raise exception 'reference create version'; end if;
 if r->>'revision'<>'0' then raise exception 'reference create revision'; end if;
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000002','club','7i','metric','carry','valueM',0,'note',null,'revision',null)),'Invalid reference value');
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000002','club','7i','metric','launch','valueM',10,'note',null,'revision',null)),'Invalid reference value');
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000002','club','7i','metric','carry','valueM',600,'note',null,'revision',null)),'Invalid reference value');
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id','not-a-uuid','club','7i','metric','carry','valueM',142,'note',null,'revision',null)),'Invalid reference value');
 if public.dataset_version()<>v0+1 then raise exception 'invalid reference bumped version'; end if;
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000002','club','7I','metric','carry','valueM',140,'note',null,'revision',null)),'Reference value conflict');
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000002','club',' 7i ','metric','carry','valueM',140,'note',null,'revision',null)),'Reference value conflict');
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_set(r,'{revision}','null')),'Reference value conflict');
 perform public.save_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000003','club','7i','metric','total','valueM',165,'note',null,'revision',null));
 -- Labels are stored trimmed so snapshots, backups and the unique index agree.
 declare pw jsonb; begin
  pw:=public.save_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000004','club',' PW ','metric','carry','valueM',120,'note',null,'revision',null));
  if pw->>'club'<>'PW' then raise exception 'reference club not trimmed'; end if;
 end;
 if exists(select 1 from jsonb_array_elements(public.dataset_page('userReferenceValues',0,100)) v where v->>'club'<>btrim(v->>'club')) then raise exception 'untrimmed club in snapshot'; end if;
 rev:=(r->>'revision')::integer;
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id',r->>'id','club','7i','metric','carry','valueM',150,'note',null,'revision',rev+5)),'Reference value conflict');
 v0:=public.dataset_version();
 r:=public.save_reference_value(jsonb_build_object('id',r->>'id','club','7i','metric','carry','valueM',150,'note','Updated','revision',rev));
 if public.dataset_version()<>v0+1 then raise exception 'reference update version'; end if;
 if (r->>'revision')::integer<>rev+1 or r->>'valueM'<>'150' or r->>'note'<>'Updated' then raise exception 'reference update fields'; end if;
 if jsonb_array_length(public.dataset_page('userReferenceValues',0,100))<>3 then raise exception 'reference count'; end if;
 if (public.dataset_page('userReferenceValues',0,1)||public.dataset_page('userReferenceValues',1,1)||public.dataset_page('userReferenceValues',2,1)) is distinct from public.dataset_page('userReferenceValues',0,100) then raise exception 'reference paging not deterministic'; end if;
 v0:=public.dataset_version();
 perform public.delete_reference_value((r->>'id')::uuid,(r->>'revision')::integer);
 if public.dataset_version()<>v0+1 then raise exception 'reference delete version'; end if;
 if jsonb_array_length(public.dataset_page('userReferenceValues',0,100))<>2 then raise exception 'reference delete count'; end if;
 perform pg_temp.must_fail(format('select public.delete_reference_value(%L::uuid,%s)',r->>'id',(r->>'revision')::integer),'Reference value conflict');
end $$;

-- A9: delete requires the expected revision — a stale tab cannot remove a newer edit.
do $$ declare v0 bigint; r jsonb; rev integer; begin
 r:=public.save_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000010','club','5i','metric','carry','valueM',135,'note',null,'revision',null));
 rev:=(r->>'revision')::integer;
 r:=public.save_reference_value(jsonb_set(jsonb_set(r,'{valueM}','138'),'{revision}',to_jsonb(rev)));
 rev:=(r->>'revision')::integer;
 v0:=public.dataset_version();
 perform pg_temp.must_fail(format('select public.delete_reference_value(%L::uuid,%s)',r->>'id',rev-1),'Reference value conflict');
 if public.dataset_version()<>v0 then raise exception 'stale reference delete bumped version'; end if;
 if not exists(select 1 from jsonb_array_elements(public.dataset_page('userReferenceValues',0,100)) v where v->>'id'=r->>'id') then raise exception 'stale reference delete removed the row'; end if;
 perform public.delete_reference_value((r->>'id')::uuid,rev);
 if public.dataset_version()<>v0+1 then raise exception 'reference delete version'; end if;
 if exists(select 1 from jsonb_array_elements(public.dataset_page('userReferenceValues',0,100)) v where v->>'id'=r->>'id') then raise exception 'reference delete left the row'; end if;
 perform pg_temp.must_fail(format('select public.delete_reference_value(%L::uuid,%s)',r->>'id',rev),'Reference value conflict');
 -- Unknown club labels are rejected at the database boundary, matching the form.
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000011','club','unknown','metric','carry','valueM',140,'note',null,'revision',null)),'Invalid reference value');
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000011','club','?','metric','carry','valueM',140,'note',null,'revision',null)),'Invalid reference value');
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000011','club','--','metric','carry','valueM',140,'note',null,'revision',null)),'Invalid reference value');
end $$;

-- C1: reference metadata — basis/source are accepted when valid, rejected when
-- not, and legacy rows without the fields remain valid (treated as unknown).
do $$ declare r jsonb; begin
 r:=public.save_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000020','club','9i','metric','carry','valueM',130,'note',null,'basis','range-flat','source','fitting','revision',null));
 if r->>'basis'<>'range-flat' or r->>'source'<>'fitting' then raise exception 'reference metadata not stored'; end if;
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000021','club','8i','metric','carry','valueM',140,'note',null,'basis','measured','source','manual','revision',null)),'Invalid reference value');
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000021','club','8i','metric','carry','valueM',140,'note',null,'basis','range','source','guessed','revision',null)),'Invalid reference value');
 perform public.delete_reference_value((r->>'id')::uuid,(r->>'revision')::integer);
end $$;
-- Legacy row without basis/source stays valid (validator runs as postgres).
set local role postgres;
select pg_temp.assert_true(private.valid_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000022','club','6i','metric','total','valueM',160,'note',null,'revision',0)),'legacy reference row accepted');
select pg_temp.assert_true(private.valid_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000022','club','6i','metric','total','valueM',160,'note',null,'basis','premium-flat','source','chart','revision',0)),'reference with metadata accepted');
-- C1 follow-up: rating metadata. Full metadata accepted; invalid type/statistic/
-- calendar date/equipment id rejected; legacy rows OMITTING the new keys stay
-- valid, as do explicit JSON nulls.
select pg_temp.assert_true(private.valid_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000023','club','4i','metric','carry','valueM',145,'note',null,'basis','premium-flat','source','fitting','referenceType','observed','statistic','p80','recordedOn','2026-11-20','equipmentId','cccccccc-0000-4000-8000-000000000001','revision',0)),'reference with rating metadata accepted');
select pg_temp.assert_true(private.valid_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000023','club','4i','metric','carry','valueM',145,'note',null,'recordedOn',null,'equipmentId',null,'revision',0)),'explicit null rating metadata accepted');
select pg_temp.assert_true(not private.valid_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000024','club','4i','metric','carry','valueM',145,'note',null,'referenceType','target','revision',0)),'invalid referenceType rejected');
select pg_temp.assert_true(not private.valid_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000024','club','4i','metric','carry','valueM',145,'note',null,'statistic','p90','revision',0)),'invalid statistic rejected');
select pg_temp.assert_true(not private.valid_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000024','club','4i','metric','carry','valueM',145,'note',null,'recordedOn','2026-02-30','revision',0)),'impossible calendar date rejected');
select pg_temp.assert_true(not private.valid_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000024','club','4i','metric','carry','valueM',145,'note',null,'recordedOn','20/11/2026','revision',0)),'non-ISO date rejected');
select pg_temp.assert_true(not private.valid_reference_value(jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000024','club','4i','metric','carry','valueM',145,'note',null,'equipmentId','not-a-uuid','revision',0)),'invalid equipmentId rejected');
set local role authenticated;

-- A9: write and restore limits are aligned at 1000 rows; the export pages fully.
set local role postgres;
insert into public.user_reference_values
 select gen_random_uuid(), 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'::uuid, jsonb_build_object('id',gen_random_uuid()::text,'club','c'||g,'metric','carry','valueM',100,'note',null,'revision',0) from generate_series(1,1000) g;
set local role authenticated;
select set_config('request.jwt.claim.sub','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',true);
do $$ begin
 perform pg_temp.must_fail(format('select public.save_reference_value(%L::jsonb)',jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000012','club','9i','metric','carry','valueM',130,'note',null,'revision',null)),'Reference value limit reached');
 if jsonb_array_length(public.dataset_page('userReferenceValues',0,1000))<>1000 then raise exception 'reference export not fully paged'; end if;
end $$;
set local role postgres;
delete from public.user_reference_values where owner_id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'::uuid;
set local role authenticated;

-- A9: a reference-only account is not empty, so restore stays rejected server-side.
set local role postgres;
insert into public.user_reference_values values(gen_random_uuid(),'ffffffff-ffff-4fff-8fff-ffffffffffff'::uuid,jsonb_build_object('id','bbbbbbbb-0000-4000-8000-000000000013','club','7i','metric','carry','valueM',142,'note',null,'revision',0));
set local role authenticated;
select set_config('request.jwt.claim.sub','ffffffff-ffff-4fff-8fff-ffffffffffff',true);
do $$ begin perform pg_temp.must_fail('select public.restore_backup(''{}''::jsonb)','Restore requires empty dataset'); end $$;
set local role postgres;
delete from public.user_reference_values where owner_id='ffffffff-ffff-4fff-8fff-ffffffffffff'::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);

-- Owner isolation: another owner sees none of it and cannot write or delete it.
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select pg_temp.assert_true(public.dataset_page('userReferenceValues',0,100)='[]'::jsonb,'reference owner isolation');
do $$ begin perform pg_temp.must_fail(format('select public.delete_reference_value(%L::uuid,%s)','bbbbbbbb-0000-4000-8000-000000000003',0),'Reference value conflict'); end $$;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $$ begin begin insert into public.user_reference_values values(gen_random_uuid(),auth.uid(),'{}'); raise exception 'direct reference write allowed'; exception when insufficient_privilege then null; end; end $$;

-- Restore: v2 datasets without the key still restore; a dataset with reference values round-trips.
select set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888888',true);
select public.restore_backup(v2) from eq_backup;
select pg_temp.assert_true(public.dataset_page('userReferenceValues',0,100)='[]'::jsonb,'v2 restore reference values empty');
-- Invalid reference payloads are rejected on an empty account before anything is written.
select set_config('request.jwt.claim.sub','dddddddd-dddd-4ddd-8ddd-dddddddddddd',true);
do $$ declare b jsonb; v0 bigint; begin
 select jsonb_build_object('version',0,'sessions',public.dataset_page('sessions',0,100),'shots',public.dataset_page('shots',0,100),'imports',public.dataset_page('imports',0,100),'events',public.dataset_page('events',0,100),'equipment',public.dataset_page('equipment',0,100),'equipmentAssignments',public.dataset_page('equipmentAssignments',0,100),'userReferenceValues',jsonb_build_array(jsonb_build_object('id','cccccccc-0000-4000-8000-000000000001','club','7i','metric','carry','valueM',142,'note',null,'revision',0))) into b from eq_backup limit 1;
 v0:=public.dataset_version();
 perform pg_temp.must_fail(format('select public.restore_backup(%L::jsonb)',jsonb_set(b,'{userReferenceValues,0,valueM}','600')),'Invalid backup reference value');
 perform pg_temp.must_fail(format('select public.restore_backup(%L::jsonb)',jsonb_set(b,'{userReferenceValues}',jsonb_build_array(jsonb_build_object('id','cccccccc-0000-4000-8000-000000000002','club',' 7I ','metric','carry','valueM',140,'note',null,'revision',0),jsonb_build_object('id','cccccccc-0000-4000-8000-000000000001','club','7i','metric','carry','valueM',142,'note',null,'revision',0)))),'Invalid backup reference value');
 perform pg_temp.must_fail(format('select public.restore_backup(%L::jsonb)',jsonb_set(b,'{userReferenceValues}',jsonb_build_array(jsonb_build_object('id','cccccccc-0000-4000-8000-000000000002','club','7i','metric','carry','valueM',142,'note',null,'revision',0),jsonb_build_object('id','cccccccc-0000-4000-8000-000000000001','club','7i','metric','carry','valueM',142,'note',null,'revision',0)))),'Invalid backup reference value');
 if public.dataset_version()<>v0 then raise exception 'rejected restore bumped version'; end if;
 perform public.restore_backup(b);
 perform pg_temp.assert_true(jsonb_array_length(public.dataset_page('userReferenceValues',0,100))=1,'restore reference values count');
 perform pg_temp.assert_true((public.dataset_page('userReferenceValues',0,100)->0->>'valueM')='142','restore reference value fields');
 perform pg_temp.must_fail(format('select public.restore_backup(%L::jsonb)',b),'Restore requires empty dataset');
end $$;

-- Raw cells may contain control characters and quoted newlines. The CSV
-- tokenizer must preserve both, including data adjacent to row delimiters.
set local role postgres;
do $$
declare
 preview jsonb:=pg_temp.input()->'preview';
 note1 text:='cell ends here '||chr(2);
 note2 text:=E'quoted, with "quotes"
next line '||chr(1)||chr(2)||chr(3);
 source text:=E'Shot #,Club,Carry Dist. Range (m),Note
1,7i,0,'||note1||
  E'
2,PW,,"'||replace(note2,'"','""')||'"';
begin
 preview:=jsonb_set(preview,'{headers}',(preview->'headers')||'["Note"]'::jsonb);
 preview:=jsonb_set(preview,'{shots,0,raw,Note}',to_jsonb(note1));
 preview:=jsonb_set(preview,'{shots,1,raw,Note}',to_jsonb(note2));
 perform private.validate_source(convert_to(source,'UTF8'),preview,'inrange-1');
end $$;

-- A1 regression: a realistic large import and its restore must complete under
-- the authenticated role's default 8 s statement timeout (SQLSTATE 57014 used
-- to cancel both). The fixtures are built as postgres because they call the
-- private hash/measurement helpers; the RPCs then run as the fresh owner.
set local statement_timeout='8s';
set local role postgres;
create temp table a1_map(key text primary key, header text);
insert into a1_map values ('carryRange','Carry Dist. Range (m)'),('flatCarryRange','Flat Carry Dist. Range (m)'),('carryPremium','Carry Dist. Premium (m)'),('flatCarryPremium','Flat Carry Dist. Premium (m)'),('totalRange','Total Dist. Range (m)'),('flatTotalRange','Flat Total Dist. Range (m)'),('totalPremium','Total Dist. Premium (m)'),('flatTotalPremium','Flat Total Dist. Premium (m)'),('apexRange','Apex (m)'),('apexPremium','Apex (m) Premium'),('speedRange','Ball Speed (kph)'),('speedPremium','Ball Speed (kph) Premium'),('launchRange','Launch Angle (deg)'),('launchPremium','Launch Angle (deg) Premium'),('launchDirection','Launch Direction'),('fromCentre','From Centre (m)'),('curve','Curve'),('proximity','Prox to Hole (m)'),('target','Target (m)'),('strokesGained','Strokes Gained');
create temp table a1_csv as select string_agg(line,E'\n' order by g)||E'\n' as text from (select 0 as g,'Shot #,Club,Carry Dist. Range (m),Ball Speed (kph),Launch Direction,Curve' as line union all select g,g::text||',7i,'||(100+g%50)::text||','||(200+g%7)::text||','||((g%9)-4)::text||'R,'||((g%7)-3)::text||'L' from generate_series(1,3000) g) x;
create temp table a1_shots as select jsonb_agg(jsonb_build_object('rowIndex',g,'sourceNumber',g::text,'recordedClub','7i','raw',raw,'measurements',(select jsonb_object_agg(m.key,to_jsonb(private.measurement(coalesce(raw->>m.header,''),m.key))) from a1_map m)) order by g) as shots from (select g,jsonb_build_object('Shot #',g::text,'Club','7i','Carry Dist. Range (m)',(100+g%50)::text,'Ball Speed (kph)',(200+g%7)::text,'Launch Direction',((g%9)-4)::text||'R','Curve',((g%7)-3)::text||'L') as raw from generate_series(1,3000) g) y;
create temp table a1_input as select jsonb_build_object('filename','a1-big.csv','date','2026-11-16','time',null,'venue','','notes','','confirmedFull',true,'allowSameDay',false,'preview',jsonb_build_object('originalBase64',encode(convert_to((select text from a1_csv),'UTF8'),'base64'),'fileHash',encode(extensions.digest(convert_to((select text from a1_csv),'UTF8'),'sha256'),'hex'),'contentHash',private.canonical_hash(jsonb_build_object('headers',jsonb_build_array('Shot #','Club','Carry Dist. Range (m)','Ball Speed (kph)','Launch Direction','Curve'),'shots',(select shots from a1_shots))),'parserVersion','inrange-1','headers',jsonb_build_array('Shot #','Club','Carry Dist. Range (m)','Ball Speed (kph)','Launch Direction','Curve'),'shots',(select shots from a1_shots),'warnings',jsonb_build_array())) as input;
grant select on pg_temp.a1_input to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','cacacaca-caca-4cac-8cac-cacacacacaca',true);
do $$ begin
 perform public.commit_import((select input from a1_input));
 if public.dataset_version()<>1 then raise exception 'A1 import version'; end if;
 if (select count(*) from public.shots where owner_id=auth.uid())<>3000 then raise exception 'A1 import shot count'; end if;
 if (public.commit_import((select input from a1_input))->>'duplicate')::boolean is not true then raise exception 'A1 import idempotency'; end if;
 if public.dataset_version()<>1 then raise exception 'A1 duplicate bumped version'; end if;
end $$;
create temp table a1_dataset as select jsonb_build_object('version',public.dataset_version(),'sessions',(select coalesce(jsonb_agg(data order by id),'[]'::jsonb) from public.sessions where owner_id=auth.uid()),'shots',(select coalesce(jsonb_agg(s.payload || jsonb_build_object('id',s.id,'sessionId',s.session_id,'review',r.state,'revision',r.revision) order by s.id),'[]'::jsonb) from public.shots s join public.reviews r on r.shot_id=s.id and r.owner_id=s.owner_id where s.owner_id=auth.uid()),'imports',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'sessionId',session_id,'originalBase64',replace(encode(original,'base64'),E'\n',''),'fileHash',file_hash,'contentHash',content_hash,'parserVersion',parser_version) order by id),'[]'::jsonb) from public.imports where owner_id=auth.uid()),'events',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'shotId',shot_id,'before',before_state,'after',after_state,'createdAt',created_at,'undone',undone) order by id),'[]'::jsonb) from public.review_events where owner_id=auth.uid()),'equipment',public.dataset_page('equipment',0,1000),'equipmentAssignments',public.dataset_page('equipmentAssignments',0,1000),'userReferenceValues',public.dataset_page('userReferenceValues',0,1000)) as dataset;
select set_config('request.jwt.claim.sub','cdcdcdcd-cdcd-4cdc-8cdc-cdcdcdcdcdcd',true);
do $$ begin
 perform public.restore_backup((select dataset from a1_dataset));
 if public.dataset_version()<>1 then raise exception 'A1 restore version'; end if;
 if (select count(*) from public.shots where owner_id=auth.uid())<>3000 then raise exception 'A1 restore shot count'; end if;
 if (select count(*) from public.imports i join public.shots s on s.session_id=i.session_id and s.owner_id=i.owner_id where i.owner_id=auth.uid())<>3000 then raise exception 'A1 restore provenance'; end if;
end $$;
set local statement_timeout=0;

set local role authenticated;
set local role anon;
do $$ begin begin perform public.dataset_version(); raise exception 'anon allowed'; exception when insufficient_privilege then null; end; end $$;
do $$ begin
 begin perform public.save_equipment('{}'::jsonb); raise exception 'anon equipment write allowed'; exception when insufficient_privilege then null; end;
 begin perform public.assign_equipment('{}'::jsonb); raise exception 'anon assignment write allowed'; exception when insufficient_privilege then null; end;
 begin perform public.save_reference_value('{}'::jsonb); raise exception 'anon reference write allowed'; exception when insufficient_privilege then null; end;
 begin perform public.delete_reference_value(gen_random_uuid(),0); raise exception 'anon reference delete allowed'; exception when insufficient_privilege then null; end;
end $$;
-- W1: restore rejects weather snapshots with omitted condition fields.
set local role authenticated;
select set_config('request.jwt.claim.sub','abababab-abab-4bab-8bab-abababababab',true);
do $$ begin perform public.restore_backup(jsonb_set((select dataset from saved),'{sessionWeather}',(select jsonb_agg(x - 'windSpeedMs') from jsonb_array_elements((select dataset from saved)->'sessionWeather') x))); raise exception 'omitted weather field accepted on restore'; exception when raise_exception then if sqlerrm='omitted weather field accepted on restore' then raise; end if; end; $$;
-- W0: restore also accepts legacy backups whose sessions have no venueId key
-- at all. Runs last, under a dedicated owner, so earlier probes stay isolated.
set local role authenticated;
select set_config('request.jwt.claim.sub','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',true);
select public.restore_backup(jsonb_set((select dataset from saved),'{sessions}',(select jsonb_agg(x - 'venueId') from jsonb_array_elements((select dataset from saved)->'sessions') x)));
select pg_temp.assert_true((select count(*) from jsonb_array_elements(public.dataset_page('sessions',0,100)) s where not (s ? 'venueId'))=(select jsonb_array_length(dataset->'sessions') from saved),'restore accepts sessions without venueId key');
rollback;
