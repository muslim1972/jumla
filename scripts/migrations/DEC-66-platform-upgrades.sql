-- DEC-66: الترقية المعمارية الشاملة
-- 1) إضافة صورة البروفايل (profiles.avatar_url) وبوكت التخزين avatars وسياسات RLS
-- 2) استكمال أعمدة app_settings (قنوات التواصل + التحكم الديناميكي بظهور الإعلانات)
-- 3) عزل مشتري الفاتورة الحضورية كمشتري عابر حصراً (user_id = NULL)
-- قابل لإعادة التنفيذ بأمان (Idempotent). متوافق مع منفّذ الترحيل scripts/warehouse/03-run-migrate.mjs و Supabase SQL Editor.

-- 1. عمود صورة البروفايل لجميع المستخدمين
alter table public.profiles
  add column if not exists avatar_url text;

-- 2. إنشاء/تحديث حاوية (Bucket) صور البروفايل
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- سياسات RLS على storage.objects لحاوية avatars
drop policy if exists "Avatars public read" on storage.objects;
create policy "Avatars public read"
  on storage.objects for select
  to public
  using (bucket_id = 'avatars');

drop policy if exists "Avatars owner insert" on storage.objects;
create policy "Avatars owner insert"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Avatars owner update" on storage.objects;
create policy "Avatars owner update"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Avatars owner delete" on storage.objects;
create policy "Avatars owner delete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 3. استكمال أعمدة app_settings لقنوات التواصل وإعدادات ظهور الإعلانات
alter table public.app_settings
  add column if not exists whatsapp_number text,
  add column if not exists telegram_link text,
  add column if not exists facebook_link text,
  add column if not exists ad_visibility jsonb not null default '{}'::jsonb,
  add column if not exists updated_at timestamptz not null default now();

-- سياسة RLS تسمح للمشرف العام فقط بتحديث أو إدراج إعدادات التطبيق
drop policy if exists "Admin can insert app_settings" on public.app_settings;
create policy "Admin can insert app_settings"
  on public.app_settings for insert
  to authenticated
  with check (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  ));

drop policy if exists "Admin can update app_settings" on public.app_settings;
create policy "Admin can update app_settings"
  on public.app_settings for update
  to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  ))
  with check (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  ));

-- 4. تحديث دالة الفاتورة الحضورية لعزل المشتري كمشتري عابر حصراً (user_id = NULL)
create or replace function public.issue_counter_order(
  p_actor uuid,
  p_merchant uuid,
  p_key uuid,
  p_name text,
  p_phone text,
  p_lines jsonb,
  p_store text,
  p_buyer uuid,
  p_preview boolean
)
returns text
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  item record;
  prod public.products%rowtype;
  u jsonb;
  price_now numeric;
  factor_now numeric;
  required_qty integer;
  balance integer;
  wh uuid;
  oid uuid := gen_random_uuid();
  inv public.orders.invoice_number%type;
  subtotal_now numeric := 0;
  rounded numeric;
  support text;
  pick_id uuid;
