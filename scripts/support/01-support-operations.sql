-- DEC-63: منظومة عمليات موظف الدعم الفني (التذاكر، سجل التدقيق غير القابل للتعديل، وتشديد الصلاحيات)
-- قابل لإعادة التنفيذ بأمان (Idempotent). يُنفّذ في Supabase SQL Editor.

begin;
set local lock_timeout = '5s';

-- 1. إضافة عمود ملاحظات الدعم الفني على جدول الطلبات
alter table public.orders
  add column if not exists support_notes text;

-- 2. جدول بلاغات ومشاكل موظف الدعم (من الماركتات والتجار)
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_number bigserial unique,
  order_id uuid references public.orders(id) on delete set null,
  invoice_number integer,
  merchant_id uuid references public.profiles(id) on delete set null,
  buyer_id uuid references public.profiles(id) on delete set null,
  reporter_type text not null check (reporter_type in ('market', 'merchant')),
  reporter_name text not null,
  reporter_phone text,
  category text not null check (category in ('order_issue', 'product_price', 'merchant_unresponsive', 'delivery', 'other')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'open' check (status in ('open', 'in_progress', 'escalated_admin', 'resolved')),
  title text not null,
  description text not null,
  action_taken text,
  created_by uuid references public.profiles(id) on delete set null,
  created_by_name text not null,
  escalated_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_support_tickets_status_created
  on public.support_tickets (status, created_at desc);

create index if not exists idx_support_tickets_merchant
  on public.support_tickets (merchant_id);

-- 3. جدول سجل عمليات موظف الدعم (غير قابل للتعديل أو الحذف - Immutable Audit Trail)
create table if not exists public.support_operation_logs (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid references public.profiles(id) on delete set null,
  staff_name text not null,
  order_id uuid references public.orders(id) on delete set null,
  invoice_number integer,
  merchant_id uuid references public.profiles(id) on delete set null,
  action_type text not null check (action_type in ('add_item', 'remove_item', 'update_qty', 'update_notes', 'propose_edit', 'ticket_action', 'escalate_admin')),
  reason text not null,
  before_snapshot jsonb,
  after_snapshot jsonb,
  changes_summary text not null,
  merchant_notified boolean not null default false,
  requires_merchant_approval boolean not null default false,
  approval_status text not null default 'applied' check (approval_status in ('applied', 'pending_merchant', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

create index if not exists idx_support_op_logs_order_created
  on public.support_operation_logs (order_id, created_at desc);

create index if not exists idx_support_op_logs_staff_created
  on public.support_operation_logs (staff_id, created_at desc);

-- 4. تفعيل RLS وسياسات الحماية الصارمة
alter table public.support_tickets enable row level security;
alter table public.support_operation_logs enable row level security;

drop policy if exists "Support staff can view tickets" on public.support_tickets;
create policy "Support staff can view tickets"
  on public.support_tickets for select
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role in ('support', 'call_center', 'admin')
  ));

drop policy if exists "Support staff can insert tickets" on public.support_tickets;
create policy "Support staff can insert tickets"
  on public.support_tickets for insert
  with check (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role in ('support', 'call_center', 'admin')
  ));

drop policy if exists "Support staff can update tickets" on public.support_tickets;
create policy "Support staff can update tickets"
  on public.support_tickets for update
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role in ('support', 'call_center', 'admin')
  ));

drop policy if exists "Support staff can view operation logs" on public.support_operation_logs;
create policy "Support staff can view operation logs"
  on public.support_operation_logs for select
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role in ('support', 'call_center', 'admin')
  ));

drop policy if exists "Support staff can insert operation logs" on public.support_operation_logs;
create policy "Support staff can insert operation logs"
  on public.support_operation_logs for insert
  with check (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role in ('support', 'call_center', 'admin')
  ));

-- 5. سحب الصلاحيات الخطرة القديمة (مبدأ أقل صلاحية: لا حذف للطلبات ولا تعديل لأسعار التجار)
drop policy if exists "Support can delete orders" on public.orders;
drop policy if exists "Support can update products" on public.products;
drop policy if exists "Support can delete products" on public.products;

commit;
