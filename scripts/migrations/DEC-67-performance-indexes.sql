-- DEC-67: فهارس الأداء الحرجة لتسريع استعلامات الصفحات وتقليل زمن الاستجابة
-- متوافق مع منفّذ الترحيل scripts/warehouse/03-run-migrate.mjs (بدون begin/commit)

create index if not exists idx_products_merchant_created
  on public.products (merchant_id, created_at desc);

create index if not exists idx_products_created_at
  on public.products (created_at desc);

create index if not exists idx_orders_merchant_status_created
  on public.orders (merchant_id, status, created_at desc);

create index if not exists idx_orders_user_created
  on public.orders (user_id, created_at desc);

create index if not exists idx_order_items_order_id
  on public.order_items (order_id);

create index if not exists idx_cart_items_user_created
  on public.cart_items (user_id, created_at desc);

create index if not exists idx_notifications_user_read_created
  on public.notifications (user_id, is_read, created_at desc);

create index if not exists idx_warehouse_items_merchant_wh
  on public.warehouse_items (merchant_id, warehouse_id);

create index if not exists idx_picking_lists_merchant_status_created
  on public.picking_lists (merchant_id, status, created_at desc);

create index if not exists idx_profiles_role_approval
  on public.profiles (role, approval_status);

notify pgrst, 'reload schema';
