-- ==============================================================================
-- 11-cashier-and-dispatch-workflow.sql
-- حوكمة دورة التجهيز الميداني وحسابات القاصة وفصل الواجبات (SoD)
-- متوافق مع دستور B.R.I.C.K v4.1 والقرار السيادي DEC-46
-- ==============================================================================

begin;

-- ① توسيع جدول orders بحقول عهدة السائق ومكتب الحسابات والقاصة
alter table public.orders
  add column if not exists dispatched_driver_name text,
  add column if not exists dispatched_vehicle_plate text,
  add column if not exists dispatched_at timestamptz,
  add column if not exists cashier_received_at timestamptz,
  add column if not exists cashier_staff_id uuid references public.profiles(id) on delete set null,
  add column if not exists cashier_staff_name text,
  add column if not exists cashier_notes text,
  add column if not exists returned_amount numeric default 0;

-- ② توسيع جدول picking_lists بحقول بيانات السائق والتسوية
alter table public.picking_lists
  add column if not exists dispatched_driver_name text,
  add column if not exists dispatched_vehicle_plate text,
  add column if not exists dispatched_at timestamptz,
  add column if not exists cashier_settled_at timestamptz,
  add column if not exists cashier_settled_by uuid references public.profiles(id) on delete set null;

-- ③ توسيع جدول picking_list_items بحقول المرتجع المؤيد مخزنياً
alter table public.picking_list_items
  add column if not exists returned_quantity integer not null default 0,
  add column if not exists return_reason text,
  add column if not exists return_confirmed_by uuid references public.profiles(id) on delete set null,
  add column if not exists return_confirmed_name text,
  add column if not exists return_confirmed_at timestamptz;

-- ④ تحديث قيود حالة picking_lists لتقبل الحالات الجديدة بسلاسة
do $$
declare
  rec record;
begin
  for rec in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'picking_lists'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%status%'
  loop
    execute format('alter table public.picking_lists drop constraint %I', rec.conname);
  end loop;

  alter table public.picking_lists
    add constraint picking_lists_status_check
    check (status in ('issued', 'picked', 'staged', 'dispatched', 'handed_over', 'completed', 'cancelled'));
end $$;

-- ⑤ تحديث قيد حالة orders لتقبل الحالات الميدانية
do $$
declare
  rec record;
begin
  for rec in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'orders'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%status%'
  loop
    execute format('alter table public.orders drop constraint %I', rec.conname);
  end loop;

  alter table public.orders
    add constraint orders_status_check
    check (status in ('pending', 'preparing', 'approved', 'dispatched', 'delivered', 'completed', 'rejected', 'cancelled', 'editing', 'archived'));
end $$;

