-- QR payments: PalawanPay replaces Maya (the shop's own QR codes; PayMongo's checkout is unchanged).
-- Any Maya QR code that was uploaded is removed; past Maya submissions keep their record.

delete from public.payment_qr_codes where wallet = 'maya';
alter table public.payment_qr_codes drop constraint payment_qr_codes_wallet_check;
alter table public.payment_qr_codes add constraint payment_qr_codes_wallet_check check (wallet in ('gcash', 'palawanpay'));
alter table public.payments drop constraint payments_wallet_check;
alter table public.payments add constraint payments_wallet_check check (wallet in ('gcash', 'maya', 'palawanpay'));

-- Same as before, except the payment method recorded is the wallet itself (gcash / palawanpay).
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
    raise exception 'Choose how you paid.' using errcode = 'check_violation';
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
       set provider = 'manual', method = p_wallet, wallet = p_wallet, reference_no = v_ref,
           payer_name = nullif(left(btrim(coalesce(p_payer_name, '')), 80), ''),
           submitted_at = now()
     where id = v_pay.id;
  exception when unique_violation then
    raise exception 'This reference number was already submitted.' using errcode = 'unique_violation';
  end;
end $$;
