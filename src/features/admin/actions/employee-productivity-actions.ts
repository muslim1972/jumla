"use server"

import { createClient } from "@/utils/supabase/server"
import { supabaseAdmin } from "@/utils/supabase/admin"

export type EmployeeCategory = "materials" | "support" | "delivery" | "merchant_staff" | "other"

export interface EmployeeProductivityBreakdown {
  label: string
  value: number
}

export interface ProductivityRecord {
  employeeId: string
  employeeName: string
  avatarUrl: string | null
  role: string
  roleLabel: string
  category: EmployeeCategory
  merchantName: string | null
  /** المؤشر الأساسي الموحد للفرز والعرض السريع */
  productsAdded: number
  primaryScore: number
  primaryUnitLabel: string
  breakdown: EmployeeProductivityBreakdown[]
}

const ROLE_LABELS: Record<string, string> = {
  materials: "موظف إدارة مواد",
  support: "موظف دعم فني",
  call_center: "موظف مركز اتصال (Call Center)",
  delivery: "مندوب توصيل",
  merchant_staff: "موظف تاجر",
  member: "عضو تطبيق",
}

const PERMISSION_LABELS: Record<string, string> = {
  sales: "مبيعات",
  cashier: "قاصة",
  picking: "تجهيز ومخزن",
  warehouse: "أمين مخزن",
  pricing: "تسعير",
}

function resolveCategory(role: string): EmployeeCategory {
  if (role === "materials") return "materials"
  if (role === "support" || role === "call_center") return "support"
  if (role === "delivery") return "delivery"
  if (role === "merchant_staff") return "merchant_staff"
  return "other"
}

function formatRoleLabel(role: string, permissions: unknown): string {
  if (role === "merchant_staff" && Array.isArray(permissions) && permissions.length > 0) {
    const perms = permissions
      .map((p) => PERMISSION_LABELS[String(p)] || String(p))
      .slice(0, 3)
      .join(" · ")
    return `موظف تاجر (${perms})`
  }
  return ROLE_LABELS[role] || role
}