-- ⑥ دالة تعيين عامل التجهيز وإشعار حسابه (معالجة عدم وجودها السابقة)
create or replace function public.assign_picking_worker(
  p_list_id uuid,
  p_picker_staff_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_list public.picking_lists%rowtype;
  v_picker_name text;
  v_invoice_number integer;
begin
  if auth.uid() is null then
    raise exception 'غير مصرح';
  end if;

  select *
    into v_list
  from public.picking_lists
  where id = p_list_id
  for update;

  if not found then
    raise exception 'قائمة التجهيز غير موجودة';
  end if;

  if auth.uid() <> v_list.merchant_id
     and not public.staff_has_perm(v_list.merchant_id, 'warehouse') then
    raise exception 'اعتماد القوائم محصور بصاحب المتجر أو موظف المخازن';
  end if;

  if v_list.status in ('dispatched', 'handed_over', 'completed', 'cancelled') then
    raise exception 'لا يمكن تعيين عامل لقائمة منتهية أو منطلقة';
  end if;

  select p.full_name
    into v_picker_name
  from public.profiles p
  where p.id = p_picker_staff_id
    and p.role = 'merchant_staff'
    and p.is_active
    and p.parent_merchant_id = v_list.merchant_id
    and p.permissions @> '["picking"]'::jsonb;

  if not found then
    raise exception 'عامل التجهيز يجب أن يكون موظفاً نشطاً بصلاحية التجهيز';
  end if;

  select o.invoice_number
    into v_invoice_number
  from public.orders o
  where o.id = v_list.order_id
    and o.merchant_id = v_list.merchant_id;

  if not found then
    raise exception 'تعذر العثور على أمر البيع المرتبط بالقائمة';
  end if;

  update public.picking_lists
  set picker_id = p_picker_staff_id,
      picker_name = v_picker_name
  where id = p_list_id;

  return jsonb_build_object(
    'order_id', v_list.order_id,
    'invoice_number', v_invoice_number
  );
end;
$$;

revoke all on function public.assign_picking_worker(uuid, uuid) from public, anon;
grant execute on function public.assign_picking_worker(uuid, uuid) to authenticated;

-- ⑦ دالة تسليم البضاعة للسائق وانطلاق الشحنة (من مسؤول التجهيز)
create or replace function public.dispatch_picking_order(
  p_list_id uuid,
  p_driver_name text,
  p_vehicle_plate text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_list public.picking_lists%rowtype;
  v_order public.orders%rowtype;
  v_caller_name text;
begin
  if auth.uid() is null then
    raise exception 'غير مصرح';
  end if;

  if trim(coalesce(p_driver_name, '')) = '' then
    raise exception 'يجب إدخال اسم السائق المكلف بالنقل';
  end if;

  if trim(coalesce(p_vehicle_plate, '')) = '' then
    raise exception 'يجب إدخال رقم مركبة التوصيل';
  end if;

  select *
    into v_list
  from public.picking_lists
  where id = p_list_id
  for update;

  if not found then
    raise exception 'قائمة التجهيز غير موجودة';
  end if;

  if auth.uid() <> v_list.merchant_id
     and not (
       public.staff_is_active_of(v_list.merchant_id)
       and (
         public.staff_has_perm(v_list.merchant_id, 'picking')
         or public.staff_has_perm(v_list.merchant_id, 'warehouse')
       )
     ) then
    raise exception 'تسليم الشحنة محصور بمسؤول التجهيز أو إدارة المخازن';
  end if;

  select full_name into v_caller_name from public.profiles where id = auth.uid();

  select *
    into v_order
  from public.orders
  where id = v_list.order_id
  for update;

  if not found then
    raise exception 'الطلب المرتبط غير موجود';
  end if;

  -- تحديث قائمة التجهيز
  update public.picking_lists
  set status = 'dispatched',
      dispatched_driver_name = trim(p_driver_name),
      dispatched_vehicle_plate = trim(p_vehicle_plate),
      dispatched_at = now(),
      handed_over_at = coalesce(handed_over_at, now()),
      handed_over_name = coalesce(handed_over_name, v_caller_name)
  where id = v_list.id;

  -- تحديث حالة الطلب
  update public.orders
  set status = 'dispatched',
      dispatched_driver_name = trim(p_driver_name),
      dispatched_vehicle_plate = trim(p_vehicle_plate),
      dispatched_at = now()
  where id = v_order.id;

  return jsonb_build_object(
    'success', true,
    'order_id', v_order.id,
    'invoice_number', v_order.invoice_number,
    'driver_name', trim(p_driver_name),
    'vehicle_plate', trim(p_vehicle_plate)
  );
end;
$$;

revoke all on function public.dispatch_picking_order(uuid, text, text) from public, anon;
grant execute on function public.dispatch_picking_order(uuid, text, text) to authenticated;

-- ⑧ دالة تأييد استلام المواد المعادة في المخزن (من أمين المخزن)
create or replace function public.confirm_warehouse_return(
  p_list_id uuid,
  p_returns jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_list public.picking_lists%rowtype;
  v_item public.picking_list_items%rowtype;
  v_input jsonb;
  v_return_qty integer;
  v_reason text;
  v_multiplier numeric;
  v_base_qty integer;
  v_warehouse_item_id uuid;
  v_balance integer;
  v_new_balance integer;
  v_staff_name text;
  v_returned_total_amount numeric := 0;
  v_unit_price numeric := 0;
begin
  if auth.uid() is null then
    raise exception 'غير مصرح';
  end if;

  select *
    into v_list
  from public.picking_lists
  where id = p_list_id
  for update;

  if not found then
    raise exception 'قائمة التجهيز غير موجودة';
  end if;

  if auth.uid() <> v_list.merchant_id
     and not (
       public.staff_is_active_of(v_list.merchant_id)
       and public.staff_has_perm(v_list.merchant_id, 'warehouse')
     ) then
    raise exception 'تأييد استلام المرتجع محصور بأمين المخزن أو صاحب المتجر';
  end if;

  select full_name into v_staff_name from public.profiles where id = auth.uid();

  for v_input in select value from jsonb_array_elements(p_returns)
  loop
    select *
      into v_item
    from public.picking_list_items
    where id = (v_input->>'item_id')::uuid
      and picking_list_id = v_list.id
    for update;

    if not found then
      raise exception 'بند القائمة غير موجود';
    end if;

    v_return_qty := (v_input->>'returned_quantity')::integer;
    if v_return_qty < 0 or v_return_qty > v_item.confirmed_quantity then
      raise exception 'كمية المرتجع غير صالحة';
    end if;

    if v_return_qty > 0 then
      v_reason := coalesce(nullif(trim(v_input->>'return_reason'), ''), 'مرتجع من المشتري عند التوصيل');

      -- تحديث بند القائمة بالمرتجع المؤيد
      update public.picking_list_items
      set returned_quantity = v_return_qty,
          return_reason = v_reason,
          return_confirmed_by = auth.uid(),
          return_confirmed_name = coalesce(v_staff_name, 'أمين المخزن'),
          return_confirmed_at = now()
      where id = v_item.id;

      -- إعادة المواد إلى رصيد المخزن الفعلي
      if v_item.product_id is not null then
        select coalesce(max((u.value->>'multiplier_to_base')::numeric), 1)
          into v_multiplier
        from public.products p
        cross join lateral jsonb_array_elements(coalesce(p.units, '[]'::jsonb)) u(value)
        where p.id = v_item.product_id
          and p.merchant_id = v_list.merchant_id
          and u.value->>'type' = v_item.unit_type;

        v_base_qty := ceil(v_return_qty * coalesce(v_multiplier, 1))::integer;

        if v_base_qty > 0 then
          select wi.id, wi.quantity
            into v_warehouse_item_id, v_balance
          from public.warehouse_items wi
          where wi.merchant_id = v_list.merchant_id
            and wi.warehouse_id = v_list.warehouse_id
            and wi.product_id = v_item.product_id
          for update;

          if found then
            v_new_balance := v_balance + v_base_qty;
            update public.warehouse_items
            set quantity = v_new_balance,
                updated_at = now()
            where id = v_warehouse_item_id;

            insert into public.warehouse_movements (
              merchant_id,
              warehouse_id,
              product_id,
              kind,
              quantity,
              balance_after,
              reference_type,
              reference_id,
              note,
              performed_by
            )
            values (
              v_list.merchant_id,
              v_list.warehouse_id,
              v_item.product_id,
              'in',
              v_base_qty,
              v_new_balance,
              'picking_list_items_return',
              v_item.id,
              format('مرتجع من السائق مؤيد مخزنياً — القائمة #%s (السائق: %s)', v_list.id, coalesce(v_list.dispatched_driver_name, 'غير محدد')),
              auth.uid()
            );
          end if;
        end if;
      end if;

      -- احتساب قيمة المرتجع لخصمها من الفاتورة
      select coalesce(oi.price_per_unit, 0)
        into v_unit_price
      from public.order_items oi
      where oi.id = v_item.order_item_id;

      v_returned_total_amount := v_returned_total_amount + (v_return_qty * v_unit_price);
    end if;
  end loop;

  -- تحديث قيمة المرتجع في أمر البيع
  if v_returned_total_amount > 0 then
    update public.orders
    set returned_amount = coalesce(returned_amount, 0) + v_returned_total_amount
    where id = v_list.order_id;
  end if;

  return jsonb_build_object(
    'success', true,
    'returned_total_amount', v_returned_total_amount
  );
end;
$$;

revoke all on function public.confirm_warehouse_return(uuid, jsonb) from public, anon;
grant execute on function public.confirm_warehouse_return(uuid, jsonb) to authenticated;

-- ⑨ دالة تسوية الفاتورة في مكتب الحسابات والقاصة (الحالات الثلاث)
create or replace function public.settle_cashier_order(
  p_order_id uuid,
  p_cash_received numeric,
  p_is_credit boolean,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_staff_name text;
  v_net_required numeric;
  v_debt_amount numeric := 0;
  v_is_trusted boolean := false;
begin
  if auth.uid() is null then
    raise exception 'غير مصرح';
  end if;

  select *
    into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'أمر البيع غير موجود';
  end if;

  if auth.uid() <> v_order.merchant_id
     and not (
       public.staff_is_active_of(v_order.merchant_id)
       and public.staff_has_perm(v_order.merchant_id, 'cashier')
     ) then
    raise exception 'تسوية الفواتير واستلام النقد محصور بأمين الصندوق أو صاحب المتجر';
  end if;

  if v_order.status = 'completed' then
    raise exception 'هذه الفاتورة مسددة ومكتملة مسبقاً';
  end if;

  select full_name into v_staff_name from public.profiles where id = auth.uid();

  -- احتساب الصافي المطلوب بعد خصم المرتجع المؤيد مخزنياً
  v_net_required := greatest(0, coalesce(v_order.total_rounded, 0) - coalesce(v_order.returned_amount, 0));

  if p_cash_received < 0 then
    raise exception 'المبلغ المقبوض لا يمكن أن يكون سالباً';
  end if;

  if p_is_credit then
    -- التحقق من إدراج المشتري في قائمة الثقات
    select exists (
      select 1 from public.trusted_buyers
      where merchant_id = v_order.merchant_id
        and buyer_id = v_order.user_id
    ) into v_is_trusted;

    if not v_is_trusted then
      raise exception 'لا يمكن ترحيل آجل لمشتري غير مدرج في قائمة الثقات';
    end if;

    v_debt_amount := greatest(0, v_net_required - p_cash_received);
  else
    -- سداد كامل نقداً: المبلغ المقبوض يجب أن يغطي الصافي
    if p_cash_received < v_net_required then
      raise exception 'المبلغ المسدد أقل من الصافي المطلوب (المطلوب: % د.ع). استخدم خيار الآجل للمشترين الموثوقين.', v_net_required;
    end if;
    v_debt_amount := 0;
  end if;

  -- تحديث أمر البيع
  update public.orders
  set status = 'completed',
      amount_paid = p_cash_received,
      is_credit = (v_debt_amount > 0),
      delivered_at = coalesce(delivered_at, now()),
      cashier_received_at = now(),
      cashier_staff_id = auth.uid(),
      cashier_staff_name = coalesce(v_staff_name, 'أمين الصندوق'),
      cashier_notes = trim(p_notes)
  where id = v_order.id;

  -- تحديث قائمة التجهيز
  update public.picking_lists
  set status = 'completed',
      cashier_settled_at = now(),
      cashier_settled_by = auth.uid()
  where order_id = v_order.id;

  return jsonb_build_object(
    'success', true,
    'order_id', v_order.id,
    'invoice_number', v_order.invoice_number,
    'cash_received', p_cash_received,
    'debt_amount', v_debt_amount,
    'is_credit', (v_debt_amount > 0),
    'net_required', v_net_required,
    'returned_amount', coalesce(v_order.returned_amount, 0)
  );
end;
$$;

revoke all on function public.settle_cashier_order(uuid, numeric, boolean, text) from public, anon;
grant execute on function public.settle_cashier_order(uuid, numeric, boolean, text) to authenticated;

-- ⑩ دالة جلب بيانات فاتورة الكاشير برقم الفاتورة (للبحث السريع)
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
              'price_per_unit', oi.price_per_unit,
              'total_price', oi.total_price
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

revoke all on function public.get_cashier_invoice_lookup(uuid, integer) from public, anon;
grant execute on function public.get_cashier_invoice_lookup(uuid, integer) to authenticated;

commit;
