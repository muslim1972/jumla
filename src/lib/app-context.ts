import { cache } from "react"
import { unstable_cache } from "next/cache"
import { createClient } from "@/utils/supabase/server"
import { supabaseAdmin } from "@/utils/supabase/admin"

// استعلامات السياق المشتركة بين التخطيطات — مغلّفة بـ React.cache
// لتجري مرة واحدة فقط لكل طلب مهما تكرر استدعاؤها بين layout.tsx و (app)/layout.tsx

/** المستخدم الحالي (جلسة المصادقة) */
export const getCurrentUser = cache(async () => {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return user
})

/** الملف الشخصي الكامل للمستخدم الحالي — يُجلب مرة واحدة فقط لكل طلب عبر React.cache ويُعاد استخدامه في RootLayout وgetActorContext والصفحات */
export const getFullCurrentProfile = cache(async () => {
  const user = await getCurrentUser()
  if (!user) return null

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('profiles')
    .select('id, role, full_name, store_name, address, phone, parent_merchant_id, permissions, is_active, warehouse_enabled, avatar_url, delivery_fee, support_phone, free_delivery_threshold')
    .eq('id', user.id)
    .single()

  if (error) {
    // Fallback آمن قبل تطبيق ترحيل DEC-66 (في حال عدم وجود عمود avatar_url بعد)
    const { data: fallback } = await supabase
      .from('profiles')
      .select('id, role, full_name, store_name, address, phone, parent_merchant_id, permissions, is_active, warehouse_enabled, delivery_fee, support_phone, free_delivery_threshold')
      .eq('id', user.id)
      .single()
    return fallback ? { ...fallback, avatar_url: null as string | null } : null
  }

  return data ?? null
})

/** الملف الشخصي للمستخدم الحالي: الدور والاسم الكامل وصورة البروفايل */
export const getCurrentProfile = cache(async (): Promise<{ role: string | null; fullName: string | null; avatarUrl: string | null }> => {
  const profile = await getFullCurrentProfile()
  return {
    role: profile?.role || null,
    fullName: profile?.full_name || null,
    avatarUrl: profile?.avatar_url || null,
  }
})

/** عدد عناصر السلة للمستخدم الحالي — يُتخطى للأدوار الإدارية والتجارية لتسريع التحميل */
export const getCartCount = cache(async (): Promise<number> => {
  const user = await getCurrentUser()
  if (!user) return 0

  const profile = await getFullCurrentProfile()
  const role = profile?.role
  if (role && ['merchant', 'merchant_staff', 'admin', 'support', 'call_center', 'materials', 'delivery'].includes(role)) {
    return 0
  }

  const supabase = await createClient()
  const { count } = await supabase
    .from('cart_items')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', user.id)

  return count || 0
})

/** الإعدادات العامة للتطبيق (id = 1) — مخزّنة مؤقتاً 120 ثانية لتسريع الانتقال بين الصفحات */
const fetchCachedAppSettings = unstable_cache(
  async () => {
    const { data: settings } = await supabaseAdmin
      .from('app_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle()
    return settings
  },
  ["app-settings-v1"],
  { revalidate: 120, tags: ["app-settings"] }
)

export const getAppSettings = cache(async () => {
  try {
    return await fetchCachedAppSettings()
  } catch {
    const supabase = await createClient()
    const { data: settings } = await supabase
      .from('app_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle()
    return settings
  }
})

/** بانرات الترويج السفلية (جدول banners) — مخزّنة مؤقتاً 120 ثانية */
const fetchCachedPromoBanners = unstable_cache(
  async () => {
    const { data, error } = await supabaseAdmin
      .from('banners')
      .select('id, title, description, bg_gradient, image_url, link_url')
      .order('created_at', { ascending: false })
    if (error || !data || data.length === 0) return []
    return data
  },
  ["promo-banners-v1"],
  { revalidate: 120 }
)

export const getPromoBanners = cache(async () => {
  try {
    return await fetchCachedPromoBanners()
  } catch {
    return []
  }
})

/** شريط الإعلانات العلوي (جدول top_banners) النشطة ضمن فترتها الزمنية — مخزّنة مؤقتاً 120 ثانية */
const fetchCachedTopBanners = unstable_cache(
  async () => {
    const { data, error } = await supabaseAdmin
      .from('top_banners')
      .select('id, text, link_url, start_date, end_date')
    if (error || !data || data.length === 0) return []
    return data
  },
  ["top-banners-v1"],
  { revalidate: 120 }
)

export const getTopBanners = cache(async () => {
  try {
    const data = await fetchCachedTopBanners()
    const now = Date.now()
    return data.filter((b: any) => {
      const from = b.start_date ? new Date(b.start_date).getTime() : 0
      const to = b.end_date ? new Date(b.end_date).getTime() : Infinity
      return from <= now && now <= to
    })
  } catch {
    return []
  }
})

/** كتالوج السوق العام (المنتجات + الأقسام + التجار) — مخزّن سحابياً 60 ثانية ويُبطل فورياً بـ revalidateTag("storefront-catalog") */
const fetchCachedStorefrontCatalog = unstable_cache(
  async () => {
    const [productsRes, categoriesRes, merchantsRes] = await Promise.all([
      supabaseAdmin
        .from('products')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500),
      supabaseAdmin.from('categories').select('id, name, icon_url'),
      supabaseAdmin
        .from('profiles')
        .select('id, full_name, delivery_fee, role, avatar_url')
        .eq('role', 'merchant'),
    ])

    let merchants = merchantsRes.data
    if (merchantsRes.error) {
      const fallback = await supabaseAdmin
        .from('profiles')
        .select('id, full_name, delivery_fee, role')
        .eq('role', 'merchant')
      merchants = (fallback.data || []).map((m) => ({ ...m, avatar_url: null }))
    }

    const rawProducts = (productsRes.data as any[]) || []
    const merchantsMap = new Map((merchants || []).map((m) => [m.id, m]))
    const products = rawProducts
      .filter((p) => merchantsMap.has(p.merchant_id))
      .map((p) => ({ ...p, profiles: merchantsMap.get(p.merchant_id) }))

    return {
      products,
      categories: (categoriesRes.data as { id: string; name: string; icon_url: string | null }[]) || [],
    }
  },
  ["storefront-catalog-v1"],
  { revalidate: 60, tags: ["storefront-catalog"] }
)

export const getCachedStorefrontCatalog = cache(async () => {
  try {
    return await fetchCachedStorefrontCatalog()
  } catch {
    return { products: [], categories: [] }
  }
})

/** كتالوج المواد المركزية (master_products + categories) — مخزّن سحابياً 120 ثانية ويُبطل فورياً بـ revalidateTag("master-catalog") */
const fetchCachedMasterCatalog = unstable_cache(
  async () => {
    const [poolRes, categoriesRes] = await Promise.all([
      supabaseAdmin
        .from("master_products")
        .select("id, name, description, barcode, image_url, base_price, units, unit_conversions, category_id, origin, updated_at, categories(name)")
        .order("name", { ascending: true }),
      supabaseAdmin.from("categories").select("id, name").order("name"),
    ])
    return {
      masterProducts: poolRes.data || [],
      categories: (categoriesRes.data as { id: string; name: string }[]) || [],
    }
  },
  ["master-catalog-v1"],
  { revalidate: 120, tags: ["master-catalog"] }
)

export const getCachedMasterCatalog = cache(async () => {
  try {
    return await fetchCachedMasterCatalog()
  } catch {
    return { masterProducts: [], categories: [] }
  }
})
