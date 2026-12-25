"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileEdit,
  Headphones,
  History,
  Loader2,
  MessageCircle,
  Minus,
  Package,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Store,
  Trash2,
  UserCheck,
  X,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { roundTo250 } from "@/lib/round-to-250"
import { formatDateTimeEn } from "@/lib/date-format"
import { AuditLogViewer } from "@/features/admin/components/audit-log-viewer"
import {
  applySupportOrderIntervention,
  createSupportTicket,
  getMerchantCatalogForSupport,
  getSupportDashboardData,
  updateSupportTicket,
} from "../actions"
import type {
  SupportActionType,
  SupportDashboardData,
  SupportMerchantProduct,
  SupportOrder,
  TicketCategory,
  TicketPriority,
  TicketReporterType,
  TicketStatus,
} from "../types"

type MainTab = "orders" | "intervene" | "tickets" | "logs"
type OrderFilter = "all" | "new" | "delayed" | "in_progress" | "completed"
type TicketFilter = "all" | TicketStatus

const money = (n: number) => n.toLocaleString("en-US") + " د.ع"

const STATUS_META: Record<string, { label: string; cls: string; step: number }> = {
  pending: { label: "بانتظار رد التاجر", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30", step: 1 },
  preparing: { label: "قيد التجهيز", cls: "bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30", step: 2 },
  approved: { label: "مجهز للمندوب", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30", step: 3 },
  dispatched: { label: "مع السائق", cls: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30", step: 3 },
  delivered: { label: "تم التوصيل", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30", step: 4 },
  completed: { label: "مكتمل", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30", step: 4 },
  cancelled: { label: "ملغي", cls: "bg-zinc-500/15 text-zinc-600 dark:text-zinc-400 border-zinc-500/30", step: 0 },
  rejected: { label: "مرفوض", cls: "bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30", step: 0 },
}

const TICKET_STATUS_META: Record<TicketStatus, { label: string; cls: string }> = {
  open: { label: "مفتوحة", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30" },
  in_progress: { label: "قيد المعالجة", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30" },
  escalated_admin: { label: "محوّلة للإدارة", cls: "bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30" },
  resolved: { label: "تم الحل", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30" },
}

const TICKET_CATEGORY_LABELS: Record<TicketCategory, string> = {
  order_issue: "مشكلة في الطلب",
  product_price: "مشكلة منتج / سعر",
  merchant_unresponsive: "عدم استجابة التاجر",
  delivery: "توصيل وشحن",
  other: "مشكلة عامة",
}

const PRIORITY_META: Record<TicketPriority, { label: string; cls: string }> = {
  low: { label: "منخفضة", cls: "bg-muted text-muted-foreground" },
  normal: { label: "عادية", cls: "bg-sky-500/10 text-sky-700 dark:text-sky-300" },
  high: { label: "عالية", cls: "bg-orange-500/15 text-orange-700 dark:text-orange-300" },
  urgent: { label: "طارئة", cls: "bg-red-500/15 text-red-700 dark:text-red-300" },
}

const ACTION_TYPE_LABELS: Record<SupportActionType, string> = {
  add_item: "إضافة منتج",
  remove_item: "حذف منتج",
  update_qty: "تعديل كمية",
  update_notes: "تعديل ملاحظات",
  propose_edit: "طلب موافقة تعديل",
  ticket_action: "معالجة بلاغ",
  escalate_admin: "تصعيد للإدارة",
}

const QUICK_REASONS = [
  "بناءً على اتصال صاحب الماركت",
  "خطأ في الكمية المدخلة",
  "نقص مادة لدى التاجر",
  "تصحيح ملاحظات التوصيل",
]

function toWhatsAppUrl(phone: string) {
  const digits = phone.replace(/\D/g, "")
  if (!digits) return null
  const intl = digits.startsWith("0") ? `964${digits.slice(1)}` : digits
  return `https://wa.me/${intl}`
}

function formatTimeAgo(minutes: number) {
  if (minutes < 1) return "الآن"
  if (minutes < 60) return `منذ ${minutes} د`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `منذ ${hours} س`
  return `منذ ${Math.floor(hours / 24)} ي`
}

export function SupportConsole({ initialData }: { initialData: SupportDashboardData }) {
  const router = useRouter()
  const [data, setData] = useState<SupportDashboardData>(initialData)
  const [activeTab, setActiveTab] = useState<MainTab>("orders")
  const [isRefreshing, startRefresh] = useTransition()

  // تبويب 1: متابعة الطلبات
  const [orderSearch, setOrderSearch] = useState("")
  const [merchantFilter, setMerchantFilter] = useState<string>("all")
  const [orderFilter, setOrderFilter] = useState<OrderFilter>("all")
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null)

  // تبويب 2: تعديل الطلبات والفواتير
  const [selectedOrderId, setSelectedOrderId] = useState<string>("")
  const [qtyDraft, setQtyDraft] = useState<Record<string, number>>({})
  const [removedIds, setRemovedIds] = useState<string[]>([])
  const [addedItems, setAddedItems] = useState<
    { productId: string; name: string; unitType: string; price: number; quantity: number }[]
  >([])
  const [supportNotes, setSupportNotes] = useState("")
  const [editReason, setEditReason] = useState("")
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [catalogSearch, setCatalogSearch] = useState("")
  const [catalogProducts, setCatalogProducts] = useState<SupportMerchantProduct[]>([])
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [editBusy, setEditBusy] = useState(false)
  const [editFeedback, setEditFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null)

  // تبويب 3: المشاكل والشكاوى
  const [ticketFormOpen, setTicketFormOpen] = useState(false)
  const [ticketFilter, setTicketFilter] = useState<TicketFilter>("all")
  const [reporterType, setReporterType] = useState<TicketReporterType>("market")
  const [reporterName, setReporterName] = useState("")
  const [reporterPhone, setReporterPhone] = useState("")
  const [ticketOrderId, setTicketOrderId] = useState("")
  const [ticketCategory, setTicketCategory] = useState<TicketCategory>("order_issue")
  const [ticketPriority, setTicketPriority] = useState<TicketPriority>("normal")
  const [ticketTitle, setTicketTitle] = useState("")
  const [ticketDesc, setTicketDesc] = useState("")
  const [ticketActionTaken, setTicketActionTaken] = useState("")
  const [ticketBusy, setTicketBusy] = useState(false)
  const [ticketFeedback, setTicketFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null)
  const [ticketNotesDraft, setTicketNotesDraft] = useState<Record<string, string>>({})

  // تبويب 4: سجل العمليات + حوار السجل العام
  const [logSearch, setLogSearch] = useState("")
  const [showGlobalAudit, setShowGlobalAudit] = useState(false)

  const reloadData = () => {
    startRefresh(async () => {
      const fresh = await getSupportDashboardData()
      setData(fresh)
      router.refresh()
    })
  }

  const editableOrders = useMemo(
    () => data.orders.filter((o) => !["completed", "cancelled", "rejected"].includes(o.status)),
    [data.orders]
  )

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase()
    return data.orders.filter((o) => {
      if (merchantFilter !== "all" && o.merchant_id !== merchantFilter) return false
      if (orderFilter === "new" && o.status !== "pending") return false
      if (orderFilter === "delayed" && !o.is_delayed) return false
      if (orderFilter === "in_progress" && !["preparing", "approved", "dispatched"].includes(o.status)) return false
      if (orderFilter === "completed" && !["delivered", "completed"].includes(o.status)) return false
      if (!q) return true
      return (
        String(o.invoice_number).includes(q) ||
        o.buyer_name.toLowerCase().includes(q) ||
        o.merchant_name.toLowerCase().includes(q) ||
        o.phone.includes(q) ||
        o.merchant_phone.includes(q)
      )
    })
  }, [data.orders, merchantFilter, orderFilter, orderSearch])

  const selectedOrder: SupportOrder | null = useMemo(
    () => data.orders.find((o) => o.id === selectedOrderId) || null,
    [data.orders, selectedOrderId]
  )

  const initInterventionForOrder = (order: SupportOrder) => {
    setSelectedOrderId(order.id)
    const initialQty: Record<string, number> = {}
    for (const it of order.items) initialQty[it.id] = it.quantity
    setQtyDraft(initialQty)
    setRemovedIds([])
    setAddedItems([])
    setSupportNotes(order.support_notes || "")
    setEditReason("")
    setEditFeedback(null)
    setCatalogOpen(false)
    setCatalogSearch("")
    setCatalogProducts([])
    setActiveTab("intervene")
  }

  const openTicketForOrder = (order: SupportOrder) => {
    setTicketOrderId(order.id)
    setReporterType("market")
    setReporterName(order.buyer_name)
    setReporterPhone(order.buyer_phone || order.phone)
    setTicketCategory(order.is_delayed ? "merchant_unresponsive" : "order_issue")
    setTicketPriority(order.is_delayed ? "high" : "normal")
    setTicketTitle(`بلاغ بخصوص الطلب #${order.invoice_number}`)
    setTicketFormOpen(true)
    setTicketFeedback(null)
    setActiveTab("tickets")
  }

  const loadMerchantProducts = async (merchantId: string, q: string) => {
    setCatalogLoading(true)
    const res = await getMerchantCatalogForSupport(merchantId, q)
    if (res.success && res.products) setCatalogProducts(res.products)
    setCatalogLoading(false)
  }

  const handleSubmitIntervention = async () => {
    if (!selectedOrder || editBusy) return
    setEditBusy(true)
    setEditFeedback(null)

    const existingUpdates = selectedOrder.items
      .filter((it) => !removedIds.includes(it.id))
      .map((it) => ({ id: it.id, quantity: qtyDraft[it.id] ?? it.quantity }))

    const res = await applySupportOrderIntervention({
      orderId: selectedOrder.id,
      reason: editReason,
      notes: supportNotes,
      existingUpdates,
      removedIds,
      addedItems: addedItems.map((a) => ({
        productId: a.productId,
        unitType: a.unitType,
        quantity: a.quantity,
      })),
    })

    setEditBusy(false)
    if (!res.success) {
      setEditFeedback({ type: "err", text: res.error || "تعذر تنفيذ التعديل." })
      return
    }

    setEditFeedback({ type: "ok", text: res.message || "تم حفظ العملية بنجاح." })
    setEditReason("")
    const fresh = await getSupportDashboardData()
    setData(fresh)
    const updatedOrder = fresh.orders.find((o) => o.id === selectedOrder.id)
    if (updatedOrder) {
      const nextQty: Record<string, number> = {}
      for (const it of updatedOrder.items) nextQty[it.id] = it.quantity
      setQtyDraft(nextQty)
      setSupportNotes(updatedOrder.support_notes || "")
    }
    setRemovedIds([])
    setAddedItems([])
    setCatalogOpen(false)
    setCatalogSearch("")
    router.refresh()
  }

  const handleCreateTicket = async () => {
    if (ticketBusy) return
    setTicketBusy(true)
    setTicketFeedback(null)
    const linked = data.orders.find((o) => o.id === ticketOrderId)
    const res = await createSupportTicket({
      reporterType,
      reporterName,
      reporterPhone,
      orderId: linked?.id,
      invoiceNumber: linked?.invoice_number ?? null,
      merchantId: linked?.merchant_id ?? null,
      buyerId: linked?.user_id ?? null,
      category: ticketCategory,
      priority: ticketPriority,
      title: ticketTitle,
      description: ticketDesc,
      actionTaken: ticketActionTaken,
    })
    setTicketBusy(false)
    if (!res.success) {
      setTicketFeedback({ type: "err", text: res.error || "تعذر تسجيل البلاغ." })
      return
    }
    setTicketFeedback({ type: "ok", text: "تم تسجيل المشكلة وتوثيقها في سجل العمليات." })
    setTicketTitle("")
    setTicketDesc("")
    setTicketActionTaken("")
    setTicketFormOpen(false)
    reloadData()
  }

  const handleTicketStatusUpdate = async (ticketId: string, status: TicketStatus, fallbackAction: string) => {
    const actionText = (ticketNotesDraft[ticketId] ?? fallbackAction).trim()
    setTicketFeedback(null)
    const res = await updateSupportTicket({
      ticketId,
      status,
      actionTaken: actionText,
    })
    if (!res.success) {
      setTicketFeedback({ type: "err", text: res.error || "تعذر تحديث البلاغ." })
      return
    }
    setTicketFeedback({
      type: "ok",
      text:
        status === "escalated_admin"
          ? "تم تصعيد المشكلة إلى الإدارة وإرسال إشعار فوري."
          : "تم تحديث حالة المشكلة وتوثيق الإجراء.",
    })
    reloadData()
  }

  // معاينة الإجمالي الجديد في تبويب التدخل
  const interventionPreview = useMemo(() => {
    if (!selectedOrder) return { oldTotal: 0, newTotal: 0, activeCount: 0 }
    const existingSum = selectedOrder.items
      .filter((it) => !removedIds.includes(it.id))
      .reduce((sum, it) => sum + it.product_price * (qtyDraft[it.id] ?? it.quantity), 0)
    const addedSum = addedItems.reduce((sum, a) => sum + a.price * a.quantity, 0)
    const newTotal = roundTo250(existingSum + addedSum + selectedOrder.delivery_fee)
    const activeCount =
      selectedOrder.items.filter((it) => !removedIds.includes(it.id)).length + addedItems.length
    return { oldTotal: selectedOrder.total_rounded, newTotal, activeCount }
  }, [selectedOrder, removedIds, qtyDraft, addedItems])

  const filteredTickets = useMemo(() => {
    if (ticketFilter === "all") return data.tickets
    return data.tickets.filter((t) => t.status === ticketFilter)
  }, [data.tickets, ticketFilter])

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase()
    if (!q) return data.logs
    return data.logs.filter(
      (l) =>
        l.staff_name.toLowerCase().includes(q) ||
        String(l.invoice_number || "").includes(q) ||
        l.reason.toLowerCase().includes(q) ||
        l.changes_summary.toLowerCase().includes(q)
    )
  }, [data.logs, logSearch])

  return (
    <div dir="rtl" className="container mx-auto px-3 sm:px-4 pt-12 sm:pt-14 pb-12 max-w-6xl space-y-3">
      {/* الترويسة */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-2xl border border-border/70 bg-card p-3 sm:p-3.5 shadow-2xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-brand-orange/15 text-brand-orange flex items-center justify-center shrink-0">
            <Headphones className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-xl font-black text-foreground">لوحة موظف الدعم</h1>
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 text-[11px] font-bold flex items-center gap-1">
                <UserCheck className="w-3 h-3" />
                {data.agentName}
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-muted-foreground mt-0.5">
              متابعة الطلبات، حل مشاكل الماركت والتجار، وتعديل الفواتير بسجل تدقيق كامل دون المساس بأسعار التجار أو حذف الطلبات.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={reloadData}
            disabled={isRefreshing}
            className="h-8 px-3 rounded-xl border border-border/70 bg-background hover:bg-muted text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isRefreshing && "animate-spin")} />
            تحديث
          </button>
          <button
            type="button"
            onClick={() => setShowGlobalAudit(true)}
            className="h-8 px-3 rounded-xl border border-brand-blue/30 bg-brand-blue/10 text-brand-blue dark:text-sky-300 hover:bg-brand-blue/15 text-xs font-bold flex items-center gap-1.5 transition-colors"
          >
            <History className="w-3.5 h-3.5" />
            سجل الحركات العام
          </button>
        </div>
      </header>

      {/* بطاقات المؤشرات الأربع المدمجة */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => {
            setActiveTab("orders")
            setOrderFilter("new")
          }}
          className="text-right rounded-xl border border-amber-500/30 bg-card hover:border-amber-500/60 px-3 py-2 transition-all shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-muted-foreground">الطلبات الجديدة</span>
            <span className="text-lg sm:text-xl font-black text-foreground tabular-nums">
              {data.kpis.newOrders}
            </span>
          </div>
          <div className="text-[10px] font-bold text-red-600 dark:text-red-400 mt-1">
            {data.kpis.delayedOrders > 0
              ? `منها ${data.kpis.delayedOrders} متأخرة (لم يرد التاجر)`
              : "لا توجد طلبات متأخرة"}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab("orders")
            setOrderFilter("in_progress")
          }}
          className="text-right rounded-xl border border-sky-500/30 bg-card hover:border-sky-500/60 px-3 py-2 transition-all shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-muted-foreground">طلبات قيد المتابعة</span>
            <span className="text-lg sm:text-xl font-black text-foreground tabular-nums">
              {data.kpis.inProgressOrders}
            </span>
          </div>
          <div className="text-[10px] text-muted-foreground mt-1">تجهيز وشحن وتوصيل</div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("tickets")}
          className="text-right rounded-xl border border-red-500/30 bg-card hover:border-red-500/60 px-3 py-2 transition-all shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-muted-foreground">مشاكل مفتوحة</span>
            <span className="text-lg sm:text-xl font-black text-foreground tabular-nums">
              {data.kpis.openTickets}
            </span>
          </div>
          <div className="text-[10px] text-muted-foreground mt-1">بلاغات الماركتات والتجار</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab("orders")
            setOrderFilter("completed")
          }}
          className="text-right rounded-xl border border-emerald-500/30 bg-card hover:border-emerald-500/60 px-3 py-2 transition-all shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-muted-foreground">طلبات مكتملة</span>
            <span className="text-lg sm:text-xl font-black text-foreground tabular-nums">
              {data.kpis.completedOrders}
            </span>
          </div>
          <div className="text-[10px] text-muted-foreground mt-1">تم التسليم والتحاسب</div>
        </button>
      </section>

      {/* شريط الأقسام الرئيسية الأربعة */}
      <nav className="flex gap-1.5 p-1 rounded-2xl border border-border/70 bg-muted/50 overflow-x-auto">
        {(
          [
            { id: "orders", label: "متابعة الطلبات", icon: Package },
            { id: "intervene", label: "تعديل الطلبات والفواتير", icon: FileEdit },
            { id: "tickets", label: "المشاكل والشكاوى", icon: AlertTriangle, count: data.kpis.openTickets },
            { id: "logs", label: "سجل العمليات", icon: ClipboardList, count: data.logs.length },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "flex-1 min-w-fit px-3.5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap",
                active
                  ? "bg-card text-brand-orange shadow-xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
              {"count" in tab && tab.count > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-brand-orange/15 text-brand-orange text-[10px] font-black tabular-nums">
                  {tab.count}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      {/* 1. قسم متابعة الطلبات */}
      {activeTab === "orders" && (
        <section className="space-y-3">
          <div className="rounded-2xl border border-border/70 bg-card p-3 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="ابحث برقم الفاتورة، اسم الماركت، التاجر، أو الهاتف…"
                  className="h-9 w-full rounded-xl border border-border/70 bg-background pr-8 pl-3 text-xs outline-none focus:border-brand-orange"
                />
              </div>

              {/* فلتر طلبات كل تاجر على حدة */}
              <div className="flex items-center gap-2">
                <Store className="w-4 h-4 text-muted-foreground shrink-0" />
                <select
                  value={merchantFilter}
                  onChange={(e) => setMerchantFilter(e.target.value)}
                  aria-label="تصفية حسب التاجر"
                  className="h-9 flex-1 rounded-xl border border-border/70 bg-background px-2.5 text-xs font-bold outline-none focus:border-brand-orange"
                >
                  <option value="all">جميع التجار ({data.merchants.length})</option>
                  {data.merchants.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "all", label: `الكل (${data.orders.length})` },
                  { id: "new", label: `جديدة (${data.kpis.newOrders})` },
                  { id: "delayed", label: `متأخرة / لم يرد التاجر (${data.kpis.delayedOrders})` },
                  { id: "in_progress", label: `قيد المتابعة (${data.kpis.inProgressOrders})` },
                  { id: "completed", label: `مكتملة (${data.kpis.completedOrders})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setOrderFilter(pill.id)}
                  className={cn(
                    "px-3 py-1 rounded-full text-[11px] font-bold border transition-colors",
                    orderFilter === pill.id
                      ? "bg-brand-orange text-white border-brand-orange"
                      : pill.id === "delayed" && data.kpis.delayedOrders > 0
                        ? "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/30 hover:bg-red-500/15"
                        : "bg-background text-muted-foreground border-border/70 hover:text-foreground"
                  )}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>

          {filteredOrders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border/70 bg-card p-10 text-center text-xs text-muted-foreground">
              لا توجد طلبات مطابقة للتصفية الحالية.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {filteredOrders.map((order) => {
                const st = STATUS_META[order.status] || {
                  label: order.status,
                  cls: "bg-muted text-muted-foreground border-border",
                  step: 1,
                }
                const buyerWa = toWhatsAppUrl(order.buyer_phone || order.phone)
                const merchantWa = toWhatsAppUrl(order.merchant_phone)
                const expanded = expandedOrderId === order.id

                return (
                  <div
                    key={order.id}
                    className={cn(
                      "rounded-xl border bg-card p-2.5 space-y-2 shadow-2xs transition-all",
                      order.is_delayed ? "border-red-500/45" : "border-border/70"
                    )}
                  >
                    {/* السطر الأول: الرقم + الحالة + التأخر | الإجمالي وعدد المواد */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                        <span className="text-xs sm:text-sm font-black text-brand-orange tabular-nums">
                          #{String(order.invoice_number).padStart(5, "0")}
                        </span>
                        <span className={cn("px-1.5 py-0.5 rounded-full text-[10px] font-bold border", st.cls)}>
                          {st.label}
                        </span>
                        {order.is_delayed && (
                          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-red-600 text-white">
                            متأخر {formatTimeAgo(order.minutes_since_created)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-baseline gap-1.5 shrink-0">
                        <span className="text-xs sm:text-sm font-black text-foreground tabular-nums">
                          {money(order.total_rounded)}
                        </span>
                        <span className="text-[10px] text-muted-foreground">({order.items.length} مواد)</span>
                      </div>
                    </div>

                    {/* السطر الثاني: صف أفقي مدمج للمشتري والتاجر مع أيقونات اتصال وواتساب */}
                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <div className="rounded-lg bg-muted/35 px-2 py-1.5 flex items-center justify-between gap-1 min-w-0">
                        <div className="min-w-0">
                          <span className="text-[9px] font-bold text-muted-foreground block leading-none">المشتري</span>
                          <span className="font-bold truncate block text-foreground mt-0.5">{order.buyer_name}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {(order.buyer_phone || order.phone) && (
                            <a
                              href={`tel:${order.buyer_phone || order.phone}`}
                              title="اتصال بالمشتري"
                              aria-label="اتصال بالمشتري"
                              className="w-6 h-6 rounded-md bg-background border border-border/70 flex items-center justify-center hover:bg-muted"
                            >
                              <Phone className="w-3 h-3 text-brand-blue" />
                            </a>
                          )}
                          {buyerWa && (
                            <a
                              href={buyerWa}
                              target="_blank"
                              rel="noreferrer"
                              title="واتساب المشتري"
                              aria-label="واتساب المشتري"
                              className="w-6 h-6 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 flex items-center justify-center hover:bg-emerald-500/20"
                            >
                              <MessageCircle className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>

                      <div className="rounded-lg bg-muted/35 px-2 py-1.5 flex items-center justify-between gap-1 min-w-0">
                        <div className="min-w-0">
                          <span className="text-[9px] font-bold text-muted-foreground block leading-none">التاجر</span>
                          <span className="font-bold truncate block text-brand-orange mt-0.5">{order.merchant_name}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {order.merchant_phone && (
                            <a
                              href={`tel:${order.merchant_phone}`}
                              title="اتصال بالتاجر"
                              aria-label="اتصال بالتاجر"
                              className="w-6 h-6 rounded-md bg-background border border-border/70 flex items-center justify-center hover:bg-muted"
                            >
                              <Phone className="w-3 h-3 text-brand-blue" />
                            </a>
                          )}
                          {merchantWa && (
                            <a
                              href={merchantWa}
                              target="_blank"
                              rel="noreferrer"
                              title="واتساب التاجر"
                              aria-label="واتساب التاجر"
                              className="w-6 h-6 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 flex items-center justify-center hover:bg-emerald-500/20"
                            >
                              <MessageCircle className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    </div>

                    {order.support_notes && (
                      <div className="rounded-lg bg-sky-500/10 border border-sky-500/25 px-2 py-1 text-[10px] text-sky-800 dark:text-sky-200 truncate">
                        <b>ملاحظة الدعم:</b> {order.support_notes}
                      </div>
                    )}

                    {/* مواد الطلب */}
                    {expanded && (
                      <div className="rounded-lg border border-border/60 bg-background divide-y divide-border/50 text-[11px]">
                        {order.items.map((it) => (
                          <div key={it.id} className="px-2.5 py-1 flex items-center justify-between gap-2">
                            <span className="truncate font-medium">
                              {it.product_name} · {it.quantity} {it.unit_type}
                            </span>
                            <span className="font-bold tabular-nums shrink-0">
                              {money(it.product_price * it.quantity)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* السطر الثالث: التاريخ + عرض المواد | أزرار الإجراء المدمجة */}
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/50">
                      <div className="flex items-center gap-2 text-[10px] text-muted-foreground min-w-0">
                        <span className="truncate" dir="ltr">
                          {formatDateTimeEn(order.created_at)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setExpandedOrderId(expanded ? null : order.id)}
                          className="font-bold text-foreground/80 hover:text-foreground shrink-0 underline-offset-2 hover:underline"
                        >
                          {expanded ? "إخفاء" : "عرض المواد"}
                        </button>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {!["completed", "cancelled", "rejected"].includes(order.status) && (
                          <button
                            type="button"
                            onClick={() => initInterventionForOrder(order)}
                            className="h-6 px-2 rounded-md bg-brand-orange text-white text-[10px] font-bold flex items-center gap-1 hover:bg-brand-orange/90"
                          >
                            <FileEdit className="w-3 h-3" />
                            تعديل
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openTicketForOrder(order)}
                          className="h-6 px-2 rounded-md border border-border/70 bg-background hover:bg-muted text-[10px] font-bold flex items-center gap-1"
                        >
                          <AlertTriangle className="w-3 h-3 text-amber-600" />
                          مشكلة
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* 2. قسم تعديل الطلبات والفواتير */}
      {activeTab === "intervene" && (
        <section className="rounded-2xl border border-border/70 bg-card p-3.5 sm:p-4 space-y-3.5 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/60 pb-3">
            <div>
              <h2 className="text-sm font-black text-foreground">تعديل الطلبات والفواتير</h2>
              <p className="text-[11px] text-muted-foreground">
                إضافة أو حذف أو تعديل الكميات والملاحظات مع حفظ نسخة قبل/بعد وإلزامية السبب وإشعار التاجر تلقائياً.
              </p>
            </div>
            <select
              value={selectedOrderId}
              onChange={(e) => {
                const found = data.orders.find((o) => o.id === e.target.value)
                if (found) initInterventionForOrder(found)
                else setSelectedOrderId("")
              }}
              aria-label="اختر الطلب للتعديل"
              className="h-9 sm:w-80 rounded-xl border border-border/70 bg-background px-2.5 text-xs font-bold outline-none focus:border-brand-orange"
            >
              <option value="">-- اختر طلباً للتدخل والتعديل --</option>
              {editableOrders.map((o) => (
                <option key={o.id} value={o.id}>
                  #{o.invoice_number} · {o.buyer_name} ← {o.merchant_name} ({STATUS_META[o.status]?.label || o.status})
                </option>
              ))}
            </select>
          </div>

          {!selectedOrder ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              اختر طلباً من القائمة أعلاه أو اضغط «تعديل الطلب» من تبويب متابعة الطلبات.
            </div>
          ) : (() => {
            const isCounterOrder = Boolean(selectedOrder.counter_actor)
            const isDirectPending = selectedOrder.status === "pending" && !isCounterOrder
            const isPreparableForApproval =
              selectedOrder.status === "preparing" &&
              !isCounterOrder &&
              (!selectedOrder.picking_status || selectedOrder.picking_status === "issued")
            const canEditItems = isDirectPending || isPreparableForApproval
            const notesOnlyChanged =
              supportNotes.trim() !== "" && supportNotes.trim() !== (selectedOrder.support_notes || "")
            const hasItemEdits =
              removedIds.length > 0 ||
              addedItems.length > 0 ||
              selectedOrder.items.some((it) => (qtyDraft[it.id] ?? it.quantity) !== it.quantity)

            return (
            <div className="space-y-3.5">
              {/* تنبيه الحماية المالية: تعديل مباشر vs طلب موافقة التاجر vs مقفلة */}
              {isDirectPending ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    الطلب <b>#{selectedOrder.invoice_number}</b> ما زال بانتظار التاجر — يُطبّق التعديل فوراً مع تسوية المخزون وإشعار التاجر وتسجيله في سجل العمليات.
                  </span>
                </div>
              ) : isPreparableForApproval ? (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    الطلب <b>#{selectedOrder.invoice_number}</b> قيد التجهيز ولم يُجمع بعد — يُرسل مقترح التعديل للتاجر ليوافق عليه، وعند موافقته يُطبّق مباشرة على الفاتورة وقائمة التجهيز.
                  </span>
                </div>
              ) : (
                <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-800 dark:text-red-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {isCounterOrder
                      ? `الفاتورة الحضورية #${selectedOrder.invoice_number} مقفلة مالياً ومخزنياً بعد الإصدار — لا يمكن تعديل بنودها من الدعم (يمكن إضافة ملاحظة دعم فقط، أو التنسيق مع التاجر لإلغائها وإصدار فاتورة جديدة).`
                      : `الطلب #${selectedOrder.invoice_number} جُمع في المخزن أو خرج للتوصيل ولا يمكن تعديل بنوده — يمكنك إضافة ملاحظة دعم فقط.`}
                  </span>
                </div>
              )}

              {/* مواد الطلب الحالية */}
              <div className="rounded-xl border border-border/70 bg-background overflow-hidden">
                <div className="px-3 py-2 bg-muted/40 border-b border-border/60 text-[11px] font-bold text-muted-foreground flex justify-between">
                  <span>بنود الطلب الحالية</span>
                  <span>{canEditItems ? "الكمية / الإزالة" : "للقراءة فقط"}</span>
                </div>
                <div className="divide-y divide-border/50">
                  {selectedOrder.items.map((it) => {
                    const isRemoved = removedIds.includes(it.id)
                    const currentQty = qtyDraft[it.id] ?? it.quantity
                    return (
                      <div
                        key={it.id}
                        className={cn(
                          "px-3 py-2 flex items-center gap-2 text-xs",
                          isRemoved && "opacity-50 bg-red-500/5 line-through"
                        )}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="font-bold truncate">
                            {it.product_name} · <span className="text-muted-foreground font-normal">{it.unit_type}</span>
                          </div>
                          <div className="text-[10px] text-muted-foreground tabular-nums">
                            سعر التاجر: {money(it.product_price)} (الأصل: {it.quantity})
                          </div>
                        </div>

                        {!isRemoved && (
                          canEditItems ? (
                            <div className="flex items-center border border-border/70 rounded-lg overflow-hidden h-7 bg-card shrink-0">
                              <button
                                type="button"
                                onClick={() => setQtyDraft((p) => ({ ...p, [it.id]: currentQty + 1 }))}
                                className="px-2 h-full hover:bg-muted text-brand-orange"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                              <span className="px-2.5 font-black tabular-nums border-x border-border/60">{currentQty}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setQtyDraft((p) => ({ ...p, [it.id]: Math.max(1, currentQty - 1) }))
                                }
                                className="px-2 h-full hover:bg-muted text-brand-orange"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded-md bg-muted text-[11px] font-black tabular-nums shrink-0">
                              {currentQty}
                            </span>
                          )
                        )}

                        {canEditItems && (
                          <button
                            type="button"
                            onClick={() =>
                              setRemovedIds((prev) =>
                                prev.includes(it.id) ? prev.filter((x) => x !== it.id) : [...prev, it.id]
                              )
                            }
                            className={cn(
                              "px-2 py-1 rounded-lg text-[10px] font-bold shrink-0",
                              isRemoved
                                ? "bg-muted text-foreground"
                                : "text-red-600 hover:bg-red-500/10"
                            )}
                          >
                            {isRemoved ? "تراجع" : <Trash2 className="w-3.5 h-3.5" />}
                          </button>
                        )}
                      </div>
                    )
                  })}

                  {/* المواد المضافة من متجر التاجر */}
                  {addedItems.map((a, idx) => (
                    <div key={`${a.productId}:${a.unitType}`} className="px-3 py-2 flex items-center gap-2 text-xs bg-emerald-500/5">
                      <div className="flex-1 min-w-0">
                        <div className="font-bold truncate text-emerald-700 dark:text-emerald-300">
                          + {a.name} · {a.unitType}
                        </div>
                        <div className="text-[10px] text-muted-foreground tabular-nums">{money(a.price)}</div>
                      </div>
                      <div className="flex items-center border border-border/70 rounded-lg overflow-hidden h-7 bg-card shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setAddedItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, quantity: x.quantity + 1 } : x))
                            )
                          }
                          className="px-2 h-full hover:bg-muted text-brand-orange"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <span className="px-2.5 font-black tabular-nums border-x border-border/60">{a.quantity}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setAddedItems((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x
                              )
                            )
                          }
                          className="px-2 h-full hover:bg-muted text-brand-orange"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAddedItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-red-600 hover:bg-red-500/10 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* إضافة منتج من متجر التاجر (متاح فقط عند السماح بتعديل البنود) */}
              {canEditItems && (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={catalogSearch}
                    onFocus={() => {
                      setCatalogOpen(true)
                      if (catalogProducts.length === 0) {
                        void loadMerchantProducts(selectedOrder.merchant_id, catalogSearch)
                      }
                    }}
                    onChange={(e) => {
                      setCatalogSearch(e.target.value)
                      setCatalogOpen(true)
                      void loadMerchantProducts(selectedOrder.merchant_id, e.target.value)
                    }}
                    placeholder={`إضافة منتج من متجر (${selectedOrder.merchant_name}) بناءً على طلب الماركت…`}
                    className="h-9 w-full rounded-xl border border-border/70 bg-background pr-8 pl-8 text-xs outline-none focus:border-brand-orange"
                  />
                  {catalogOpen && (
                    <button
                      type="button"
                      onClick={() => {
                        setCatalogOpen(false)
                        setCatalogSearch("")
                      }}
                      className="absolute left-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-muted flex items-center justify-center"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {catalogOpen && (
                  <div className="rounded-xl border border-border/70 bg-background max-h-44 overflow-y-auto divide-y divide-border/50">
                    {catalogLoading ? (
                      <div className="p-3 text-center text-xs text-muted-foreground flex items-center justify-center gap-1.5">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        جارٍ تحميل منتجات التاجر…
                      </div>
                    ) : catalogProducts.length === 0 ? (
                      <div className="p-3 text-center text-xs text-muted-foreground">لا توجد منتجات متاحة</div>
                    ) : (
                      catalogProducts.map((p) => (
                        <button
                          key={`${p.id}:${p.unit}`}
                          type="button"
                          onClick={() => {
                            setAddedItems((prev) => {
                              const idx = prev.findIndex(
                                (x) => x.productId === p.id && x.unitType === p.unit
                              )
                              if (idx >= 0) {
                                return prev.map((x, i) =>
                                  i === idx ? { ...x, quantity: x.quantity + 1 } : x
                                )
                              }
                              return [
                                ...prev,
                                {
                                  productId: p.id,
                                  name: p.name,
                                  unitType: p.unit,
                                  price: p.price,
                                  quantity: 1,
                                },
                              ]
                            })
                          }}
                          className="w-full px-3 py-2 flex items-center justify-between text-xs hover:bg-muted/50 text-right"
                        >
                          <span className="font-bold">
                            + {p.name} · <span className="text-muted-foreground font-normal">{p.unit}</span>{" "}
                            <small className="text-muted-foreground">(متاح {p.stock})</small>
                          </span>
                          <span className="font-black tabular-nums">{money(p.price)}</span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
              )}

              {/* الملاحظات والسبب الإلزامي */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-muted-foreground">ملاحظات الطلب (اختياري)</label>
                  <input
                    value={supportNotes}
                    onChange={(e) => setSupportNotes(e.target.value)}
                    placeholder="ملاحظة إضافية للتاجر أو المندوب…"
                    className="h-9 w-full rounded-xl border border-border/70 bg-background px-3 text-xs outline-none focus:border-brand-orange"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-foreground">
                    سبب التعديل <span className="text-red-500">*</span>
                  </label>
                  <input
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="اكتب سبب التدخل (إلزامي للتسجيل وإبلاغ التاجر)…"
                    className="h-9 w-full rounded-xl border border-border/70 bg-background px-3 text-xs outline-none focus:border-brand-orange"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {QUICK_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setEditReason(r)}
                    className="px-2.5 py-1 rounded-full bg-muted hover:bg-muted/80 text-[10px] font-bold text-foreground"
                  >
                    {r}
                  </button>
                ))}
              </div>

              {editFeedback && (
                <div
                  className={cn(
                    "rounded-xl px-3 py-2 text-xs font-bold border",
                    editFeedback.type === "ok"
                      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25"
                      : "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/25"
                  )}
                >
                  {editFeedback.text}
                </div>
              )}

              {/* ملخص قبل / بعد وزر التنفيذ */}
              <div className="rounded-xl border border-border/70 bg-muted/25 p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-4 text-xs">
                  <div>
                    <span className="text-muted-foreground block text-[10px]">الإجمالي السابق</span>
                    <b className="tabular-nums">{money(interventionPreview.oldTotal)}</b>
                  </div>
                  <ArrowUpRight className="w-4 h-4 text-brand-orange" />
                  <div>
                    <span className="text-muted-foreground block text-[10px]">الإجمالي الجديد ({interventionPreview.activeCount} بند)</span>
                    <b className="tabular-nums text-brand-orange">{money(interventionPreview.newTotal)}</b>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={
                    editBusy ||
                    editReason.trim().length < 3 ||
                    interventionPreview.activeCount === 0 ||
                    (!canEditItems && !notesOnlyChanged) ||
                    (canEditItems && !hasItemEdits && !notesOnlyChanged)
                  }
                  onClick={handleSubmitIntervention}
                  className="h-9 px-4 rounded-xl bg-brand-orange hover:bg-brand-orange/90 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-45"
                >
                  {editBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  {!canEditItems
                    ? "حفظ ملاحظة الدعم وإشعار التاجر"
                    : isDirectPending
                      ? "اعتماد التعديل وإبلاغ التاجر"
                      : "إرسال طلب الموافقة للتاجر"}
                </button>
              </div>
            </div>
            )
          })()}
        </section>
      )}

      {/* 3. قسم المشاكل والشكاوى */}
      {activeTab === "tickets" && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(["all", "open", "in_progress", "escalated_admin", "resolved"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setTicketFilter(st)}
                  className={cn(
                    "px-3 py-1 rounded-full text-[11px] font-bold border",
                    ticketFilter === st
                      ? "bg-brand-orange text-white border-brand-orange"
                      : "bg-card text-muted-foreground border-border/70"
                  )}
                >
                  {st === "all" ? "الكل" : TICKET_STATUS_META[st].label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setTicketFormOpen((v) => !v)}
              className="h-8 px-3 rounded-xl bg-brand-orange text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              تسجيل مشكلة / بلاغ جديد
            </button>
          </div>

          {ticketFeedback && (
            <div
              className={cn(
                "rounded-xl px-3 py-2 text-xs font-bold border",
                ticketFeedback.type === "ok"
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25"
                  : "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/25"
              )}
            >
              {ticketFeedback.text}
            </div>
          )}

          {ticketFormOpen && (
            <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-2.5 shadow-2xs">
              <h3 className="text-xs font-black text-foreground">بلاغ جديد من ماركت أو تاجر</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={reporterType}
                  onChange={(e) => setReporterType(e.target.value as TicketReporterType)}
                  className="h-8 rounded-lg border border-border/70 bg-background px-2 text-xs font-bold"
                >
                  <option value="market">المُبلّغ: صاحب ماركت</option>
                  <option value="merchant">المُبلّغ: تاجر جملة</option>
                </select>
                <input
                  value={reporterName}
                  onChange={(e) => setReporterName(e.target.value)}
                  placeholder="اسم المُبلّغ *"
                  className="h-8 rounded-lg border border-border/70 bg-background px-2.5 text-xs"
                />
                <input
                  value={reporterPhone}
                  onChange={(e) => setReporterPhone(e.target.value)}
                  placeholder="رقم الهاتف"
                  className="h-8 rounded-lg border border-border/70 bg-background px-2.5 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={ticketOrderId}
                  onChange={(e) => setTicketOrderId(e.target.value)}
                  className="h-8 rounded-lg border border-border/70 bg-background px-2 text-xs"
                >
                  <option value="">-- ربط بطلب (اختياري) --</option>
                  {data.orders.map((o) => (
                    <option key={o.id} value={o.id}>
                      #{o.invoice_number} · {o.buyer_name}
                    </option>
                  ))}
                </select>
                <select
                  value={ticketCategory}
                  onChange={(e) => setTicketCategory(e.target.value as TicketCategory)}
                  className="h-8 rounded-lg border border-border/70 bg-background px-2 text-xs"
                >
                  {Object.entries(TICKET_CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <select
                  value={ticketPriority}
                  onChange={(e) => setTicketPriority(e.target.value as TicketPriority)}
                  className="h-8 rounded-lg border border-border/70 bg-background px-2 text-xs"
                >
                  <option value="low">أولوية: منخفضة</option>
                  <option value="normal">أولوية: عادية</option>
                  <option value="high">أولوية: عالية</option>
                  <option value="urgent">أولوية: طارئة</option>
                </select>
              </div>

              <input
                value={ticketTitle}
                onChange={(e) => setTicketTitle(e.target.value)}
                placeholder="عنوان المشكلة *"
                className="h-8 w-full rounded-lg border border-border/70 bg-background px-2.5 text-xs"
              />
              <textarea
                value={ticketDesc}
                onChange={(e) => setTicketDesc(e.target.value)}
                rows={2}
                placeholder="تفاصيل المشكلة *"
                className="w-full rounded-lg border border-border/70 bg-background p-2.5 text-xs"
              />
              <input
                value={ticketActionTaken}
                onChange={(e) => setTicketActionTaken(e.target.value)}
                placeholder="الإجراء الذي اتخذه موظف الدعم (اختياري)…"
                className="h-8 w-full rounded-lg border border-border/70 bg-background px-2.5 text-xs"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTicketFormOpen(false)}
                  className="h-8 px-3 rounded-lg border border-border/70 text-xs font-bold"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={ticketBusy}
                  onClick={handleCreateTicket}
                  className="h-8 px-4 rounded-lg bg-brand-orange text-white text-xs font-bold disabled:opacity-50"
                >
                  {ticketBusy ? "جارٍ الحفظ…" : "حفظ البلاغ"}
                </button>
              </div>
            </div>
          )}

          {filteredTickets.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border/70 bg-card p-10 text-center text-xs text-muted-foreground">
              لا توجد بلاغات مسجلة ضمن هذا التصنيف.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredTickets.map((t) => {
                const st = TICKET_STATUS_META[t.status]
                const pr = PRIORITY_META[t.priority]
                return (
                  <div key={t.id} className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-2 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-black text-brand-orange">تذكرة #{t.ticket_number}</span>
                        <span className={cn("px-2 py-0.5 rounded-full text-[10px] font-bold border", st.cls)}>
                          {st.label}
                        </span>
                        <span className={cn("px-2 py-0.5 rounded-full text-[10px] font-bold", pr.cls)}>
                          {pr.label}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-muted text-[10px] font-bold">
                          {TICKET_CATEGORY_LABELS[t.category]}
                        </span>
                        {t.invoice_number && (
                          <span className="px-2 py-0.5 rounded-full bg-brand-blue/10 text-brand-blue text-[10px] font-bold">
                            طلب #{t.invoice_number}
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-muted-foreground" dir="ltr">
                        {formatDateTimeEn(t.created_at)}
                      </span>
                    </div>

                    <div>
                      <h4 className="text-xs font-black text-foreground">{t.title}</h4>
                      <p className="text-xs text-muted-foreground mt-0.5">{t.description}</p>
                      <div className="text-[11px] text-muted-foreground mt-1">
                        المُبلّغ ({t.reporter_type === "market" ? "ماركت" : "تاجر"}): <b>{t.reporter_name}</b>
                        {t.reporter_phone && ` · ${t.reporter_phone}`} · سُجّلت بواسطة: {t.created_by_name}
                      </div>
                    </div>

                    {t.status !== "resolved" && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-border/50">
                        <input
                          value={ticketNotesDraft[t.id] ?? (t.action_taken || "")}
                          onChange={(e) =>
                            setTicketNotesDraft((prev) => ({ ...prev, [t.id]: e.target.value }))
                          }
                          placeholder="وثّق الإجراء الذي اتخذته…"
                          className="h-8 flex-1 rounded-lg border border-border/70 bg-background px-2.5 text-xs"
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleTicketStatusUpdate(t.id, "in_progress", t.action_taken || "")}
                            className="h-8 px-2.5 rounded-lg border border-border/70 bg-background hover:bg-muted text-[11px] font-bold"
                          >
                            حفظ الإجراء
                          </button>
                          <button
                            type="button"
                            onClick={() => handleTicketStatusUpdate(t.id, "resolved", t.action_taken || "")}
                            className="h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
                          >
                            تم الحل
                          </button>
                          {t.status !== "escalated_admin" && (
                            <button
                              type="button"
                              onClick={() => handleTicketStatusUpdate(t.id, "escalated_admin", t.action_taken || "")}
                              className="h-8 px-2.5 rounded-lg bg-red-600 text-white text-[11px] font-bold"
                            >
                              تحويل للإدارة
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* 4. قسم سجل عمليات موظف الدعم */}
      {activeTab === "logs" && (
        <section className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-3 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-black text-foreground">سجل عمليات موظف الدعم</h2>
              <p className="text-[11px] text-muted-foreground">
                توثيق تلقائي غير قابل للتعديل لكل تدخل أو تعديل أو تصعيد.
              </p>
            </div>
            <div className="relative sm:w-72">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="ابحث باسم الموظف، رقم الطلب، أو السبب…"
                className="h-8 w-full rounded-xl border border-border/70 bg-background pr-8 pl-3 text-xs"
              />
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              لا توجد عمليات مسجلة بعد.
            </div>
          ) : (
            <div className="divide-y divide-border/60 rounded-xl border border-border/60 bg-background overflow-hidden">
              {filteredLogs.map((log) => (
                <div key={log.id} className="p-3 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-black text-foreground">{log.staff_name}</span>
                      {log.invoice_number && (
                        <span className="px-2 py-0.5 rounded-full bg-brand-orange/10 text-brand-orange text-[10px] font-bold">
                          طلب #{log.invoice_number}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full bg-muted text-[10px] font-bold">
                        {ACTION_TYPE_LABELS[log.action_type] || log.action_type}
                      </span>
                      <span
                        className={cn(
                          "px-2 py-0.5 rounded-full text-[10px] font-bold",
                          log.merchant_notified
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "bg-muted text-muted-foreground"
                        )}
                      >
                        {log.merchant_notified ? "تم إبلاغ التاجر ✓" : "بدون إشعار تاجر"}
                      </span>
                      {log.requires_merchant_approval && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                          بانتظار موافقة التاجر
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-muted-foreground" dir="ltr">
                      {formatDateTimeEn(log.created_at)}
                    </span>
                  </div>
                  <p className="text-foreground/90 font-medium">{log.changes_summary}</p>
                  <p className="text-[11px] text-muted-foreground">
                    <b>السبب:</b> {log.reason}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <AuditLogViewer open={showGlobalAudit} onOpenChange={setShowGlobalAudit} />
    </div>
  )
}
