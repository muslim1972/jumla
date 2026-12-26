import { createClient } from "@/utils/supabase/server"
import { supabaseAdmin } from "@/utils/supabase/admin"
import { redirect } from "next/navigation"
import { AdminClient } from "./admin-client"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function AdminPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect("/login")
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single()

  if (profile?.role !== "admin") {
    redirect("/")
  }

  // Fetch all datasets concurrently on the server
  let profiles: any[] = []
  let productsCount = 0
  let buyersCount = 0
  let merchantsCount = 0
  let banners: any[] = []
  let topBanners: any[] = []
  let adRequests: any[] = []
  let totalPaidRevenue = 0
  let totalUnpaidRevenue = 0
  let adVisibility: any = null

  try {
    const [
      { data: profileList },
      { count: prodCount },
      { count: buyers },
      { count: merchants },
      { data: bannerList },
      { data: topBannerList },
      { data: adRequestList },
      { data: billingList },
      { data: settingsRow }
    ] = await Promise.all([
      supabase.from("profiles").select("*").order("created_at", { ascending: false }).limit(500),
      supabase.from("products").select("*", { count: "exact", head: true }).limit(500),
      supabase.from("profiles").select("*", { count: "exact", head: true }).eq("role", "guest"),
      supabase.from("profiles").select("*", { count: "exact", head: true }).eq("role", "merchant"),
      supabase.from("banners").select("*").order("created_at", { ascending: false }).limit(500),
      supabase.from("top_banners").select("*").order("created_at", { ascending: false }).limit(500),
      supabase.from("ad_requests").select("*").order("created_at", { ascending: false }).limit(500),
      supabase.from("merchant_billings").select("amount_due, status").limit(500),
      supabaseAdmin.from("app_settings").select("*").eq("id", 1).maybeSingle()
    ])
    adVisibility = settingsRow?.ad_visibility ?? null

    if (profileList) {
      // جلب إحداثيات الموقع للحسابات المعلقة من بيانات التسجيل (auth.users metadata) عند غيابها في profiles
      const pendingNeedCoords = profileList.filter(
        (p: any) => p.approval_status === "pending" && (p.latitude == null || p.longitude == null)
      )
      if (pendingNeedCoords.length > 0 && process.env.SUPABASE_SERVICE_ROLE_KEY) {
        const coordsMap = new Map<string, { latitude: number; longitude: number }>()
        await Promise.all(
          pendingNeedCoords.map(async (p: any) => {
            try {
              const { data: authData } = await supabaseAdmin.auth.admin.getUserById(p.id)
              const meta = authData?.user?.user_metadata
              const lat = meta?.latitude != null ? Number(meta.latitude) : NaN
              const lng = meta?.longitude != null ? Number(meta.longitude) : NaN
              if (Number.isFinite(lat) && Number.isFinite(lng)) {
                coordsMap.set(p.id, { latitude: lat, longitude: lng })
              }
            } catch {
              // Ignore individual lookup failure
            }
          })
        )
        profiles = profileList.map((p: any) => {
          const coords = coordsMap.get(p.id)
          return coords ? { ...p, latitude: coords.latitude, longitude: coords.longitude } : p
        })
      } else {
        profiles = profileList
      }
    }
    if (prodCount) productsCount = prodCount
    if (buyers) buyersCount = buyers
    if (merchants) merchantsCount = merchants
    if (bannerList) banners = bannerList
    if (topBannerList) topBanners = topBannerList
    if (adRequestList) adRequests = adRequestList

    if (billingList) {
      billingList.forEach((bill: any) => {
        if (bill.status === 'paid') {
          totalPaidRevenue += (bill.amount_due || 0)
        } else {
          totalUnpaidRevenue += (bill.amount_due || 0)
        }
      })
    }
  } catch (err) {
    console.error("Error fetching admin data on server:", err)
  }

  return (
    <AdminClient
      initialProfiles={profiles}
      initialProductsCount={productsCount}
      initialBuyersCount={buyersCount}
      initialMerchantsCount={merchantsCount}
      initialBanners={banners}
      initialTopBanners={topBanners}
      initialAdRequests={adRequests}
      initialPaidRevenue={totalPaidRevenue}
      initialUnpaidRevenue={totalUnpaidRevenue}
      initialAdVisibility={adVisibility}
    />
  )
}
