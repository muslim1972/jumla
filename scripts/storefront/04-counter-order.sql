-- DEC-59. Apply in Supabase SQL Editor before enabling counter sales.
begin;
set local lock_timeout = '5s';
alter table public.orders add column if not exists counter_actor uuid references public.profiles(id);
alter table public.orders add column if not exists counter_key uuid;
alter table public.orders add column counter_name text, add column counter_ready boolean not null default false,
  add column counter_handed_at timestamptz, add column counter_handed_by uuid;
alter table public.orders alter column user_id drop not null;
alter table public.orders add constraint counter_identity check (
  (user_id is not null and counter_actor is null and counter_key is null) or
  (counter_actor is not null and counter_key is not null and counter_name is not null and (user_id is not null or is_credit is false))
);
-- Browser roles may still place ordinary orders under the existing policies.
create policy counter_server_insert on public.orders as restrictive for insert to anon,authenticated
  with check (counter_actor is null and counter_key is null and counter_name is null
    and not counter_ready and counter_handed_by is null and counter_handed_at is null);
create unique index counter_request on public.orders(merchant_id,counter_key) where counter_key is not null;

create or replace function public.issue_counter_order(p_actor uuid,p_merchant uuid,p_key uuid,
  p_name text,p_phone text,p_lines jsonb,p_store text,p_buyer uuid,p_preview boolean)
returns text language plpgsql security invoker set search_path = pg_catalog, public as $$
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
  buyers uuid[];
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
  select array_agg(id) into buyers from public.profiles where phone=p_phone and role::text in ('guest','buyer');
  if coalesce(cardinality(buyers),0)>1 or buyers[1] is distinct from p_buyer
    then raise exception 'حضوري — راجع تطابق حساب المشتري مع الهاتف'; end if;
  if not p_preview then
  inv := public.get_next_invoice_number(p_merchant);
  insert into public.orders(id,user_id,counter_name,merchant_id,counter_actor,counter_key,store_name,address,phone,
    subtotal,delivery_fee,total_rounded,status,support_phone,invoice_number,is_credit,amount_paid)
    values(oid,p_buyer,p_name,p_merchant,p_actor,p_key,coalesce(nullif(p_store,''),p_name),'استلام من المتجر',p_phone,
    0,0,0,'pending',support,inv,false,0);
  end if;
  for item in select l.*,sum(ceil(l.qty*l.factor)) over(partition by l.id) as needed
    from jsonb_to_recordset(p_lines) as l(id uuid,unit text,price numeric,qty integer,factor numeric)
    order by id,unit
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
  update public.orders set subtotal=subtotal_now,total_rounded=rounded where id=oid;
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
-- Freeze identity and require a picked list and a cashier payment.
create function public.guard_counter_order() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.counter_actor is null then
    if new.counter_actor is not null then raise exception 'لا يمكن تحويل نوع الطلب'; end if;
    return new;
  end if;
  if (new.merchant_id,new.user_id,new.counter_actor,new.counter_key,new.counter_name,new.phone)
    is distinct from (old.merchant_id,old.user_id,old.counter_actor,old.counter_key,old.counter_name,old.phone)
    or new.status in ('approved','dispatched','delivered','editing') or new.pending_edits is not null
    then raise exception 'حضوري — لا يمكن تحويل الفاتورة للتوصيل أو تعديل هويتها'; end if;
  if old.total_rounded>0 and (new.total_rounded,new.subtotal,new.delivery_fee) is distinct from
    (old.total_rounded,old.subtotal,old.delivery_fee) then raise exception 'حضوري — مبلغ الفاتورة ثابت'; end if;
  if old.cashier_received_at is not null and
    (new.status,new.amount_paid,new.is_credit,new.cashier_received_at) is distinct from
    (old.status,old.amount_paid,old.is_credit,old.cashier_received_at)
    then raise exception 'حضوري — تمت التسوية'; end if;
  if old.cashier_received_at is null and (new.status='completed' or new.cashier_received_at is not null) then
    if new.status<>'completed' or new.cashier_received_at is null or old.status<>'preparing'
      or auth.uid() is null or new.cashier_staff_id is distinct from auth.uid()
      or not (auth.uid()=old.merchant_id or coalesce(public.staff_has_perm(old.merchant_id,'cashier'),false))
      or not exists(select 1 from public.picking_lists where order_id=old.id and status='picked')
      or coalesce(new.amount_paid,0)<=0 or new.amount_paid>old.total_rounded
      or (new.amount_paid<old.total_rounded and (new.is_credit is not true or not exists(
        select 1 from public.trusted_buyers where merchant_id=old.merchant_id and buyer_id=old.user_id)))
      then raise exception 'حضوري — يلزم اكتمال الجمع وسداد كامل أو دفعة من مشترٍ موثوق'; end if;
  end if;
  if new.counter_handed_at is distinct from old.counter_handed_at and
    (old.cashier_received_at is null or old.counter_handed_at is not null or
     current_setting('jumla.counter_handoff',true) is distinct from old.id::text)
    then raise exception 'حضوري — التسليم بعد القاصة حصراً'; end if;
  return new;
end $$;
revoke all on function public.guard_counter_order() from public,anon,authenticated;
create trigger guard_counter_order before update on public.orders for each row execute function public.guard_counter_order();

