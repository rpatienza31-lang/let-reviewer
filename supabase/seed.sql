-- Catalog data. Safe to run more than once.
-- Content (items, lessons, flashcards) is loaded separately with `npm run import:seed`.

insert into public.exams (id, name, has_major, sort_order) values
  ('beed', 'BEEd — Elementary', false, 1),
  ('bsed', 'BSEd — Secondary',  true,  2)
on conflict (id) do update set name = excluded.name, has_major = excluded.has_major, sort_order = excluded.sort_order;

insert into public.majors (id, name, sort_order) values
  ('english',    'English',                     1),
  ('filipino',   'Filipino',                    2),
  ('math',       'Mathematics',                 3),
  ('biosci',     'Biological Science',          4),
  ('physci',     'Physical Science',            5),
  ('socstud',    'Social Studies',              6),
  ('values',     'Values Education',            7),
  ('mapeh',      'MAPEH',                       8),
  ('tle',        'TLE',                         9),
  ('agrifish',   'Agriculture and Fishery Arts',10)
on conflict (id) do update set name = excluded.name, sort_order = excluded.sort_order;

insert into public.areas (id, kind, major_id, name, sort_order) values
  ('gened',  'gened',  null, 'General Education',      1),
  ('profed', 'profed', null, 'Professional Education', 2)
on conflict (id) do update set name = excluded.name, sort_order = excluded.sort_order;

-- One area per major: 'major-<major id>'
insert into public.areas (id, kind, major_id, name, sort_order)
select 'major-' || m.id, 'major', m.id, 'Major: ' || m.name, 10 + m.sort_order
from public.majors m
on conflict (id) do update set name = excluded.name, sort_order = excluded.sort_order;

-- Prices are NULL until the owner sets them (a plan without a price can't be bought).
-- Prices in centavos (₱299 = 29900; owner, 2026-12-04). NULL = "Price coming soon", can't be bought.
-- To change a price later: update public.plans set price_centavos = 34900 where id = 'beed-full';
insert into public.plans (id, name, description, exam_id, majors_included, is_addon, sort_order, price_centavos) values
  ('beed-full',   'BEEd Full',   'General Education + Professional Education',             'beed', 0, false, 1, 29900),
  ('bsed-full',   'BSEd Full',   'General Education + Professional Education + 1 major',   'bsed', 1, false, 2, 29900),
  ('extra-major', 'Extra major', 'Adds one more major to a BSEd plan',                     'bsed', 1, true,  3, null)
on conflict (id) do nothing;

insert into public.app_settings (id) values (true) on conflict (id) do nothing;
