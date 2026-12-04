-- Milestone 5: purchases (PayMongo), promo codes, receipts, refunds, manual grants, device limit.
--
-- Prices are always computed here from the plans / promo_codes tables, never taken from the browser.
-- Access is granted only by apply_paid_checkout(), which the verified PayMongo webhook calls with the
-- service role; members cannot call it.

-- ── Settings ──
alter table public.app_settings add column device_limit int not null default 2 check (device_limit between 1 and 10);

-- ── Payments: price breakdown, checkout link, receipt ──
alter table public.payments
  add column list_price_centavos int,
  add column discount_centavos   int not null default 0,
  add column checkout_url        text,
  add column receipt_no          text unique,
  add column receipt_sent_at     timestamptz,
  add column method              text,          -- e.g. gcash / paymaya / card / qrph (from PayMongo)
  add column promo_code          text,          -- copy of the code used, for receipts (members can't read promo_codes)
  add column refund_reason       text,
  add column refunded_by         uuid references auth.users(id);
create index payments_user on public.payments(user_id, created_at desc);
create sequence public.receipt_seq;

-- Promo codes are matched case-insensitively and stored upper-case.
create or replace function public.normalize_promo_code() returns trigger
language plpgsql as $$
begin
  new.code := upper(btrim(new.code));
  return new;
end $$;
create trigger promo_codes_normalize before insert or update of code on public.promo_codes
  for each row execute function public.normalize_promo_code();
update public.promo_codes set code = upper(btrim(code));

-- When a plan's access ends: the plan's own date, else the end of the default day (Philippine time).
create or replace function public.plan_access_end(p_plan_id text) returns timestamptz
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select access_ends_at from public.plans where id = p_plan_id),
    ((select default_access_end from public.app_settings) + 1)::timestamp at time zone 'Asia/Manila'
  )
$$;

