-- ==============================================================================
-- 12-staff-order-items-rls-and-cashier.sql
-- إصلاح سياسة RLS لجدول order_items وجدول orders لموظفي التاجر
-- (المبيعات، المخازن، والحسابات والقاصة) وفق القرار المعماري DEC-49
-- ==============================================================================

begin;

-- ① تمكين موظفي التاجر (المبيعات والمخازن والحسابات) من قراءة عناصر طلبات متجرهم فقط
drop policy if exists order_items_staff_select on public.order_items;
create policy order_items_staff_select on public.order_items
  for select to authenticated
  using (
    public.get_user_role(auth.uid()) = 'merchant_staff'
    and exists (
      select 1
      from public.orders o
      where o.id = order_items.order_id
        and public.staff_is_active_of(o.merchant_id)
        and (
          public.staff_has_perm(o.merchant_id, 'sales')
          or public.staff_has_perm(o.merchant_id, 'warehouse')
          or public.staff_has_perm(o.merchant_id, 'cashier')
        )
    )
  );

-- ② تحديث سياسة قراءة orders لموظفي التاجر لتشمل موظف الحسابات والقاصة (cashier)
drop policy if exists orders_staff_select on public.orders;
create policy orders_staff_select on public.orders
  for select to authenticated
  using (
    public.get_user_role(auth.uid()) = 'merchant_staff'
    and public.staff_is_active_of(merchant_id)
    and (
      public.staff_has_perm(merchant_id, 'sales')
      or public.staff_has_perm(merchant_id, 'warehouse')
      or public.staff_has_perm(merchant_id, 'cashier')
    )
  );

-- ③ تحديث سياسة تحديث orders لموظفي التاجر لتشمل موظف الحسابات والقاصة (cashier)
drop policy if exists orders_staff_update on public.orders;
create policy orders_staff_update on public.orders
  for update to authenticated
  using (
    public.get_user_role(auth.uid()) = 'merchant_staff'
    and public.staff_is_active_of(merchant_id)
    and (
      public.staff_has_perm(merchant_id, 'sales')
      or public.staff_has_perm(merchant_id, 'warehouse')
      or public.staff_has_perm(merchant_id, 'cashier')
    )
  )
  with check (
    public.get_user_role(auth.uid()) = 'merchant_staff'
    and public.staff_is_active_of(merchant_id)
    and (
      public.staff_has_perm(merchant_id, 'sales')
      or public.staff_has_perm(merchant_id, 'warehouse')
      or public.staff_has_perm(merchant_id, 'cashier')
    )
  );

commit;
