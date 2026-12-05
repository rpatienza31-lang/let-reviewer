-- Manual GCash / Maya QR payments (decision 2026-12-05, replaces "access only by the PayMongo webhook"):
-- the buyer pays the shop's QR code in their wallet app, then submits the wallet reference number.
-- An admin checks the reference in the wallet's transaction history and approves it; only
-- approve_manual_payment() grants access from a manual payment. PayMongo stays available.

-- ── Payments: the buyer's submission and the admin's review ──
alter table public.payments
  add column wallet        text check (wallet in ('gcash', 'maya')),
  add column reference_no  text check (reference_no ~ '^[A-Z0-9]{6,30}$'),
  add column payer_name    text check (length(payer_name) <= 80),
  add column submitted_at  timestamptz,
  add column reviewed_at   timestamptz,
  add column reviewed_by   uuid references auth.users(id),
  add column reject_reason text;
-- A reference number can be used once, unless that submission was rejected.
create unique index payments_wallet_reference on public.payments (wallet, reference_no)
  where reference_no is not null and status <> 'failed';
create index payments_manual_queue on public.payments (submitted_at)
  where provider = 'manual' and status = 'pending';

-- ── The shop's QR codes (images uploaded by an admin) ──
create table public.payment_qr_codes (
  wallet        text primary key check (wallet in ('gcash', 'maya')),
  account_name  text not null check (length(btrim(account_name)) between 1 and 80),
  image_base64  text not null check (length(image_base64) <= 700000),  -- about 500 KB
  mime          text not null check (mime in ('image/png', 'image/jpeg', 'image/webp')),
  is_active     boolean not null default true,
  updated_by    uuid references auth.users(id),
  updated_at    timestamptz not null default now()
);
create trigger payment_qr_codes_touch before update on public.payment_qr_codes
  for each row execute function public.touch_updated_at();
alter table public.payment_qr_codes enable row level security;
create policy "members read active" on public.payment_qr_codes for select
  using ((is_active and auth.uid() is not null) or public.is_admin());
create policy "admin all" on public.payment_qr_codes for all
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.payment_qr_codes to authenticated, service_role;

-- Reference numbers are stored as letters and digits only, upper case ("1234 567 890" → "1234567890").
create or replace function public.normalize_reference(p text) returns text
language sql immutable as $$
  select nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '')
$$;

-- ── Member: submit the reference number for one of their own pending payments ──
create or replace function public.submit_manual_payment(p_payment_id uuid, p_wallet text, p_reference text, p_payer_name text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_pay public.payments;
  v_ref text := public.normalize_reference(p_reference);
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = 'insufficient_privilege';
  end if;
  select * into v_pay from public.payments where id = p_payment_id and user_id = v_uid for update;
  if not found then
    raise exception 'Payment not found.' using errcode = 'no_data_found';
  end if;
  if v_pay.status <> 'pending' or v_pay.provider_checkout_id is not null or v_pay.reviewed_at is not null then
    raise exception 'This payment can no longer be changed.' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.payment_qr_codes where wallet = p_wallet and is_active) then
    raise exception 'Choose GCash or Maya.' using errcode = 'check_violation';
  end if;
  if v_ref is null or v_ref !~ '^[A-Z0-9]{6,30}$' then
    raise exception 'Enter the reference number exactly as shown on your receipt.' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.payments
       where user_id = v_uid and provider = 'manual' and status = 'pending' and id <> v_pay.id) >= 3 then
    raise exception 'You already have payments waiting to be checked. Please wait for them first.' using errcode = 'check_violation';
  end if;
  begin
    update public.payments
       set provider = 'manual', method = case p_wallet when 'maya' then 'paymaya' else 'gcash' end,
           wallet = p_wallet, reference_no = v_ref,
           payer_name = nullif(left(btrim(coalesce(p_payer_name, '')), 80), ''),
           submitted_at = now()
     where id = v_pay.id;
  exception when unique_violation then
    raise exception 'This reference number was already submitted.' using errcode = 'unique_violation';
  end;
end $$;

-- ── Admin: approve (grants access) or reject ──
create or replace function public.approve_manual_payment(p_payment_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_pay public.payments;
  v_plan public.plans;
begin
  if not public.is_admin() then
    raise exception 'Only admins can approve payments.' using errcode = 'insufficient_privilege';
  end if;
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found or v_pay.provider <> 'manual' or v_pay.submitted_at is null then
    raise exception 'Payment not found.' using errcode = 'no_data_found';
  end if;
  if v_pay.status <> 'pending' then
    raise exception 'This payment was already reviewed.' using errcode = 'check_violation';
  end if;
  update public.payments
     set status = 'paid', paid_at = now(), receipt_no = public.next_receipt_no(),
         reviewed_at = now(), reviewed_by = auth.uid()
   where id = v_pay.id;
  select * into v_plan from public.plans where id = v_pay.plan_id;
  insert into public.entitlements (user_id, plan_id, exam_id, majors, ends_at, source, payment_id)
  values (v_pay.user_id, v_plan.id, v_plan.exam_id, v_pay.majors, public.plan_access_end(v_plan.id), 'payment', v_pay.id);
  if v_pay.promo_code_id is not null then
    update public.promo_codes set used_count = used_count + 1 where id = v_pay.promo_code_id;
  end if;
end $$;

create or replace function public.reject_manual_payment(p_payment_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can reject payments.' using errcode = 'insufficient_privilege';
  end if;
  if length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Give a reason so the buyer knows what to fix.' using errcode = 'check_violation';
  end if;
  update public.payments
     set status = 'failed', reject_reason = left(btrim(p_reason), 300), reviewed_at = now(), reviewed_by = auth.uid()
   where id = p_payment_id and provider = 'manual' and status = 'pending' and submitted_at is not null;
  if not found then
    raise exception 'This payment was already reviewed.' using errcode = 'check_violation';
  end if;
end $$;

revoke execute on function public.submit_manual_payment(uuid, text, text, text) from public, anon;
revoke execute on function public.approve_manual_payment(uuid) from public, anon;
revoke execute on function public.reject_manual_payment(uuid, text) from public, anon;
grant execute on function public.submit_manual_payment(uuid, text, text, text) to authenticated;
grant execute on function public.approve_manual_payment(uuid) to authenticated;
grant execute on function public.reject_manual_payment(uuid, text) to authenticated;
