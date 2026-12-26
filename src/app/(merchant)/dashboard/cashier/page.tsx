import { redirect } from "next/navigation"
import { getActorContext, hasPermission, resolveStaffHome } from "@/features/staff/lib/guard"
import { createClient } from "@/utils/supabase/server"
import { CashierClient } from "./cashier-client"

export const dynamic = "force-dynamic"
export const revalidate = 0

interface Props {
  searchParams: Promise<{ invoice?: string | string[] }>
}

export default async function CashierPage({ searchParams }: Props) {
  const params = await searchParams
  const invoiceParam = typeof params.invoice === "string" && /^\d+$/.test(params.invoice)
    ? Number(params.invoice)
    : undefined

  const ctx = await getActorContext()
  if (!ctx) redirect("/login")

  if (ctx.role === "merchant_staff" && !hasPermission(ctx, "cashier")) {
    redirect(resolveStaffHome(ctx.permissions))
  }

  const supabase = await createClient()

  // جلب آخر الفواتير المسواة اليوم في القاصة
  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)

  const [recentRes, pendingRes] = await Promise.all([
    supabase
      .from("orders")
      .select(`
        id,
        invoice_number,
        store_name,
        amount_paid,
        total_rounded,
        returned_amount,
        is_credit,
        cashier_received_at,
        cashier_staff_name,
        dispatched_driver_name
      `)
      .eq("merchant_id", ctx.merchantId)
      .eq("status", "completed")
      .not("cashier_received_at", "is", null)
      .gte("cashier_received_at", todayStart.toISOString())
      .order("cashier_received_at", { ascending: false })
      .limit(15),
    supabase
      .from("orders")
      .select(`
        id,
        invoice_number,
        store_name,
        total_rounded,
        returned_amount,
        status,
        dispatched_driver_name,
        created_at
      `)
      .eq("merchant_id", ctx.merchantId)
      .or("status.in.(dispatched,approved,delivered),and(status.eq.preparing,counter_ready.eq.true)")
      .not("invoice_number", "is", null)
      .order("created_at", { ascending: false })
      .limit(30),
  ])

  const recentSettlements = recentRes.data
  const pendingInvoices = pendingRes.data

  return (
    <CashierClient
      merchantId={ctx.merchantId}
      currentUserId={ctx.userId}
      cashierStaffName={ctx.fullName || "أمين الصندوق"}
      initialInvoiceNumber={invoiceParam}
      initialRecentSettlements={recentSettlements || []}
      initialPendingInvoices={pendingInvoices || []}
    />
  )
}