begin
  select support_phone into support from public.profiles
    where id=p_merchant and role='merchant' and is_active and warehouse_enabled for share;
  if not found then raise exception 'حضوري — تحقق من تفعيل المخازن للمتجر'; end if;

  perform 1 from public.profiles where id=p_actor and is_active and
    (id=p_merchant or (role='merchant_staff' and parent_merchant_id=p_merchant
     and permissions @> '["sales"]'::jsonb)) for share;
  if not found then raise exception 'حضوري — لا تملك صلاحية المبيعات'; end if;

  if p_key is null or p_lines is null or jsonb_array_length(p_lines) not between 1 and 200
    then raise exception 'حضوري — تحقق من البنود'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_key::text,0));

  select invoice_number into inv from public.orders where merchant_id=p_merchant and counter_key=p_key;
  if found then return inv::text; end if;

  select id into wh from public.warehouses where merchant_id=p_merchant and is_default for share;
  if wh is null or p_phone !~ '^07[0-9]{9}$' or nullif(trim(p_name),'') is null
    then raise exception 'حضوري — يلزم مخزن افتراضي واسم المشتري ورقم الهاتف'; end if;

  -- عزل المشتري الحضوري دائماً كمشتري عابر (user_id = null, is_credit = false)
  if not p_preview then
    inv := public.get_next_invoice_number(p_merchant);
    insert into public.orders(
      id, user_id, counter_name, merchant_id, counter_actor, counter_key,
      store_name, address, phone, subtotal, delivery_fee, total_rounded,
      status, support_phone, invoice_number, is_credit, amount_paid
    )
    values(
      oid, null, p_name, p_merchant, p_actor, p_key,
      coalesce(nullif(p_store,''), p_name), 'استلام من المتجر', p_phone,
      0, 0, 0, 'pending', support, inv, false, 0
    );
  end if;

  for item in select l.*, sum(ceil(l.qty*l.factor)) over(partition by l.id) as needed
    from jsonb_to_recordset(p_lines) as l(id uuid, unit text, price numeric, qty integer, factor numeric)
    order by id, unit
  loop
    select * into prod from public.products where id=item.id and merchant_id=p_merchant for update;
    if not found or item.qty is null or item.qty < 1 or item.unit is null
      then raise exception 'حضوري — منتج أو كمية غير صالحة'; end if;

    if coalesce(jsonb_array_length(prod.units::jsonb),0)>0 then
      select value into u from jsonb_array_elements(prod.units::jsonb) where value->>'type'=item.unit;
      if not found then raise exception 'حضوري — تغيرت وحدة البيع'; end if;
      price_now := coalesce(nullif((u->>'price')::numeric,0),prod.price);
      factor_now := coalesce((u->>'multiplier_to_base')::numeric,1);
    else
      if prod.unit_type::text is distinct from item.unit then raise exception 'حضوري — وحدة غير متاحة'; end if;
      price_now := prod.price;
      factor_now := 1;
    end if;

    if price_now is null or price_now<=0 or factor_now<=0 or price_now is distinct from item.price
       or factor_now is distinct from item.factor then raise exception 'حضوري — تغير السعر أو الوحدة. أعد إضافة المادة'; end if;

    required_qty := ceil(factor_now*item.qty);
    subtotal_now := subtotal_now + price_now*item.qty;

    if p_preview then
      if not exists(select 1 from public.warehouse_items where warehouse_id=wh and product_id=item.id
        and merchant_id=p_merchant and quantity>=item.needed)
        then raise exception 'حضوري — رصيد المخزن لا يكفي لمادة %',prod.name; end if;
      continue;
    end if;

    update public.warehouse_items set quantity=quantity-required_qty, updated_at=now()
     where warehouse_id=wh and product_id=item.id and merchant_id=p_merchant and quantity>=required_qty
     returning quantity into balance;
    if not found then raise exception 'حضوري — رصيد المخزن لا يكفي لمادة %',prod.name; end if;

    insert into public.warehouse_movements(merchant_id,warehouse_id,product_id,kind,quantity,balance_after,reference_type,reference_id,performed_by)
      values(p_merchant,wh,item.id,'order_deduction',-required_qty,balance,'orders',oid,p_actor);

    insert into public.order_items(order_id,product_id,product_name,product_price,quantity,unit_type)
      values(oid,item.id,prod.name,price_now,item.qty,item.unit);
  end loop;

  rounded := round(subtotal_now/250)*250;
  if rounded<=0 then raise exception 'حضوري — المبلغ بعد التقريب صفر'; end if;
  if p_preview then return rounded::text; end if;

  update public.orders set subtotal=subtotal_now, total_rounded=rounded where id=oid;

  if p_actor<>p_merchant then
    insert into public.picking_lists(merchant_id,order_id,warehouse_id,status,issued_by,issued_by_name,issued_at)
      select p_merchant,oid,wh,'issued',p_actor,full_name,now() from public.profiles where id=p_actor
      returning id into pick_id;
    insert into public.picking_list_items(picking_list_id,order_item_id,product_id,product_name,unit_type,
      ordered_quantity,confirmed_quantity,shortage_quantity)
      select pick_id,id,product_id,product_name,unit_type,quantity,quantity,0 from public.order_items where order_id=oid;
    update public.orders set status='preparing' where id=oid;
  end if;

  return inv::text;
end $$;

revoke all on function public.issue_counter_order(uuid,uuid,uuid,text,text,jsonb,text,uuid,boolean) from public,anon,authenticated;
grant execute on function public.issue_counter_order(uuid,uuid,uuid,text,text,jsonb,text,uuid,boolean) to service_role;

notify pgrst, 'reload schema';