create function public.guard_counter_pick() returns trigger language plpgsql security definer set search_path='' as $$
declare o public.orders%rowtype;
begin
  select * into o from public.orders where id=old.order_id and counter_actor is not null;
  if not found then return new; end if;
  if new.status in ('dispatched','handed_over','staged') or new.order_id<>old.order_id
    then raise exception 'حضوري — التسليم للمشتري حصراً'; end if;
  if new.status='completed' and o.counter_handed_at is null then
    if o.cashier_received_at is null or old.status<>'picked' then raise exception 'حضوري — لم تتم التسوية'; end if;
    new.status:='picked';
  end if;
  if old.status='picked' and new.status not in ('picked','completed') then raise exception 'حضوري — تم الجمع'; end if;
  if new.status='picked' and old.status='issued' then
    if exists(select 1 from public.picking_list_items where picking_list_id=old.id and confirmed_quantity is distinct from ordered_quantity)
      then raise exception 'حضوري — لا يمكن محاسبة المشتري على مواد ناقصة'; end if;
    update public.orders set counter_ready=true where id=o.id;
  end if;
  return new;
end $$;
revoke all on function public.guard_counter_pick() from public,anon,authenticated;
create trigger guard_counter_pick before update on public.picking_lists for each row execute function public.guard_counter_pick();

create function public.hand_counter_order(p_order uuid) returns void language plpgsql security definer set search_path='' as $$
declare o public.orders%rowtype;
begin
  select * into o from public.orders where id=p_order and counter_actor is not null
    and cashier_received_at is not null and status='completed' and counter_handed_at is null for update;
  if not found or auth.uid() is null then raise exception 'حضوري — راجع التسوية أو حالة التسليم'; end if;
  perform 1 from public.picking_lists where order_id=o.id and merchant_id=o.merchant_id and status='picked'
    and (auth.uid()=o.merchant_id or (picker_id=auth.uid() and public.staff_has_perm(o.merchant_id,'picking'))) for update;
  if not found then raise exception 'حضوري — القائمة ليست مسندة إليك'; end if;
  perform set_config('jumla.counter_handoff',o.id::text,true);
  update public.orders set counter_handed_at=now(),counter_handed_by=auth.uid() where id=o.id;
  update public.picking_lists set status='completed' where order_id=o.id;
end $$;
revoke all on function public.hand_counter_order(uuid) from public,anon;
grant execute on function public.hand_counter_order(uuid) to authenticated;

-- DEC-59. Same lookup as migration 11, with the order_items columns verified in production.
create or replace function public.get_cashier_invoice_lookup(
  p_merchant_id uuid,
  p_invoice_number integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_res jsonb;
begin
  if auth.uid() is null then
    raise exception 'غير مصرح';
  end if;

  if auth.uid() <> p_merchant_id
     and not (
       public.staff_is_active_of(p_merchant_id)
       and public.staff_has_perm(p_merchant_id, 'cashier')
     ) then
    raise exception 'البحث في فواتير الكاشير محصور بأمين الصندوق أو صاحب المتجر';
  end if;

  select jsonb_build_object(
    'order', jsonb_build_object(
      'id', o.id,
      'invoice_number', o.invoice_number,
      'status', o.status,
      'store_name', o.store_name,
      'phone', o.phone,
      'total_rounded', o.total_rounded,
      'returned_amount', coalesce(o.returned_amount, 0),
      'amount_paid', coalesce(o.amount_paid, 0),
      'is_credit', o.is_credit,
      'dispatched_driver_name', o.dispatched_driver_name,
      'dispatched_vehicle_plate', o.dispatched_vehicle_plate,
      'dispatched_at', o.dispatched_at,
      'created_at', o.created_at,
      'user_id', o.user_id,
      'is_trusted_buyer', exists (
        select 1 from public.trusted_buyers tb
        where tb.merchant_id = o.merchant_id and tb.buyer_id = o.user_id
      )
    ),
    'picking_list', (
      select jsonb_build_object(
        'id', pl.id,
        'status', pl.status,
        'picker_name', pl.picker_name,
        'issued_at', pl.issued_at,
        'picked_at', pl.picked_at,
        'dispatched_at', pl.dispatched_at,
        'items', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'id', pli.id,
              'product_name', pli.product_name,
              'unit_type', pli.unit_type,
              'ordered_quantity', pli.ordered_quantity,
              'confirmed_quantity', pli.confirmed_quantity,
              'returned_quantity', pli.returned_quantity,
              'return_reason', pli.return_reason,
              'return_confirmed_name', pli.return_confirmed_name,
              'return_confirmed_at', pli.return_confirmed_at,
              'price_per_unit', oi.product_price,
              'total_price', oi.product_price * oi.quantity
            )
            order by pli.product_name
          )
          from public.picking_list_items pli
          left join public.order_items oi on oi.id = pli.order_item_id
          where pli.picking_list_id = pl.id
        ), '[]'::jsonb)
      )
      from public.picking_lists pl
      where pl.order_id = o.id
      limit 1
    )
  )
  into v_res
  from public.orders o
  where o.merchant_id = p_merchant_id
    and o.invoice_number = p_invoice_number;

  return v_res;
end;
$$;

notify pgrst, 'reload schema';
commit;