-- ── Price quote (also used to start a purchase) ──
-- Raises a friendly message for an unknown / expired / used-up promo code.
create or replace function public.quote_plan(p_plan_id text, p_promo_code text default null)
returns table (plan_id text, plan_name text, list_price int, discount int, total int, promo_id uuid, promo_code text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_plan public.plans;
  v_promo public.promo_codes;
  v_discount int := 0;
  v_code text := nullif(upper(btrim(coalesce(p_promo_code, ''))), '');
begin
  select * into v_plan from public.plans p where p.id = p_plan_id and p.is_active;
  if not found then
    raise exception 'This plan is not available.' using errcode = 'check_violation';
  end if;
  if v_plan.price_centavos is null then
    raise exception 'The price for this plan is not set yet.' using errcode = 'check_violation';
  end if;
  if v_code is not null then
    select * into v_promo from public.promo_codes c where c.code = v_code;
    if not found or not v_promo.is_active then
      raise exception 'That promo code is not valid.' using errcode = 'check_violation';
    end if;
    if v_promo.expires_at is not null and v_promo.expires_at <= now() then
      raise exception 'That promo code has expired.' using errcode = 'check_violation';
    end if;
    if v_promo.max_uses is not null and v_promo.used_count >= v_promo.max_uses then
      raise exception 'That promo code has been used up.' using errcode = 'check_violation';
    end if;
    if v_promo.plan_ids is not null and not (v_plan.id = any (v_promo.plan_ids)) then
      raise exception 'That promo code does not apply to this plan.' using errcode = 'check_violation';
    end if;
    v_discount := case v_promo.discount_type
      when 'percent' then (v_plan.price_centavos * v_promo.discount_value) / 100
      else v_promo.discount_value end;
    v_discount := least(v_discount, v_plan.price_centavos);
  end if;
  return query select v_plan.id, v_plan.name, v_plan.price_centavos, v_discount,
    v_plan.price_centavos - v_discount, v_promo.id, v_promo.code;
end $$;

-- ── Start a purchase ──
-- Checks the plan fits the member (exam, major, add-on rules), prices it, and records a pending
-- payment. A 100% promo grants access at once (status 'granted', no PayMongo).
-- PayMongo's minimum is PHP 1.00, so a non-zero total is at least 100 centavos.
create or replace function public.start_purchase(p_plan_id text, p_major text default null, p_promo_code text default null)
returns table (payment_id uuid, total int, status text)
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v_plan public.plans;
  v_q record;
  v_majors text[] := '{}';
  v_total int;
  v_payment uuid;
begin
  if v_uid is null then
    raise exception 'Sign in to buy a plan.' using errcode = 'insufficient_privilege';
  end if;
  select * into v_profile from public.profiles where id = v_uid;
  if v_profile.exam_id is null then
    raise exception 'Choose your exam first.' using errcode = 'check_violation';
  end if;
  select * into v_plan from public.plans where id = p_plan_id and is_active;
  if not found then
    raise exception 'This plan is not available.' using errcode = 'check_violation';
  end if;
  if v_plan.exam_id is not null and v_plan.exam_id <> v_profile.exam_id then
    raise exception 'This plan is for a different exam. Change your exam in Settings first.' using errcode = 'check_violation';
  end if;

  if v_plan.is_addon then
    -- Extra major: needs a live base plan, and a major not already unlocked.
    if not exists (
      select 1 from public.entitlements e join public.plans bp on bp.id = e.plan_id
      where e.user_id = v_uid and not bp.is_addon and bp.exam_id = v_plan.exam_id
        and e.revoked_at is null and now() >= e.starts_at and now() < e.ends_at
    ) then
      raise exception 'Buy the BSEd Full plan first; an extra major is added to it.' using errcode = 'check_violation';
    end if;
    if p_major is null or not exists (select 1 from public.majors m where m.id = p_major) then
      raise exception 'Choose the extra major.' using errcode = 'check_violation';
    end if;
    v_majors := array[p_major];
  elsif v_plan.majors_included > 0 then
    -- BSEd Full includes the member's chosen major.
    if v_profile.major_id is null then
      raise exception 'Choose your major first.' using errcode = 'check_violation';
    end if;
    v_majors := array[v_profile.major_id];
  end if;

  -- Don't sell what the member already has.
  if exists (
    select 1 from public.entitlements e join public.plans ep on ep.id = e.plan_id
    where e.user_id = v_uid and e.revoked_at is null and now() >= e.starts_at and now() < e.ends_at
      and ((not v_plan.is_addon and not ep.is_addon and ep.exam_id is not distinct from v_plan.exam_id)
        or (v_plan.is_addon and v_majors <@ e.majors))
  ) then
    raise exception 'You already have this. Check your access on the home page.' using errcode = 'unique_violation';
  end if;

  select * into v_q from public.quote_plan(p_plan_id, p_promo_code);
  v_total := v_q.total;
  if v_total > 0 then
    v_total := greatest(v_total, 100);
  end if;

  insert into public.payments (user_id, plan_id, majors, promo_code_id, promo_code, amount_centavos, list_price_centavos, discount_centavos, status, provider)
  values (v_uid, v_plan.id, v_majors, v_q.promo_id, v_q.promo_code, v_total, v_q.list_price, v_q.list_price - v_total,
          case when v_total = 0 then 'paid' else 'pending' end::public.payment_status,
          case when v_total = 0 then 'promo' else 'paymongo' end)
  returning id into v_payment;

  if v_total = 0 then
    update public.payments set paid_at = now(), receipt_no = public.next_receipt_no() where id = v_payment;
    insert into public.entitlements (user_id, plan_id, exam_id, majors, ends_at, source, payment_id, reason)
    values (v_uid, v_plan.id, v_plan.exam_id, v_majors, public.plan_access_end(v_plan.id), 'promo', v_payment, 'Promo ' || v_q.promo_code);
    update public.promo_codes set used_count = used_count + 1 where id = v_q.promo_id;
    return query select v_payment, 0, 'granted'::text;
  else
    return query select v_payment, v_total, 'pending'::text;
  end if;
end $$;

create or replace function public.next_receipt_no() returns text
language sql security definer set search_path = public as $$
  select 'LR-' || to_char(now() at time zone 'Asia/Manila', 'YYYY') || '-' || lpad(nextval('public.receipt_seq')::text, 6, '0')
$$;

-- After the server creates the PayMongo session, it records the session on the member's own pending payment.
create or replace function public.attach_checkout(p_payment_id uuid, p_checkout_id text, p_checkout_url text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.payments
     set provider_checkout_id = p_checkout_id, checkout_url = p_checkout_url
   where id = p_payment_id and user_id = auth.uid() and status = 'pending' and provider_checkout_id is null;
  if not found then
    raise exception 'Payment not found.' using errcode = 'no_data_found';
  end if;
end $$;

-- ── Webhook: a checkout session was paid (service role only) ──
-- Idempotent: a repeated event id returns 'duplicate'; an already-paid payment returns 'already_paid'.
-- Returns 'granted' when access was granted now.
create or replace function public.apply_paid_checkout(
  p_event_id text,
  p_event_type text,
  p_payload jsonb,
  p_payment_id uuid,
  p_checkout_id text,
  p_provider_payment_id text,
  p_amount int,
  p_method text
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_pay public.payments;
  v_plan public.plans;
begin
  insert into public.webhook_events (id, provider, type, payload)
  values (p_event_id, 'paymongo', p_event_type, p_payload)
  on conflict (id) do nothing;
  if not found then
    return 'duplicate';
  end if;

  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    return 'unknown_payment';
  end if;
  if v_pay.provider_checkout_id is distinct from p_checkout_id then
    return 'checkout_mismatch';
  end if;
  if v_pay.status = 'paid' then
    return 'already_paid';
  end if;
  if v_pay.status = 'refunded' then
    return 'already_refunded';
  end if;
  if p_amount is null or p_amount < v_pay.amount_centavos then
    return 'amount_mismatch';
  end if;

  update public.payments
     set status = 'paid', paid_at = now(), provider_payment_id = p_provider_payment_id,
         method = p_method, raw = p_payload, receipt_no = public.next_receipt_no()
   where id = v_pay.id;

  select * into v_plan from public.plans where id = v_pay.plan_id;
  insert into public.entitlements (user_id, plan_id, exam_id, majors, ends_at, source, payment_id)
  values (v_pay.user_id, v_plan.id, v_plan.exam_id, v_pay.majors, public.plan_access_end(v_plan.id), 'payment', v_pay.id);

  if v_pay.promo_code_id is not null then
    update public.promo_codes set used_count = used_count + 1 where id = v_pay.promo_code_id;
  end if;
  return 'granted';
end $$;

-- Mark the receipt email as sent (service role).
create or replace function public.mark_receipt_sent(p_payment_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.payments set receipt_sent_at = now() where id = p_payment_id
$$;

-- ── Refunds ──
-- An admin marks a payment refunded (after refunding in PayMongo): access from it is revoked.
create or replace function public.refund_payment(p_payment_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can refund payments.' using errcode = 'insufficient_privilege';
  end if;
  if length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Give a reason for the refund.' using errcode = 'check_violation';
  end if;
  update public.payments
     set status = 'refunded', refunded_at = now(), refund_reason = p_reason, refunded_by = auth.uid()
   where id = p_payment_id and status = 'paid';
  if not found then
    raise exception 'Only a paid payment can be refunded.' using errcode = 'check_violation';
  end if;
  update public.entitlements
     set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = 'Refunded: ' || p_reason
   where payment_id = p_payment_id and revoked_at is null;
end $$;

-- Webhook: PayMongo reports a refund. A full refund revokes access; partial refunds are only logged.
create or replace function public.apply_refund_event(p_event_id text, p_payload jsonb, p_provider_payment_id text, p_amount int, p_status text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_pay public.payments;
begin
  insert into public.webhook_events (id, provider, type, payload)
  values (p_event_id, 'paymongo', 'payment.refund.updated', p_payload)
  on conflict (id) do nothing;
  if not found then return 'duplicate'; end if;
  if p_status is distinct from 'succeeded' then return 'ignored'; end if;
  select * into v_pay from public.payments where provider_payment_id = p_provider_payment_id for update;
  if not found then return 'unknown_payment'; end if;
  if v_pay.status <> 'paid' then return 'already_' || v_pay.status; end if;
  if p_amount < v_pay.amount_centavos then return 'partial'; end if;
  update public.payments set status = 'refunded', refunded_at = now(), refund_reason = 'Refunded in PayMongo' where id = v_pay.id;
  update public.entitlements set revoked_at = now(), revoke_reason = 'Refunded in PayMongo'
   where payment_id = v_pay.id and revoked_at is null;
  return 'refunded';
end $$;

-- ── Manual grant (admins: chat sales, goodwill) — always with a reason ──
create or replace function public.grant_access(p_user_id uuid, p_plan_id text, p_majors text[], p_reason text, p_ends_at timestamptz default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_plan public.plans;
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only admins can grant access.' using errcode = 'insufficient_privilege';
  end if;
  select * into v_plan from public.plans where id = p_plan_id;
  if not found then
    raise exception 'Unknown plan.' using errcode = 'check_violation';
  end if;
  insert into public.entitlements (user_id, plan_id, exam_id, majors, ends_at, source, granted_by, reason)
  values (p_user_id, v_plan.id, v_plan.exam_id, coalesce(p_majors, '{}'), coalesce(p_ends_at, public.plan_access_end(v_plan.id)), 'manual', auth.uid(), p_reason)
  returning id into v_id;
  return v_id;
end $$;

-- ── Devices: at most app_settings.device_limit active devices per member (staff exempt) ──
-- Returns 'ok', 'limit' (too many devices: sign one out first) or 'revoked' (signed out from another device).
create or replace function public.register_device(p_device_key text, p_label text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_dev public.devices;
  v_active int;
begin
  if v_uid is null or length(coalesce(p_device_key, '')) < 16 then
    return 'ok';
  end if;
  select * into v_dev from public.devices where user_id = v_uid and device_key = p_device_key;
  if found then
    if v_dev.revoked_at is not null then return 'revoked'; end if;
    update public.devices set last_seen_at = now(), label = left(p_label, 80) where id = v_dev.id;
    return 'ok';
  end if;
  -- Serialize registrations per user so two new devices can't both slip under the limit.
  perform pg_advisory_xact_lock(hashtext('devices:' || v_uid::text));
  select count(*) into v_active from public.devices where user_id = v_uid and revoked_at is null;
  if v_active >= (select device_limit from public.app_settings) and not public.is_staff() then
    return 'limit';
  end if;
  insert into public.devices (user_id, device_key, label) values (v_uid, p_device_key, left(p_label, 80));
  return 'ok';
end $$;

-- Sign out one of my other devices (it is signed out on its next visit).
create or replace function public.revoke_device(p_device_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.devices set revoked_at = now() where id = p_device_id and user_id = auth.uid() and revoked_at is null
$$;

-- Forget this device (on sign-out), freeing its slot.
create or replace function public.forget_device(p_device_key text) returns void
language sql security definer set search_path = public as $$
  delete from public.devices where user_id = auth.uid() and device_key = p_device_key
$$;

-- ── Who may call what ──
revoke execute on function public.apply_paid_checkout(text, text, jsonb, uuid, text, text, int, text) from public, anon, authenticated;
revoke execute on function public.apply_refund_event(text, jsonb, text, int, text) from public, anon, authenticated;
revoke execute on function public.mark_receipt_sent(uuid) from public, anon, authenticated;
revoke execute on function public.next_receipt_no() from public, anon, authenticated;
revoke execute on function public.plan_access_end(text) from public, anon;
revoke execute on function public.quote_plan(text, text) from public, anon;
revoke execute on function public.start_purchase(text, text, text) from public, anon;
revoke execute on function public.attach_checkout(uuid, text, text) from public, anon;
revoke execute on function public.refund_payment(uuid, text) from public, anon;
revoke execute on function public.grant_access(uuid, text, text[], text, timestamptz) from public, anon;
revoke execute on function public.register_device(text, text) from public, anon;
revoke execute on function public.revoke_device(uuid) from public, anon;
revoke execute on function public.forget_device(text) from public, anon;
grant execute on function public.apply_paid_checkout(text, text, jsonb, uuid, text, text, int, text) to service_role;
grant execute on function public.apply_refund_event(text, jsonb, text, int, text) to service_role;
grant execute on function public.mark_receipt_sent(uuid) to service_role;
grant execute on function public.next_receipt_no() to service_role;
grant execute on function public.plan_access_end(text) to authenticated, service_role;
grant execute on function public.quote_plan(text, text) to authenticated;
grant execute on function public.start_purchase(text, text, text) to authenticated;
grant execute on function public.attach_checkout(uuid, text, text) to authenticated;
grant execute on function public.refund_payment(uuid, text) to authenticated;
grant execute on function public.grant_access(uuid, text, text[], text, timestamptz) to authenticated;
grant execute on function public.register_device(text, text) to authenticated;
grant execute on function public.revoke_device(uuid) to authenticated;
grant execute on function public.forget_device(text) to authenticated;

-- Devices are changed only through the functions above (the M1 "own revoke" policy let members
-- un-revoke a device by direct update).
drop policy if exists "own revoke" on public.devices;
