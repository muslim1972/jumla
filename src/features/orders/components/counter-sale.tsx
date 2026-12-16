"use client"

import { useEffect, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { counterCatalog, issueCounterOrder, matchCounterBuyer, directSales } from "../actions/counter"
import { roundTo250 } from "@/lib/round-to-250"

type Product = NonNullable<Awaited<ReturnType<typeof counterCatalog>>>[number]
type Line = Product & {qty:number}
const keyOf = (p:Product) => p.id + ":" + p.unit
const money = (n:number) => n.toLocaleString("en-US") + " د.ع"
const field = "rounded-xl border px-3 py-2 bg-background min-w-0 w-full"
const primary = "flex items-center justify-center gap-2 rounded-xl bg-brand-orange px-4 py-3 text-white font-bold disabled:opacity-50"

export function CounterSale({onSaved}:{onSaved:()=>void}) {
  const [open,setOpen] = useState(false)
  const [notice,setNotice] = useState("")
  const [receipt,setReceipt]=useState<Line[]>([])
  return <section dir="rtl" className="text-sm">
    <button className={primary} onClick={()=>{setOpen(!open);setNotice('');setReceipt([])}} aria-expanded={open}>
      {open ? "طي الفاتورة" : <><Plus size={18}/>فاتورة حضورية</>}
    </button>
    <History/>
    {notice && <p role="status" className="mt-2 text-emerald-600">{notice}</p>}
    {!open && receipt.length>0 && <div className="mt-3 rounded-xl border p-3">
      {receipt.map(l=><p key={keyOf(l)}>{l.name} · {l.qty} {l.unit} × {money(l.price)} = {money(l.qty*l.price)}</p>)}
      <strong>الإجمالي {money(roundTo250(receipt.reduce((n,l)=>n+l.price*l.qty,0)))}</strong>
    </div>}
    <div hidden={!open}>
      <Draft visible={open} done={(invoice,sent,items)=>{
        setReceipt(items)
        setNotice("صدرت الفاتورة رقم " + invoice + (sent?" وأُرسلت إلى المخزن":" بانتظار موافقة المبيعات"))
        setOpen(false)
        onSaved()
      }}/>
    </div>
  </section>
}

function Draft({visible,done}:{visible:boolean,done:(invoice:string,sent:boolean,items:Line[])=>void}) {
  const [query,search] = useState("")
  const [results,show] = useState<Product[] | null>()
  const [lines,setLines] = useState<Line[]>([])
  const [name,setName] = useState("")
  const [phone,setPhone] = useState("")
  const [store,setStore]=useState("")
  const [match,setMatch]=useState<Awaited<ReturnType<typeof matchCounterBuyer>>>()
  const [review,setReview]=useState<number>()
  const [linked,link]=useState(false)
  useEffect(()=>{
    let current=true
    if(visible) matchCounterBuyer(name,phone,store).then(m=>{if(current)setMatch(m)}).catch(()=>{if(current)setMatch(null)})
    return ()=>{current=false}
  },[name,phone,store,visible])
  function resetMatch(){setMatch(undefined);link(false);warn("")}
  const [error,warn] = useState("")
  const [busy,setBusy] = useState(false)
  const [request,setRequest] = useState("")
  useEffect(()=>{
    if (!visible) return
    let current=true
    show(undefined)
    counterCatalog(query).then(rows=>{if(current) show(rows)}).catch(()=>{if(current) show(null)})
    return ()=>{current=false}
  },[visible,query])

  function change(p:Product,qty:number) {
    const others=lines.filter(l=>keyOf(l)!==keyOf(p))
    const used=others.reduce((n,l)=>n+(l.id===p.id?Math.ceil(l.factor*l.qty):0),0)
    if (!Number.isSafeInteger(qty) || qty<0 || (qty && used+Math.ceil(qty*p.factor)>p.stock)) {
      warn("تحقق من الكمية والرصيد المتاح لجميع وحدات " + p.name)
      return
    }
    warn("")
    const exists=others.length!==lines.length
    setLines(!qty ? others : exists ? lines.map(l=>keyOf(l)===keyOf(p)?{...l,qty}:l) : [...lines,{...p,qty}])
  }

  const subtotal=lines.reduce((sum,l)=>sum+l.qty*l.price,0)
  const total=roundTo250(subtotal)
  async function save(){
    if(busy) return
    setBusy(true)
    warn("")
    const key=request || crypto.randomUUID()
    setRequest(key)
    try {
      const result=await issueCounterOrder(key,name,phone,store,match?.buyer?.id??null,review===undefined,lines)
      if(result.total) setReview(result.total)
      else if(result.invoice){
        setReview(undefined)
        setStore("")
        resetMatch()
        setLines([])
        setName("")
        setPhone("")
        search("")
        setRequest("")
        done(result.invoice,!!result.sent,lines)
      } else warn(result.error || "تعذر الحفظ")
    } catch {warn("انقطع الاتصال. أعد محاولة الحفظ بنفس الفاتورة.")}
    finally {setBusy(false)}
  }
  return <fieldset disabled={busy} className="rounded-2xl border bg-card p-3 mt-3 space-y-3">
    <fieldset disabled={review!==undefined} className="space-y-3">
    <div className="grid gap-2 sm:grid-cols-3">
      <input className={field} aria-label="اسم الزبون" placeholder="اسم المشتري *" maxLength={100} value={name} onChange={e=>{resetMatch();setName(e.target.value)}}/>
      <input className={field} aria-label="هاتف الزبون" placeholder="رقم الهاتف *" inputMode="tel" maxLength={11} value={phone} onChange={e=>{resetMatch();setPhone(e.target.value.replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)))}}/>
      <input className={field} placeholder="اسم الأسواق (اختياري)" aria-label="اسم الأسواق" maxLength={100} value={store} onChange={e=>{resetMatch();setStore(e.target.value)}}/>
    </div>
    <div role="status" className="text-sm text-muted-foreground">
      {match===undefined ? "جارٍ التحقق…" : !match ? "تعذّر التحقق من المشتري" : match.ambiguous ? "رقم الهاتف مرتبط بأكثر من حساب. راجع الرقم." :
        match.buyer ? <label className="block rounded-lg p-3 bg-emerald-500/10 text-emerald-700">
          <input type="checkbox" checked={linked} onChange={e=>link(e.target.checked)}/> المشتري مسجّل · {match.buyer.full_name} {match.buyer.store_name} — أؤكد هويته وإضافة الفاتورة إلى قوائمه
        </label> : match.similar ? "يوجد حساب باسم مطابق. تحقق من الهاتف، وإلا ستُحفظ كبيع مباشر دون ربط." :
        "مشتري عابر · تُحفظ الفاتورة في سجل البيع المباشر"}
    </div>
    <input className={field} aria-label="بحث بالاسم" placeholder="ابحث عن مادة بالاسم لإضافتها…" maxLength={80} value={query} onChange={e=>search(e.target.value)}/>
    <div className="max-h-52 overflow-auto divide-y">
      {results===undefined ? "جارٍ البحث…" : results===null ? "تعذّر تحميل المنتجات" : !results.length ? "لا توجد مواد متاحة" :
        results.map(p=><button key={keyOf(p)} className="w-full flex items-center gap-2 text-right py-2 hover:bg-muted"
          onClick={()=>change(p,1+(lines.find(l=>keyOf(l)===keyOf(p))?.qty||0))}>
          <Plus size={18} className="text-brand-orange"/><span className="flex-1">{p.name} · {p.unit}
          <small className="block text-muted-foreground">متاح {Math.floor(p.stock/p.factor)}</small></span>{money(p.price)}
        </button>)}
      {results && results.length>=40 && <small>ضيّق البحث لإظهار المزيد من المواد</small>}
    </div>
    <h3 className="font-bold">بنود الفاتورة ({lines.length})</h3>
    {lines.map(l=><div key={keyOf(l)} className="flex flex-wrap items-center gap-2 border-b pb-2">
      <span className="flex-1 min-w-28">{l.name} · {l.unit}<small className="block">{money(l.price)}</small></span>
      <input type="number" min={1} className="w-20 border rounded-lg p-2" aria-label={"كمية "+l.name+" "+l.unit} value={l.qty || ""}
        onChange={e=>e.target.value==="" ? setLines(lines.map(x=>x===l?{...x,qty:0}:x)) : change(l,Number(e.target.value))}/>
      <strong>{money(l.qty*l.price)}</strong>
      <button aria-label={"حذف "+l.name} onClick={()=>change(l,0)}><Trash2 size={18}/></button>
    </div>)}
    </fieldset>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    <div className="flex flex-wrap justify-between items-center gap-3">
      <div><strong>الإجمالي بعد التقريب {money(total)}</strong>
      <p className="text-muted-foreground">استلام من المتجر · دون توصيل · لم يُقبض المبلغ</p></div>
      {review!==undefined && <div className="w-full rounded-lg bg-emerald-500/10 p-3">
        تم تدقيق المواد. المبلغ المطلوب {money(review)}. هل وافق المشتري؟
        <button className="mx-3 underline" onClick={()=>{setReview(undefined);warn("")}}>تعديل</button>
      </div>}
      <button className={primary} disabled={!name.trim() || !/^07\d{9}$/.test(phone) || !match || match.ambiguous || (!!match.buyer && !linked) || !total || lines.some(l=>!l.qty) || busy} onClick={save}>{busy?"جارٍ الحفظ…":review!==undefined?"إتمام وتأكيد الفاتورة":"إصدار فاتورة"}</button>
    </div>
  </fieldset>
}

