"use client"

import { useState, useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/utils/supabase/client"
import { getMerchantOrders, approveOrder, rejectOrder, receiveOrderAmount, approveOrderDeletion, proposeOrderEdits, respondToSupportEditRequest } from "./actions"
import { formatDateTimeEn, formatTimeEn } from "@/lib/date-format"
import { CheckCircle, ChevronDown, ChevronUp, X, XCircle, Clock, Package, MapPin, Phone, Truck, Loader2, Printer, BellRing, ClipboardList, Warehouse } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { PickingDialog } from "@/features/warehouse/components/picking-dialog"
import { getWarehouseAvailability, type OrderAvailabilityRow } from "@/features/warehouse/availability-actions"
import type { StaffMember } from "@/features/warehouse/lib/types"

import { DirectSalesHistory } from "@/features/orders/components/counter-sale"

interface OrdersClientProps {
  canSell: boolean
  initialOrders?: any[]
  merchantId: string
  currentUserId: string
  warehouseEnabled: boolean
  isStaff: boolean
  canManagePicking: boolean
  canAssignPicking: boolean
  canConfirmPickingAsManager: boolean
  canPick: boolean
  canReceiveMoney: boolean
  isSalesOnly?: boolean
  pickers: StaffMember[]
  requestedOrderId?: string
  requestedInvoiceNumber?: number
}

export function OrdersClient({ canSell, initialOrders = [], merchantId, currentUserId, warehouseEnabled, isStaff, canManagePicking, canAssignPicking, canConfirmPickingAsManager, canPick, canReceiveMoney, isSalesOnly, pickers, requestedOrderId, requestedInvoiceNumber }: OrdersClientProps) {
  const router = useRouter()
  const handledOrderLinkRef = useRef<string | null>(null)
  const [orders, setOrders] = useState<any[]>(initialOrders)
  const [isLoading, setIsLoading] = useState(false)
  const [hasResolvedOrders, setHasResolvedOrders] = useState(initialOrders.length > 0)
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState("")
  const [selectedOrder, setSelectedOrder] = useState<any | null>(null)
  const [pickingOrderId, setPickingOrderId] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<string>("pending")

  const toggleSection = (key: string) => {
    setActiveSection(prev => prev === key ? "" : key)
  }

  // أكورديون أحادي حصري: بطاقة واحدة فقط تبقى مفتوحة دائماً وتغلق البقية
  const openSections = {
    pending: activeSection === "pending",
    preparing: activeSection === "preparing",
    approved: activeSection === "approved",
    cancellation: activeSection === "cancellation",
  }

  useEffect(() => {
    const supabase = createClient()
    let channel: ReturnType<typeof supabase.channel> | null = null

    const init = async () => {
      // Only load if no initial orders were provided
      if (initialOrders.length === 0) {
        await loadOrders()
      }

      // فلترة القناة بطلبات هذا التاجر (أو تاجر الموظف) — بدل بث جدول orders كاملاً
      channel = supabase
        .channel('merchant-orders-realtime')
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'orders',
            filter: `merchant_id=eq.${merchantId}`,
          },
          () => {
            loadOrders()
          }
        )
        .subscribe()
    }
    init()

    return () => {
      if (channel) supabase.removeChannel(channel)
    }
  }, [])

  const loadOrders = async () => {
    setIsLoading(true)
    try {
      const result = await getMerchantOrders()
      if (result.orders) {
        setOrders(result.orders)
        setSelectedOrder((prev: any) => prev ? (result.orders.find((o: any) => o.id === prev.id) ?? null) : null)
      }
      if (result.error) setErrorMsg(result.error)
    } catch (err: any) {
      setErrorMsg(err?.message || "تعذر تحديث قائمة الطلبات")
    } finally {
      setHasResolvedOrders(true)
      setIsLoading(false)
    }
  }

  useEffect(() => {
    const targetKey = requestedOrderId
      ? `order:${requestedOrderId}`
      : requestedInvoiceNumber !== undefined
        ? `invoice:${requestedInvoiceNumber}`
        : null

    if (!targetKey) {
      handledOrderLinkRef.current = null
      return
    }
    if (!hasResolvedOrders || handledOrderLinkRef.current === targetKey) return

    handledOrderLinkRef.current = targetKey
    const matches = requestedOrderId
      ? orders.filter(order => order.id === requestedOrderId)
      : orders.filter(order => Number(order.invoice_number) === requestedInvoiceNumber)

    if (matches.length !== 1) {
      setErrorMsg(matches.length > 1
        ? "تعذر تحديد القائمة من رقم الفاتورة وحده لوجود أكثر من تطابق."
        : "تعذر العثور على القائمة المطلوبة ضمن الطلبات النشطة.")
      router.replace("/dashboard/orders", { scroll: false })
      return
    }

    const order = matches[0]
    const section = order.cancel_requested
      ? "cancellation"
      : order.status === "preparing"
        ? "preparing"
        : order.status === "approved"
          ? "approved"
          : order.status === "delivered"
            ? "delivered"
            : "pending"

    setActiveSection(section)
    if (order.status === "preparing" && !order.pending_support_edit) {
      setPickingOrderId(order.id)
    } else {
      setSelectedOrder(order)
    }
    router.replace("/dashboard/orders", { scroll: false })
  }, [hasResolvedOrders, orders, requestedInvoiceNumber, requestedOrderId, router])

  const handleApprove = async (orderId: string) => {
    setErrorMsg("")
    setProcessingId(orderId)
    try {
      const result = await approveOrder(orderId)
      if (result.success) {
        const newStatus = result.preparing ? "preparing" : "approved"
        const updatedOrder = { ...orders.find(o => o.id === orderId), status: newStatus };
        setOrders(orders.map(o => o.id === orderId ? updatedOrder : o))
        if (isSalesOnly) {
          setSelectedOrder(null)
        } else if (selectedOrder?.id === orderId) {
          setSelectedOrder(updatedOrder)
        }
      } else if (result.error) {
        setErrorMsg(result.error)
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "حدث خطأ غير متوقع أثناء إرسال القائمة للمخزن")
    } finally {
      setProcessingId(null)
    }
  }

  const handleProposeEdits = async (orderId: string, edits: { item_id: string, new_quantity: number }[]) => {
    setProcessingId(orderId)
    const result = await proposeOrderEdits(orderId, edits)
    if (result.success) {
      const updatedOrder = { ...orders.find(o => o.id === orderId), pending_edits: result.pending_edits }
      setOrders(orders.map(o => o.id === orderId ? updatedOrder : o))
      if (selectedOrder?.id === orderId) setSelectedOrder(updatedOrder)
      alert("تم إرسال التعديلات للمشتري بنجاح — سيصلك إشعار عند موافقته لتتمكن من التجهيز للمندوب.")
    } else if (result.error) {
      setErrorMsg(result.error)
    }
    setProcessingId(null)
  }

  const handleReject = async (orderId: string) => {
    if (!confirm("هل أنت متأكد من رفض هذا الطلب؟ لا يمكن التراجع عن هذا الإجراء.")) return
    
    setProcessingId(orderId)
    const result = await rejectOrder(orderId)
    if (result.success) {
      setOrders(orders.filter(o => o.id !== orderId))
      if (selectedOrder?.id === orderId) setSelectedOrder(null)
    } else if (result.error) {
      setErrorMsg(result.error)
    }
    setProcessingId(null)
  }

  const handleReceiveAmount = async (orderId: string) => {
    try {
      if (!confirm("هل أنت متأكد من استلام مبلغ هذه القائمة من المندوب؟ ستنتقل القائمة إلى الأرشيف.")) return
      
      setProcessingId(orderId)
      const result = await receiveOrderAmount(orderId)
      if (result && result.success) {
        setOrders(orders.filter(o => o.id !== orderId))
        if (selectedOrder?.id === orderId) setSelectedOrder(null)
        alert("تم استلام المبلغ بنجاح ونقل الطلب للأرشيف!")
      } else if (result && result.error) {
        setErrorMsg(result.error)
        alert("عذراً، حدث خطأ: " + result.error)
      } else {
        alert("عذراً، لم نتمكن من استلام تأكيد من الخادم.")
      }
    } catch (err: any) {
      console.error(err)
      alert("عذراً، حدث خطأ غير متوقع في النظام. يرجى المحاولة مرة أخرى.")
    } finally {
      setProcessingId(null)
    }
  }

  const handleRespondSupportEdit = async (logId: string, decision: "approve" | "reject") => {
    setErrorMsg("")
    setProcessingId(selectedOrder?.id ?? logId)
    try {
      const res = await respondToSupportEditRequest(logId, decision)
      if (!res.success) {
        setErrorMsg(res.error || "تعذر معالجة مقترح الدعم")
        return
      }
      await loadOrders()
    } catch (err: any) {
      setErrorMsg(err?.message || "حدث خطأ أثناء معالجة مقترح الدعم")
    } finally {
      setProcessingId(null)
    }
  }

  const pendingOrders = orders.filter(o => o.status === "pending" && !o.cancel_requested)
  const preparingOrders = orders.filter(o => o.status === "preparing" && !o.cancel_requested)
  const dispatchedOrders = orders.filter(o => (o.status === "approved" || o.status === "dispatched" || o.status === "delivered") && !o.cancel_requested)
  const cancellationRequests = orders.filter(o => o.cancel_requested)

  const handleApproveDeletion = async (orderId: string) => {
    if (!confirm("هل أنت متأكد من الموافقة على حذف هذا الطلب؟ سيتم إزالته نهائياً.")) return
    
    setProcessingId(orderId)
    const result = await approveOrderDeletion(orderId)
    if (result.success) {
      setOrders(orders.filter(o => o.id !== orderId))
      if (selectedOrder?.id === orderId) setSelectedOrder(null)
      alert("تم حذف الطلب بنجاح.")
    } else if (result.error) {
      setErrorMsg(result.error)
      alert("عذراً، حدث خطأ: " + result.error)
    }
    setProcessingId(null)
  }

  return (
    <div className="container mx-auto px-2.5 sm:px-4 py-3 sm:py-6 max-w-5xl space-y-3 sm:space-y-4 pb-24">

      {errorMsg && (
        <div className="bg-red-500/10 text-red-600 p-4 rounded-xl font-bold border border-red-500/20 text-xs sm:text-sm">
          {errorMsg}
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-20">
          <Loader2 className="w-8 h-8 sm:w-10 sm:h-10 animate-spin text-brand-orange" />
        </div>
      ) : (
        <div className="space-y-2.5 sm:space-y-3">
          {/* 1. بانتظار الموافقة */}
          <div className="rounded-xl border border-amber-500/30 overflow-hidden bg-card shadow-2xs">
            <button
              type="button"
              onClick={() => toggleSection('pending')}
              className="w-full flex items-center justify-between p-2.5 sm:p-3 bg-amber-500/10 hover:bg-amber-500/15 transition-colors cursor-pointer text-right"
            >
              <div className="flex items-center gap-2">
                <span className="p-1 rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-400">
                  <Clock className="w-4 h-4" />
                </span>
                <span className="font-black text-xs sm:text-sm text-amber-900 dark:text-amber-200">
                  بانتظار الموافقة
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-black ${
                  pendingOrders.length > 0 
                    ? "bg-amber-500 text-white animate-pulse" 
                    : "bg-muted text-muted-foreground"
                }`}>
                  {pendingOrders.length}
                </span>
              </div>
              <div className="text-amber-700 dark:text-amber-400">
                {openSections.pending ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </div>
            </button>
            {openSections.pending && (
              <div className="p-2 sm:p-3 border-t border-amber-500/20 bg-background/50">
                {pendingOrders.length === 0 ? (
                  <p className="text-xs text-muted-foreground p-3 text-center">لا توجد طلبات بانتظار الموافقة حالياً.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
                    {pendingOrders.map((order) => (
                      <OrderCard key={order.id} order={order} onClick={() => setSelectedOrder(order)} />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2. قيد التجهيز في المخزن */}
          {!isSalesOnly && warehouseEnabled && (
            <div className="rounded-xl border border-brand-orange/30 overflow-hidden bg-card shadow-2xs">
              <button
                type="button"
                onClick={() => toggleSection('preparing')}
                className="w-full flex items-center justify-between p-2.5 sm:p-3 bg-brand-orange/10 hover:bg-brand-orange/15 transition-colors cursor-pointer text-right"
              >
                <div className="flex items-center gap-2">
                  <span className="p-1 rounded-lg bg-brand-orange/20 text-brand-orange">
                    <Warehouse className="w-4 h-4" />
                  </span>
                  <span className="font-black text-xs sm:text-sm text-foreground">
                    قيد التجهيز في المخزن
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-black ${
                    preparingOrders.length > 0 
                      ? "bg-brand-orange text-white" 
                      : "bg-muted text-muted-foreground"
                  }`}>
                    {preparingOrders.length}
                  </span>
                </div>
                <div className="text-muted-foreground">
                  {openSections.preparing ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </div>
              </button>
              {openSections.preparing && (
                <div className="p-2 sm:p-3 border-t border-brand-orange/20 bg-background/50">
                  {preparingOrders.length === 0 ? (
                    <p className="text-xs text-muted-foreground p-3 text-center">لا توجد طلبات قيد التجهيز في المخزن حالياً.</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
                      {preparingOrders.map((order) => (
                        <OrderCard key={order.id} order={order} isPreparing={true} onClick={() => order.pending_support_edit ? setSelectedOrder(order) : setPickingOrderId(order.id)} />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 3. منطلقة مع السائقين للتوصيل (أو مجهزة) */}
          {!isSalesOnly && (
            <div className="rounded-xl border border-emerald-500/30 overflow-hidden bg-card shadow-2xs">
              <button
                type="button"
                onClick={() => toggleSection('approved')}
                className="w-full flex items-center justify-between p-2.5 sm:p-3 bg-emerald-500/10 hover:bg-emerald-500/15 transition-colors cursor-pointer text-right"
              >
                <div className="flex items-center gap-2">
                  <span className="p-1 rounded-lg bg-emerald-500/20 text-emerald-700 dark:text-emerald-400">
                    <Truck className="w-4 h-4" />
                  </span>
                  <span className="font-black text-xs sm:text-sm text-foreground">
                    منطلقة مع السائقين للتوصيل (أو مجهّزة)
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-black ${
                    dispatchedOrders.length > 0 
                      ? "bg-emerald-600 text-white" 
                      : "bg-muted text-muted-foreground"
                  }`}>
                    {dispatchedOrders.length}
                  </span>
                </div>
                <div className="text-muted-foreground">
                  {openSections.approved ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </div>
              </button>
              {openSections.approved && (
                <div className="p-2 sm:p-3 border-t border-emerald-500/20 bg-background/50">
                  {dispatchedOrders.length === 0 ? (
                    <p className="text-xs text-muted-foreground p-3 text-center">لا توجد شحنات منطلقة مع السائقين حالياً.</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
                      {dispatchedOrders.map((order) => (
                        <OrderCard key={order.id} order={order} isApproved={true} onClick={() => setSelectedOrder(order)} />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 5. طلبات الإلغاء إن وجدت */}
          {cancellationRequests.length > 0 && (
            <div className="rounded-xl border border-purple-500/30 overflow-hidden bg-card shadow-2xs">
              <button
                type="button"
                onClick={() => toggleSection('cancellation')}
                className="w-full flex items-center justify-between p-2.5 sm:p-3 bg-purple-500/10 hover:bg-purple-500/15 transition-colors cursor-pointer text-right"
              >
                <div className="flex items-center gap-2">
                  <span className="p-1 rounded-lg bg-purple-500/20 text-purple-700 dark:text-purple-400">
                    <XCircle className="w-4 h-4" />
                  </span>
                  <span className="font-black text-xs sm:text-sm text-foreground">
                    طلبات الإلغاء
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-black bg-purple-600 text-white">
                    {cancellationRequests.length}
                  </span>
                </div>
                <div className="text-muted-foreground">
                  {openSections.cancellation ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </div>
              </button>
              {openSections.cancellation && (
                <div className="p-2 sm:p-3 border-t border-purple-500/20 bg-background/50">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
                    {cancellationRequests.map((order) => (
                      <OrderCard key={order.id} order={order} isCancellation={true} onClick={() => setSelectedOrder(order)} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {canSell && <DirectSalesHistory />}

      <OrderDialog
        key={`${selectedOrder?.id ?? "none"}:${selectedOrder?.total_rounded ?? 0}:${selectedOrder?.items?.length ?? 0}:${selectedOrder?.pending_support_edit?.id ?? "none"}`}
        order={selectedOrder}
        open={!!selectedOrder}
        onOpenChange={(isOpen: boolean) => { if (!isOpen) { setSelectedOrder(null); setErrorMsg("") } }}
        isProcessing={processingId === selectedOrder?.id}
        actionError={errorMsg}
        warehouseEnabled={warehouseEnabled}
        canReceiveMoney={canReceiveMoney}
        onApprove={() => selectedOrder && handleApprove(selectedOrder.id)}
        onReject={() => selectedOrder && handleReject(selectedOrder.id)}
        onProposeEdits={(edits: { item_id: string, new_quantity: number }[]) => selectedOrder && handleProposeEdits(selectedOrder.id, edits)}
        onRespondSupportEdit={handleRespondSupportEdit}
        onReceiveAmount={() => selectedOrder && handleReceiveAmount(selectedOrder.id)}
        onApproveDeletion={() => selectedOrder && handleApproveDeletion(selectedOrder.id)}
        onOpenPicking={() => {
          if (selectedOrder) {
            setSelectedOrder(null)
            setPickingOrderId(selectedOrder.id)
          }
        }}
      />

      {/* حوار قائمة التجهيز — قلب تدفق المخازن (يُعاد تركيبه لكل أمر بيع) */}
      <PickingDialog
        key={pickingOrderId ?? "none"}
        orderId={pickingOrderId}
        invoiceNumber={orders.find(o => o.id === pickingOrderId)?.invoice_number ?? null}
        storeName={orders.find(o => o.id === pickingOrderId)?.store_name ?? null}
        currentUserId={currentUserId}
        open={!!pickingOrderId}
        onOpenChange={(open) => { if (!open) { setPickingOrderId(null); loadOrders() } }}
        pickers={pickers}
        canManage={canManagePicking}
        canAssign={canAssignPicking}
        canConfirmAsManager={canConfirmPickingAsManager}
        canPick={canPick}
      />
    </div>
  )
}

function OrderCard({ order, isApproved, isDelivered, isCancellation, isPreparing, onClick }: { order: any, isApproved?: boolean, isDelivered?: boolean, isCancellation?: boolean, isPreparing?: boolean, onClick: () => void }) {
  return (
    <Card
      onClick={onClick}
      className={cn(
        "overflow-hidden border shadow-sm transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md cursor-pointer",
        isCancellation ? "border-purple-500/30 hover:border-purple-500/60" :
        isDelivered ? "border-red-500/30 hover:border-red-500/60" :
        isApproved ? "border-emerald-500/30 hover:border-emerald-500/60" :
        isPreparing ? "border-brand-orange/40 hover:border-brand-orange/70" : "border-amber-500/30 hover:border-amber-500/60"
      )}
    >
      <div
        className={cn(
          "w-full text-right p-2 sm:p-3 flex flex-col gap-1 transition-colors",
          isCancellation ? "bg-purple-500/5" :
          isDelivered ? "bg-red-500/5" :
          isApproved ? "bg-emerald-500/5" :
          isPreparing ? "bg-brand-orange/5" : "bg-amber-500/5"
        )}
      >
        <div className="grid grid-cols-[minmax(0,1fr)_auto] min-[460px]:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1">
          <div className="col-span-2 min-[460px]:col-span-1 flex items-center gap-2 min-w-0">
            <div className={cn(
              "w-8 h-8 rounded-full flex items-center justify-center shrink-0 shadow-inner",
              isCancellation ? "bg-purple-500/10 text-purple-600" :
              isDelivered ? "bg-red-500/10 text-red-600" :
              isApproved ? "bg-emerald-500/10 text-emerald-600" :
              isPreparing ? "bg-brand-orange/10 text-brand-orange" : "bg-amber-500/10 text-amber-600"
            )}>
              <Package className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className={cn(
                "font-bold text-sm sm:text-base truncate",
                isCancellation ? "text-purple-700 dark:text-purple-500" :
                isDelivered ? "text-red-700 dark:text-red-500" :
                isApproved ? "text-emerald-700 dark:text-emerald-500" :
                isPreparing ? "text-brand-orange" : "text-amber-700 dark:text-amber-500"
              )}>
                {order.counter_name && <strong className="text-brand-orange">حضوري · {order.counter_name} · </strong>}{order.store_name}
              </h3>
              {order.counter_issuer_name && (
                <p className="text-[10px] font-bold text-brand-orange/90 truncate mt-0.5">
                  أُصدرت من: {order.counter_issuer_name}
                </p>
              )}
              <p className="text-[9px] sm:text-[10px] text-muted-foreground font-mono mt-0.5 truncate flex items-center gap-1" dir="ltr">
                <Clock className="w-2.5 h-2.5 shrink-0" />
                {formatDateTimeEn(order.created_at)}
              </p>
            </div>
          </div>

          <div className="justify-self-center shrink-0 flex flex-col items-end gap-0.5">
            {order.pending_support_edit && (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-sky-500/15 text-sky-700 dark:text-sky-300 font-bold text-[8px] sm:text-[9px] whitespace-nowrap">
                تعديل دعم بانتظار موافقتك
              </div>
            )}
            {isCancellation ? (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-purple-500/10 text-purple-600 font-bold text-[8px] sm:text-[9px] whitespace-nowrap">
                <XCircle className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                طلب إلغاء
              </div>
            ) : isDelivered ? (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-red-500/10 text-red-600 font-bold text-[8px] sm:text-[9px] whitespace-nowrap">
                <CheckCircle className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                تم التوصيل
              </div>
            ) : isApproved ? (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 font-bold text-[8px] sm:text-[9px] whitespace-nowrap">
                <CheckCircle className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                مجهز للمندوب
              </div>
            ) : isPreparing ? (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-brand-orange/10 text-brand-orange font-bold text-[8px] sm:text-[9px] whitespace-nowrap">
                <ClipboardList className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                قائمة التجهيز ←
              </div>
            ) : order.pending_edits ? (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-blue-500/10 text-blue-600 font-bold text-[8px] sm:text-[9px] whitespace-nowrap">
                <Clock className="w-2.5 h-2.5 sm:w-3 sm:h-3 animate-pulse" />
                بانتظار موافقة المشتري
              </div>
            ) : (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-600 font-bold text-[8px] sm:text-[9px] shadow-sm whitespace-nowrap">
                <Clock className="w-2.5 h-2.5 sm:w-3 sm:h-3 animate-pulse" />
                قائمة بانتظار المراجعة
              </div>
            )}
          </div>

          <div className="justify-self-end shrink-0 whitespace-nowrap font-black text-brand-orange text-[10px] sm:text-sm">
            {(order.is_credit ? order.amount_paid : order.total_rounded).toLocaleString('en-US')} د.ع
          </div>
        </div>
      </div>
    </Card>
  )
}

function OrderDialog({ order, open, onOpenChange, isProcessing, actionError, warehouseEnabled, canReceiveMoney, onApprove, onReject, onProposeEdits, onRespondSupportEdit, onReceiveAmount, onApproveDeletion, onOpenPicking }: any) {
  // الكميات المتوفرة التي يدخلها التاجر لكل مادة — تُهيأ من الكميات المطلوبة عند فتح كل قائمة
  // (يُعاد تركيب الحوار بكل طلب عبر key في الأب فتكفي التهيئة الأولية)
  const [availableQty, setAvailableQty] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {}
    if (order) for (const it of order.items || []) init[it.id] = String(it.quantity)
    return init
  })

  // رصيد المخزن الافتراضي لكل عنصر — ربط المخازن بالطلبات قبل الموافقة
  const [availability, setAvailability] = useState<OrderAvailabilityRow[] | null>(null)
  useEffect(() => {
    if (!warehouseEnabled || !order || order.status !== "pending") return
    let cancelled = false
    getWarehouseAvailability(order.id).then(res => {
      if (!cancelled) setAvailability(res?.rows ?? null)
    })
    return () => { cancelled = true }
  }, [order?.id, warehouseEnabled])

  const availabilityById = new Map((availability ?? []).map(a => [a.order_item_id, a]))

  if (!order) return null

  const isApproved = order.status === 'approved'
  const isDelivered = order.status === 'delivered'
  const isPreparing = order.status === 'preparing'
  const isCancellation = order.cancel_requested
  // التعديل متاح فقط لقائمة بانتظار المراجعة وبدون تعديلات معلقة وبدون طلب إلغاء
  const isEditable = !order.counter_name && order.status === 'pending' && !isCancellation && !order.pending_edits

  // قراءة كمية «المتوفر» المدخلة (الفراغ أو رقم غير صالح = بدون تغيير)
  const parsedQty = (itemId: string, fallback: number) => {
    const raw = availableQty[itemId]
    if (raw === undefined) return fallback
    const n = parseInt(raw, 10)
    return Number.isNaN(n) || n < 0 ? fallback : n
  }

  // الفقرات التي عدّلها التاجر فعلياً (بما فيها تعيين الكمية صفر لنفاد المخزون)
  const changedEdits = isEditable
    ? (order.items || [])
        .filter((it: any) => parsedQty(it.id, it.quantity) !== it.quantity)
        .map((it: any) => ({ item_id: it.id, new_quantity: parsedQty(it.id, it.quantity) }))
    : []
  const hasEdits = changedEdits.length > 0

  // الكميات المقترحة سابقاً (عند انتظار موافقة المشتري) لعرضها في خانة المتوفر
  const proposedQtyMap: Record<string, number> = {}
  if (order.pending_edits?.items) {
    for (const s of order.pending_edits.items) proposedQtyMap[s.item_id] = s.new_quantity
  }

  // المعاينة المالية للقائمة بعد التعديل (تقريب لأقرب 250 كما في السلة)
  const previewSubtotal = (order.items || []).reduce((s: number, it: any) => s + it.product_price * parsedQty(it.id, it.quantity), 0)
  const previewTotal = Math.round((previewSubtotal + (order.delivery_fee || 0)) / 250) * 250

  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal={false}>
      <DialogContent className="max-w-md sm:max-w-lg p-0 overflow-hidden border-0 bg-transparent shadow-none" showCloseButton={false}>
        <div className="bg-card rounded-xl border border-border/40 shadow-premium overflow-hidden mx-2 sm:mx-0">
          <DialogHeader className={cn(
            "relative p-4 sm:p-6 border-b text-right",
            isCancellation ? "bg-purple-500/5" :
            isDelivered ? "bg-red-500/5" :
            isApproved ? "bg-emerald-500/5" : "bg-amber-500/5"
          )}>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="إغلاق القائمة"
              className="absolute left-3 top-3 z-10 inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-4" />
            </button>
            <DialogTitle className={cn(
              "flex items-center gap-2 pl-8 text-base sm:text-lg font-black",
              isCancellation ? "text-purple-700 dark:text-purple-500" :
              isDelivered ? "text-red-700 dark:text-red-500" :
              isApproved ? "text-emerald-700 dark:text-emerald-500" : "text-amber-700 dark:text-amber-500"
            )}>
              <Package className="w-5 h-5 shrink-0" />
              <span className="truncate">{order.store_name}</span>
            </DialogTitle>
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="shrink-0 rounded-md border border-current/15 bg-background/70 px-2 py-1 text-[10px] sm:text-xs font-black text-foreground">
                القائمة #{order.invoice_number != null ? String(order.invoice_number).padStart(5, "0") : "—"}
              </span>
              <span className="shrink-0 flex items-center gap-1 text-[9px] sm:text-xs font-medium text-muted-foreground" dir="ltr">
                <Clock className="w-3 h-3 shrink-0" />
                {formatDateTimeEn(order.created_at)}
              </span>
            </div>
          </DialogHeader>

          <div className="p-4 sm:p-6 space-y-4 sm:space-y-5 text-right max-h-[75vh] overflow-y-auto custom-scrollbar">
             {actionError && (
               <div role="alert" className="p-3 bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/30 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2">
                 <XCircle className="w-4 h-4 shrink-0" />
                 <span>{actionError}</span>
               </div>
             )}
             {/* تفاصيل المشتري */}
             <div className="grid grid-cols-2 gap-3 sm:gap-4 text-xs sm:text-sm">
                <div className="flex items-center gap-1.5 sm:gap-2 text-muted-foreground bg-muted/20 p-2 sm:p-2.5 rounded-lg border border-border/50">
                  <MapPin className="w-4 h-4 shrink-0 text-brand-blue" />
                  <span className="truncate">{order.address}</span>
                </div>
                <div className="flex items-center gap-1.5 sm:gap-2 text-muted-foreground font-mono bg-muted/20 p-2 sm:p-2.5 rounded-lg border border-border/50" dir="ltr">
                  <Phone className="w-4 h-4 shrink-0 text-brand-blue" />
                  <span className="flex-1 text-right">{order.phone}</span>
                </div>
             </div>

             {/* حالة الطلب الإضافية */}
             {order.support_notes && (
               <div className="flex items-start gap-2 text-xs font-bold text-sky-800 dark:text-sky-200 bg-sky-500/10 px-3 py-2 rounded-lg border border-sky-500/25">
                 <span>ملاحظة الدعم الفني: {order.support_notes}</span>
               </div>
             )}
             {order.pending_support_edit && (
               <div className="rounded-xl border border-sky-500/35 bg-sky-500/10 p-3 space-y-2 text-xs">
                 <div className="font-black text-sky-800 dark:text-sky-200">
                   مقترح تعديل من الدعم الفني ({order.pending_support_edit.staff_name})
                 </div>
                 <p className="text-foreground/90 font-semibold">
                   {order.pending_support_edit.changes_summary}
                 </p>
                 <p className="text-[11px] text-muted-foreground">
                   <b>السبب:</b> {order.pending_support_edit.reason}
                 </p>
                 {order.pending_support_edit.after_snapshot?.total_rounded !== undefined && (
                   <div className="flex items-center justify-between text-[11px] font-bold bg-background/70 px-2.5 py-1.5 rounded-lg border border-border/50">
                     <span>الإجمالي الحالي: {Number(order.total_rounded || 0).toLocaleString("en-US")} د.ع</span>
                     <span className="text-brand-orange">
                       الإجمالي المقترح: {Number(order.pending_support_edit.after_snapshot.total_rounded).toLocaleString("en-US")} د.ع
                     </span>
                   </div>
                 )}
                 <div className="flex items-center gap-2 pt-1">
                   <Button
                     type="button"
                     size="sm"
                     disabled={isProcessing}
                     onClick={() => onRespondSupportEdit(order.pending_support_edit.id, "approve")}
                     className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs h-8"
                   >
                     {isProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "قبول وتطبيق التعديل"}
                   </Button>
                   <Button
                     type="button"
                     size="sm"
                     variant="destructive"
                     disabled={isProcessing}
                     onClick={() => onRespondSupportEdit(order.pending_support_edit.id, "reject")}
                     className="flex-1 font-bold text-xs h-8"
                   >
                     رفض التعديل
                   </Button>
                 </div>
               </div>
             )}
             {order.counter_issuer_name && (
               <div className="flex items-center gap-2 text-xs font-bold text-brand-orange bg-brand-orange/10 px-3 py-2 rounded-lg border border-brand-orange/25">
                 <span>أُصدرت من: {order.counter_issuer_name}</span>
               </div>
             )}
             {isDelivered && order.delivery_worker_name && (
               <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-red-600 bg-red-100 p-2.5 sm:p-3 rounded-lg border border-red-200">
                 <CheckCircle className="w-4 h-4 shrink-0" />
                 تم التوصيل بواسطة: {order.delivery_worker_name}
               </div>
             )}

             {/* جدول العناصر */}
             {order.items && order.items.length > 0 && (
               <div className="border border-border/50 shadow-sm rounded-lg overflow-hidden bg-card/50">
                 <table className="w-full text-[10px] sm:text-xs">
                   <thead>
                     <tr className="bg-muted/50 text-muted-foreground border-b border-border/50">
                       <th className="text-right p-2 sm:p-2.5 font-semibold">المنتج</th>
                       <th className="text-center p-2 sm:p-2.5 font-semibold">الكمية</th>
                       <th className="text-center p-2 sm:p-2.5 font-semibold">الكمية المقترحة</th>
                       <th className="text-left p-2 sm:p-2.5 font-semibold">المجموع</th>
                     </tr>
                   </thead>
                   <tbody>
                     {order.items.map((item: any, idx: number) => (
                       <tr key={item.id} className={idx < order.items.length - 1 ? "border-b border-dashed border-border/50" : ""}>
                         <td className="p-2 sm:p-2.5">
                           <span className="font-bold text-brand-blue dark:text-foreground block">{item.product_name}</span>
                           <span className="text-[9px] sm:text-[10px] text-muted-foreground">({item.unit_type})</span>
                           {!order.counter_name && warehouseEnabled && order.status === 'pending' && availabilityById.get(item.id) && (() => {
                             const a = availabilityById.get(item.id)!
                             return (
                               <span className={cn(
                                 "block mt-1 text-[9px] sm:text-[10px] font-bold px-1.5 py-0.5 rounded w-fit",
                                 a.sufficient ? "text-emerald-600 bg-emerald-500/10" : "text-red-600 bg-red-500/10"
                               )}>
                                 🏬 بالمخزن: {a.available.toLocaleString('en-US')} {item.unit_type}{!a.sufficient ? " — أقل من المطلوب" : ""}
                               </span>
                             )
                           })()}
                         </td>
                         <td className="text-center p-2 sm:p-2.5 font-black tabular-nums text-brand-orange text-xs sm:text-sm">{item.quantity}</td>
                         <td className="text-center p-1.5 sm:p-2">
                           {isEditable ? (
                             <input
                               type="number"
                               min={0}
                               inputMode="numeric"
                               value={availableQty[item.id] ?? String(item.quantity)}
                               onChange={(e) => setAvailableQty(prev => ({ ...prev, [item.id]: e.target.value }))}
                               className="w-12 sm:w-14 text-center font-black tabular-nums text-brand-blue border border-border rounded-md py-1 bg-background focus:outline-none focus:ring-1 focus:ring-brand-blue/50"
                               aria-label={`الكمية المقترحة من ${item.product_name}`}
                             />
                           ) : (
                             <span className="font-bold tabular-nums text-muted-foreground text-[10px] sm:text-xs">
                               {order.pending_edits && proposedQtyMap[item.id] !== undefined
                                 ? proposedQtyMap[item.id] > 0 ? proposedQtyMap[item.id] : "0"
                                 : "—"}
                             </span>
                           )}
                         </td>
                         <td className="text-left p-2 sm:p-2.5 font-bold tabular-nums text-brand-blue dark:text-foreground">
                           <span className={parsedQty(item.id, item.quantity) !== item.quantity ? "text-amber-600" : ""}>
                             {(item.product_price * parsedQty(item.id, item.quantity)).toLocaleString('en-US')}
                           </span>
                         </td>
                       </tr>
                     ))}
                   </tbody>
                 </table>
               </div>
             )}

             {/* المجموع */}
             <div className="flex justify-between items-center p-3 sm:p-4 bg-brand-orange/5 border border-brand-orange/10 rounded-lg">
                <span className="font-bold text-xs sm:text-sm text-brand-blue">المجموع الكلي</span>
                <span className="font-black text-brand-orange text-base sm:text-lg">{order.total_rounded.toLocaleString('en-US')} د.ع</span>
             </div>

             {/* معاينة المجموع بعد تعديلات التاجر قبل إرسالها للمشتري */}
             {hasEdits && (
               <div className="flex justify-between items-center p-2.5 sm:p-3 bg-amber-500/5 border border-amber-500/20 rounded-lg text-xs sm:text-sm">
                  <span className="font-bold text-amber-700 dark:text-amber-500">المجموع الكلي بعد التعديل (تقريبي)</span>
                  <span className="font-black text-amber-600">{previewTotal.toLocaleString('en-US')} د.ع</span>
               </div>
             )}

             {/* حالة انتظار قرار المشتري في التعديلات المقترحة */}
             {order.pending_edits && !isCancellation && (
               <div className="bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-500/20 p-3 rounded-lg text-xs font-bold text-center">
                  أرسلت تعديلاتك للمشتري وهو لم يقرر بعد — ستصلك حالة القائمة فور موافقته أو إلغائه للشراء
               </div>
             )}

             {/* تحذير النقص في المخزن قبل إرسال الطلب للتجهيز */}
             {!order.counter_name && warehouseEnabled && order.status === 'pending' && availability !== null &&
              availability.some(a => !a.sufficient) && (
               <div className="bg-red-500/10 text-red-700 dark:text-red-400 border border-red-500/20 p-3 rounded-lg text-xs font-bold text-center leading-6">
                  🏬 تنبيه: {availability.filter(a => !a.sufficient).length} من مواد القائمة رصيدها في المخزن أقل من المطلوب —
                  يمكنك تعديل «المتوفر» وإعلام المشتري، أو الإرسال للمخزن وسيتولى الموظفون تسجيل النقص في قائمة التجهيز
               </div>
             )}

             {/* المبلغ الواصل — يظهر للفواتير الآجلة وللمُسلّمة (المستلم فعلياً من المشتري) */}
            {(order.is_credit || order.status === 'delivered') && (() => {
              const received = (typeof order.amount_received === 'number' && order.amount_received > 0)
                ? order.amount_received
                : (order.amount_paid ?? order.total_rounded)
              const remaining = Math.max(0, order.total_rounded - received)
              return (
                <div className="flex flex-col gap-2 mt-2 p-3 sm:p-4 bg-emerald-50/50 dark:bg-emerald-500/5 border border-emerald-100 dark:border-emerald-500/20 rounded-lg text-sm">
                  <div className="flex justify-between">
                    <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                      {order.status === 'delivered' ? 'المبلغ المستلم من المشتري:' : 'المبلغ الواصل للمندوب:'}
                    </span>
                    <span className="font-black text-emerald-700 dark:text-emerald-400">{received.toLocaleString('en-US')} د.ع</span>
                  </div>
                  {remaining > 0 && (
                    <div className="flex justify-between">
                      <span className="text-red-600 dark:text-red-400 font-bold">الباقي (يُسجل ديناً):</span>
                      <span className="font-black text-red-600 dark:text-red-400">{remaining.toLocaleString('en-US')} د.ع</span>
                    </div>
                  )}
                </div>
              )
            })()}

              {/* الإجراءات */}
             <div className="pt-4 border-t border-border/50 space-y-2 sm:space-y-3">
                {isCancellation ? (
                  <div className="flex flex-col gap-2">
                    <div className="bg-purple-500/10 text-purple-700 border border-purple-500/20 p-3 rounded-lg text-xs font-bold text-center">
                      لقد طلب المشتري إلغاء هذا الطلب ليتمكن من حذف حسابه.
                    </div>
                    <Button 
                      onClick={onApproveDeletion} 
                      disabled={isProcessing}
                      variant="destructive"
                      className="w-full font-bold text-xs sm:text-sm h-9 sm:h-10"
                    >
                      {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <XCircle className="w-4 h-4 ml-2" />}
                      موافق على الحذف
                    </Button>
                  </div>
                ) : (
                  <>
                    {isPreparing && (
                      <div className="space-y-2">
                        <div className="bg-brand-orange/10 text-brand-orange border border-brand-orange/20 p-3 rounded-lg text-xs font-bold text-center">
                          الطلب ينتظر الجمع والتسليم للمندوب. وسيتم إعلامك حال إتمام التسليم
                        </div>
                        <Button
                          onClick={onOpenPicking}
                          className="w-full bg-brand-orange hover:bg-brand-orange/90 text-white font-bold text-xs sm:text-sm h-9 sm:h-10"
                        >
                          <ClipboardList className="w-4 h-4 ml-2" />
                          فتح قائمة التجهيز
                        </Button>
                      </div>
                    )}

                    {!isApproved && !isDelivered && !isPreparing && (
                      <>
                        {order.pending_edits ? (
                          <div className="bg-amber-500/10 text-amber-700 dark:text-amber-500 border border-amber-500/20 p-3 rounded-lg text-xs font-bold text-center flex items-center justify-center gap-2">
                            <Clock className="w-4 h-4 shrink-0 animate-pulse" />
                            بانتظار موافقة المشتري على التعديلات — يعود زر التجهيز بعد موافقته
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <Button
                              onClick={onApprove}
                              disabled={isProcessing || hasEdits}
                              title={hasEdits ? "يُتاح بعد إعلام المشتري بالتغيير وموافقه عليها" : undefined}
                              className={cn(
                                "flex-1 shadow-sm text-xs sm:text-sm h-9 sm:h-10 font-bold",
                                warehouseEnabled
                                  ? "bg-brand-orange hover:bg-brand-orange/90 text-white"
                                  : "bg-emerald-600 hover:bg-emerald-700 text-white"
                              )}
                            >
                              {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4 ml-2" />}
                              {warehouseEnabled ? "إرسال للمخزن (تجهيز)" : "تجهيز للمندوب"}
                            </Button>
                            <Button
                              onClick={onReject}
                              disabled={isProcessing}
                              variant="destructive"
                              className="flex-[0.4] text-xs sm:text-sm h-9 sm:h-10"
                            >
                              {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <XCircle className="w-4 h-4 ml-2" />}
                              رفض
                            </Button>
                          </div>
                        )}

                        {/* يظهر بمجرد تعديل التاجر أي فقرة في القائمة */}
                        {hasEdits && (
                          <Button
                            onClick={() => onProposeEdits(changedEdits)}
                            disabled={isProcessing}
                            className="w-full bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs sm:text-sm h-9 sm:h-10"
                          >
                            {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <BellRing className="w-4 h-4 ml-2" />}
                            إعلام المشتري بالتغيير
                          </Button>
                        )}
                      </>
                    )}

                    {(order.status === "dispatched" || order.status === "approved" || isDelivered) && (
                      <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs space-y-1">
                        <div className="font-bold text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
                          <span>عهدة الشحنة (مع السائق)</span>
                          {order.dispatched_at && (
                            <span className="text-[10px] text-muted-foreground font-mono" dir="ltr">
                              {formatTimeEn(order.dispatched_at)}
                            </span>
                          )}
                        </div>
                        <div className="text-muted-foreground flex gap-4 text-[11px]">
                          <span>السائق: <b className="text-foreground">{order.dispatched_driver_name || order.delivery_worker_name || "—"}</b></span>
                          <span>المركبة: <b className="text-foreground">{order.dispatched_vehicle_plate || "—"}</b></span>
                        </div>
                        <p className="text-[10px] text-muted-foreground">التسوية المالية وقبض النقد يتم حصراً عبر مكتب الحسابات والقاصة.</p>
                      </div>
                    )}
                  </>
                )}

                <Button 
                  onClick={() => {
                    const printDate = formatDateTimeEn(order.created_at);
                    const deliveryDate = order.delivered_at ? formatDateTimeEn(order.delivered_at) : undefined;
                    handlePrintOrder(order, printDate, deliveryDate);
                  }} 
                  variant="outline" 
                  className="w-full flex items-center justify-center gap-2 text-xs sm:text-sm h-9 sm:h-10 border-brand-blue/20 text-brand-blue hover:bg-brand-blue/5"
                >
                  <Printer className="w-4 h-4" />
                  طباعة القائمة
                </Button>
             </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function handlePrintOrder(order: any, dateStr: string, deliveryDateStr?: string) {
  const invoiceNum = order.invoice_number ? String(order.invoice_number).padStart(5, '0') : '---';

  const itemsRows = (order.items || []).map((item: any) => `
    <tr>
      <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:right;font-size:13px;">${item.product_name} <span style="color:#888;font-size:11px;">(${item.unit_type})</span></td>
      <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;font-weight:bold;font-size:13px;">${item.quantity}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;font-size:13px;">${item.product_price?.toLocaleString('en-US') || 0}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:left;font-weight:bold;font-size:13px;">${((item.product_price || 0) * item.quantity).toLocaleString('en-US')}</td>
    </tr>
  `).join('');

  const statusLabel = order.status === 'pending' ? 'بإنتظار تأكيد التاجر'
    : order.status === 'preparing' ? 'قيد التجهيز في المخازن'
    : order.status === 'approved' ? 'مجهز للمندوب'
    : order.status === 'delivered' ? 'تم التسليم'
    : order.status === 'rejected' ? 'مرفوض من التاجر'
    : 'ملغي';

  const html = `
<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>فاتورة المبيعات #${invoiceNum}</title>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Cairo', sans-serif; background: #f8f9fa; margin: 0; padding: 20px; color: #111; }
    .invoice { width: 100%; max-width: 600px; margin: 0 auto; background: #fff; padding: 30px; border-radius: 12px; box-shadow: 0 4px 15px rgba(0,0,0,0.05); }
    .header { text-align: center; margin-bottom: 25px; border-bottom: 2px dashed #eee; padding-bottom: 20px; }
    .header h1 { font-weight: 900; color: #e85d26; margin: 0; font-size: 28px; letter-spacing: -0.5px; }
    .invoice-num { font-size: 14px; color: #666; margin-top: 5px; font-weight: 600; }
    .date { font-size: 12px; color: #999; margin-top: 2px; }
    
    @media screen and (max-width: 600px) {
      body { padding: 10px; }
      .invoice { padding: 15px; box-shadow: none; border: 1px solid #eee; }
      .header h1 { font-size: 24px; }
      th, td { font-size: 11px !important; padding: 6px !important; }
      .info-grid { grid-template-columns: 1fr; }
      .info-item[style*="grid-column"] { grid-column: 1 !important; }
    }
    
    .status { text-align: center; padding: 6px 12px; border-radius: 6px; font-size: 12px; font-weight: bold; margin-bottom: 20px; display: inline-block; }
    .status.pending { background: #fff3cd; color: #856404; }
    .status.approved { background: #d4edda; color: #155724; }
    .status.delivered { background: #cce5ff; color: #004085; }

    .section { margin-bottom: 25px; }
    .section-title { font-size: 14px; font-weight: 800; color: #333; margin-bottom: 12px; padding-bottom: 6px; border-bottom: 1px solid #eee; }
    
    .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .info-item { background: #f8f9fa; padding: 10px; border-radius: 6px; }
    .info-label { font-size: 11px; color: #666; display: block; margin-bottom: 2px; }
    .info-value { font-size: 13px; font-weight: 700; color: #111; display: block; }
    
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
    th { background: #f8f9fa; padding: 10px 12px; font-size: 12px; color: #444; border-bottom: 2px solid #eee; }
    
    .totals { border-top: 2px solid #eee; padding-top: 15px; margin-top: 15px; }
    .total-row { display: flex; justify-content: space-between; padding: 5px 0; font-size: 13px; color: #555; }
    .total-row.grand { font-size: 16px; font-weight: 900; color: #111; margin-top: 5px; padding-top: 10px; border-top: 1px dashed #eee; }
    .total-row.grand .amount { color: #e85d26; }

    .footer { text-align: center; font-size: 11px; color: #888; margin-top: 30px; border-top: 1px solid #eee; padding-top: 15px; }

    @media print {
      body { background: #fff; padding: 0; }
      .invoice { box-shadow: none; padding: 0; max-width: 100%; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="invoice">
    <div class="header">
      <h1>جُملتي</h1>
      <div class="invoice-num">قائمة رقم #${invoiceNum}</div>
      <div class="date">تاريخ القائمة: ${dateStr}</div>
    </div>

    <div style="text-align: center;">
      <div class="status ${order.status}">${statusLabel}</div>
    </div>

    <div class="section">
      <div class="section-title">معلومات التوصيل للمشتري</div>
      <div class="info-grid">
        <div class="info-item"><span class="info-label">الاسم: </span><span class="info-value">${order.store_name}</span></div>
        <div class="info-item"><span class="info-label">الهاتف: </span><span class="info-value" dir="ltr">${order.phone}</span></div>
        <div class="info-item" style="grid-column:span 2;"><span class="info-label">العنوان: </span><span class="info-value">${order.address}</span></div>
        ${order.counter_issuer_name ? `<div class="info-item" style="grid-column:span 2;"><span class="info-label">أُصدرت من: </span><span class="info-value">${order.counter_issuer_name}</span></div>` : ''}
        ${order.delivery_worker_name && (order.status === 'delivered' || order.status === 'completed') ? `<div class="info-item" style="grid-column:span 2; background:#ecfdf5; border:1px solid #a7f3d0;"><span class="info-label" style="color:#047857">تم التوصيل بواسطة: </span><span class="info-value" style="color:#059669">${order.delivery_worker_name}</span></div>` : ''}
        ${deliveryDateStr ? `<div class="info-item" style="grid-column:span 2;"><span class="info-label">تاريخ التسليم: </span><span class="info-value" dir="ltr">${deliveryDateStr}</span></div>` : ''}
      </div>
    </div>

    <div class="section">
      <div class="section-title">تفاصيل المنتجات</div>
      <table>
        <thead>
          <tr>
            <th style="text-align:right;">المنتج</th>
            <th style="text-align:center;">الكمية</th>
            <th style="text-align:center;">سعر الوحدة</th>
            <th style="text-align:left;">المجموع</th>
          </tr>
        </thead>
        <tbody>
          ${itemsRows}
        </tbody>
      </table>
    </div>

    <div class="totals">
      <div class="total-row"><span>قيمة المنتجات</span><span>${(order.subtotal || 0).toLocaleString('en-US')} د.ع</span></div>
      <div class="total-row"><span>أجور التوصيل</span><span>${(order.delivery_fee || 0).toLocaleString('en-US')} د.ع</span></div>
      <div class="total-row grand" ${order.is_credit && order.amount_paid !== undefined && order.amount_paid < order.total_rounded ? 'style="border-bottom:none; margin-bottom: 0; padding-bottom: 5px;"' : ''}><span>المجموع الكلي</span><span class="amount">${(order.total_rounded || 0).toLocaleString('en-US')} د.ع</span></div>
      ${order.is_credit && order.amount_paid !== undefined && order.amount_paid < order.total_rounded ? `
        <div class="total-row" style="color: #059669; font-weight: bold;"><span>المبلغ الواصل</span><span>${order.amount_paid.toLocaleString('en-US')} د.ع</span></div>
        <div class="total-row grand" style="color: #dc2626; border-top: 1px dashed #fca5a5; padding-top: 10px;"><span>الباقي (دين)</span><span class="amount">${((order.total_rounded || 0) - order.amount_paid).toLocaleString('en-US')} د.ع</span></div>
      ` : ''}
    </div>

    <div class="footer">
      <p>تم إنشاء هذه القائمة عبر منصة جُملتي</p>
    </div>

    <div class="no-print" style="text-align:center;margin-top:20px;">
      <button onclick="window.print()" style="background:#e85d26;color:#fff;border:none;padding:10px 32px;border-radius:8px;font-family:Cairo;font-size:14px;font-weight:700;cursor:pointer;">🖨️ طباعة</button>
    </div>
  </div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const printWindow = window.open(url, '_blank');
  
  if (printWindow) {
    printWindow.onload = () => {
      // Optional: URL.revokeObjectURL(url) can be called after a delay
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    };
  }
}
