-- RLS + validation tests. Run with: npm run test:db
-- Runs inside a transaction that is rolled back. Any failed assertion aborts with an error.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

-- ── helpers ──
create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  if p_user is null then
    perform set_config('request.jwt.claim.sub', '', true);
    execute 'set local role anon';
  else
    perform set_config('request.jwt.claim.sub', p_user::text, true);
    execute 'set local role authenticated';
  end if;
end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function pg_temp.must_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    raise notice 'ok - % (blocked: %)', label, sqlerrm;
    return;
  end;
  raise exception 'FAIL: % — statement was allowed', label;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

-- ── fixtures (as superuser) ──
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@test',  '{}'),
  ('00000000-0000-0000-0000-00000000000e', 'editor@test', '{}'),
  ('00000000-0000-0000-0000-000000000001', 'beed@test',   '{"privacy_consent":"true"}'),
  ('00000000-0000-0000-0000-000000000002', 'bsedeng@test','{"privacy_consent":"true"}'),
  ('00000000-0000-0000-0000-000000000003', 'addon@test',  '{}'),
  ('00000000-0000-0000-0000-000000000004', 'expired@test','{}'),
  ('00000000-0000-0000-0000-000000000005', 'free@test',   '{}');
update public.profiles set role = 'admin'  where email = 'admin@test';
update public.profiles set role = 'editor' where email = 'editor@test';

select pg_temp.check((select privacy_consent_at is not null from public.profiles where email='beed@test'),
  'sign-up trigger creates profile and records consent');
select pg_temp.check((select privacy_consent_at is null from public.profiles where email='addon@test'),
  'no consent recorded when not given');

