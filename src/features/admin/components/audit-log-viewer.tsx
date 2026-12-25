"use client"

import { useState, useEffect } from "react"
import { createClient } from "@/utils/supabase/client"
import {
  History,
  Search,
  Loader2,
  User,
  Clock,
  Filter,
  ArrowLeft,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DateInput } from "@/components/ui/date-input"
import { formatDateTimeEn } from "@/lib/date-format"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

interface AuditLog {
  id: string
  table_name: string
  record_id: string
  action: string
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  changed_by: string | null
  created_at: string
  changer_name?: string
}

const ACTION_LABELS: Record<string, { label: string; cls: string }> = {
  UPDATE: { label: "تعديل", cls: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25" },
  INSERT: { label: "إضافة", cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25" },
  DELETE: { label: "حذف", cls: "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/25" },
}

const TABLE_LABELS: Record<string, string> = {
  orders: "الطلبات",
  order_items: "بنود الطلب",
  profiles: "حسابات المستخدمين",
  products: "المنتجات",
  warehouse_items: "مخزون المواد",
  warehouse_movements: "حركة المخزن",
  master_products: "الكتالوج المركزي",
  merchant_billings: "فواتير التجار",
}

const IGNORED_FIELDS = new Set([
  "id",
  "product_id",
  "merchant_id",
  "warehouse_id",
  "user_id",
  "buyer_id",
  "order_id",
  "created_at",
  "updated_at",
  "low_stock_notified_at",
  "counter_key",
  "counter_actor",
  "parent_merchant_id",
  "master_product_id",
  "category_id",
  "delivered_at",
  "dispatched_at",
  "last_login_at",
])

const FIELD_LABELS: Record<string, string> = {
  quantity: "الكمية",
  ordered_quantity: "الكمية المطلوبة",
  confirmed_quantity: "الكمية المؤكدة",
  shortage_quantity: "كمية النقص",
  price: "السعر",
  product_price: "سعر المادة",
  base_price: "السعر الأساسي",
  subtotal: "المجموع الفرعي",
  total_rounded: "الإجمالي النهائي",
  delivery_fee: "أجور التوصيل",
  status: "الحالة",
  full_name: "الاسم الكامل",
  store_name: "اسم المتجر",
  phone: "رقم الهاتف",
  support_phone: "هاتف الدعم",
  address: "العنوان",
  role: "الدور",
  is_active: "حالة التفعيل",
  approval_status: "حالة الموافقة",
  min_stock_alert: "حد التنبيه للمخزون",
  stock_quantity: "الرصيد المتاح",
  name: "اسم المادة",
  product_name: "اسم المادة",
  unit_type: "الوحدة",
  description: "الوصف",
  amount_paid: "المبلغ المدفوع",
  amount_received: "المبلغ المستلم",
  support_notes: "ملاحظات الدعم",
  cashier_notes: "ملاحظات القاصة",
  invoice_number: "رقم الفاتورة",
  counter_name: "اسم المشتري الحضوري",
  delivery_worker_name: "اسم المندوب",
  dispatched_driver_name: "اسم السائق",
  dispatched_vehicle_plate: "رقم المركبة",
  warehouse_enabled: "تفعيل المخازن",
  banned_until: "الحظر حتى",
  is_credit: "بيع بالآجل",
}

const VALUE_LABELS: Record<string, string> = {
  pending: "بانتظار الموافقة",
  preparing: "قيد التجهيز",
  approved: "مجهز للمندوب",
  dispatched: "مع السائق",
  delivered: "تم التوصيل",
  completed: "مكتمل",
  cancelled: "ملغي",
  rejected: "مرفوض",
  editing: "قيد التعديل",
  archived: "مؤرشف",
  merchant: "تاجر",
  merchant_staff: "موظف تاجر",
  guest: "مشتري",
  buyer: "مشتري",
  admin: "مدير",
  support: "دعم فني",
  call_center: "مركز اتصال",
  delivery: "مندوب توصيل",
  materials: "إدارة المواد",
}

function formatArabicValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "فارغ"
  if (typeof value === "boolean") return value ? "نعم" : "لا"
  if (typeof value === "number") return value.toLocaleString("en-US")
  if (typeof value === "string") {
    if (VALUE_LABELS[value]) return VALUE_LABELS[value]
    return value
  }
  if (Array.isArray(value)) return `${value.length} عنصر`
  return "بيانات محدّثة"
}

export function AuditLogViewer({
  open,
  onOpenChange,
  initialRecordId = "",
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialRecordId?: string
}) {
  const [logs, setLogs] = useState<AuditLog[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [searchTerm, setSearchTerm] = useState(initialRecordId)
  const [selectedTable, setSelectedTable] = useState<string>("all")
  const [fromDate, setFromDate] = useState<string>("")
  const [toDate, setToDate] = useState<string>("")

  const supabase = createClient()

  useEffect(() => {
    if (open) {
      setSearchTerm(initialRecordId)
    }
  }, [open, initialRecordId])

  const fetchLogs = async () => {
    setIsLoading(true)
    try {
      let query = supabase
        .from("audit_logs")
        .select("*")
        .neq("table_name", "system")
        .neq("action", "KEEP_ALIVE_PING")
        .order("created_at", { ascending: false })
        .limit(200)

      if (selectedTable !== "all") {
        query = query.eq("table_name", selectedTable)
      }

      if (fromDate) {
        query = query.gte("created_at", new Date(fromDate).toISOString())
      }

      if (toDate) {
        const end = new Date(toDate)
        end.setHours(23, 59, 59, 999)
        query = query.lte("created_at", end.toISOString())
      }

      const { data, error } = await query
      if (error) throw error

      const rows = (data || []).filter(
        (log: AuditLog) => log.table_name !== "system" && log.action !== "KEEP_ALIVE_PING"
      )

      if (rows.length > 0) {
        const userIds = [...new Set(rows.map((l: AuditLog) => l.changed_by).filter(Boolean))] as string[]
        if (userIds.length > 0) {
          const { data: profiles } = await supabase
            .from("profiles")
            .select("id, full_name, store_name")
            .in("id", userIds)

          if (profiles) {
            const profileMap = Object.fromEntries(
              profiles.map((p) => [p.id, p.full_name || p.store_name])
            )
            rows.forEach((log: AuditLog) => {
              if (log.changed_by) {
                log.changer_name = profileMap[log.changed_by] || "موظف النظام"
              }
            })
          }
        }
      }

      let filteredData = rows
      const term = searchTerm.trim().toLowerCase()
      if (term) {
        filteredData = filteredData.filter((log: AuditLog) => {
          return (
            log.record_id.toLowerCase().includes(term) ||
            (log.changer_name && log.changer_name.toLowerCase().includes(term)) ||
            (TABLE_LABELS[log.table_name] || "").includes(term) ||
            JSON.stringify(log.old_data || {}).toLowerCase().includes(term) ||
            JSON.stringify(log.new_data || {}).toLowerCase().includes(term)
          )
        })
      }

      // تصفية السجلات التي لا تحتوي على أي حقل بشري متغيّر في التعديلات
      const meaningfulLogs = filteredData.filter((log: AuditLog) => {
        if (log.action !== "UPDATE") return true
        return getChangedHumanFields(log.old_data, log.new_data).length > 0
      })

      setLogs(meaningfulLogs)
    } catch (error) {
      console.error("Error fetching audit logs:", error)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    if (open) {
      fetchLogs()
    }
  }, [open, selectedTable])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-4xl max-h-[90vh] overflow-y-auto p-4 sm:p-6" showCloseButton={true} dir="rtl">
        <DialogHeader>
          <DialogTitle className="text-lg sm:text-xl font-black flex items-center gap-2">
            <div className="bg-brand-orange/15 p-2 rounded-lg">
              <History className="w-5 h-5 text-brand-orange" />
            </div>
            سجل التغييرات والتدقيق
          </DialogTitle>
        </DialogHeader>

        <div className="bg-muted/30 p-3 sm:p-4 rounded-xl border border-border/50 space-y-2.5 mb-3">
          <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
            <Filter className="w-3.5 h-3.5" />
            تصفية السجل
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-[2]">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="ابحث بالاسم، رقم الهاتف، أو رقم الفاتورة…"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && fetchLogs()}
                className="pr-9 h-9 text-xs"
              />
            </div>
            <select
              value={selectedTable}
              onChange={(e) => setSelectedTable(e.target.value)}
              className="h-9 px-3 bg-card border border-border/70 rounded-md text-xs font-bold outline-none focus:ring-2 focus:ring-brand-orange flex-1"
            >
              <option value="all">كل الأقسام</option>
              <option value="orders">الطلبات</option>
              <option value="profiles">حسابات المستخدمين</option>
              <option value="products">المنتجات</option>
              <option value="warehouse_items">مخزون المواد</option>
            </select>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 items-end">
            <div className="flex-1 w-full space-y-1">
              <label className="text-[10px] text-muted-foreground font-bold px-1">من تاريخ</label>
              <DateInput
                value={fromDate}
                onChange={setFromDate}
                ariaLabel="من تاريخ"
                className="h-8 text-xs"
              />
            </div>
            <div className="flex-1 w-full space-y-1">
              <label className="text-[10px] text-muted-foreground font-bold px-1">إلى تاريخ</label>
              <DateInput
                value={toDate}
                onChange={setToDate}
                ariaLabel="إلى تاريخ"
                className="h-8 text-xs"
              />
            </div>
            <Button onClick={fetchLogs} disabled={isLoading} className="h-8 bg-brand-orange hover:bg-brand-orange/90 text-white w-full sm:w-auto px-6 text-xs font-bold">
              {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin ml-1.5" /> : <Search className="w-3.5 h-3.5 ml-1.5" />}
              بحث
            </Button>
          </div>
        </div>

        <div className="space-y-2.5">
          {isLoading ? (
            <div className="flex justify-center p-8">
              <Loader2 className="w-7 h-7 animate-spin text-brand-orange" />
            </div>
          ) : logs.length === 0 ? (
            <div className="text-center py-10 text-muted-foreground border-2 border-dashed rounded-xl text-xs">
              <History className="w-10 h-10 text-muted-foreground/30 mx-auto mb-2" />
              لا توجد تغييرات مسجلة تطابق بحثك
            </div>
          ) : (
            logs.map((log) => {
              const actionMeta = ACTION_LABELS[log.action] || {
                label: log.action,
                cls: "bg-muted text-foreground border-border",
              }
              const tableLabel = TABLE_LABELS[log.table_name] || "سجل النظام"
              const diffs =
                log.action === "UPDATE"
                  ? getChangedHumanFields(log.old_data, log.new_data)
                  : getHumanFields(log.old_data || log.new_data)

              return (
                <Card key={log.id} className="border-border/60 shadow-2xs overflow-hidden">
                  <div className="bg-muted/30 px-3 py-2 border-b flex flex-wrap justify-between items-center gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${actionMeta.cls}`}>
                        {actionMeta.label}
                      </span>
                      <span className="text-xs font-black text-foreground">{tableLabel}</span>
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                      <div className="flex items-center gap-1 font-bold text-foreground/80">
                        <User className="w-3 h-3" />
                        {log.changer_name || "النظام الآلي"}
                      </div>
                      <div className="flex items-center gap-1" dir="ltr">
                        <Clock className="w-3 h-3" />
                        <span>{formatDateTimeEn(log.created_at)}</span>
                      </div>
                    </div>
                  </div>

                  <CardContent className="p-3">
                    {log.action === "UPDATE" ? (
                      <div className="space-y-1.5">
                        {diffs.map((d) => (
                          <div
                            key={d.key}
                            className="flex flex-wrap items-center gap-2 text-xs bg-muted/20 px-2.5 py-1.5 rounded-lg border border-border/40"
                          >
                            <span className="font-black text-foreground min-w-[110px]">{d.label}:</span>
                            <span className="px-2 py-0.5 rounded bg-red-500/10 text-red-700 dark:text-red-300 font-bold line-through decoration-red-400/60">
                              {d.before}
                            </span>
                            <ArrowLeft className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                            <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-black">
                              {d.after}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {diffs.map((d) => (
                          <div
                            key={d.key}
                            className="flex items-center justify-between gap-2 text-xs bg-muted/20 px-2.5 py-1.5 rounded-lg border border-border/40"
                          >
                            <span className="font-bold text-muted-foreground">{d.label}:</span>
                            <span className="font-black text-foreground truncate">{d.after}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              )
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function getChangedHumanFields(
  oldData: Record<string, unknown> | null,
  newData: Record<string, unknown> | null
) {
  if (!oldData || !newData) return []
  const keys = new Set([...Object.keys(oldData), ...Object.keys(newData)])
  const result: { key: string; label: string; before: string; after: string }[] = []

  for (const key of keys) {
    if (IGNORED_FIELDS.has(key)) continue
    const label = FIELD_LABELS[key]
    if (!label) continue
    const beforeRaw = oldData[key]
    const afterRaw = newData[key]
    if (JSON.stringify(beforeRaw) === JSON.stringify(afterRaw)) continue
    result.push({
      key,
      label,
      before: formatArabicValue(beforeRaw),
      after: formatArabicValue(afterRaw),
    })
  }
  return result
}

function getHumanFields(data: Record<string, unknown> | null) {
  if (!data) return []
  const result: { key: string; label: string; before: string; after: string }[] = []
  for (const [key, val] of Object.entries(data)) {
    if (IGNORED_FIELDS.has(key)) continue
    const label = FIELD_LABELS[key]
    if (!label) continue
    if (val === null || val === undefined || val === "") continue
    const formatted = formatArabicValue(val)
    result.push({ key, label, before: formatted, after: formatted })
  }
  return result
}
