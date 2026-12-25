"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { formatDateTimeEn } from "@/lib/date-format"
import {
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  Minus,
  Plus,
  ReceiptText,
  Search,
  Trash2,
  X,
  CheckCircle2,
} from "lucide-react"
import { counterCatalog, issueCounterOrder, matchCounterBuyer, directSales } from "../actions/counter"
import { roundTo250 } from "@/lib/round-to-250"
import { cn } from "@/lib/utils"

type Product = NonNullable<Awaited<ReturnType<typeof counterCatalog>>>[number]
type Line = Product & { qty: number }
type ReceiptState = { invoice: string; sent: boolean; items: Line[] }

const keyOf = (p: Product) => p.id + ":" + p.unit
const money = (n: number) => n.toLocaleString("en-US") + " د.ع"
const normalizeDigits = (val: string) =>
  val.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))

const compactInput =
  "h-8 w-full min-w-0 rounded-lg border border-border/70 bg-background px-2.5 text-xs outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-brand-orange focus:ring-1 focus:ring-brand-orange/30 disabled:opacity-50"

export function FloatingCounterSale({ issuerName }: { issuerName?: string }) {
  const router = useRouter()
  const phoneInputRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [receipt, setReceipt] = useState<ReceiptState | null>(null)

  // Draft state preserved when closing via X so accidental dismiss never loses items
  const [query, search] = useState("")
  const [searchOpen, setSearchOpen] = useState(false)
  const [results, show] = useState<Product[] | null>()
  const [lines, setLines] = useState<Line[]>([])
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [store, setStore] = useState("")
  const [match, setMatch] = useState<Awaited<ReturnType<typeof matchCounterBuyer>>>()
  const [review, setReview] = useState<number>()
  const [linked, link] = useState(false)
  const [error, warn] = useState("")
  const [busy, setBusy] = useState(false)
  const [request, setRequest] = useState("")

  useEffect(() => {
    if (!open) return
    let current = true
    matchCounterBuyer(name, phone, store)
      .then((m) => {
        if (current) setMatch(m)
      })
      .catch(() => {
        if (current) setMatch(null)
      })
    return () => {
      current = false
    }
  }, [name, phone, store, open])

  useEffect(() => {
    if (!open || !searchOpen) return
    let current = true
    show(undefined)
    counterCatalog(query)
      .then((rows) => {
        if (current) show(rows)
      })
      .catch(() => {
        if (current) show(null)
      })
    return () => {
      current = false
    }
  }, [open, searchOpen, query])

  useEffect(() => {
    if (!open && !receipt) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        if (open) setOpen(false)
        else if (receipt) setReceipt(null)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, receipt, busy])

  function resetMatch() {
    setMatch(undefined)
    link(false)
    warn("")
  }

  function change(p: Product, qty: number) {
    const others = lines.filter((l) => keyOf(l) !== keyOf(p))
    const used = others.reduce((n, l) => n + (l.id === p.id ? Math.ceil(l.factor * l.qty) : 0), 0)
    if (!Number.isSafeInteger(qty) || qty < 0 || (qty && used + Math.ceil(qty * p.factor) > p.stock)) {
      warn("تحقق من الكمية والرصيد المتاح لجميع وحدات " + p.name)
      return
    }
    warn("")
    const exists = others.length !== lines.length
    setLines(
      !qty
        ? others
        : exists
          ? lines.map((l) => (keyOf(l) === keyOf(p) ? { ...l, qty } : l))
          : [...lines, { ...p, qty }]
    )
  }

  const subtotal = lines.reduce((sum, l) => sum + l.qty * l.price, 0)
  const total = roundTo250(subtotal)

  async function save() {
    if (busy) return
    setBusy(true)
    warn("")
    const key = request || crypto.randomUUID()
    setRequest(key)
    try {
      const result = await issueCounterOrder(
        key,
        name,
        phone,
        store,
        match?.buyer?.id ?? null,
        review === undefined,
        lines
      )
      if (result.total) {
        setReview(result.total)
      } else if (result.invoice) {
        const issuedLines = [...lines]
        setReview(undefined)
        setStore("")
        resetMatch()
        setLines([])
        setName("")
        setPhone("")
        search("")
        setSearchOpen(false)
        setRequest("")
        setOpen(false)
        setReceipt({ invoice: result.invoice, sent: !!result.sent, items: issuedLines })
        router.refresh()
      } else {
        warn(result.error || "تعذر الحفظ")
      }
    } catch {
      warn("انقطع الاتصال. أعد محاولة الحفظ بنفس الفاتورة.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {/* زر عائم مدمج بمحاذاة جرس الإشعارات أسفل يسار الواجهة الرئيسية للتاجر */}
      <button
        type="button"
        onClick={() => {
          setReceipt(null)
          setOpen(true)
        }}
        aria-expanded={open}
        className="fixed left-14 sm:left-16 bottom-5 sm:bottom-6 z-[88] h-9 px-3 rounded-full bg-brand-orange hover:bg-brand-orange/90 text-white text-xs font-bold shadow-md shadow-brand-orange/25 flex items-center gap-1.5 transition-all hover:scale-105 active:scale-95 pointer-events-auto"
      >
        <ReceiptText className="w-3.5 h-3.5 shrink-0" />
        <span className="whitespace-nowrap">فاتورة حضورية</span>
        {lines.length > 0 && (
          <span className="bg-white/25 text-white text-[10px] font-black px-1.5 py-0.2 rounded-full tabular-nums">
            {lines.length}
          </span>
        )}
      </button>

      {/* نافذة الفاتورة الحضورية */}
      {open && (
        <div
          dir="rtl"
          className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setOpen(false)
          }}
        >
          <div className="w-full sm:max-w-lg max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border/70 bg-card shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* الرأس */}
            <div className="px-3.5 py-2.5 border-b border-border/60 bg-muted/30 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-brand-orange/15 text-brand-orange flex items-center justify-center">
                  <ReceiptText className="w-4 h-4" />
                </span>
                <h2 className="text-sm font-black text-foreground">فاتورة حضورية</h2>
                {issuerName && (
                  <span className="px-2 py-0.5 rounded-full bg-muted text-muted-foreground text-[10px] font-bold truncate max-w-[140px]">
                    المُصدِر: {issuerName}
                  </span>
                )}
                {lines.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-brand-orange/15 text-brand-orange text-[10px] font-black tabular-nums">
                    {lines.length} بند
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setOpen(false)}
                aria-label="إغلاق الفاتورة"
                className="w-8 h-8 rounded-full hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* المحتوى القابل للتمرير */}
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-2.5">
              <fieldset disabled={busy || review !== undefined} className="min-w-0 w-full space-y-2.5">
                {/* بيانات المشتري المدمجة */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  <input
                    className={cn(compactInput, linked && "bg-muted/50 text-muted-foreground cursor-not-allowed")}
                    aria-label="اسم الزبون"
                    placeholder="اسم المشتري *"
                    maxLength={100}
                    readOnly={linked}
                    value={name}
                    onChange={(e) => {
                      link(false)
                      warn("")
                      setName(e.target.value)
                    }}
                  />
                  <input
                    ref={phoneInputRef}
                    className={compactInput}
                    aria-label="هاتف الزبون"
                    placeholder="رقم الهاتف *"
                    inputMode="tel"
                    maxLength={11}
                    value={phone}
                    onChange={(e) => {
                      resetMatch()
                      setPhone(normalizeDigits(e.target.value))
                    }}
                  />
                  <input
                    className={cn(
                      compactInput,
                      "col-span-2 sm:col-span-1",
                      linked && "bg-muted/50 text-muted-foreground cursor-not-allowed"
                    )}
                    placeholder="اسم الأسواق (اختياري)"
                    aria-label="اسم الأسواق"
                    maxLength={100}
                    readOnly={linked}
                    value={store}
                    onChange={(e) => {
                      link(false)
                      warn("")
                      setStore(e.target.value)
                    }}
                  />
                </div>

                {/* حالة التحقق من المشتري */}
                <div role="status" className="text-[11px]">
                  {match === undefined ? (
                    <div className="px-2.5 py-1.5 rounded-lg bg-muted/50 text-muted-foreground">
                      جارٍ التحقق من بيانات المشتري…
                    </div>
                  ) : !match ? (
                    <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300">
                      تعذّر التحقق من المشتري
                    </div>
                  ) : match.ambiguous ? (
                    <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300 font-semibold">
                      رقم الهاتف مرتبط بأكثر من حساب. راجع الرقم.
                    </div>
                  ) : match.buyer ? (() => {
                    const buyerName = (match.buyer.full_name || "").trim()
                    const buyerStore = (match.buyer.store_name || "").trim()
                    const hasMismatch =
                      (name.trim() !== "" && buyerName !== "" && name.trim() !== buyerName) ||
                      (store.trim() !== "" && buyerStore !== "" && store.trim() !== buyerStore)

                    return (
                      <div className={cn(
                        "rounded-lg px-2.5 py-2 border space-y-1.5",
                        linked
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25"
                          : hasMismatch
                            ? "bg-amber-500/10 text-amber-800 dark:text-amber-200 border-amber-500/30"
                            : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20"
                      )}>
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span>
                            رقم الهاتف مسجّل باسم: <b>{buyerName}</b>
                            {buyerStore ? ` · ${buyerStore}` : ""}
                          </span>
                          {linked && (
                            <button
                              type="button"
                              onClick={() => {
                                link(false)
                                phoneInputRef.current?.focus()
                              }}
                              className="text-[10px] font-black underline text-foreground hover:text-brand-orange shrink-0"
                            >
                              فك الربط وتغيير الرقم
                            </button>
                          )}
                        </div>

                        {!linked && hasMismatch && (
                          <p className="text-[10px] font-bold leading-relaxed">
                            الاسم أو الماركت المكتوب يختلف عن صاحب الرقم المسجّل. إن كان مشترياً آخر غيّر رقم الهاتف، وإلا اعتمد بيانات الحساب المسجّل.
                          </p>
                        )}

                        {!linked && (
                          <label className="flex items-center gap-2 cursor-pointer font-bold">
                            <input
                              type="checkbox"
                              className="accent-emerald-600 shrink-0"
                              checked={linked}
                              onChange={(e) => {
                                const checked = e.target.checked
                                if (checked) {
                                  if (buyerName) setName(buyerName)
                                  setStore(buyerStore)
                                  warn("")
                                }
                                link(checked)
                              }}
                            />
                            <span className="leading-snug">
                              تأكيد الهوية واعتماد بيانات الحساب المسجّل وإضافة الفاتورة إلى قوائمه
                            </span>
                          </label>
                        )}
                      </div>
                    )
                  })() : match.similar ? (
                    <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300">
                      يوجد حساب باسم مطابق. تحقق من الهاتف، وإلا ستُحفظ كبيع مباشر دون ربط.
                    </div>
                  ) : (
                    <div className="px-2.5 py-1 rounded-lg bg-muted/40 text-muted-foreground">
                      مشتري عابر · تُحفظ الفاتورة في سجل البيع المباشر
                    </div>
                  )}
                </div>

                {/* حقل البحث عن المواد القابل للطي */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    className={cn(compactInput, "pr-8 pl-8")}
                    aria-label="بحث بالاسم"
                    placeholder="ابحث عن مادة بالاسم لإضافتها…"
                    maxLength={80}
                    value={query}
                    onFocus={() => setSearchOpen(true)}
                    onChange={(e) => {
                      search(e.target.value)
                      setSearchOpen(true)
                    }}
                  />
                  {(searchOpen || query) && (
                    <button
                      type="button"
                      aria-label="طي البحث"
                      onClick={() => {
                        setSearchOpen(false)
                        search("")
                      }}
                      className="absolute left-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {/* نتائج البحث تظهر فقط عند فتح البحث */}
                {searchOpen && (
                  <div className="rounded-xl border border-border/70 bg-background shadow-sm max-h-44 overflow-y-auto divide-y divide-border/50">
                    {results === undefined ? (
                      <div className="p-3 text-center text-xs text-muted-foreground flex items-center justify-center gap-1.5">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        جارٍ البحث…
                      </div>
                    ) : results === null ? (
                      <div className="p-3 text-center text-xs text-red-600">تعذّر تحميل المنتجات</div>
                    ) : !results.length ? (
                      <div className="p-3 text-center text-xs text-muted-foreground">لا توجد مواد متاحة</div>
                    ) : (
                      results.map((p) => {
                        const existingQty = lines.find((l) => keyOf(l) === keyOf(p))?.qty || 0
                        return (
                          <button
                            key={keyOf(p)}
                            type="button"
                            className="w-full min-w-0 overflow-hidden flex items-center gap-2 text-right px-2.5 py-2 hover:bg-muted/60 transition-colors text-xs"
                            onClick={() => change(p, 1 + existingQty)}
                          >
                            <span className="w-6 h-6 rounded-md bg-brand-orange/10 text-brand-orange flex items-center justify-center shrink-0">
                              <Plus className="w-3.5 h-3.5" />
                            </span>
                            <span className="flex-1 min-w-0">
                              <span className="font-semibold block truncate">
                                {p.name} · <span className="text-muted-foreground font-normal">{p.unit}</span>
                              </span>
                              <small className="text-[10px] text-muted-foreground">
                                متاح {Math.floor(p.stock / p.factor)}
                                {existingQty > 0 && (
                                  <span className="mr-2 text-brand-orange font-bold">· بالفاتورة: {existingQty}</span>
                                )}
                              </small>
                            </span>
                            <span className="font-bold tabular-nums shrink-0 whitespace-nowrap text-[11px] sm:text-xs text-foreground">{money(p.price)}</span>
                          </button>
                        )
                      })
                    )}
                    {results && results.length >= 40 && (
                      <div className="px-2.5 py-1.5 text-[10px] text-center text-muted-foreground bg-muted/30">
                        ضيّق البحث لإظهار المزيد من المواد
                      </div>
                    )}
                  </div>
                )}

                {/* قائمة بنود الفاتورة المرتبة */}
                <div className="rounded-xl border border-border/60 bg-background overflow-hidden">
                  <div className="px-2.5 py-1.5 bg-muted/40 border-b border-border/60 text-[11px] font-bold text-muted-foreground flex items-center justify-between">
                    <span>بنود الفاتورة ({lines.length})</span>
                    <span>الكمية / المجموع</span>
                  </div>

                  {lines.length === 0 ? (
                    <div className="p-5 text-center text-xs text-muted-foreground">
                      اضغط على حقل البحث أعلاه لإضافة المواد إلى الفاتورة
                    </div>
                  ) : (
                    <div className="divide-y divide-border/50">
                      {lines.map((l) => (
                        <div key={keyOf(l)} className="px-2.5 py-2 space-y-1.5 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex-1 min-w-0">
                              <div className="font-semibold truncate text-foreground">
                                {l.name} <span className="text-muted-foreground font-normal">· {l.unit}</span>
                              </div>
                              <div className="text-[10px] text-muted-foreground tabular-nums">{money(l.price)}</div>
                            </div>
                            <button
                              type="button"
                              aria-label={"حذف " + l.name}
                              onClick={() => change(l, 0)}
                              className="p-1 rounded-md text-muted-foreground hover:text-red-600 hover:bg-red-500/10 transition-colors shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            {/* عداد الكمية بأسلوب السلة (+ يمين | رقم | - يسار) */}
                            <div className="flex items-center border border-border/70 rounded-lg overflow-hidden h-7 bg-card shrink-0">
                              <button
                                type="button"
                                aria-label={"زيادة كمية " + l.name}
                                onClick={() => change(l, l.qty + 1)}
                                className="px-2 h-full hover:bg-muted text-brand-orange transition-colors flex items-center justify-center"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                              <input
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                aria-label={"كمية " + l.name + " " + l.unit}
                                value={l.qty || ""}
                                onChange={(e) => {
                                  const cleaned = normalizeDigits(e.target.value).replace(/\D/g, "")
                                  if (cleaned === "") {
                                    setLines(lines.map((x) => (keyOf(x) === keyOf(l) ? { ...x, qty: 0 } : x)))
                                  } else {
                                    change(l, Number(cleaned))
                                  }
                                }}
                                className="w-8 h-full text-center text-xs font-black tabular-nums border-x border-border/60 bg-transparent focus:outline-none"
                              />
                              <button
                                type="button"
                                aria-label={"تقليل كمية " + l.name}
                                onClick={() => change(l, l.qty - 1)}
                                className="px-2 h-full hover:bg-muted text-brand-orange transition-colors flex items-center justify-center"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                            </div>

                            <div className="font-black text-xs tabular-nums text-foreground whitespace-nowrap shrink-0">
                              {money(l.qty * l.price)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </fieldset>
            </div>

            {/* الشريط السفلي الثابت للإجمالي والإصدار */}
            <div className="px-3.5 py-2.5 border-t border-border/60 bg-muted/20 space-y-2 shrink-0">
              {error && (
                <p role="alert" className="text-xs font-semibold text-red-600 bg-red-500/10 border border-red-500/20 rounded-lg px-2.5 py-1.5">
                  {error}
                </p>
              )}

              {review !== undefined && (
                <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-2 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
                  <span>
                    تم تدقيق المواد. المبلغ المطلوب <b>{money(review)}</b>. هل وافق المشتري؟
                  </span>
                  <button
                    type="button"
                    className="font-bold underline shrink-0"
                    onClick={() => {
                      setReview(undefined)
                      warn("")
                    }}
                  >
                    تعديل
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-black text-foreground tabular-nums">
                    الإجمالي بعد التقريب {money(total)}
                  </div>
                  <p className="text-[10px] text-muted-foreground truncate">
                    استلام من المتجر · دون توصيل · لم يُقبض المبلغ
                  </p>
                </div>
                <button
                  type="button"
                  disabled={
                    !name.trim() ||
                    !/^07\d{9}$/.test(phone) ||
                    !match ||
                    match.ambiguous ||
                    (!!match.buyer && !linked) ||
                    !total ||
                    lines.some((l) => !l.qty) ||
                    busy
                  }
                  onClick={save}
                  className="h-9 px-4 rounded-xl bg-brand-orange hover:bg-brand-orange/90 text-white text-xs font-bold shadow-sm transition-all disabled:opacity-45 shrink-0 flex items-center gap-1.5"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {busy ? "جارٍ الحفظ…" : review !== undefined ? "إتمام وتأكيد الفاتورة" : "إصدار فاتورة"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* إشعار تأكيد صدور الفاتورة */}
      {receipt && (
        <div
          dir="rtl"
          role="status"
          className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-[1px] p-3"
          onClick={(e) => {
            if (e.target === e.currentTarget) setReceipt(null)
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-emerald-500/30 bg-card shadow-2xl p-3.5 space-y-2.5 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <div>
                  <h3 className="text-sm font-black">صدرت الفاتورة رقم {receipt.invoice}</h3>
                  <p className="text-[11px] text-muted-foreground">
                    {receipt.sent ? "وأُرسلت إلى المخزن" : "بانتظار موافقة المبيعات"}
                    {issuerName && <span className="mr-1.5 font-bold text-foreground">· أُصدرت من: {issuerName}</span>}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="إغلاق الإيصال"
                onClick={() => setReceipt(null)}
                className="w-7 h-7 rounded-full hover:bg-muted flex items-center justify-center text-muted-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl border border-border/60 bg-background divide-y divide-border/50 max-h-48 overflow-y-auto text-xs">
              {receipt.items.map((l) => (
                <div key={keyOf(l)} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                  <span className="truncate">
                    {l.name} · {l.qty} {l.unit}
                  </span>
                  <span className="font-bold tabular-nums shrink-0">{money(l.qty * l.price)}</span>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between text-xs font-black pt-1">
              <span>الإجمالي</span>
              <span className="tabular-nums text-emerald-600 dark:text-emerald-400">
                {money(roundTo250(receipt.items.reduce((n, l) => n + l.price * l.qty, 0)))}
              </span>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export function DirectSalesHistory() {
  const [open, setOpen] = useState(false)
  const [phone, setPhone] = useState("")
  const [rows, setRows] = useState<Awaited<ReturnType<typeof directSales>>>()
  const [loading, setLoading] = useState(false)

  const load = async (targetPhone = phone) => {
    setLoading(true)
    try {
      const data = await directSales(targetPhone)
      setRows(data)
    } catch {
      setRows(null)
    } finally {
      setLoading(false)
    }
  }

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (next && rows === undefined) {
      void load()
    }
  }

  return (
    <div dir="rtl" className="rounded-xl border border-border/70 bg-card overflow-hidden shadow-2xs">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="w-full flex items-center justify-between px-3 py-2.5 bg-muted/30 hover:bg-muted/50 transition-colors text-right"
      >
        <div className="flex items-center gap-2">
          <span className="p-1 rounded-lg bg-brand-orange/15 text-brand-orange">
            <FileText className="w-4 h-4" />
          </span>
          <span className="font-black text-xs sm:text-sm text-foreground">ملف البيع المباشر</span>
        </div>
        <span className="text-muted-foreground">
          {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </button>

      {open && (
        <div className="p-3 border-t border-border/60 bg-background/50 space-y-2.5">
          <div className="flex gap-1.5">
            <input
              className={compactInput}
              value={phone}
              inputMode="tel"
              placeholder="رقم الهاتف أو اتركه فارغاً لآخر ٥٠ فاتورة"
              onChange={(e) => setPhone(normalizeDigits(e.target.value))}
            />
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="h-8 px-3 rounded-lg bg-brand-orange hover:bg-brand-orange/90 text-white text-xs font-bold shrink-0 flex items-center gap-1 disabled:opacity-50"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              بحث
            </button>
          </div>

          {rows === undefined || loading ? (
            <p className="text-xs text-muted-foreground text-center py-3">جارٍ تحميل السجل…</p>
          ) : rows === null ? (
            <p className="text-xs text-red-600 text-center py-2">تحقق من رقم الهاتف وتفعيل السجل</p>
          ) : rows.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-3">لا توجد فواتير</p>
          ) : (
            <div className="divide-y divide-border/50 rounded-xl border border-border/60 bg-card overflow-hidden">
              {rows.map((r) => (
                <details key={r.invoice_number} className="group">
                  <summary className="cursor-pointer px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-1.5 hover:bg-muted/40 transition-colors list-none">
                    <span className="font-bold text-foreground">
                      #{r.invoice_number} · {r.counter_name}
                      <span className="text-muted-foreground font-normal mr-1.5">{r.phone}</span>
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {r.counter_issuer_name && (
                        <span className="px-1.5 py-0.5 rounded-md bg-brand-orange/10 text-brand-orange text-[10px] font-bold">
                          أُصدرت من: {r.counter_issuer_name}
                        </span>
                      )}
                      <span className="font-black tabular-nums text-foreground">{money(r.total_rounded)}</span>
                      <span className="px-1.5 py-0.5 rounded-md bg-muted text-[10px] font-bold text-muted-foreground">
                        {r.counter_handed_at
                          ? "تم التسليم"
                          : r.status === "completed"
                            ? "تمت التسوية"
                            : r.status === "preparing"
                              ? "قيد التجهيز"
                              : r.status === "pending"
                                ? "بانتظار الموافقة"
                                : "مغلقة"}
                      </span>
                    </div>
                  </summary>
                  <div className="px-3 pb-2.5 pt-1 text-[11px] text-muted-foreground space-y-1 bg-muted/20 border-t border-border/40">
                    <p>
                      {r.store_name} · <span dir="ltr">{formatDateTimeEn(r.created_at)}</span>
                      {r.counter_issuer_name && <span className="mr-1.5 font-bold text-foreground">· أُصدرت من: {r.counter_issuer_name}</span>}
                    </p>
                    {r.order_items.map((i, index) => (
                      <p key={index} className="text-foreground/90 tabular-nums">
                        {i.product_name} · {i.quantity} {i.unit_type} × {money(i.product_price)}
                      </p>
                    ))}
                  </div>
                </details>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
