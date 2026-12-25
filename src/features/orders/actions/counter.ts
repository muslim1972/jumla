"use server"

import { supabaseAdmin } from "@/utils/supabase/admin"
import { getActorContext, hasPermission } from "@/features/staff/lib/guard"
import { revalidatePath } from "next/cache"

async function seller() {
  const ctx = await getActorContext()
  return ctx && hasPermission(ctx, "sales") ? ctx : null
}

export async function counterCatalog(search: string) {
  const ctx = await seller()
  if (!ctx || typeof search !== "string") return null
  const { data, error } = await supabaseAdmin.from("products")
    .select("id,name,price,unit_type,units,stock_quantity")
    .eq("merchant_id", ctx.merchantId).gt("stock_quantity", 0)
    .ilike("name", "%" + search.trim().slice(0,80).replace(/[%_\\]/g,"") + "%")
    .order("name").order("id").limit(40)
  if (error) return null
  return data.flatMap(p => {
    const units: {type:string, price:number, multiplier_to_base?:number}[] =
      Array.isArray(p.units) && p.units.length ? p.units : [{type:p.unit_type, price:p.price}]
    return units.map(u => ({
      id: String(p.id), name: String(p.name), unit: u.type, price: Number(u.price || p.price),
      factor: Number(u.multiplier_to_base ?? 1), stock: Number(p.stock_quantity)
    })).filter(u => u.unit && u.price > 0 && u.factor > 0 && u.factor <= u.stock)
  })
}

export async function matchCounterBuyer(name:string,phone:string,store:string) {
  if (!await seller()) return null
  const find = (field:string,value:string) => supabaseAdmin.from("profiles")
    .select("id,full_name,store_name").in("role",["guest","buyer"]).eq(field,value).limit(2)
  const [number,owner,shop] = await Promise.all([
    /^07\d{9}$/.test(phone) ? find("phone",phone) : null,
    name.trim().length>=3 ? find("full_name",name.trim()) : null,
    store.trim().length>=3 ? find("store_name",store.trim()) : null
  ])
  if (number?.error || owner?.error || shop?.error) return null
  return {buyer:number?.data?.length===1 ? number.data[0] : null,
    ambiguous:(number?.data?.length||0)>1, similar:!!(owner?.data?.length || shop?.data?.length)}
}

export async function directSales(phone:string) {
  const ctx=await seller()
  if(!ctx || (phone && !/^07\d{9}$/.test(phone))) return null
  let q=supabaseAdmin.from("orders").select("invoice_number,counter_name,counter_actor,phone,store_name,status,total_rounded,counter_handed_at,created_at,order_items(product_name,quantity,unit_type,product_price)")
    .eq("merchant_id",ctx.merchantId).not("counter_actor","is",null)
  if(phone) q=q.eq("phone",phone)
  const { data, error } = await q.order("created_at",{ascending:false}).limit(50)
  if (error || !data) return null
  const actorIds = Array.from(
    new Set(data.map((r) => r.counter_actor).filter((id): id is string => Boolean(id)))
  )
  const actorMap = new Map<string, string>()
  if (actorIds.length > 0) {
    const { data: actors } = await supabaseAdmin
      .from("profiles")
      .select("id, full_name, role")
      .in("id", actorIds)
    for (const actor of actors || []) {
      actorMap.set(
        actor.id,
        actor.full_name || (actor.role === "merchant_staff" ? "موظف مبيعات" : "التاجر")
      )
    }
  }
  return data.map((r) => ({
    ...r,
    counter_issuer_name: r.counter_actor ? (actorMap.get(r.counter_actor) ?? null) : null,
  }))
}

export async function issueCounterOrder(key:string, name:string, phone:string,store:string,buyer:string|null,preview:boolean,
  lines:{id:string,unit:string,price:number,qty:number,factor:number}[]) {
  const ctx = await seller()
  if (!ctx || !Array.isArray(lines) || !lines.length || lines.length > 200 ||
      typeof name !== "string" || typeof phone !== "string" || name.length > 100 ||
      !name.trim() || typeof store!=="string" || store.length>100 || typeof preview!=="boolean" || /[<>]/.test(name+store) || !/^07\d{9}$/.test(phone))
    return {error:"تحقق من الصلاحيات والاسم ورقم الهاتف وعدد البنود."}

  let finalName = name.trim()
  let finalStore = store.trim()
  if (buyer) {
    const { data: profile, error: profErr } = await supabaseAdmin
      .from("profiles")
      .select("id, full_name, store_name, phone")
      .eq("id", buyer)
      .in("role", ["guest", "buyer"])
      .single()

    if (profErr || !profile || profile.phone !== phone) {
      return { error: "تعذر مطابقة الحساب المسجّل مع رقم الهاتف." }
    }

    const profileName = (profile.full_name || "").trim()
    const profileStore = (profile.store_name || "").trim()
    if (
      (profileName !== "" && finalName !== profileName) ||
      (profileStore !== "" && finalStore !== "" && finalStore !== profileStore)
    ) {
      return {
        error:
          "بيانات المشتري لا تطابق الحساب المسجّل بهذا الهاتف. اعتمد بيانات الحساب المسجّل أو صحّح رقم الهاتف.",
      }
    }
    if (profileName) finalName = profileName
    if (profileStore) finalStore = profileStore
  }

  const {data,error} = await supabaseAdmin.rpc("issue_counter_order", {
    p_actor:ctx.userId, p_merchant:ctx.merchantId, p_key:key,
    p_store:finalStore,p_buyer:buyer,p_preview:preview,p_name:finalName, p_phone:phone,
    p_lines:lines.map(({id,unit,price,qty,factor}) => ({id,unit,price,qty,factor}))
  })
  if (error) return {error:error.code === "P0001" && error.message.startsWith("حضوري")
    ? error.message : "تعذّر إصدار الفاتورة. تحقق من تفعيل الخدمة وأعد المحاولة."}
  if(preview) return {total:Number(data)}
  revalidatePath("/dashboard/orders")
  return {invoice:String(data), sent:ctx.isStaff}
}
