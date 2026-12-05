-- Proof of payment for manual GCash / PalawanPay payments: an optional receipt screenshot.
-- The buyer's browser shrinks it (JPEG, about 100–300 KB) and reads the reference number from it;
-- the screenshot is kept here so an admin can look at it next to the payment.
-- It is only a help: the admin still finds the reference number in the wallet's own history.
-- Screenshots hold personal data, so they are deleted 60 days after the payment was checked.

create table public.payment_proofs (
  payment_id    uuid primary key references public.payments(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  image_base64  text not null check (length(image_base64) <= 560000),  -- about 400 KB
  mime          text not null check (mime in ('image/png', 'image/jpeg', 'image/webp')),
  -- What the buyer's browser read from the screenshot (the buyer may have typed something else).
  ocr_reference text check (ocr_reference ~ '^[A-Z0-9]{6,30}$'),
  created_at    timestamptz not null default now()
);
create index payment_proofs_user on public.payment_proofs (user_id);
alter table public.payment_proofs enable row level security;
-- Rows are written only by submit_manual_payment().
create policy "owner or admin read" on public.payment_proofs for select
  using (user_id = auth.uid() or public.is_admin());
create policy "admin delete" on public.payment_proofs for delete using (public.is_admin());
grant select, delete on public.payment_proofs to authenticated;
grant select, insert, update, delete on public.payment_proofs to service_role;

-- The new version takes the screenshot too; the old 4-argument one goes so calls are not ambiguous.
drop function if exists public.submit_manual_payment(uuid, text, text, text);
create or replace function public.submit_manual_payment(
  p_payment_id uuid, p_wallet text, p_reference text, p_payer_name text default null,
  p_proof_base64 text default null, p_proof_mime text default null, p_ocr_reference text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_pay public.payments;
  v_ref text := public.normalize_reference(p_reference);
  v_ocr text := public.normalize_reference(p_ocr_reference);
  v_head bytea;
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
  -- The screenshot, if any: a real PNG / JPEG / WebP of at most about 400 KB.
  if p_proof_base64 is not null then
    if length(p_proof_base64) > 560000 or p_proof_mime is null
       or p_proof_mime not in ('image/png', 'image/jpeg', 'image/webp') then
      raise exception 'That picture is too big or not a PNG / JPG / WebP.' using errcode = 'check_violation';
    end if;
    begin
      v_head := substring(decode(p_proof_base64, 'base64') from 1 for 12);
    exception when others then
      raise exception 'That picture could not be read.' using errcode = 'check_violation';
    end;
    if not (
         (p_proof_mime = 'image/png'  and substring(v_head from 1 for 4) = '\x89504e47'::bytea)
      or (p_proof_mime = 'image/jpeg' and substring(v_head from 1 for 3) = '\xffd8ff'::bytea)
      or (p_proof_mime = 'image/webp' and substring(v_head from 1 for 4) = '\x52494646'::bytea
                                       and substring(v_head from 9 for 4) = '\x57454250'::bytea)) then
      raise exception 'That picture could not be read.' using errcode = 'check_violation';
    end if;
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
  if p_proof_base64 is not null then
    insert into public.payment_proofs (payment_id, user_id, image_base64, mime, ocr_reference)
    values (v_pay.id, v_uid, p_proof_base64, p_proof_mime,
            case when v_ocr ~ '^[A-Z0-9]{6,30}$' then v_ocr end)
    on conflict (payment_id) do update
      set image_base64 = excluded.image_base64, mime = excluded.mime,
          ocr_reference = excluded.ocr_reference, created_at = now();
  end if;
  -- Housekeeping: screenshots of payments checked more than 60 days ago are deleted.
  delete from public.payment_proofs pp using public.payments p
   where p.id = pp.payment_id and p.reviewed_at < now() - interval '60 days';
end $$;

revoke execute on function public.submit_manual_payment(uuid, text, text, text, text, text, text) from public, anon;
grant execute on function public.submit_manual_payment(uuid, text, text, text, text, text, text) to authenticated;
