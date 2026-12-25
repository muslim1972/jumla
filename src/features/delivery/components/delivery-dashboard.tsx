"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import type { RealtimeChannel } from "@supabase/supabase-js"
import { createClient } from "@/utils/supabase/client"
import { getDeliveryMerchants, getMerchantPendingOrders, confirmDelivery, getDeliveryHistory, getDeliveryPendingCount } from "@/features/delivery/actions"
import { confirmPickupByRep } from "@/features/warehouse/picking/actions"
import { Search, Store, Package, CheckCircle2, MapPin, Phone, Truck, ShieldCheck, ChevronDown, ChevronUp, Loader2, Clock, Calendar } from "lucide-react"
import { Input } from "@/components/ui/input"
import { DateInput } from "@/components/ui/date-input"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { AddMerchantDialog } from "./add-merchant-dialog"

export function DeliveryDashboard() {
  const [activeTab, setActiveTab] = useState<"current" | "settlement" | "history">("current")
  const [pendingCount, setPendingCount] = useState(0)

  const loadPendingCount = useCallback(async () => {
    const result = await getDeliveryPendingCount()
    if ("error" in result) {
      console.error("Delivery pending count error:", result.error)
      return
    }
    setPendingCount(result.count)
  }, [])

  useEffect(() => {
    loadPendingCount()
    
    const supabase = createClient()
    const channel = supabase
      .channel('delivery_dashboard_badge')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        (payload: any) => {
          // العدّاد يعتمد على طلبات approved فقط — تجاهل بقية أحداث الجدول
          const relevant =
            (payload.eventType === 'INSERT' && payload.new?.status === 'approved') ||
            (payload.eventType === 'UPDATE' && (payload.new?.status === 'approved' || payload.old?.status === 'approved')) ||
            (payload.eventType === 'DELETE' && payload.old?.status === 'approved')
          if (!relevant) return
          loadPendingCount()
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'picking_lists' },
        () => loadPendingCount()
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [loadPendingCount])

  return (
    <div className="space-y-6">
      <div className="max-w-3xl mx-auto space-y-4">
        <h2 className="text-xl sm:text-2xl font-black text-brand-blue flex items-center gap-2">
          <Truck className="w-6 h-6 text-brand-orange" />
          لوحة عامل التوصيل
        </h2>
        
        {/* Tabs */}
        <div className="flex border-b border-border/40 gap-4 overflow-x-auto custom-scrollbar pt-3 overflow-visible">
          <button 
            onClick={() => setActiveTab("current")}
            className={cn(
              "flex items-center gap-2 pb-3 px-2 border-b-2 font-bold text-sm transition-colors whitespace-nowrap relative",
              activeTab === "current" 
                ? "border-brand-orange text-brand-orange" 
                : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
            )}
          >
            <div className="relative overflow-visible flex items-center justify-center">
              <Clock className="w-4 h-4" />
              {pendingCount > 0 && (
                <span className="absolute -top-2 -right-2 bg-red-500 text-white text-[9px] font-black w-4 h-4 rounded-full flex items-center justify-center animate-in zoom-in shadow-sm">
                  {pendingCount > 9 ? '+9' : pendingCount}
                </span>
              )}
            </div>
            الطلبات الحالية
          </button>
          <button 
            onClick={() => setActiveTab("settlement")}
            className={cn(
              "flex items-center gap-2 pb-3 px-2 border-b-2 font-bold text-sm transition-colors whitespace-nowrap",
              activeTab === "settlement" 
                ? "border-brand-orange text-brand-orange" 
                : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
            )}
          >
            <MapPin className="w-4 h-4" />
            التحاسب مع التاجر
          </button>
          <button 
            onClick={() => setActiveTab("history")}
            className={cn(
              "flex items-center gap-2 pb-3 px-2 border-b-2 font-bold text-sm transition-colors whitespace-nowrap",
              activeTab === "history" 
                ? "border-brand-orange text-brand-orange" 
                : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
            )}
          >
            <CheckCircle2 className="w-4 h-4" />
            سجل التوصيل
          </button>
        </div>
      </div>

      {activeTab === "current" ? <CurrentDeliveries /> : activeTab === "settlement" ? <SettlementView /> : <DeliveryHistoryView />}
    </div>
  )
}

function CurrentDeliveries() {
  const [merchants, setMerchants] = useState<any[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [expandedMerchant, setExpandedMerchant] = useState<string | null>(null)
  const merchantsRef = useRef<any[]>([])

  const loadMerchants = useCallback(async () => {
    setIsLoading(true)
    const result = await getDeliveryMerchants()
    if (result.merchants) {
      setMerchants(result.merchants)
      merchantsRef.current = result.merchants
    }
    setIsLoading(false)
  }, [])

  useEffect(() => {
    loadMerchants()
  }, [loadMerchants])

  useEffect(() => {
    const supabase = createClient()
    const channel = supabase
      .channel('delivery_merchants_changes')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        (payload: any) => {
          // تجاهل التغييرات على طلبات تجار غير معيَّنين لعامل التوصيل
          const mid = payload.new?.merchant_id || payload.old?.merchant_id
          if (merchantsRef.current.length > 0 && mid && !merchantsRef.current.some((m: any) => m.id === mid)) return
          loadMerchants()
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'picking_lists' },
        () => loadMerchants()
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [loadMerchants])

  return (
    <div className="space-y-6">
      {/* Add Merchant Button */}
      <div className="max-w-3xl mx-auto flex justify-end">
        <AddMerchantDialog 
          onMerchantAdded={loadMerchants} 
          existingMerchantIds={merchants.map(m => m.id)} 
        />
      </div>

      {/* Merchants List */}
      <div className="max-w-3xl mx-auto space-y-4">
        {isLoading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-8 w-8 animate-spin text-brand-orange" />
          </div>
        ) : merchants.length === 0 ? (
          <div className="text-center py-16 bg-card/50 backdrop-blur-sm rounded-2xl border border-dashed border-border/50 text-muted-foreground">
            <Package className="w-10 h-10 mx-auto mb-2 text-muted-foreground/30" />
            لا توجد طلبات جاهزة للتوصيل حالياً.
          </div>
        ) : (
          merchants.map(merchant => (
            <div key={merchant.id} className="space-y-3">
              <button 
                onClick={() => setExpandedMerchant(expandedMerchant === merchant.id ? null : merchant.id)}
                className={cn(
                  "w-full flex items-center justify-between p-4 glass rounded-2xl hover:bg-muted/30 transition-all duration-300 group border border-border/40 shadow-sm text-right cursor-pointer",
                  expandedMerchant === merchant.id && "border-brand-blue/30 bg-muted/20"
                )}
              >
                <div className="flex items-center gap-3">
                  <div className={cn(
                    "p-2.5 rounded-xl transition-all duration-300 shadow-inner",
                    expandedMerchant === merchant.id
                      ? "bg-brand-blue text-white" 
                      : "bg-brand-blue/10 text-brand-blue group-hover:bg-brand-blue group-hover:text-white"
                  )}>
                    <Store className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="font-black text-lg text-brand-blue dark:text-foreground">{merchant.full_name}</h3>
                    <p className="text-xs text-muted-foreground mt-1">انقر لرؤية القوائم الجاهزة للتوصيل</p>
                  </div>
                </div>
                {expandedMerchant === merchant.id ? (
                  <ChevronUp className="h-5 w-5 text-brand-blue" />
                ) : (
                  <ChevronDown className="h-5 w-5 text-muted-foreground" />
                )}
              </button>

              {/* Orders for this merchant */}
              {expandedMerchant === merchant.id && (
                <div className="animate-in fade-in slide-in-from-top-2 duration-300">
                  <MerchantOrders merchantId={merchant.id} />
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  )
}

import { getDeliverySettlementOrders } from "@/features/delivery/actions"

function SettlementView() {
  const [orders, setOrders] = useState<any[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const loadSettlement = useCallback(async () => {
    setIsLoading(true)
    const result = await getDeliverySettlementOrders()
    if (result.orders) {
      setOrders(result.orders)
    }
    setIsLoading(false)
  }, [])

  useEffect(() => {
    loadSettlement()
  }, [loadSettlement])

  useEffect(() => {
    const supabase = createClient()
    let channel: RealtimeChannel | null = null
    let cancelled = false

    const subscribe = async () => {
      // جلب معرف عامل التوصيل قبل الاشتراك لتضييق نطاق التحديثات الفورية بطلباته فقط
      const { data: userResponse } = await supabase.auth.getUser()
      if (cancelled) return
      const workerId = userResponse?.user?.id
      channel = supabase
        .channel('delivery_settlement_changes')
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'orders',
            ...(workerId ? { filter: `delivery_worker_id=eq.${workerId}` } : {})
          },
          () => {
            loadSettlement()
          }
        )
        .subscribe()
    }

    subscribe()

    return () => {
      cancelled = true
      if (channel) {
        supabase.removeChannel(channel)
      }
    }
  }, [loadSettlement])

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {isLoading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-8 w-8 animate-spin text-brand-orange" />
        </div>
      ) : orders.length === 0 ? (
        <div className="text-center py-16 bg-card/50 backdrop-blur-sm rounded-2xl border border-dashed border-border/50 text-muted-foreground">
          <CheckCircle2 className="w-10 h-10 mx-auto mb-2 text-muted-foreground/30" />
          ليس لديك أي مبالغ بانتظار التسليم للتجار حالياً.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-red-500/10 border border-red-500/20 px-4 py-3 rounded-xl text-sm font-bold text-red-600 space-y-1.5">
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <Package className="w-5 h-5 shrink-0" />
                <span>قوائم تم توصيلها للعميل بانتظار تسديد التاجر</span>
              </div>
              <span className="whitespace-normal text-left">إجمالي المبالغ المستلمة: {orders.reduce((sum, o) => {
                const paid = o.amount_paid ?? o.total_rounded
                return sum + ((typeof o.amount_received === 'number' && o.amount_received > 0) ? o.amount_received : paid)
              }, 0).toLocaleString('en-US')} د.ع</span>
            </div>
            <p className="text-[10px] font-medium leading-relaxed text-red-600/90">
              المندوب يسلّم كامل المبلغ المستلم من المشتري إلى التاجر ولا يحق له الاحتفاظ به — أجر التوصيل (مرتب شهري أو مبلغ عن كل توصيل) يُستقطع لحظة تسليم المبلغ للتاجر بموافقتهما في نفس جلسة التحاسب دون المرور بالتطبيق.
            </p>
          </div>
          {orders.map(order => (
            <OrderDeliveryCard key={order.id} order={order} isHistoryMode={true} isSettlementMode={true} />
          ))}
        </div>
      )}
    </div>
  )
}

function DeliveryHistoryView() {
  const [orders, setOrders] = useState<any[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [startDate, setStartDate] = useState(() => new Date().toISOString().split('T')[0])
  const [endDate, setEndDate] = useState(() => new Date().toISOString().split('T')[0])

  const loadHistory = useCallback(async () => {
    setIsLoading(true)
    const result = await getDeliveryHistory(startDate, endDate)
    if (result.orders) {
      setOrders(result.orders)
    }
    setIsLoading(false)
  }, [startDate, endDate])

  useEffect(() => {
    loadHistory()
  }, [loadHistory])

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="bg-card p-4 rounded-xl border flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-brand-blue font-bold shrink-0">
          <Calendar className="w-5 h-5" />
          تاريخ التوصيل
        </div>
        <div className="flex flex-col sm:flex-row items-center gap-2 w-full sm:w-auto">
          <div className="flex items-center gap-2 w-full">
            <span className="text-sm text-muted-foreground whitespace-nowrap">من:</span>
            <DateInput 
              className="w-full"
              value={startDate}
              onChange={setStartDate}
              clearable={false}
              ariaLabel="من تاريخ"
            />
          </div>
          <div className="flex items-center gap-2 w-full">
            <span className="text-sm text-muted-foreground whitespace-nowrap">إلى:</span>
            <DateInput 
              className="w-full"
              value={endDate}
              onChange={setEndDate}
              clearable={false}
              ariaLabel="إلى تاريخ"
            />
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-8 w-8 animate-spin text-brand-orange" />
        </div>
      ) : orders.length === 0 ? (
        <div className="text-center py-16 bg-card/50 backdrop-blur-sm rounded-2xl border border-dashed border-border/50 text-muted-foreground">
          <CheckCircle2 className="w-10 h-10 mx-auto mb-2 text-muted-foreground/30" />
          لا توجد طلبات تم إكمالها في هذا التاريخ.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 bg-emerald-500/10 border border-emerald-500/20 px-4 py-3 rounded-xl text-sm font-bold text-emerald-600">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>قوائم مكتملة وتم تسديد التاجر</span>
            </div>
            <span className="whitespace-normal text-left">إجمالي المبالغ المُسلمة للتاجر: {orders.reduce((sum, o) => {
              const paid = o.amount_paid ?? o.total_rounded
              return sum + ((typeof o.amount_received === 'number' && o.amount_received > 0) ? o.amount_received : paid)
            }, 0).toLocaleString('en-US')} د.ع</span>
          </div>
          {orders.map(order => (
            <OrderDeliveryCard key={order.id} order={order} isHistoryMode={true} isSettlementMode={false} />
          ))}
        </div>
      )}
    </div>
  )
}

function MerchantOrders({ merchantId }: { merchantId: string }) {
  const [orders, setOrders] = useState<any[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const load = useCallback(async () => {
    setIsLoading(true)
    const result = await getMerchantPendingOrders(merchantId)
    if (result.orders) setOrders(result.orders)
    setIsLoading(false)
  }, [merchantId])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    const supabase = createClient()
    const channel = supabase
      .channel(`delivery_orders_changes_${merchantId}`)
      .on(
        'postgres_changes',
        { 
          event: '*', 
          schema: 'public', 
          table: 'orders',
          filter: `merchant_id=eq.${merchantId}` 
        },
        async () => {
          const result = await getMerchantPendingOrders(merchantId)
          if (result.orders) setOrders(result.orders)
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'picking_lists',
          filter: `merchant_id=eq.${merchantId}`,
        },
        async () => {
          const result = await getMerchantPendingOrders(merchantId)
          if (result.orders) setOrders(result.orders)
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [merchantId])

  if (isLoading) {
    return <div className="p-6 text-center text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin mx-auto" /></div>
  }

  if (orders.length === 0) {
    return <div className="p-4 text-center text-sm text-muted-foreground bg-muted/20 rounded-xl">لا توجد قوائم معلقة لهذا التاجر</div>
  }

  return (
    <div className="space-y-3 px-2 sm:px-4">
      {orders.map(order => (
        <OrderDeliveryCard key={order.id} order={order} />
      ))}
    </div>
  )
}

import { RatingDialog } from "@/features/orders/components/rating-dialog"
import { Star } from "lucide-react"

function OrderDeliveryCard({ order: initialOrder, isHistoryMode = false, isSettlementMode = false }: { order: any, isHistoryMode?: boolean, isSettlementMode?: boolean }) {
  const [order, setOrder] = useState(initialOrder)
  const [isExpanded, setIsExpanded] = useState(false)

  // حالة نافذة التقييم
  const [ratingTarget, setRatingTarget] = useState<{id: string, name: string, role: string} | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")
  const [handoverNotice, setHandoverNotice] = useState("")

  // استلام القائمة من مخزن التاجر (طلبات قيد التجهيز التي اكتمل جمعها)
  const readyForPickup = !!order.ready_for_pickup && order.status === "preparing"
  const [isConfirmingPickup, setIsConfirmingPickup] = useState(false)

  const handleConfirmPickup = async () => {
    setIsConfirmingPickup(true)
    setErrorMsg("")
    setHandoverNotice("")
    const result = await confirmPickupByRep(order.id)
    setIsConfirmingPickup(false)
    if (result.error) {
      setErrorMsg(result.error)
    } else {
      setOrder({ ...order, status: "approved" })
      if (result.warning) setHandoverNotice(result.warning)
    }
  }

  // المبلغ المطلوب تحصيله وحالة ثقة المشتري (حقلا المستلم/الباقي)
  const requiredAmount = order.amount_paid ?? order.total_rounded
  const buyerIsTrusted = !!order.buyer_is_trusted
  const [amountReceived, setAmountReceived] = useState<string>(String(initialOrder.amount_paid ?? initialOrder.total_rounded ?? 0))
  const receivedNum = parseFloat(amountReceived) || 0
  const remainingAmount = Math.max(0, requiredAmount - receivedNum)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    // غير مشتري الثقة: يُستلم كامل المبلغ إجبارياً (يُفرض خادمياً أيضاً)
    const finalAmount = buyerIsTrusted ? receivedNum : requiredAmount
    if (buyerIsTrusted && (receivedNum < 0 || receivedNum > requiredAmount)) {
      setErrorMsg("المبلغ المستلم غير صالح — يجب أن يكون بين صفر والمبلغ المطلوب")
      return
    }

    setIsSubmitting(true)
    setErrorMsg("")
    const result = await confirmDelivery(order.id, finalAmount)
    setIsSubmitting(false)

    if (result.error) {
      setErrorMsg(result.error)
    } else {
      setOrder({ ...order, status: "delivered", delivered_at: new Date().toISOString(), amount_received: finalAmount })
    }
  }

  const isDelivered = order.status === "delivered" || order.status === "completed"
  const showDeliveryForm = !isHistoryMode && !isSettlementMode && !isDelivered && !readyForPickup

  return (
    <div className={cn(
      "border rounded-xl bg-card overflow-hidden transition-all duration-300 shadow-sm",
      isSettlementMode ? "border-red-500/30 bg-red-50/10" : 
      (isHistoryMode || isDelivered) ? "border-emerald-500/50 bg-emerald-50/10" : "hover:border-brand-orange/40"
    )}>
      <button 
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full flex flex-col sm:flex-row items-start justify-between p-4 text-right cursor-pointer gap-4 relative"
      >
        <div className="space-y-2 w-full sm:w-auto sm:max-w-[60%]">
          <div className="flex items-center gap-2">
            <span className="font-bold text-sm sm:text-base text-brand-blue">{order.store_name}</span>
            {isSettlementMode && (
              <span className="text-[10px] font-bold text-red-600 bg-red-100 px-2 py-0.5 rounded-full flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> بانتظار التسديد
              </span>
            )}
            {!isSettlementMode && isDelivered && (
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold text-emerald-600 bg-emerald-100 px-2 py-0.5 rounded-full flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> تم التسليم
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 text-[10px] px-2.5 gap-1 border-amber-400 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 font-bold rounded-full"
                  onClick={(e) => {
                    e.stopPropagation()
                    setRatingTarget({
                      id: order.user_id,
                      name: order.buyer_name || order.store_name || 'المشتري',
                      role: 'buyer'
                    })
                  }}
                >
                  <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                  تقييم المشتري ⭐
                </Button>
              </div>
            )}
          </div>
          {order.merchant_name && (
            <div className="flex items-center gap-2 text-xs font-bold text-brand-orange bg-brand-orange/10 px-2 py-1 rounded w-fit">
              <span>التاجر: {order.merchant_name}</span>
            </div>
          )}
          <div className="flex flex-col gap-1 mt-1">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span>{order.address?.split('https://')[0]}</span>
            </div>
            {(order.address?.includes('https://www.google.com/maps') || order.profile_address?.includes('https://www.google.com/maps')) && (
              <div 
                className="flex items-center gap-2 text-xs font-bold text-blue-600 bg-blue-500/10 px-2 py-1 rounded w-fit cursor-pointer hover:bg-blue-500/20 transition-colors"
                onClick={(e) => {
                  e.stopPropagation();
                  const addressToUse = order.address?.includes('https://www.google.com/maps') ? order.address : order.profile_address;
                  const url = 'https://' + addressToUse.split('https://')[1];
                  window.open(url, '_blank');
                }}
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>فتح مسار الخريطة للتوصيل (GPS)</span>
              </div>
            )}
            {order.latitude && order.longitude && !order.address?.includes('https://www.google.com/maps') && !order.profile_address?.includes('https://www.google.com/maps') && (
              <div 
                className="flex items-center gap-2 text-xs font-bold text-blue-600 bg-blue-500/10 px-2 py-1 rounded w-fit cursor-pointer hover:bg-blue-500/20 transition-colors"
                onClick={(e) => {
                  e.stopPropagation();
                  window.open(`https://www.google.com/maps/dir/?api=1&destination=${order.latitude},${order.longitude}`, '_blank');
                }}
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>فتح مسار الخريطة للتوصيل (GPS)</span>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground font-mono mt-1" dir="ltr">
            <Phone className="w-3.5 h-3.5 shrink-0" />
            <span>{order.phone}</span>
          </div>
        </div>
        <div className="text-left shrink-0 w-full sm:w-auto flex flex-row sm:flex-col justify-between sm:justify-start items-end border-t border-border/50 sm:border-0 pt-3 sm:pt-0">
          <div className="flex flex-col items-start sm:items-end">
            {/* تاريخ إصدار القائمة */}
            {order.created_at && (
              <div className="text-[10px] font-bold text-brand-blue dark:text-foreground bg-muted/60 px-2 py-0.5 rounded-full flex items-center gap-1 mb-1">
                <Calendar className="w-3 h-3 text-brand-orange" />
                <span>
                  {new Date(order.created_at).toLocaleDateString('ar-IQ', { year: 'numeric', month: 'short', day: 'numeric' })}
                </span>
                <span className="text-muted-foreground">
                  - {new Date(order.created_at).toLocaleTimeString('ar-IQ', { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            )}
            <div className="text-[10px] text-muted-foreground font-bold mb-0.5">
              {isDelivered ? 'المبلغ المستلم من المشتري:' : 'المبلغ المطلوب تحصيله:'}
            </div>
            <div className="font-black text-brand-orange tabular-nums text-lg">
              {(isDelivered && typeof order.amount_received === 'number' && order.amount_received > 0
                ? order.amount_received
                : requiredAmount
              ).toLocaleString('en-US')} د.ع
            </div>
            {order.is_credit && (
              <div className="text-[10px] font-bold text-destructive bg-destructive/10 px-1.5 py-0.5 rounded mt-1">
                باقي الفاتورة دين (آجل)
              </div>
            )}
          </div>
          <div className="flex flex-col items-end">
            {isHistoryMode && order.delivered_at && (
              <div className="text-[10px] mb-2 sm:mb-0 sm:mt-1 text-muted-foreground text-left">
                {new Date(order.delivered_at).toLocaleTimeString('ar-IQ')}
              </div>
            )}
            <div className="text-muted-foreground mt-2 flex justify-end">
              {isExpanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
            </div>
          </div>
        </div>
      </button>

      {handoverNotice && (
        <p role="status" className="px-4 pb-3 text-xs font-bold text-amber-700 dark:text-amber-300">
          {handoverNotice}
        </p>
      )}

      {isExpanded && (
        <div className="p-4 border-t bg-muted/10 animate-in slide-in-from-top-2">
          {/* عناصر الطلب */}
          {order.items && order.items.length > 0 && (
            <div className="border border-border/50 shadow-sm rounded-lg overflow-hidden bg-card mb-4">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-muted/30 text-muted-foreground">
                    <th className="text-right p-2 font-semibold">المنتج</th>
                    <th className="text-center p-2 font-semibold">الكمية</th>
                    <th className="text-left p-2 font-semibold">المجموع</th>
                  </tr>
                </thead>
                <tbody>
                  {order.items.map((item: any, idx: number) => (
                    <tr key={item.id} className={idx < order.items.length - 1 ? "border-b border-dashed border-border/50" : ""}>
                      <td className="p-2">
                        <span className="font-medium text-brand-blue dark:text-foreground">{item.product_name}</span>
                        <span className="text-[10px] text-muted-foreground mr-1">({item.unit_type})</span>
                      </td>
                      <td className="text-center p-2 font-bold tabular-nums text-brand-orange">{item.quantity}</td>
                      <td className="text-left p-2 font-bold tabular-nums text-brand-blue dark:text-foreground">
                        {(item.product_price * item.quantity).toLocaleString('en-US')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* استلام القائمة من مخزن التاجر قبل انطلاق التوصيل */}
          {readyForPickup && isExpanded && (
            <div className="bg-brand-blue/5 border border-brand-blue/20 p-3 rounded-lg space-y-2.5">
              <p className="text-xs sm:text-sm text-brand-blue dark:text-foreground font-bold leading-relaxed">
                🏬 هذه القائمة جهّزها مخزن التاجر — عامل التجهيز: {order.picking_picker_name || "غير معيَّن"}.
                أكّد استلامك لها عند التحميل، وإن وجدت نقصاً عند الفحص فأبلغ التاجر فوراً (يُحمَّل مسؤوليته عامل التجهيز المثبَّت اسمه في النظام).
              </p>
              {errorMsg && <p className="text-xs font-bold text-destructive">{errorMsg}</p>}
              <Button
                type="button"
                onClick={handleConfirmPickup}
                disabled={isConfirmingPickup}
                className="w-full bg-brand-blue hover:bg-brand-blue/90 text-white font-bold text-xs sm:text-sm h-9 sm:h-10"
              >
                {isConfirmingPickup ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4 ml-2" />}
                استلمت القائمة — جاهز للانطلاق
              </Button>
            </div>
          )}

          {showDeliveryForm ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="bg-brand-orange/5 border border-brand-orange/20 p-3 rounded-lg flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-brand-orange shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm text-brand-blue/90 font-medium leading-relaxed">
                  أكد تسليم المواد للمشتري واستلامك لمبلغ القائمة.
                </p>
              </div>

              {errorMsg && (
                <p className="text-sm text-red-500 font-medium text-center">{errorMsg}</p>
              )}

              {/* حقلا المبلغ المستلم والمبلغ الباقي — يُفعّلان لمشتريي قائمة الثقات فقط */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-brand-blue dark:text-foreground flex items-center gap-1.5 flex-wrap">
                    المبلغ المستلم (د.ع)
                    {buyerIsTrusted ? (
                      <span className="text-[9px] font-bold text-emerald-600 bg-emerald-500/10 px-1.5 py-0.5 rounded-full">مشتري موثوق</span>
                    ) : (
                      <span className="text-[9px] font-bold text-muted-foreground bg-muted px-1.5 py-0.5 rounded-full">كامل المبلغ إجباري</span>
                    )}
                  </label>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={requiredAmount}
                    value={buyerIsTrusted ? amountReceived : String(requiredAmount)}
                    onChange={(e) => setAmountReceived(e.target.value)}
                    disabled={isSubmitting || !buyerIsTrusted}
                    className="font-bold text-center tabular-nums h-11"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-brand-blue dark:text-foreground">المبلغ الباقي (د.ع)</label>
                  <div className={cn(
                    "h-11 rounded-md border flex items-center justify-center font-black tabular-nums text-base",
                    remainingAmount > 0
                      ? "text-red-600 bg-red-500/10 border-red-500/30"
                      : "text-emerald-600 bg-emerald-500/10 border-emerald-500/30"
                  )}>
                    {remainingAmount.toLocaleString('en-US')}
                  </div>
                </div>
              </div>
              {!buyerIsTrusted && (
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  هذا المشتري ليس ضمن قائمة الثقات لدى التاجر — يجب استلام كامل المبلغ لتثبيت التسليم.
                </p>
              )}

              <Button 
                type="submit" 
                className="w-full h-12 text-sm sm:text-base font-bold bg-brand-orange hover:bg-brand-orange/90 text-white"
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <>
                    <CheckCircle2 className="w-5 h-5 ml-2" />
                    تأكيد التسليم والمبلغ
                  </>
                )}
              </Button>
            </form>
          ) : (
            <div className={`text-center p-4 border rounded-xl space-y-2 ${isSettlementMode ? 'bg-red-500/10 border-red-500/20' : 'bg-emerald-500/10 border-emerald-500/20'}`}>
              <CheckCircle2 className={`w-8 h-8 mx-auto ${isSettlementMode ? 'text-red-500' : 'text-emerald-500'}`} />
              <p className={`font-bold ${isSettlementMode ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                {isSettlementMode ? 'بانتظار تسديد التاجر' : 'مكتملة ومسددة'}
              </p>
              <p className={`text-xs ${isSettlementMode ? 'text-red-600 dark:text-red-500' : 'text-emerald-600 dark:text-emerald-500'}`}>
                {isSettlementMode ? 'تم توصيلها للعميل بانتظار استلام التاجر للمبلغ.' : 'تم إكمال الطلب بنجاح.'}
              </p>
              {/* المبلغ المستلم من المشتري والباقي (إن وجد) — الطلبات القديمة (amount_received = 0) تُعرض كاملة الاستلام */}
              {isDelivered && (() => {
                const displayReceived = (typeof order.amount_received === 'number' && order.amount_received > 0) ? order.amount_received : requiredAmount
                const displayRemaining = Math.max(0, requiredAmount - displayReceived)
                return (
                  <div className="text-xs font-bold text-brand-blue dark:text-foreground">
                    المبلغ المستلم: {displayReceived.toLocaleString('en-US')} د.ع
                    {displayRemaining > 0 && (
                      <span className="text-red-600 dark:text-red-400">
                        {' '}— الباقي: {displayRemaining.toLocaleString('en-US')} د.ع
                      </span>
                    )}
                  </div>
                )
              })()}
            </div>
          )}

          {/* أزرار التقييم (تظهر للمندوب للطلبات المكتملة لتقييم العميل) */}
          {isDelivered && (
            <div className="pt-3 border-t space-y-2">
              <h4 className="text-xs font-bold text-muted-foreground flex items-center gap-1">
                <Star className="w-3.5 h-3.5 text-amber-500" />
                تقييم المشتري
              </h4>
              <Button 
                variant="outline" 
                size="sm" 
                className="w-full text-xs gap-1.5"
                onClick={(e) => {
                  e.stopPropagation()
                  setRatingTarget({
                    id: order.user_id,
                    name: order.buyer_name || 'المشتري',
                    role: 'buyer'
                  })
                }}
              >
                <Star className="w-3.5 h-3.5" />
                تقييم صاحب الماركت
              </Button>
            </div>
          )}
        </div>
      )}

      {/* نافذة التقييم */}
      {ratingTarget && (
        <RatingDialog
          open={!!ratingTarget}
          onOpenChange={(open) => !open && setRatingTarget(null)}
          orderId={order.id}
          ratedId={ratingTarget.id}
          ratedName={ratingTarget.name}
          ratedRole={ratingTarget.role}
        />
      )}
    </div>
  )
}
