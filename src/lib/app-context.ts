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

/** الملف الشخصي الكامل للمستخدم الحالي — يُجلب مرة واحدة فقط لكل طلب عبر React.cache ويُعاد استخدامه في RootLayout وgetActorContext */
export const getFullCurrentProfile = cache(async () => {
  const user = await getCurrentUser()
  if (!user) return null

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('profiles')
    .select('role, full_name, parent_merchant_id, permissions, is_active, warehouse_enabled, avatar_url')
    .eq('id', user.id)
    .single()

  if (error) {
    // Fallback آمن قبل تطبيق ترحيل DEC-66 (في حال عدم وجود عمود avatar_url بعد)
    const { data: fallback } = await supabase
      .from('profiles')
      .select('role, full_name, parent_merchant_id, permissions, is_active, warehouse_enabled')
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
