"use client"

import { useState, useTransition, useEffect } from "react"
import { Search, Landmark, CheckCircle2, AlertCircle, ArrowRight, Printer, Clock, Truck, UserCheck, ShieldAlert, Banknote, RefreshCcw, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { getCashierInvoiceLookup, settleCashierOrder } from "@/features/warehouse/picking/actions"

interface CashierClientProps {
  merchantId: string
  currentUserId: string
  cashierStaffName: string
  initialInvoiceNumber?: number
  initialRecentSettlements: any[]
  initialPendingInvoices?: any[]
}

export function CashierClient({
  merchantId,
  currentUserId,
  cashierStaffName,
  initialInvoiceNumber,
  initialRecentSettlements,
  initialPendingInvoices = [],
}: CashierClientProps) {
  const [invoiceQuery, setInvoiceQuery] = useState(initialInvoiceNumber ? String(initialInvoiceNumber) : "")
  const [isSearching, setIsSearching] = useState(false)
  const [isSettling, startSettling] = useTransition()
  const [errorMsg, setErrorMsg] = useState("")
  const [successMsg, setSuccessMsg] = useState("")

  const [lookupData, setLookupData] = useState<any | null>(null)
  const [settlementMode, setSettlementMode] = useState<"full_cash" | "partial_credit">("full_cash")
  const [cashReceivedInput, setCashReceivedInput] = useState("")
  const [cashierNotes, setCashierNotes] = useState("")
  const [recentSettlements, setRecentSettlements] = useState<any[]>(initialRecentSettlements)
  const [pendingInvoices, setPendingInvoices] = useState<any[]>(initialPendingInvoices)

  const handleSearch = async (numStr?: string) => {
    const raw = (numStr ?? invoiceQuery).trim()
    const num = parseInt(raw, 10)
    if (!Number.isFinite(num) || num <= 0) {
      setErrorMsg("يرجى إدخال رقم فاتورة صحيح")
      return
    }

    setErrorMsg("")
    setSuccessMsg("")
    setIsSearching(true)
    try {
      const res = await getCashierInvoiceLookup(num)
      if (res.error) {
        setErrorMsg(res.error)
        setLookupData(null)
      } else if (res.data) {
        setLookupData(res.data)
        const order = res.data.order
        const net = Math.max(0, (order.total_rounded || 0) - (order.returned_amount || 0))
        setCashReceivedInput(String(net))
        setSettlementMode("full_cash")
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "تعذر الاستعلام عن الفاتورة")
      setLookupData(null)
    } finally {
      setIsSearching(false)
    }
  }

  useEffect(() => {
    if (initialInvoiceNumber) {
      handleSearch(String(initialInvoiceNumber))
    }
  }, [initialInvoiceNumber])

  const order = lookupData?.order
  const pickingList = lookupData?.picking_list
  const isTrusted = !!order?.is_trusted_buyer
  const totalRounded = order?.total_rounded || 0
  const returnedAmount = order?.returned_amount || 0
  const netRequired = Math.max(0, totalRounded - returnedAmount)
  const isAlreadySettled = order?.status === "completed"

  const parsedCash = parseFloat(cashReceivedInput) || 0
  const calculatedDebt = Math.max(0, netRequired - parsedCash)

  const handleSettle = () => {
    if (!order) return
    setErrorMsg("")
    setSuccessMsg("")

    const isCredit = settlementMode === "partial_credit" && calculatedDebt > 0

    if (isCredit && !isTrusted) {
      setErrorMsg("هذا المشتري غير مدرج في قائمة الثقات — لا يمكن ترحيل المبلغ كدين آجل")
      return
    }

    if (!isCredit && parsedCash < netRequired) {
      setErrorMsg(`المبلغ المقبوض (${parsedCash.toLocaleString()} د.ع) أقل من الصافي المطلوب (${netRequired.toLocaleString()} د.ع)`)
      return
    }

    startSettling(async () => {
      const res = await settleCashierOrder(order.id, parsedCash, isCredit, cashierNotes)
      if (res.error) {
        setErrorMsg(res.error)
      } else if (res.success) {
        setSuccessMsg(`✓ تم تسوية الفاتورة #${order.invoice_number} بنجاح وإيداع ${parsedCash.toLocaleString()} د.ع في القاصة!`)
        // تحديث القائمة المباشرة
        setLookupData((prev: any) => prev ? {
          ...prev,
          order: {
            ...prev.order,
            status: "completed",
            amount_paid: parsedCash,
            is_credit: isCredit,
          }
        } : null)

        setRecentSettlements(prev => [
          {
            id: order.id,
            invoice_number: order.invoice_number,
            store_name: order.store_name,
            amount_paid: parsedCash,
            total_rounded: totalRounded,
            returned_amount: returnedAmount,
            is_credit: isCredit,
            cashier_received_at: new Date().toISOString(),
            cashier_staff_name: cashierStaffName,
            dispatched_driver_name: order.dispatched_driver_name,
          },
          ...prev.filter(x => x.id !== order.id)
        ])
      }
    })
  }

  // احتساب إجمالي مقبوض القاصة لليوم
  const todayTotalCash = recentSettlements.reduce((sum, s) => sum + (Number(s.amount_paid) || 0), 0)

  return (
    <div className="container mx-auto px-2 sm:px-4 py-4 sm:py-6 max-w-5xl space-y-5">
      {/* رأس الصفحة ومؤشر القاصة */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-card border border-border shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <Landmark className="size-6" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-black flex items-center gap-2">
              <span>مكتب الحسابات وتسوية القاصة</span>
              <span className="text-[10px] bg-emerald-500/10 text-emerald-600 px-2 py-0.5 rounded-full font-bold">نقدي وآجل</span>
            </h1>
            <p className="text-xs text-muted-foreground">
              المسؤول الحالي: <b>{cashierStaffName}</b> — تحصيل المبالغ من السائقين وتسوية الديون المؤيدة.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 px-3.5 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-300">
          <Banknote className="size-5 shrink-0 text-emerald-600" />
          <div>
            <div className="text-[10px] font-bold text-muted-foreground">إجمالي مقبوض اليوم بالقاصة</div>
            <div className="text-sm sm:text-base font-black tabular-nums">{todayTotalCash.toLocaleString()} د.ع</div>
          </div>
        </div>
      </header>

      {/* حقل البحث السريع برقم الفاتورة */}
      <div className="p-3 sm:p-4 rounded-2xl bg-card border border-border shadow-xs">
        <form
          onSubmit={e => { e.preventDefault(); handleSearch(); }}
          className="flex flex-col sm:flex-row items-stretch gap-2"
        >
          <div className="relative flex-1">
            <Search className="absolute right-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              dir="ltr"
              inputMode="numeric"
              value={invoiceQuery}
              onChange={e => setInvoiceQuery(e.target.value.replace(/[^\d]/g, ""))}
              placeholder="أدخل رقم الفاتورة (مثال: 1 أو 00001)"
              className="pr-10 text-right font-black text-sm sm:text-base h-11 bg-background"
            />
          </div>
          <Button
            type="submit"
            disabled={isSearching || !invoiceQuery.trim()}
            className="h-11 px-6 font-bold bg-[var(--brand-orange)] hover:bg-[var(--brand-orange)]/90 text-white cursor-pointer"
          >
            {isSearching ? <Loader2 className="size-4 animate-spin" /> : <><Search className="size-4 ml-1.5" /> استعلام الفاتورة</>}
          </Button>
        </form>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs sm:text-sm font-bold flex items-center gap-2">
          <AlertCircle className="size-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs sm:text-sm font-black flex items-center gap-2">
          <CheckCircle2 className="size-5 shrink-0 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* قائمة الفواتير الصادرة بانتظار التحاسب التلقائي */}
      {!order && pendingInvoices.length > 0 && (
        <div className="rounded-2xl border border-brand-orange/30 bg-card p-3.5 sm:p-4 space-y-2.5 shadow-xs">
          <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2">
            <div className="flex items-center gap-2">
              <Banknote className="size-4 text-[var(--brand-orange)]" />
              <h2 className="text-xs sm:text-sm font-black text-foreground">
                فواتير صادرة بانتظار التحاسب ({pendingInvoices.length})
              </h2>
            </div>
            <span className="text-[11px] text-muted-foreground font-bold">انقر على أي فاتورة لفتحها وتسويتها</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {pendingInvoices.map((inv: any) => {
              const netAmount = Math.max(0, (inv.total_rounded || 0) - (inv.returned_amount || 0))
              return (
                <button
                  key={inv.id}
                  type="button"
                  onClick={() => {
                    setInvoiceQuery(String(inv.invoice_number))
                    handleSearch(String(inv.invoice_number))
                  }}
                  className="text-right p-3 rounded-xl border border-border bg-muted/20 hover:bg-brand-orange/5 hover:border-brand-orange/50 transition-all cursor-pointer space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-black text-sm text-[var(--brand-orange)]">
                      #{String(inv.invoice_number).padStart(5, "0")}
                    </span>
                    <span className="text-xs font-black text-emerald-700 dark:text-emerald-400">
                      {netAmount.toLocaleString("en-US")} د.ع
                    </span>
                  </div>
                  <div className="text-xs font-bold text-foreground truncate">{inv.status==="preparing" && "حضوري · "}{inv.store_name || "عميل"}</div>
                  {inv.dispatched_driver_name && (
                    <div className="text-[10px] text-muted-foreground flex items-center gap-1">
                      <Truck className="size-3 shrink-0" />
                      <span>السائق: {inv.dispatched_driver_name}</span>
                    </div>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* تفاصيل الفاتورة المستعلم عنها */}
      {order && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-xs">
            {/* ترويسة الفاتورة */}
            <div className="p-3.5 sm:p-4 bg-muted/30 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5">
                <span className="text-base sm:text-lg font-black text-[var(--brand-orange)] font-mono">
                  #{String(order.invoice_number).padStart(5, "0")}
                </span>
                <span className="text-sm sm:text-base font-bold text-foreground">
                  {order.store_name}
                </span>
                {isTrusted ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                    <UserCheck className="size-3" /> مشتري موثوق (مسموح بالآجل)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300">
                    زبون اعتيادي (سداد نقدي فقط)
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span className={`px-2.5 py-1 rounded-full text-xs font-black ${
                  order.status === "completed"
                    ? "bg-emerald-500 text-white"
                    : order.status === "dispatched"
                    ? "bg-blue-600 text-white"
                    : "bg-amber-500 text-white"
                }`}>
                  {order.status === "completed" ? "مسددة ومكتملة بالقاصة" : order.status === "dispatched" ? "منطلقة مع السائق للتوصيل" : order.status}
                </span>
              </div>
            </div>

            {/* بيانات العهدة مع السائق */}
            <div className="p-3 sm:p-4 border-b border-border bg-background/50 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <div className="flex items-center gap-2">
                <Truck className="size-4 text-muted-foreground shrink-0" />
                <span className="text-muted-foreground">السائق المكلف:</span>
                <b className="font-bold text-foreground">{order.dispatched_driver_name || "—"}</b>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground">رقم المركبة:</span>
                <b className="font-mono font-bold text-foreground">{order.dispatched_vehicle_plate || "—"}</b>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="size-4 text-muted-foreground shrink-0" />
                <span className="text-muted-foreground">تاريخ الفاتورة:</span>
                <span className="font-mono text-muted-foreground" dir="ltr">
                  {new Date(order.created_at).toLocaleString("ar-IQ", { dateStyle: "short", timeStyle: "short" })}
                </span>
              </div>
            </div>

            {/* جدول بنود القائمة مع المرتجع المؤيد */}
            <div className="p-3 sm:p-4 space-y-3">
              <h3 className="text-xs font-bold text-muted-foreground">تفاصيل المواد والبنود المؤكدة:</h3>
              <div className="border border-border rounded-xl overflow-hidden">
                <table className="w-full text-xs text-right">
                  <thead className="bg-muted/40 font-bold border-b border-border">
                    <tr>
                      <th className="p-2 sm:p-2.5">المادة</th>
                      <th className="p-2 sm:p-2.5 text-center">الكمية المؤكدة</th>
                      <th className="p-2 sm:p-2.5 text-center">المعاد للمخزن</th>
                      <th className="p-2 sm:p-2.5 text-center">سعر الوحدة</th>
                      <th className="p-2 sm:p-2.5 text-left">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(pickingList?.items || []).map((it: any) => (
                      <tr key={it.id} className={it.returned_quantity > 0 ? "bg-amber-500/5" : ""}>
                        <td className="p-2 sm:p-2.5">
                          <div className="font-bold text-foreground">{it.product_name}</div>
                          <div className="text-[10px] text-muted-foreground">وحدة: {it.unit_type}</div>
                          {it.returned_quantity > 0 && (
                            <div className="mt-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                              <CheckCircle2 className="size-3" />
                              <span>مؤيد استلامه بالمخزن بواسطة: <b>{it.return_confirmed_name || "أمين المخزن"}</b></span>
                            </div>
                          )}
                        </td>
                        <td className="p-2 sm:p-2.5 text-center font-bold tabular-nums">
                          {it.confirmed_quantity ?? it.ordered_quantity}
                        </td>
                        <td className="p-2 sm:p-2.5 text-center font-bold tabular-nums">
                          {it.returned_quantity > 0 ? (
                            <span className="text-amber-600 dark:text-amber-400 font-black">
                              {it.returned_quantity} (معاد)
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="p-2 sm:p-2.5 text-center font-mono tabular-nums text-muted-foreground">
                          {Number(it.price_per_unit || 0).toLocaleString()} د.ع
                        </td>
                        <td className="p-2 sm:p-2.5 text-left font-mono font-bold tabular-nums">
                          {Number(it.total_price || 0).toLocaleString()} د.ع
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* الحسابات المالية وصندوق التسوية */}
            <div className="p-4 bg-muted/20 border-t border-border space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3 rounded-xl bg-card border border-border">
                <div>
                  <div className="text-[11px] text-muted-foreground font-bold">الإجمالي الأصلي للفاتورة</div>
                  <div className="text-sm sm:text-base font-black font-mono tabular-nums">{totalRounded.toLocaleString()} د.ع</div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground font-bold">خصم المرتجع المؤيد مخزنياً</div>
                  <div className={`text-sm sm:text-base font-black font-mono tabular-nums ${returnedAmount > 0 ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>
                    {returnedAmount > 0 ? `- ${returnedAmount.toLocaleString()} د.ع` : "0 د.ع"}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                  <div className="text-[11px] text-emerald-800 dark:text-emerald-300 font-bold">الصافي الفعلي المطلوب من السائق</div>
                  <div className="text-base sm:text-lg font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                    {netRequired.toLocaleString()} د.ع
                  </div>
                </div>
              </div>

              {!isAlreadySettled ? (
                <div className="space-y-3 pt-2">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSettlementMode("full_cash")
                        setCashReceivedInput(String(netRequired))
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        settlementMode === "full_cash"
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "bg-muted text-muted-foreground hover:bg-muted/80"
                      }`}
                    >
                      الحالة 1: تسديد كامل نقداً
                    </button>

                    <button
                      type="button"
                      onClick={() => setSettlementMode("partial_credit")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        settlementMode === "partial_credit"
                          ? "bg-[var(--brand-orange)] text-white shadow-xs"
                          : "bg-muted text-muted-foreground hover:bg-muted/80"
                      }`}
                    >
                      الحالة 2: سداد جزئي + ديون آجل (للثقات)
                    </button>
                  </div>

                  {settlementMode === "partial_credit" && !isTrusted && (
                    <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-800 dark:text-amber-300 text-xs font-bold flex items-center gap-2">
                      <ShieldAlert className="size-4 shrink-0 text-amber-600" />
                      <span>تنبيه أمان: هذا التاجر غير مدرج في قائمة الثقات. يُسمح بالسداد النقدي فقط لحماية حقوق المتجر.</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                    <div className="space-y-1">
                      <label className="text-xs font-bold">المبلغ المستلم نقداً (يُودع في القاصة)</label>
                      <div className="relative">
                        <Input
                          dir="ltr"
                          inputMode="numeric"
                          value={cashReceivedInput}
                          onChange={e => setCashReceivedInput(e.target.value.replace(/[^\d]/g, ""))}
                          className="font-mono font-black text-sm h-10"
                        />
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-bold">د.ع</span>
                      </div>
                    </div>

                    {settlementMode === "partial_credit" && isTrusted && (
                      <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs">
                        <div className="text-muted-foreground font-bold">المتبقي كدين آجل على المشتري:</div>
                        <div className="font-mono font-black text-amber-700 dark:text-amber-300 text-sm">
                          {calculatedDebt.toLocaleString()} د.ع
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-muted-foreground">ملاحظات الكاشير (اختياري)</label>
                    <Input
                      value={cashierNotes}
                      onChange={e => setCashierNotes(e.target.value)}
                      placeholder="مثال: سلم السائق الوصل الورقي بختم المشتري"
                      className="text-xs h-9"
                    />
                  </div>

                  <Button
                    onClick={handleSettle}
                    disabled={isSettling}
                    className="w-full font-black text-sm h-11 bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                  >
                    {isSettling ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <><CheckCircle2 className="size-4 ml-1.5" /> تأكيد استلام النقد وإغلاق الفاتورة بالقاصة</>
                    )}
                  </Button>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-300 text-xs font-bold flex items-center justify-between">
                  <span>✓ تم تسوية هذه الفاتورة مسبقاً وسداد {Number(order.amount_paid).toLocaleString()} د.ع في القاصة.</span>
                  {order.is_credit && <span className="bg-amber-500/20 text-amber-800 px-2 py-0.5 rounded text-[10px]">مرحّل كدين آجل</span>}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* سجل الفواتير المسواة اليوم في القاصة */}
      <div className="p-4 rounded-2xl bg-card border border-border space-y-3 shadow-xs">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black flex items-center gap-2">
            <Clock className="size-4 text-muted-foreground" />
            <span>سجل الفواتير المسواة اليوم في القاصة ({recentSettlements.length})</span>
          </h2>
          <span className="text-xs text-muted-foreground font-mono">اليوم</span>
        </div>

        {recentSettlements.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground border border-dashed rounded-xl">
            لم تسوَّ أي فواتير في القاصة اليوم حتى الآن.
          </div>
        ) : (
          <div className="border border-border rounded-xl overflow-x-auto">
            <table className="w-full text-xs text-right whitespace-nowrap">
              <thead className="bg-muted/40 font-bold border-b border-border">
                <tr>
                  <th className="p-2.5">رقم الفاتورة</th>
                  <th className="p-2.5">المتجر / المشتري</th>
                  <th className="p-2.5">السائق</th>
                  <th className="p-2.5 text-center">المودع بالقاصة</th>
                  <th className="p-2.5 text-center">النوع</th>
                  <th className="p-2.5 text-left">الوقت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recentSettlements.map((s: any) => (
                  <tr key={s.id} className="hover:bg-muted/20">
                    <td className="p-2.5 font-mono font-black text-[var(--brand-orange)]">
                      #{String(s.invoice_number).padStart(5, "0")}
                    </td>
                    <td className="p-2.5 font-bold text-foreground">{s.store_name}</td>
                    <td className="p-2.5 text-muted-foreground">{s.dispatched_driver_name || "—"}</td>
                    <td className="p-2.5 text-center font-mono font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {Number(s.amount_paid || 0).toLocaleString()} د.ع
                    </td>
                    <td className="p-2.5 text-center">
                      {s.is_credit ? (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-400">
                          آجل (ثقات)
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                          نقدي كامل
                        </span>
                      )}
                    </td>
                    <td className="p-2.5 text-left text-muted-foreground font-mono text-[10px]" dir="ltr">
                      {s.cashier_received_at ? new Date(s.cashier_received_at).toLocaleTimeString("ar-IQ", { timeStyle: "short" }) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