insert into public.items (id, area_id, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values
  ('10000000-0000-0000-0000-000000000001','gened','Free Q?',  '{a,b,c,d}',0,'r','{NULL,w,w,w}','t','published',true),
  ('10000000-0000-0000-0000-000000000002','gened','Paid GE?', '{a,b,c,d}',1,'r','{w,NULL,w,w}','t','published',false),
  ('10000000-0000-0000-0000-000000000003','major-english','Eng?','{a,b,c,d}',2,'r','{w,w,NULL,w}','t','published',false),
  ('10000000-0000-0000-0000-000000000004','major-math','Math?','{a,b,c,d}',3,'r','{w,w,w,NULL}','t','published',false),
  ('10000000-0000-0000-0000-000000000005','profed','Draft?', '{a,b,c,d}',0,'r','{NULL,w,w,w}','t','draft',false),
  ('10000000-0000-0000-0000-000000000006','profed','Retired?','{a,b,c,d}',0,'r','{NULL,w,w,w}','t','retired',false);

insert into public.entitlements (user_id, plan_id, exam_id, majors, ends_at, source, reason, revoked_at, starts_at) values
  ('00000000-0000-0000-0000-000000000001','beed-full','beed','{}',        now()+interval '30 days','manual','test',null, now()-interval '1 day'),
  ('00000000-0000-0000-0000-000000000002','bsed-full','bsed','{english}', now()+interval '30 days','manual','test',null, now()-interval '1 day'),
  ('00000000-0000-0000-0000-000000000003','extra-major','bsed','{english}',now()+interval '30 days','manual','test',null, now()-interval '1 day'),
  ('00000000-0000-0000-0000-000000000004','bsed-full','bsed','{math}',    now()-interval '1 day',  'manual','test',null, now()-interval '60 days'),
  ('00000000-0000-0000-0000-000000000004','beed-full','beed','{}',        now()+interval '30 days','manual','test',now(), now()-interval '1 day');

-- ── content visibility ──
select pg_temp.act_as(null);
select pg_temp.check((select array_agg(question order by question) from public.items where id::text like '10000000-%') = '{Free Q?}', 'visitor sees only the free sample');
reset role; select set_config('request.jwt.claim.sub', '', true);

select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.check((select array_agg(question order by question) from public.items where id::text like '10000000-%') = '{Free Q?}', 'member without a plan sees only the free sample');
reset role; select set_config('request.jwt.claim.sub', '', true);

select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.check((select array_agg(question order by question) from public.items where id::text like '10000000-%') = '{Free Q?,Paid GE?}', 'BEEd plan: Gen Ed + free, no majors, no drafts');
reset role; select set_config('request.jwt.claim.sub', '', true);

select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.check((select array_agg(question order by question) from public.items where id::text like '10000000-%') = '{Eng?,Free Q?,Paid GE?}', 'BSEd English: Gen Ed + English, not Math');
reset role; select set_config('request.jwt.claim.sub', '', true);

select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select pg_temp.check((select array_agg(question order by question) from public.items where id::text like '10000000-%') = '{Eng?,Free Q?}', 'extra-major add-on alone does not unlock Gen Ed/Prof Ed');
reset role; select set_config('request.jwt.claim.sub', '', true);

select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.check((select array_agg(question order by question) from public.items where id::text like '10000000-%') = '{Free Q?}', 'expired and revoked entitlements give no access');
reset role; select set_config('request.jwt.claim.sub', '', true);

select pg_temp.act_as('00000000-0000-0000-0000-00000000000e');
select pg_temp.check((select count(*) from public.items where id::text like '10000000-%') = 6, 'editor sees every item, including drafts and retired');
reset role; select set_config('request.jwt.claim.sub', '', true);

-- ── editor workflow ──
select pg_temp.act_as('00000000-0000-0000-0000-00000000000e');
select pg_temp.must_fail($$insert into public.items (area_id, question, choices, answer_index, why_correct, why_wrong, tip, status)
  values ('gened','E1?','{a,b,c,d}',0,'r','{NULL,w,w,w}','t','published')$$, 'editor cannot publish');
insert into public.items (id, area_id, question, choices, answer_index, why_correct, why_wrong, tip, status)
  values ('10000000-0000-0000-0000-0000000000e1','gened','E2?','{a,b,c,d}',0,'r','{NULL,w,w,w}','t','draft');
select pg_temp.check((select author_id from public.items where question='E2?') = '00000000-0000-0000-0000-00000000000e', 'editor draft is stamped with the editor as author');
update public.items set status = 'in_review' where question = 'E2?';
select pg_temp.check((select status from public.items where question='E2?') = 'in_review', 'editor can submit own draft for review');
select pg_temp.must_fail($$update public.items set is_free_sample = true where question = 'E2?'$$, 'editor cannot set free-sample flag');
select pg_temp.must_fail($$update public.items set status = 'published' where question = 'E2?'$$, 'editor cannot publish own item');
update public.items set tip = 'hacked' where question = 'Paid GE?';
select pg_temp.check((select tip from public.items where question='Paid GE?') = 't', 'editor cannot edit published items by others (0 rows)');
reset role; select set_config('request.jwt.claim.sub', '', true);

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
update public.items set status = 'published', reviewer_id = auth.uid() where question = 'E2?';
select pg_temp.check((select status from public.items where question='E2?') = 'published', 'admin can approve and publish');
reset role; select set_config('request.jwt.claim.sub', '', true);

-- ── profiles & roles ──
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.must_fail($$update public.profiles set role = 'admin' where id = auth.uid()$$, 'member cannot promote self');
update public.profiles set exam_id = 'bsed', major_id = 'english' where id = auth.uid();
select pg_temp.check((select major_id from public.profiles where id = auth.uid()) = 'english', 'member can choose exam and major');
select pg_temp.must_fail($$update public.profiles set exam_id = 'beed' where id = auth.uid()$$, 'major must be cleared when switching to BEEd');
select pg_temp.check((select count(*) from public.profiles) = 1, 'member sees only own profile');
select pg_temp.must_fail($$insert into public.entitlements (user_id, plan_id, majors, ends_at, source)
  values (auth.uid(), 'bsed-full', '{english}', now()+interval '1 year', 'payment')$$, 'member cannot grant self an entitlement');
select pg_temp.check((select count(*) from public.entitlements) = 0, 'member cannot see other users'' entitlements');
select pg_temp.must_fail($$insert into public.progress (user_id, item_id, correct)
  values (auth.uid(), '10000000-0000-0000-0000-000000000002', true)$$, 'cannot record progress on an item you cannot see');
insert into public.progress (user_id, item_id, correct, last_answer) values (auth.uid(), '10000000-0000-0000-0000-000000000001', true, 0);
select pg_temp.must_fail($$insert into public.progress (user_id, item_id, correct)
  values ('00000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', true)$$, 'cannot write progress for another user');
insert into public.item_reports (item_id, user_id, message) values ('10000000-0000-0000-0000-000000000001', auth.uid(), 'Typo in B');
-- An UPDATE blocked by RLS silently affects 0 rows, so check the value afterwards.
update public.app_settings set mock_seconds_per_item = 1;
reset role; select set_config('request.jwt.claim.sub', '', true);
select pg_temp.check((select mock_seconds_per_item from public.app_settings) = 60, 'member cannot change app settings');

-- ── validation triggers ──
select pg_temp.must_fail($$insert into public.items (area_id, question, choices, answer_index, why_correct, why_wrong, tip)
  values ('gened','V1?','{a,b,c,d}',0,'r','{NULL,w,NULL,w}','t')$$, 'missing why_wrong for a wrong choice is rejected');
select pg_temp.must_fail($$insert into public.items (area_id, question, choices, answer_index, why_correct, why_wrong, tip)
  values ('gened','V2?','{a,b,c,d}',0,'r','{w,w,w,w}','t')$$, 'why_wrong at the answer must be null');
select pg_temp.must_fail($$insert into public.items (area_id, question, choices, answer_index, why_correct, why_wrong, tip)
  values ('gened','V3?','{a,b,c}',0,'r','{NULL,w,w,w}','t')$$, 'three choices is rejected');
select pg_temp.must_fail($$insert into public.items (area_id, question, choices, answer_index, why_correct, why_wrong, tip)
  values ('gened','  paid   ge? ','{a,b,c,d}',0,'r','{NULL,w,w,w}','t')$$, 'duplicate question in same area is rejected');
insert into public.items (area_id, question, choices, answer_index, why_correct, why_wrong, tip)
  values ('profed','Paid GE?','{a,b,c,d}',0,'r','{NULL,w,w,w}','t');
select pg_temp.check(true, 'same question allowed in a different area');

-- ── version history ──
update public.items set why_correct = 'r2' where question = 'Free Q?';
select pg_temp.check((select version from public.items where question='Free Q?') = 2, 'content edit bumps version');
select pg_temp.check((select snapshot->>'why_correct' from public.item_versions v join public.items i on i.id=v.item_id where i.question='Free Q?') = 'r', 'previous version is kept');

-- ── Practice answers, weak items, progress (Milestone 2) ──
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');  -- BEEd member
select pg_temp.check(public.record_answer('10000000-0000-0000-0000-000000000002', 0::smallint) = false, 'wrong answer is scored wrong on the server');
select pg_temp.check((select is_weak and attempts = 1 from public.progress where user_id = auth.uid() and item_id = '10000000-0000-0000-0000-000000000002'), 'wrong answer goes to weak items');
select pg_temp.check(public.record_answer('10000000-0000-0000-0000-000000000002', 1::smallint) = true, 'right answer is scored right');
select pg_temp.check((select not is_weak and correct and attempts = 2 and last_answer = 1 from public.progress where user_id = auth.uid() and item_id = '10000000-0000-0000-0000-000000000002'), 'right answer removes it from weak items and counts the attempt');
select public.record_answer('10000000-0000-0000-0000-000000000001', 3::smallint);
select pg_temp.check((select answered = 2 and correct = 1 and weak = 1 from public.my_area_progress() where area_id = 'gened'), 'my_area_progress counts answered / correct / weak');
select pg_temp.must_fail($$select public.record_answer('10000000-0000-0000-0000-000000000003', 0::smallint)$$, 'cannot answer an item outside your plan');
select pg_temp.must_fail($$select public.record_answer('10000000-0000-0000-0000-000000000005', 0::smallint)$$, 'cannot answer a draft item');
select pg_temp.must_fail($$select public.record_answer('10000000-0000-0000-0000-000000000002', 7::smallint)$$, 'choice must be 0-3');
reset role; select set_config('request.jwt.claim.sub', '', true);

select pg_temp.act_as('00000000-0000-0000-0000-000000000005');  -- no plan
select pg_temp.check((select sum(answered) from public.my_area_progress()) = 1, 'progress is per user (sees only own 1 answer)');
select pg_temp.check((select items >= 2 and free_items >= 1 from public.area_content_counts() where area_id = 'gened'), 'content counts are visible without a plan');
select pg_temp.must_fail($$select public.has_area_access('gened', '00000000-0000-0000-0000-000000000001'::uuid)$$, 'cannot ask about another user''s access');
reset role; select set_config('request.jwt.claim.sub', '', true);

select pg_temp.act_as(null);
select pg_temp.must_fail($$select public.record_answer('10000000-0000-0000-0000-000000000001', 0::smallint)$$, 'visitors cannot save answers');
reset role; select set_config('request.jwt.claim.sub', '', true);
select pg_temp.check((select exam_date is null from public.app_settings), 'no exam date set');
select pg_temp.check((select default_access_end = '2027-04-30' from public.app_settings), 'default access ends 2027-04-30');

-- ── Mock exams and stats (Milestone 3) ──
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');  -- BEEd member
-- items 001 (answer A=0) and 002 (answer B=1) are Gen Ed
select public.submit_mock('gened',
  array['10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002']::uuid[], array[0, 3]::smallint[],
  array[false, true], now() - interval '90 seconds', 120);
select pg_temp.check((select score = 1 and total = 2 and flagged = '{f,t}' from public.mock_attempts where user_id = auth.uid()), 'mock exam is scored on the server (1 of 2)');
select pg_temp.check((select duration_sec between 85 and 100 from public.mock_attempts where user_id = auth.uid() order by submitted_at desc limit 1), 'mock duration recorded');
select pg_temp.check((select is_weak and correct and attempts = 2 from public.progress where user_id = auth.uid() and item_id = '10000000-0000-0000-0000-000000000002'), 'wrong mock answer adds the item to weak items (practice record kept)');
select pg_temp.check((select is_weak from public.progress where user_id = auth.uid() and item_id = '10000000-0000-0000-0000-000000000001'), 'right mock answer leaves weak items as they are');
select pg_temp.check((select answered = 2 and correct = 1 and weak = 2 from public.my_area_progress() where area_id = 'gened'), 'mock answers do not change practice accuracy; weak count includes mock misses');
reset role; select set_config('request.jwt.claim.sub', '', true);
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');  -- BSEd English, nothing practiced
select public.submit_mock('major-english', array['10000000-0000-0000-0000-000000000003']::uuid[], array[0]::smallint[], null, now(), 60);
select pg_temp.check((select is_weak and attempts = 0 from public.progress where user_id = auth.uid() and item_id = '10000000-0000-0000-0000-000000000003'), 'item missed only in a mock is weak with 0 practice attempts');
select pg_temp.check((select answered = 0 and weak = 1 from public.my_area_progress() where area_id = 'major-english'), 'mock-only miss is not counted as practiced');
select pg_temp.check(not exists (select 1 from public.my_topic_progress() where area_id = 'major-english'), 'mock-only miss is not in topic accuracy');
reset role; select set_config('request.jwt.claim.sub', '', true);
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select public.submit_mock('major-english', array['10000000-0000-0000-0000-000000000003']::uuid[], array[-1]::smallint[], null, now(), 60);
reset role; select set_config('request.jwt.claim.sub', '', true);
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.must_fail($$select public.submit_mock('major-english', array['10000000-0000-0000-0000-000000000003']::uuid[], array[2]::smallint[], null, now(), 60)$$, 'mock cannot include items outside your plan');
select pg_temp.must_fail($$select public.submit_mock('profed', array['10000000-0000-0000-0000-000000000005']::uuid[], array[0]::smallint[], null, now(), 60)$$, 'mock cannot include drafts');
select pg_temp.must_fail($$select public.submit_mock('profed', array['10000000-0000-0000-0000-000000000001']::uuid[], array[0]::smallint[], null, now(), 60)$$, 'mock items must belong to the chosen area');
select pg_temp.must_fail($$select public.submit_mock('gened', array['10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001']::uuid[], array[0,0]::smallint[], null, now(), 60)$$, 'mock rejects duplicate items');
select pg_temp.must_fail($$select public.submit_mock('gened', array['10000000-0000-0000-0000-000000000001']::uuid[], array[0,1]::smallint[], null, now(), 60)$$, 'mock rejects mismatched answers');
select pg_temp.must_fail($$select public.bump_activity(1000, 0)$$, 'members cannot edit their activity totals directly');
select pg_temp.must_fail($$insert into public.study_activity (user_id, day, answers) values (auth.uid(), current_date, 999)$$, 'members cannot write the activity table');
-- streak: answered today (earlier tests) + yesterday + 2 days ago, gap before that
reset role; select set_config('request.jwt.claim.sub', '', true);
insert into public.study_activity (user_id, day, answers) values
  ('00000000-0000-0000-0000-000000000001', public.ph_today() - 1, 5),
  ('00000000-0000-0000-0000-000000000001', public.ph_today() - 2, 3),
  ('00000000-0000-0000-0000-000000000001', public.ph_today() - 4, 9);
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.check((select streak = 3 and active_days = 4 from public.my_study_summary()), 'streak counts consecutive days up to today');
select public.add_study_seconds(100000);
select pg_temp.check((select today_seconds between 300 and 400 from public.my_study_summary()), 'study time per report is capped at 5 minutes');
select pg_temp.check((select answered = 2 and correct = 1 from public.my_topic_progress() where area_id = 'gened'), 'topic accuracy from practice answers');
reset role; select set_config('request.jwt.claim.sub', '', true);

select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.check((select count(*) from public.mock_attempts) = 0, 'mock attempts are private');
select pg_temp.check((select streak from public.my_study_summary()) = 0, 'streak is per user');
reset role; select set_config('request.jwt.claim.sub', '', true);

select pg_temp.act_as(null);
select pg_temp.must_fail($$select public.submit_mock('profed', array['10000000-0000-0000-0000-000000000001']::uuid[], array[0]::smallint[], null, now(), 60)$$, 'visitors cannot save mock exams');
reset role; select set_config('request.jwt.claim.sub', '', true);

rollback;
\o
\echo 'All RLS tests passed.'
