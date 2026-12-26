import { createClient } from "@/utils/supabase/server"
import { notFound } from "next/navigation"
import { StoreClient } from "./store-client"
import { prioritizeSelectedProduct } from "./prioritize-selected-product"
import { getCurrentUser, getFullCurrentProfile } from "@/lib/app-context"

export const revalidate = 0

export default async function StorePage({ params, searchParams }: {
  params: Promise<{ merchantId: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const supabase = await createClient()
  const [{ merchantId }, query] = await Promise.all([params, searchParams])
  const selectedProductId = typeof query.product === "string" ? query.product : undefined

  // تشغيل جميع الاستعلامات المستقلة بالتوازي في دفعة واحدة لتفادي أي شلال شبكي
  const [
    user,
    currentProfile,
    profileResponse,
    productsResponse,
    productInvoiceCountsResponse,
    categoriesResponse,
    reviewsResponse,
  ] = await Promise.all([
    getCurrentUser(),
    getFullCurrentProfile(),
    supabase
      .from('profiles')
      .select('*')
      .eq('id', merchantId)
      .eq('role', 'merchant')
      .single(),
    supabase
      .from('products')
      .select('*')
      .eq('merchant_id', merchantId)
      .order('created_at', { ascending: false }),
    supabase.rpc('get_merchant_product_invoice_counts', {
      p_merchant_id: merchantId,
    }),
    supabase
      .from('categories')
      .select('id, name'),
    supabase
      .from('user_ratings')
      .select('id, rating, comment, created_at, rater_id')
      .eq('rated_id', merchantId)
      .eq('rated_role', 'merchant')
      .order('created_at', { ascending: false }),
  ])

  if (profileResponse.error || !profileResponse.data) {
    notFound()
  }

  const merchantProfile = profileResponse.data
  const invoiceCounts = new Map<string, number>(
    (productInvoiceCountsResponse.data || []).map((row: { product_id: string; invoice_count: number | string }) => [
      row.product_id,
      Number(row.invoice_count),
    ]),
  )
  const products = prioritizeSelectedProduct(productsResponse.data || [], selectedProductId, invoiceCounts)
  const categories = categoriesResponse.data || []
  if (categoriesResponse.error) {
    console.error("[صفحة متجر المجهّز] فشل تحميل الأقسام:", categoriesResponse.error)
  }

  const userRole = currentProfile?.role || "guest"
  const reviewsData = reviewsResponse.data || []

  let averageRating = 0
  let ratingCount = 0
  if (reviewsData.length > 0) {
    const sum = reviewsData.reduce((acc, curr) => acc + curr.rating, 0)
    averageRating = sum / reviewsData.length
    ratingCount = reviewsData.length
  }

  const raterIds = Array.from(new Set(reviewsData.map((r) => r.rater_id).filter(Boolean)))

  // الدفعة الثانية المتوازية (المعتمدة على user و raterIds)
  const [cartRes, userOrderRes, ratersProfilesRes] = await Promise.all([
    user
      ? supabase.from('cart_items').select('id, product_id, quantity, unit_type').eq('user_id', user.id)
      : Promise.resolve({ data: null }),
    user
      ? supabase
          .from('orders')
          .select('id')
          .eq('user_id', user.id)
          .eq('merchant_id', merchantId)
          .in('status', ['delivered', 'completed'])
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    raterIds.length > 0
      ? (async () => {
          const withAvatar = await supabase
            .from('profiles')
            .select('id, full_name, store_name, avatar_url')
            .in('id', raterIds)
          if (withAvatar.error) {
            return supabase
              .from('profiles')
              .select('id, full_name, store_name')
              .in('id', raterIds)
          }
          return withAvatar
        })()
      : Promise.resolve({ data: [] as any[] }),
  ])

  const cartItems = cartRes.data || []
  const userCompletedOrderId = userOrderRes.data?.id ?? null

  const raterMap = new Map(
    (ratersProfilesRes.data || []).map((p: any) => [
      p.id,
      {
        name: p.store_name || p.full_name || 'صاحب ماركت',
        avatarUrl: p.avatar_url || null,
      },
    ])
  )

  const reviews = reviewsData.map((r) => ({
    id: r.id,
    rating: r.rating,
    comment: r.comment,
    created_at: r.created_at,
    reviewerName: raterMap.get(r.rater_id)?.name || 'صاحب ماركت',
    reviewerAvatarUrl: raterMap.get(r.rater_id)?.avatarUrl || null,
  }))

  return (
    <div className="w-full bg-muted/10">
      <StoreClient
        merchant={merchantProfile}
        products={products}
        categories={categories}
        user={user}
        cartItems={cartItems}
        userRole={userRole}
        salesRankingAvailable={!productInvoiceCountsResponse.error}
        averageRating={averageRating}
        ratingCount={ratingCount}
        reviews={reviews}
        userCompletedOrderId={userCompletedOrderId}
      />
    </div>
  )
}