export async function getAllEmployeesProductivity(
  startDate: string,
  endDate: string
): Promise<ProductivityRecord[]> {
  const supabase = await createClient()

  // التحقق من صلاحية المشرف العام
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Unauthorized")

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single()
  if (profile?.role !== "admin") throw new Error("Access denied")

  // جلب جميع أصناف الموظفين باستعلام واحد (مع fallback آمن قبل ترحيل avatar_url)
  let employees: any[] | null = null
  const { data: empWithAvatar, error: empErr } = await supabaseAdmin
    .from("profiles")
    .select("id, full_name, store_name, role, parent_merchant_id, permissions, avatar_url")
    .in("role", ["materials", "support", "call_center", "delivery", "merchant_staff", "member"])

  if (empErr) {
    const { data: empFallback } = await supabaseAdmin
      .from("profiles")
      .select("id, full_name, store_name, role, parent_merchant_id, permissions")
      .in("role", ["materials", "support", "call_center", "delivery", "merchant_staff", "member"])
    employees = empFallback
  } else {
    employees = empWithAvatar
  }

  if (!employees || employees.length === 0) return []

  const endOfDay = new Date(endDate)
  endOfDay.setUTCHours(23, 59, 59, 999)
  const endDateIso = endOfDay.toISOString()

  const startOfDay = new Date(startDate)
  startOfDay.setUTCHours(0, 0, 0, 0)
  const startDateIso = startOfDay.toISOString()

  const merchantIds = Array.from(
    new Set(employees.map((e) => e.parent_merchant_id).filter((id): id is string => Boolean(id)))
  )

  // تنفيذ كافة استعلامات الأداء بالتوازي وبدون أي حلقات N+1 (OPS-05)
  const [
    merchantsRes,
    masterProductsRes,
    supportLogsRes,
    supportTicketsRes,
    deliveredOrdersRes,
    counterOrdersRes,
    cashierOrdersRes,
    pickingListsRes,
    warehouseMovementsRes,
  ] = await Promise.all([
    merchantIds.length > 0
      ? supabaseAdmin.from("profiles").select("id, full_name, store_name").in("id", merchantIds)
      : Promise.resolve({ data: [] as any[], error: null }),
    supabaseAdmin
      .from("master_products")
      .select("created_by")
      .gte("created_at", startDateIso)
      .lte("created_at", endDateIso)
      .not("created_by", "is", null),
    supabaseAdmin
      .from("support_operation_logs")
      .select("staff_id")
      .gte("created_at", startDateIso)
      .lte("created_at", endDateIso)
      .not("staff_id", "is", null),
    supabaseAdmin
      .from("support_tickets")
      .select("created_by, status")
      .gte("created_at", startDateIso)
      .lte("created_at", endDateIso)
      .not("created_by", "is", null),
    supabaseAdmin
      .from("orders")
      .select("delivery_worker_id, status")
      .gte("created_at", startDateIso)
      .lte("created_at", endDateIso)
      .not("delivery_worker_id", "is", null)
      .in("status", ["delivered", "completed"]),
    supabaseAdmin
      .from("orders")
      .select("counter_actor")
      .gte("created_at", startDateIso)
      .lte("created_at", endDateIso)
      .not("counter_actor", "is", null),
    supabaseAdmin
      .from("orders")
      .select("cashier_staff_id")
      .gte("created_at", startDateIso)
      .lte("created_at", endDateIso)
      .not("cashier_staff_id", "is", null),
    supabaseAdmin
      .from("picking_lists")
      .select("picker_id, status")
      .gte("created_at", startDateIso)
      .lte("created_at", endDateIso)
      .not("picker_id", "is", null)
      .in("status", ["picked", "handed_over", "dispatched", "completed"]),
    supabaseAdmin
      .from("warehouse_movements")
      .select("performed_by")
      .gte("created_at", startDateIso)
      .lte("created_at", endDateIso)
      .not("performed_by", "is", null),
  ])

  const merchantMap = new Map<string, string>()
  for (const m of merchantsRes.data || []) {
    merchantMap.set(m.id, m.store_name || m.full_name || "متجر")
  }

  const countBy = (rows: any[] | null | undefined, key: string): Map<string, number> => {
    const map = new Map<string, number>()
    for (const row of rows || []) {
      const id = row?.[key]
      if (!id) continue
      map.set(id, (map.get(id) || 0) + 1)
    }
    return map
  }

  const materialsCount = countBy(masterProductsRes.data, "created_by")
  const supportLogsCount = supportLogsRes.error ? new Map<string, number>() : countBy(supportLogsRes.data, "staff_id")
  const supportTicketsCount = supportTicketsRes.error
    ? new Map<string, number>()
    : countBy(supportTicketsRes.data, "created_by")
  const supportTicketsResolvedCount = supportTicketsRes.error
    ? new Map<string, number>()
    : countBy(
        (supportTicketsRes.data || []).filter((t: any) => t.status === "resolved"),
        "created_by"
      )
  const deliveryCount = countBy(deliveredOrdersRes.data, "delivery_worker_id")
  const counterSalesCount = countBy(counterOrdersRes.data, "counter_actor")
  const cashierCount = countBy(cashierOrdersRes.data, "cashier_staff_id")
  const pickingCount = countBy(pickingListsRes.data, "picker_id")
  const warehouseCount = countBy(warehouseMovementsRes.data, "performed_by")

  const records: ProductivityRecord[] = employees.map((emp) => {
    const category = resolveCategory(emp.role)
    const employeeName = emp.full_name || emp.store_name || "غير معروف"
    const merchantName = emp.parent_merchant_id ? merchantMap.get(emp.parent_merchant_id) || null : null
    const roleLabel = formatRoleLabel(emp.role, emp.permissions)

    let primaryScore = 0
    let primaryUnitLabel = "إنجاز"
    let breakdown: EmployeeProductivityBreakdown[] = []

    if (category === "materials") {
      const added = materialsCount.get(emp.id) || 0
      primaryScore = added
      primaryUnitLabel = "قيد ناجح"
      breakdown = [{ label: "مواد مضافة", value: added }]
    } else if (category === "support") {
      const ops = supportLogsCount.get(emp.id) || 0
      const tickets = supportTicketsCount.get(emp.id) || 0
      const resolved = supportTicketsResolvedCount.get(emp.id) || 0
      primaryScore = ops + tickets
      primaryUnitLabel = "عملية دعم"
      breakdown = [
        { label: "تدخلات الطلبات", value: ops },
        { label: "تذاكر مفتوحة/مسجلة", value: tickets },
        { label: "تذاكر محلولة", value: resolved },
      ]
    } else if (category === "delivery") {
      const delivered = deliveryCount.get(emp.id) || 0
      primaryScore = delivered
      primaryUnitLabel = "طلب مسلّم"
      breakdown = [{ label: "طلبات مكتملة التسليم", value: delivered }]
    } else if (category === "merchant_staff") {
      const sales = counterSalesCount.get(emp.id) || 0
      const cash = cashierCount.get(emp.id) || 0
      const pick = pickingCount.get(emp.id) || 0
      const wh = warehouseCount.get(emp.id) || 0
      primaryScore = sales + cash + pick + wh
      primaryUnitLabel = "عملية"
      breakdown = [
        { label: "فواتير حضورية", value: sales },
        { label: "تسوية قاصة", value: cash },
        { label: "قوائم تجهيز", value: pick },
        { label: "حركات مخزن", value: wh },
      ].filter((item) => item.value > 0 || primaryScore === 0)
    } else {
      const total = (materialsCount.get(emp.id) || 0) + (supportLogsCount.get(emp.id) || 0)
      primaryScore = total
      primaryUnitLabel = "نشاط"
    }

    return {
      employeeId: emp.id,
      employeeName,
      avatarUrl: emp.avatar_url || null,
      role: emp.role,
      roleLabel,
      category,
      merchantName,
      productsAdded: primaryScore,
      primaryScore,
      primaryUnitLabel,
      breakdown,
    }
  })

  return records.sort((a, b) => b.primaryScore - a.primaryScore)
}

export const getMaterialsProductivity = getAllEmployeesProductivity
