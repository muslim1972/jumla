"use client"

import { useEffect, useState, useTransition } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Loader2, Printer, ClipboardList, UserCheck, CheckCircle2, XCircle, Handshake, Truck } from "lucide-react"
import { handCounterOrder, getPickingListByOrder, assignPicker, confirmPicking, cancelPickingList, dispatchPickingOrder, confirmWarehouseReturn } from "@/features/warehouse/picking/actions"
import type { PickingList, StaffMember } from "@/features/warehouse/lib/types"

interface Props {
  orderId: string | null
  invoiceNumber: number | null
  storeName: string | null
  currentUserId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** الموظفون المتاح تعيينهم عمال تجهيز (بصلاحية picking) */
  pickers: StaffMember[]
  canManage: boolean   // التاجر أو موظف مخازن/مبيعات
  canAssign: boolean
  canConfirmAsManager: boolean
  canPick: boolean
  /** هل يحق لهذا المستخدم تسليم الشحنة للسائق (عامل التجهيز أو التاجر المدير، وليس موظف المخازن وحده) */
  canDispatch?: boolean
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  issued: { label: "صادرة — بانتظار الجمع", cls: "bg-amber-500/10 text-amber-600 dark:text-amber-400" },
  picked: { label: "جُمعت — جاهزة برصيف التجهيز", cls: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" },
  staged: { label: "جاهزة برصيف التجهيز", cls: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" },
  dispatched: { label: "منطلقة مع السائق للتوصيل", cls: "bg-blue-500/10 text-blue-600 dark:text-blue-400" },
  handed_over: { label: "سُلّمت للسائق", cls: "bg-brand-blue/10 text-brand-blue" },
  completed: { label: "مسددة ومكتملة في القاصة", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  cancelled: { label: "ملغاة", cls: "bg-red-500/10 text-red-600 dark:text-red-400" },
}

export function PickingDialog({ orderId, invoiceNumber, storeName, currentUserId, open, onOpenChange, pickers, canManage, canAssign, canConfirmAsManager, canPick, canDispatch = true }: Props) {
  // يُعاد تركيبه بالكامل لكل أمر بيع (key في الأب) — التحميل حالة أولية لا أثر للـ effect
  const [list, setList] = useState<(PickingList & {counterName?:string; settled?:boolean; handed?:boolean}) | null>(null)
  const [loading, setLoading] = useState(true)
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState("")
  const [confirmQty, setConfirmQty] = useState<Record<string, string>>({})
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [driverName, setDriverName] = useState("")
  const [vehiclePlate, setVehiclePlate] = useState("")
  const [returnedQty, setReturnedQty] = useState<Record<string, string>>({})
  const [showReturnConfirm, setShowReturnConfirm] = useState(false)

  useEffect(() => {
    if (!open || !orderId) return
    let cancelled = false
    getPickingListByOrder(orderId).then(res => {
      if (cancelled) return
      if (res?.error) setError(res.error)
      else if (res?.list) {
        setList(res.list as PickingList)
        const init: Record<string, string> = {}
        for (const it of res.list.items || []) init[it.id] = String(it.confirmed_quantity ?? it.ordered_quantity)
        setConfirmQty(init)
        setReasons({})
      }
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [open, orderId])

  const shortages = (list?.items || []).filter(it => {
    const q = parseInt(confirmQty[it.id] ?? String(it.ordered_quantity), 10)
    return Number.isFinite(q) && q < it.ordered_quantity
  })

  const doAssign = (pickerId: string) => {
    if (!list) return
    setError("")
    startTransition(async () => {
      const res = await assignPicker(list.id, pickerId)
      if (res?.error) setError(res.error)
      else {
        const picker = pickers.find(p => p.id === pickerId)
        setList(prev => prev ? { ...prev, picker_id: pickerId, picker_name: picker?.full_name ?? null } : prev)
        if (res?.warning) setError(res.warning)
      }
    })
  }

  const doConfirmPick = () => {
    if (!list) return
    if (!canDispatch && pickers.length > 0 && !list.picker_id) {
      setError("يرجى اختيار وتعيين عامل التجهيز أولاً لتنتقل القائمة إلى حسابه.")
      return
    }
    setError("")
    startTransition(async () => {
      const confirmations = (list.items || []).map(it => ({
        item_id: it.id,
        confirmed_quantity: parseInt(confirmQty[it.id] ?? String(it.ordered_quantity), 10) || 0,
        shortage_reason: reasons[it.id] || null,
      }))
      const res = await confirmPicking(list.id, confirmations)
      if (res?.error) setError(res.error)
      else if (!canDispatch) {
        // انتهى دور موظف المخازن وانتقلت القائمة إلى عامل التجهيز المعيّن
        onOpenChange(false)
      } else {
        setList(prev => prev ? { ...prev, status: "picked", picked_at: new Date().toISOString() } : prev)
      }
    })
  }

  const doCancel = () => {
    if (!list) return
    if (!confirm("إلغاء القائمة وإعادة الطلب إلى «بانتظار الموافقة»؟")) return
    setError("")
    startTransition(async () => {
      const res = await cancelPickingList(list.id)
      if (res?.error) setError(res.error)
      else onOpenChange(false)
    })
  }

  const doDispatch = () => {
    if (!list) return
    const cleanDriver = driverName.trim()
    const cleanPlate = vehiclePlate.trim()
    if (!cleanDriver) {
      setError("يرجى إدخال اسم السائق المكلف بالتوصيل")
      return
    }
    if (!cleanPlate) {
      setError("يرجى إدخال رقم مركبة التوصيل")
      return
    }
    setError("")
    startTransition(async () => {
      const res = await dispatchPickingOrder(list.id, cleanDriver, cleanPlate)
      if (res?.error) setError(res.error)
      else if (!canManage) {
        // انتهى دور عامل التجهيز وانطلقت الشحنة مع السائق
        onOpenChange(false)
      } else {
        setList(prev => prev ? {
          ...prev,
          status: "dispatched" as any,
          dispatched_driver_name: cleanDriver,
          dispatched_vehicle_plate: cleanPlate,
        } : prev)
      }
    })
  }

  const doConfirmReturn = () => {
    if (!list) return
    const returns = (list.items || [])
      .map(it => ({
        item_id: it.id,
        returned_quantity: parseInt(returnedQty[it.id] ?? "0", 10) || 0,
        return_reason: "مرتجع من المشتري عند التوصيل",
      }))
      .filter(r => r.returned_quantity > 0)

    if (returns.length === 0) {
      setError("يرجى إدخال كمية المرتجع لمادة واحدة على الأقل")
      return
    }

    setError("")
    startTransition(async () => {
      const res = await confirmWarehouseReturn(list.id, returns)
      if (res?.error) setError(res.error)
      else {
        alert("تم تأييد استلام المواد المعادة وإعادتها لرصيد المخزن بنجاح.")
        setShowReturnConfirm(false)
        onOpenChange(false)
      }
    })
  }

  const printList = () => {
    if (!list) return
    const rows = (list.items || []).map(it => `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:right;font-size:13px;">${it.product_name} <span style="color:#888;font-size:11px;">(${it.unit_type})</span></td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;font-weight:bold;">${it.ordered_quantity}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;">${it.confirmed_quantity}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;color:${it.shortage_quantity > 0 ? "#dc2626" : "#111"};">${it.shortage_quantity || "—"}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:left;font-size:11px;">${it.shortage_reason || "—"}</td>
      </tr>`).join("")

    const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8">
<title>قائمة تجهيز #${invoiceNumber ?? ""}</title>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&display=swap" rel="stylesheet">
<style>body{font-family:Cairo,sans-serif;background:#f8f9fa;margin:0;padding:20px;color:#111}
.box{max-width:640px;margin:0 auto;background:#fff;padding:28px;border-radius:12px;box-shadow:0 4px 15px rgba(0,0,0,.05)}
h1{color:#e85d26;font-size:22px;margin:0 0 4px}
.meta{color:#666;font-size:12px;margin-bottom:18px;border-bottom:2px dashed #eee;padding-bottom:14px}
.acc{background:#eef2ff;border:1px solid #c7d2fe;border-radius:8px;padding:10px 14px;font-size:13px;margin-bottom:16px}
.acc b{color:#312e81}
table{width:100%;border-collapse:collapse}th{background:#f8f9fa;font-size:12px;border-bottom:2px solid #eee}
th,td{padding:8px 10px}.foot{margin-top:18px;font-size:11px;color:#888;text-align:center}</style></head>
<body><div class="box">
<h1>جُملتي — قائمة تجهيز</h1>
<div class="meta">أمر البيع: #${invoiceNumber == null ? "—" : String(invoiceNumber).padStart(5, "0")} · المتجر: ${storeName ?? ""} · صدرت: ${list.issued_at ? new Date(list.issued_at).toLocaleString("ar-IQ") : "—"} · أصدرها: ${list.issued_by_name || "—"}</div>
<div class="acc">⚖️ عامل التجهيز المسؤول: <b>${list.picker_name || "لم يُعيَّن بعد"}</b> — يُحمَّل مسؤولية أي نقص يُكتشف عند تسليم القائمة للمندوب (${list.handed_over_name ? `استلمها المندوب: ${list.handed_over_name}` : "لم تُسلَّم بعد"}).</div>
<table><thead><tr><th style="text-align:right">المادة</th><th>المطلوب</th><th>المؤكد</th><th>النقص</th><th style="text-align:left">السبب</th></tr></thead><tbody>${rows}</tbody></table>
<div class="foot">توقيع عامل التجهيز: .................... · توقيع المندوب المستلم: ....................</div>
<div style="text-align:center;margin-top:18px"><button onclick="window.print()" style="background:#e85d26;color:#fff;border:none;padding:10px 32px;border-radius:8px;font-family:Cairo;font-size:14px;font-weight:700;cursor:pointer">🖨️ طباعة</button></div>
</div></body></html>`

    const blob = new Blob([html], { type: "text/html;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const w = window.open(url, "_blank")
    if (w) setTimeout(() => URL.revokeObjectURL(url), 5000)
  }

  const badge = list ? STATUS_BADGE[list.status] : null
  const canConfirmPicking = Boolean(
    list &&
    canPick &&
    (canConfirmAsManager || list.picker_id === currentUserId),
  )
  const formattedInvoiceNumber = invoiceNumber == null
    ? "—"
    : String(invoiceNumber).padStart(5, "0")

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-right">
            <ClipboardList className="w-5 h-5 text-brand-orange shrink-0" />
            قائمة تجهيز — أمر بيع #{formattedInvoiceNumber}
          </DialogTitle>
          <DialogDescription className="text-right">
            {storeName}
            {badge && <span className={`inline-block mr-2 px-2 py-0.5 rounded-full text-[10px] font-black ${badge.cls}`}>{badge.label}</span>}
          </DialogDescription>
        </DialogHeader>

        {loading && <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>}

        {!loading && error && <div className="p-2.5 bg-destructive/10 text-destructive text-xs rounded-md font-bold">{error}</div>}

        {!loading && list && (
          <div className="space-y-4">
            {/* خط المسؤولية */}
            <div className="rounded-xl border border-border bg-muted/30 p-3 space-y-1.5 text-[11px] font-bold leading-5">
              <div>📄 أصدرها: <b>{list.issued_by_name || "—"}</b> {list.issued_at ? `· ${new Date(list.issued_at).toLocaleString("ar-IQ", { dateStyle: "short", timeStyle: "short" })}` : ""}</div>
              <div>👤 عامل التجهيز: <b className={list.picker_name ? "" : "text-red-600 dark:text-red-400"}>{list.picker_name || "لم يُعيَّن"}</b></div>
              {list.picked_at && <div>✅ جُمعت: {new Date(list.picked_at).toLocaleString("ar-IQ", { dateStyle: "short", timeStyle: "short" })}</div>}
              {list.handed_over_name && <div>🚚 استلمها المندوب: <b>{list.handed_over_name}</b> · {new Date(list.handed_over_at!).toLocaleString("ar-IQ", { dateStyle: "short", timeStyle: "short" })}</div>}
              <div className="text-muted-foreground">⚖️ يُحمَّل عامل التجهيز المسؤولية عن أي نقص يُكتشف عند التسليم للمندوب.</div>
            </div>

            {/* تعيين عامل التجهيز */}
            {canAssign && list.status === "issued" && (
              <div className="space-y-1.5">
                <div className="text-xs font-black flex items-center gap-1.5"><UserCheck className="w-3.5 h-3.5" /> تعيين عامل التجهيز</div>
                {pickers.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">لا يوجد موظفون بصلاحية «التجهيز» — أضف موظفاً من تبويب المخازن ← فريق العمل</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {pickers.map(p => (
                      <button
                        key={p.id}
                        disabled={isPending}
                        onClick={() => doAssign(p.id)}
                        className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition-colors ${
                          list.picker_id === p.id
                            ? "bg-brand-orange/10 text-brand-orange border-brand-orange/50"
                            : "border-border text-muted-foreground hover:border-brand-orange/40"
                        }`}
                      >
                        {p.full_name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* بنود القائمة */}
            <div className="rounded-xl border border-border overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-muted/40 text-muted-foreground border-b border-border">
                    <th className="text-right p-2.5 font-bold">المادة</th>
                    <th className="text-center p-2.5 font-bold">المطلوب</th>
                    <th className="text-center p-2.5 font-bold">المؤكد</th>
                    <th className="text-center p-2.5 font-bold">النقص</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {(list.items || []).map(it => {
                    const confirmed = parseInt(confirmQty[it.id] ?? String(it.ordered_quantity), 10)
                    const shortage = Number.isFinite(confirmed) ? Math.max(0, it.ordered_quantity - confirmed) : 0
                    const editable = list.status === "issued" && canConfirmPicking
                    return (
                      <tr key={it.id} className={shortage > 0 ? "bg-red-500/5" : ""}>
                        <td className="p-2.5 font-bold">{it.product_name} <span className="text-[10px] text-muted-foreground">({it.unit_type})</span></td>
                        <td className="text-center p-2.5 font-black tabular-nums">{it.ordered_quantity}</td>
                        <td className="text-center p-1.5">
                          {editable ? (
                            <Input
                              dir="ltr" inputMode="numeric"
                              className="w-14 text-center h-7 text-xs font-black mx-auto"
                              value={confirmQty[it.id] ?? String(it.ordered_quantity)}
                              onChange={e => setConfirmQty(prev => ({ ...prev, [it.id]: e.target.value.replace(/[^\d]/g, "") }))}
                            />
                          ) : (
                            <span className="font-black tabular-nums">{it.confirmed_quantity}</span>
                          )}
                        </td>
                        <td className={`text-center p-2.5 font-black tabular-nums ${shortage > 0 ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>
                          {shortage || "—"}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* أسباب النقص */}
            {list.status === "issued" && shortages.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-black text-red-600 dark:text-red-400">⚠ سجّل سبب النقص لكل بند (يُوثَّق باسم عامل التجهيز)</div>
                {shortages.map(it => (
                  <div key={it.id} className="flex items-center gap-2">
                    <span className="text-[11px] font-bold w-32 truncate">{it.product_name}</span>
                    <Input
                      className="flex-1 h-8 text-xs"
                      placeholder="مثال: الكمية غير متوفرة في المخزن"
                      value={reasons[it.id] ?? ""}
                      onChange={e => setReasons(prev => ({ ...prev, [it.id]: e.target.value }))}
                    />
                  </div>
                ))}
              </div>
            )}

            {/* الإجراءات */}
            <div className="flex flex-wrap gap-2 pt-2 border-t border-border/50">
              <Button variant="outline" size="sm" className="font-bold" onClick={printList}>
                <Printer className="w-3.5 h-3.5 ml-1" /> طباعة القائمة
              </Button>
              {list.status === "issued" && canConfirmPicking && (
                <Button size="sm" className="font-bold" disabled={isPending} onClick={doConfirmPick}>
                  {isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><CheckCircle2 className="w-3.5 h-3.5 ml-1" /> تأكيد اكتمال الجمع</>}
                </Button>
              )}
              {list.status === "issued" && canManage && (
                <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive font-bold" disabled={isPending} onClick={doCancel}>
                  <XCircle className="w-3.5 h-3.5 ml-1" /> إلغاء القائمة
                </Button>
              )}
              {/* بطاقة تسليم الشحنة للسائق وانطلاقها — حصراً لعامل التجهيز أو صاحب المتجر */}
              {list.counterName && list.status==="picked" && <div className="space-y-2 p-3 bg-amber-500/10 rounded-lg">
                <strong>استلام حضوري · {list.counterName}</strong>
                {list.settled ? <p>تمت التسوية لدى المحاسب. تحقق من هوية المستلم ورقم الفاتورة.</p>
                  : <p>بانتظار المحاسب. لا تسلّم البضاعة قبل التسوية.</p>}
                {list.settled && (list.picker_id===currentUserId || canConfirmAsManager) ?
                  <Button disabled={isPending} onClick={()=>startTransition(async()=>{
                    const res=await handCounterOrder(list.order_id)
                    if(res.error) setError(res.error)
                    else onOpenChange(false)
                  })}>تأكيد تسليم البضاعة للمشتري</Button> :
                  <Button disabled={isPending} onClick={()=>startTransition(async()=>{
                    const res=await getPickingListByOrder(list.order_id)
                    if(res.list) setList(res.list)
                    else setError(res.error || "تعذر تحديث التسوية")
                  })}>تحديث حالة التسوية</Button>}
              </div>}
              {(list.status === "picked" || (list.status as string) === "staged") && !list.counterName && canDispatch && (
                <div className="w-full p-3 rounded-xl border border-blue-500/30 bg-blue-500/5 space-y-2.5 mt-2">
                  <div className="flex items-center gap-2 font-bold text-xs text-blue-900 dark:text-blue-300">
                    <Truck className="w-4 h-4 text-blue-600" />
                    <span>تسليم الشحنة للسائق وانطلاقها للتوصيل</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-foreground">اسم السائق المكلف</label>
                      <Input
                        value={driverName}
                        onChange={e => setDriverName(e.target.value)}
                        placeholder="مثال: سعدون كاظم"
                        className="h-8 text-xs bg-background"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-foreground">رقم المركبة</label>
                      <Input
                        value={vehiclePlate}
                        onChange={e => setVehiclePlate(e.target.value)}
                        placeholder="مثال: بغداد 45892 خ"
                        className="h-8 text-xs bg-background"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end pt-1">
                    <Button size="sm" onClick={doDispatch} disabled={isPending} className="font-bold bg-blue-600 hover:bg-blue-700 text-white">
                      {isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><Truck className="w-3.5 h-3.5 ml-1" /> تسليم للسائق وانطلاق الشحنة</>}
                    </Button>
                  </div>
                </div>
              )}

              {(list.status === "picked" || (list.status as string) === "staged") && !list.counterName && !canDispatch && (
                <div className="w-full p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-2 mt-2">
                  <Handshake className="w-4 h-4 shrink-0" />
                  <span>تم تأكيد الجمع وتسليم القائمة إلى عامل التجهيز ({list.picker_name || "المعيّن"}) لمطابقتها وتسليمها للسائق.</span>
                </div>
              )}

              {(list.status as string) === "dispatched" && (
                <div className="w-full space-y-2 mt-2">
                  <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 flex items-center justify-between text-xs">
                    <span className="font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                      <Truck className="w-4 h-4 text-emerald-600" />
                      الشحنة منطلقة مع السائق: <b>{(list as any).dispatched_driver_name || "—"}</b>
                    </span>
                    <span className="text-muted-foreground font-mono">
                      مركبة: <b>{(list as any).dispatched_vehicle_plate || "—"}</b>
                    </span>
                  </div>

                  {canManage && (
                    <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-amber-900 dark:text-amber-300">تأييد استلام بضاعة معادة من السائق للمخزن:</span>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setShowReturnConfirm(!showReturnConfirm)}
                          className="text-xs font-bold h-7 border-amber-500/30"
                        >
                          {showReturnConfirm ? "إلغاء المرتجع" : "تسجيل مرتجع مؤيد"}
                        </Button>
                      </div>

                      {showReturnConfirm && (
                        <div className="space-y-2 pt-2 border-t border-amber-500/20">
                          {(list.items || []).map(it => (
                            <div key={it.id} className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-bold flex-1 truncate">{it.product_name} ({it.unit_type})</span>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] text-muted-foreground">المرتجع:</span>
                                <Input
                                  dir="ltr"
                                  inputMode="numeric"
                                  className="w-16 h-7 text-center font-bold text-xs"
                                  value={returnedQty[it.id] ?? "0"}
                                  onChange={e => setReturnedQty(prev => ({ ...prev, [it.id]: e.target.value.replace(/[^\d]/g, "") }))}
                                />
                              </div>
                            </div>
                          ))}
                          <div className="flex justify-end pt-1">
                            <Button size="sm" onClick={doConfirmReturn} disabled={isPending} className="font-bold bg-amber-600 hover:bg-amber-700 text-white">
                              {isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "تأييد استلام المرتجع وإعادته للمخزن"}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {list.status === "handed_over" && (
                <div className="text-[11px] font-bold text-brand-blue">
                  سُلّمت للمندوب: {list.handed_over_name} — المسؤول عن التجهيز: {list.picker_name || "—"}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
