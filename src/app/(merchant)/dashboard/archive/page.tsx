import { createClient } from "@/utils/supabase/server"
import { supabaseAdmin } from "@/utils/supabase/admin"
import { redirect } from "next/navigation"
import { Archive as ArchiveIcon } from "lucide-react"
import { ArchiveClient } from "./archive-client"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function MerchantArchivePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect("/login")
  }

  const [profileResponse, ordersResponse] = await Promise.all([
    supabase.from('profiles').select('full_name').eq('id', user.id).single(),
    // Fetch completed orders for this merchant
    supabase
      .from("orders")
      .select(`
        id,
        store_name,
        counter_name,
        counter_actor,
        address,
        phone,
        total_rounded,
        subtotal,
        delivery_fee,
        invoice_number,
        delivered_at,
        created_at,
        status,
        delivery_worker_id,
        delivery_worker_name,
        items:order_items(
          id,
          product_name,
          product_price,
          quantity,
          unit_type
        )
      `)
      .eq("merchant_id", user.id)
      .eq("status", "completed")
      .order("created_at", { ascending: false }),
  ])

  const { data: profile } = profileResponse
  const { data: orders } = ordersResponse
  const merchantName = profile?.full_name || user.user_metadata?.full_name || "تاجر"

  const actorIds = Array.from(
    new Set((orders || []).map((o) => o.counter_actor).filter((id): id is string => Boolean(id)))
  )
  const actorMap = new Map<string, string>()
  if (actorIds.length > 0) {
    const { data: actors } = await supabaseAdmin
      .from("profiles")
      .select("id, full_name, role")
      .in("id", actorIds)
    for (const actor of actors || []) {
      actorMap.set(
        actor.id,
        actor.full_name || (actor.role === "merchant_staff" ? "موظف مبيعات" : "التاجر")
      )
    }
  }

  const ordersWithIssuer = (orders || []).map((o) => ({
    ...o,
    counter_issuer_name: o.counter_actor ? (actorMap.get(o.counter_actor) ?? null) : null,
  }))

  return (
    <div className="container mx-auto px-4 py-8 max-w-4xl space-y-8">
      <div>
        <h1 className="text-2xl font-black text-brand-blue flex items-center gap-2">
          <ArchiveIcon className="w-6 h-6 text-brand-orange" />
          الأرشيف
        </h1>
        <p className="text-muted-foreground mt-1">
          هنا تظهر جميع الطلبات المكتملة التي تم استلام مبالغها.
        </p>
      </div>

      <ArchiveClient initialOrders={ordersWithIssuer} merchantName={merchantName} />
    </div>
  )
}