function History(){
  const [phone,setPhone]=useState("")
  const [rows,setRows]=useState<Awaited<ReturnType<typeof directSales>>>()
  const load=()=>directSales(phone).then(setRows).catch(()=>setRows(null))
  return <details className="mt-3" onToggle={e=>{if(e.currentTarget.open) void load()}}>
    <summary className="cursor-pointer font-bold">ملف البيع المباشر</summary>
    <div className="flex gap-2 my-2">
      <input className={field} value={phone} inputMode="tel" placeholder="رقم الهاتف أو اتركه فارغاً لآخر ٥٠ فاتورة" onChange={e=>setPhone(e.target.value)}/>
      <button onClick={load}>بحث</button>
    </div>
    {rows===null?"تحقق من رقم الهاتف وتفعيل السجل":rows?.length===0?"لا توجد فواتير":rows?.map(r=>
      <details key={r.invoice_number} className="border-b py-2">
        <summary className="cursor-pointer">#{r.invoice_number} · {r.counter_name} · {r.phone} · {money(r.total_rounded)} · {r.counter_handed_at?"تم التسليم":r.status==="completed"?"تمت التسوية":r.status==="preparing"?"قيد التجهيز":r.status==="pending"?"بانتظار الموافقة":"مغلقة"}</summary>
        <p>{r.store_name} · {new Date(r.created_at).toLocaleString("ar-IQ")}</p>
        {r.order_items.map((i,index)=><p key={index}>{i.product_name} · {i.quantity} {i.unit_type} × {money(i.product_price)}</p>)}
      </details>)}
  </details>
}
