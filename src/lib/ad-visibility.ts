export type AdPageKey =
  | "guest_home"
  | "retailer_home"
  | "store_page"
  | "cart"
  | "merchant_dashboard"
  | "support"
  | "materials"
  | "delivery"
  | "admin"
  | "wallet_rewards"
  | "auth"

export interface PageAdRule {
  top: boolean
  bottom: boolean
}

export type AdVisibilityConfig = Partial<Record<AdPageKey, PageAdRule>>

export interface AdPageDefinition {
  key: AdPageKey
  label: string
  description: string
}

export const AD_PAGE_DEFINITIONS: AdPageDefinition[] = [
  { key: "guest_home", label: "صفحة الزائر الرئيسية", description: "الواجهة الرئيسية قبل تسجيل الدخول" },
  { key: "retailer_home", label: "صفحة تاجر التجزئة الرئيسية", description: "واجهة التسوق الرئيسية لصاحب الماركت" },
  { key: "store_page", label: "صفحة متجر تاجر الجملة", description: "صفحة عرض بضائع مورد محدد (/store/[id])" },
  { key: "cart", label: "صفحة سلة المشتريات", description: "سلة الشراء وإتمام الطلب (/cart)" },
  { key: "merchant_dashboard", label: "لوحة تاجر الجملة وموظفيه", description: "إدارة المنتجات والطلبات والمخازن (/dashboard)" },
  { key: "support", label: "صفحة موظف الدعم الفني", description: "مركز عمليات الدعم الفني (/support)" },
  { key: "materials", label: "صفحة موظف إدارة المواد", description: "إدارة المواد المركزية (/materials)" },
  { key: "delivery", label: "صفحة مندوب التوصيل", description: "واجهة توصيل الطلبات (/)" },
  { key: "admin", label: "لوحة المشرف العام", description: "لوحة الإدارة العليا (/admin)" },
  { key: "wallet_rewards", label: "صفحات المحفظة والمكافآت والديون", description: "المحفظة، المكافآت، وسجل الديون" },
  { key: "auth", label: "صفحات تسجيل الدخول والتسجيل", description: "الدخول، إنشاء الحساب، وانتظار الموافقة" },
]

export const VALID_AD_PAGE_KEYS = new Set<AdPageKey>(AD_PAGE_DEFINITIONS.map((d) => d.key))

/**
 * الإعدادات الافتراضية المطابقة تماماً للسلوك المعتمد حالياً قبل التخصيص من الأدمن
 */
export const DEFAULT_AD_VISIBILITY: Record<AdPageKey, PageAdRule> = {
  guest_home: { top: false, bottom: false },
  retailer_home: { top: false, bottom: false },
  store_page: { top: false, bottom: false },
  cart: { top: true, bottom: true },
  merchant_dashboard: { top: false, bottom: false },
  support: { top: false, bottom: false },
  materials: { top: true, bottom: true },
  delivery: { top: false, bottom: false },
  admin: { top: false, bottom: false },
  wallet_rewards: { top: true, bottom: true },
  auth: { top: true, bottom: false },
}

export function resolvePageKey(pathname: string | null | undefined, userRole?: string | null): AdPageKey | null {
  if (!pathname) return null

  if (pathname === "/login" || pathname === "/register" || pathname === "/awaiting-approval") {
    return "auth"
  }
  if (pathname.startsWith("/admin")) return "admin"
  if (pathname.startsWith("/support")) return "support"
  if (pathname.startsWith("/dashboard")) return "merchant_dashboard"
  if (pathname.startsWith("/materials")) return "materials"
  if (pathname.startsWith("/store/")) return "store_page"
  if (pathname.startsWith("/cart")) return "cart"
  if (pathname.startsWith("/wallet") || pathname.startsWith("/rewards") || pathname.startsWith("/debts")) {
    return "wallet_rewards"
  }

  if (pathname === "/") {
    if (userRole === "delivery") return "delivery"
    if (!userRole || userRole === "guest") return "guest_home"
    return "retailer_home"
  }

  return null
}

export function normalizeAdVisibilityConfig(raw: unknown): Record<AdPageKey, PageAdRule> {
  const merged: Record<AdPageKey, PageAdRule> = { ...DEFAULT_AD_VISIBILITY }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return merged
  }

  const input = raw as Record<string, unknown>
  for (const def of AD_PAGE_DEFINITIONS) {
    const entry = input[def.key]
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>
      merged[def.key] = {
        top: typeof obj.top === "boolean" ? obj.top : DEFAULT_AD_VISIBILITY[def.key].top,
        bottom: typeof obj.bottom === "boolean" ? obj.bottom : DEFAULT_AD_VISIBILITY[def.key].bottom,
      }
    }
  }
  return merged
}

export function resolveAdVisibility(
  pathname: string | null | undefined,
  userRole: string | null | undefined,
  rawConfig: unknown
): { pageKey: AdPageKey | null; showTop: boolean; showBottom: boolean } {
  const pageKey = resolvePageKey(pathname, userRole)
  if (!pageKey) {
    return { pageKey: null, showTop: false, showBottom: false }
  }
  const normalized = normalizeAdVisibilityConfig(rawConfig)
  const rule = normalized[pageKey]
  return {
    pageKey,
    showTop: rule.top,
    showBottom: rule.bottom,
  }
}
