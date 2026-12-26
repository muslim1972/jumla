import { createClient } from "@/utils/supabase/server"
import { redirect } from "next/navigation"
import { CartClient } from "./cart-client"
import { getCurrentUser, getFullCurrentProfile } from "@/lib/app-context"
import { supabaseAdmin } from "@/utils/supabase/admin"

export const revalidate = 0

export default async function CartPage({
  searchParams,
}: {
  searchParams: Promise<{ openOrder?: string | string[]; openInvoice?: string | string[]; openOrders?: string | string[] }>
}) {
  const [user, profile, params] = await Promise.all([
    getCurrentUser(),
    getFullCurrentProfile(),
    searchParams,
  ])

  if (!user) {
    redirect("/login?message=" + encodeURIComponent("يجب تسجيل الدخول للوصول إلى السلة"))
  }

  const userRole = profile?.role || "guest"

  // منع الحسابات الإدارية والتجار وعمال التوصيل من دخول السلة قبل استعلام السلة
  if (userRole === "admin") return redirect("/admin")
  if (userRole === "support" || userRole === "call_center") return redirect("/support")
  if (userRole === "merchant") return redirect("/dashboard")
  if (userRole === "delivery") return redirect("/")

  const openOrderId = typeof params.openOrder === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.openOrder)
    ? params.openOrder
    : undefined
  const openInvoiceNumber = typeof params.openInvoice === "string" && /^\d+$/.test(params.openInvoice)
    ? Number(params.openInvoice)
    : undefined
  const shouldOpenOrders = Boolean(openOrderId || openInvoiceNumber !== undefined || params.openOrders === "1")

  const supabase = await createClient()
  const [cartResponse, notificationsResponse, trustedResponse] = await Promise.all([
    supabase
      .from('cart_items')
      .select(`
        *,
        products (
          *,
          profiles (delivery_fee, full_name, support_phone, free_delivery_threshold)
        )
      `)
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('notifications')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .eq('is_read', false),
    supabaseAdmin
      .from('trusted_buyers')
      .select('merchant_id')
      .eq('buyer_id', user.id),
  ])

  const { data: cartItems, error } = cartResponse

  if (error) {
    console.error("Error fetching cart items:", error)
  }

  const { count: unreadCount } = notificationsResponse

  // Fetch trusted merchants for this buyer
  const { data: trustedData } = trustedResponse

  const trustedMerchantIds = trustedData?.map(t => t.merchant_id) || []

  return (
    <div className="container mx-auto px-2 sm:px-4 pt-0 pb-0">
      <CartClient 
        initialItems={cartItems || []} 
        buyerProfile={profile || {}} 
        userId={user.id} 
        initialUnreadNotificationsCount={unreadCount || 0}
        trustedMerchantIds={trustedMerchantIds}
        requestedOrderId={openOrderId}
        requestedInvoiceNumber={openInvoiceNumber}
        shouldOpenOrders={shouldOpenOrders}
      />
    </div>
  )
}
