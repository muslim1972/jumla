"use server"

import { createClient } from "@/utils/supabase/server"
import { supabaseAdmin } from "@/utils/supabase/admin"
import { revalidatePath } from "next/cache"
import { sendNotificationToUser, sendNotificationToRole } from "@/utils/onesignal"
import { getActorContext, hasPermission } from "@/features/staff/lib/guard"
import { sendOrderToWarehouse } from "@/features/warehouse/picking/actions"
import { roundTo250 } from "@/lib/round-to-250"

// معرّف التاجر الفاعل: التاجر نفسه أو صاحب عمل الموظف الداخلي
async function actingMerchantId() {
  const ctx = await getActorContext()
  return ctx // يُعيد null إن لم يكن المستخدم تاجراً أو موظف تاجر
}

// 1. جلب الطلبات الواردة (pending) و (preparing) و (approved) و (delivered) للتاجر
export async function getMerchantOrders() {
  const ctx = await actingMerchantId()
  if (!ctx) {
    return { error: "يجب تسجيل الدخول" }
  }

  // استخدام supabaseAdmin مقيّداً بـ ctx.merchantId بعد التحقق من الجلسة والصلاحية
  // لضمان قراءة order_items لموظفي التاجر (sales/warehouse) دون تعارض مع سياسة order_items_select
  const baseOrderSelect = `
      id,
      user_id,
      store_name,
      counter_name,
      counter_actor,
      address,
      phone,
      total_rounded,
      subtotal,
      delivery_fee,
      invoice_number,
      status,
      cancel_requested,
      pending_edits,
      created_at,
      delivery_worker_name,
      dispatched_driver_name,
      dispatched_vehicle_plate,
      dispatched_at,
      is_credit,
      amount_paid,
      amount_received,
      items:order_items(
        id,
        product_id,
        product_name,
        product_price,
        quantity,
        unit_type
      )
    `
  let { data: orders, error } = await supabaseAdmin
    .from("orders")
    .select(`support_notes, ${baseOrderSelect}`)
    .eq("merchant_id", ctx.merchantId)
    .in("status", ["pending", "preparing", "approved", "delivered", "dispatched"])
    .order("created_at", { ascending: false })

  if (error && (error.code === "42703" || error.message?.includes("support_notes"))) {
    const fallbackRes = await supabaseAdmin
      .from("orders")
      .select(baseOrderSelect)
      .eq("merchant_id", ctx.merchantId)
      .in("status", ["pending", "preparing", "approved", "delivered", "dispatched"])
      .order("created_at", { ascending: false })
    orders = fallbackRes.data as any
    error = fallbackRes.error
  }

  if (error) {
    return { error: error.message }
  }

  // جلب مقترحات الدعم المعلقة للتاجر باستعلام دُفعي واحد (OPS-05)
  const pendingSupportMap = new Map<string, any>()
  const { data: supportLogs, error: supportLogsErr } = await supabaseAdmin
    .from("support_operation_logs")
    .select("id, order_id, staff_name, reason, changes_summary, before_snapshot, after_snapshot, created_at")
    .eq("merchant_id", ctx.merchantId)
    .eq("approval_status", "pending_merchant")
    .order("created_at", { ascending: false })

  if (!supportLogsErr && supportLogs) {
    for (const log of supportLogs) {
      if (log.order_id && !pendingSupportMap.has(log.order_id)) {
        pendingSupportMap.set(log.order_id, log)
      }
    }
  }

  const actorIds = Array.from(
    new Set((orders || []).map((o) => o.counter_actor).filter((id): id is string => Boolean(id)))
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

  return {
    orders: (orders || []).map((o: any) => ({
      ...o,
      counter_issuer_name: o.counter_actor ? (actorMap.get(o.counter_actor) ?? null) : null,
      pending_support_edit: pendingSupportMap.get(o.id) ?? null,
    })),
  }
}

// 2. الموافقة على الطلب وتجهيزه — ومع تفعيل وحدة المخازن: يُرسل للمخزن كقائمة تجهيز
export async function approveOrder(orderId: string) {
  const supabase = await createClient()

  const ctx = await actingMerchantId()
  if (!ctx) {
    return { error: "يجب تسجيل الدخول" }
  }

  // جلب تفاصيل الطلب لمعرفة المشتري ورقم الفاتورة
  const { data: order } = await supabase
    .from("orders")
    .select("user_id, invoice_number, pending_edits")
    .eq("id", orderId)
    .single()

  // منع التجهيز وجود تعديلات مقترحة بانتظار موافقة المشتري
  if (order?.pending_edits) {
    return { error: "لا يمكن التجهيز قبل موافقة المشتري على التعديلات المقترحة أو رفضها." }
  }

  // وحدة المخازن مفعّلة؟ الاعتماد يعني «إرسال للمخزن»: قائمة تجهيز + حالة preparing
  // ولا يظهر للمندوب إلا بعد اكتمال الجمع واستلامه للقائمة
  if (ctx.warehouseEnabled) {
    const result = await sendOrderToWarehouse(orderId)
    if (result?.error) return { error: result.error }
    revalidatePath("/dashboard/orders")
    return { success: true, preparing: true }
  }

  const { error } = await supabase
    .from("orders")
    .update({ status: "approved" })
    .eq("id", orderId)
    .eq("merchant_id", ctx.merchantId)
    .eq("status", "pending") // للتأكد من أنه قيد الانتظار فقط

  if (error) {
    return { error: error.message }
  }

  if (order?.user_id) {
    // إرسال إشعار للمشتري
    await sendNotificationToUser(
      order.user_id,
      "تم تجهيز طلبك!",
      `تم تجهيز فاتورتك رقم #${order.invoice_number} من قبل التاجر وهي بانتظار المندوب.`
    )

    // إرسال إشعار للمناديب (لإعلامهم بوجود طلب جاهز للتوصيل)
    await sendNotificationToRole(
      "delivery",
      "طلب جديد جاهز للتوصيل!",
      `هناك طلب جديد برقم #${order.invoice_number} بانتظار التوصيل.`
    )

    // كتابة الإشعار في جرس المشتري
    await supabaseAdmin.from("notifications").insert({
      user_id: order.user_id,
      title: "تم تجهيز طلبك!",
      message: `تم تجهيز فاتورتك رقم #${order.invoice_number} من قبل التاجر وهي بانتظار المندوب.\n[order_id:${orderId}]`,
    })
  }

  revalidatePath("/dashboard/orders")
  return { success: true }
}

// 3. رفض الطلب
export async function rejectOrder(orderId: string) {
  const supabase = await createClient()

  const ctx = await actingMerchantId()
  if (!ctx) {
    return { error: "يجب تسجيل الدخول" }
  }
  // معالجة القائمة محصورة بالتاجر أو موظف بصلاحية مبيعات/مخازن
  if (ctx.isStaff && !hasPermission(ctx, "sales") && !hasPermission(ctx, "warehouse")) {
    return { error: "لا تملك صلاحية معالجة القوائم" }
  }

  // جلب تفاصيل الطلب لمعرفة المشتري
  const { data: order } = await supabase
    .from("orders")
    .select("user_id, invoice_number")
    .eq("id", orderId)
    .single()

  const { error } = await supabase
    .from("orders")
    .update({ status: "rejected" })
    .eq("id", orderId)
    .eq("merchant_id", ctx.merchantId)
    .eq("status", "pending") // للتأكد من أنه قيد الانتظار فقط

  if (error) {
    return { error: error.message }
  }

  if (order?.user_id) {
    // إرسال إشعار للمشتري
    await sendNotificationToUser(
      order.user_id,
      "نعتذر، تم رفض طلبك",
      `تم رفض فاتورتك رقم #${order.invoice_number} من قبل التاجر.`
    )

    // كتابة الإشعار في جرس المشتري
    await supabaseAdmin.from("notifications").insert({
      user_id: order.user_id,
      title: "نعتذر، تم رفض طلبك",
      message: `تم رفض فاتورتك رقم #${order.invoice_number} من قبل التاجر.\n[order_id:${orderId}]`,
    })
  }

  revalidatePath("/dashboard/orders")
  return { success: true }
}

// 4. استلام المبلغ للطلب المُسلّم وإكماله — لصاحب المتجر فقط (حماية مالية)
export async function receiveOrderAmount(orderId: string) {
  const supabase = await createClient()

  const ctx = await actingMerchantId()
  if (!ctx) {
    return { error: "يجب تسجيل الدخول" }
  }
  if (ctx.isStaff) {
    return { error: "استلام المبالغ لصاحب المتجر فقط" }
  }

  const { data, error } = await supabase
    .from("orders")
    .update({ status: "completed" })
    .eq("id", orderId)
    .eq("merchant_id", ctx.merchantId)
    .eq("status", "delivered")
    .select()

  if (error) {
    console.error("Update error:", error)
    return { error: error.message }
  }

  if (!data || data.length === 0) {
    // حاول معرفة ما إذا كان الطلب موجوداً أصلاً لتشخيص سبب الفشل (RLS أو Enum)
    const { data: existing } = await supabase.from("orders").select("id, status, merchant_id").eq("id", orderId).single()
    if (!existing) return { error: "الطلب غير موجود في قاعدة البيانات." }
    if (existing.merchant_id !== ctx.merchantId) return { error: "ليس لديك صلاحية على هذا الطلب." }
    if (existing.status !== "delivered") return { error: `حالة الطلب الحالية هي ${existing.status} وليست delivered.` }

    return { error: "فشل التحديث. الرجاء التأكد من أن حقل status في قاعدة البيانات (Supabase) يقبل القيمة 'completed' (ربما يحتاج لتعديل Enum)." }
  }

  revalidatePath("/dashboard/orders")
  return { success: true }
}

// 5. موافقة التاجر على الحذف (يحذف الطلب من قاعدة البيانات نهائياً)
export async function approveOrderDeletion(orderId: string) {
  const supabase = await createClient()

  const ctx = await actingMerchantId()
  if (!ctx) {
    return { error: "يجب تسجيل الدخول" }
  }
  if (ctx.isStaff && !hasPermission(ctx, "sales") && !hasPermission(ctx, "warehouse")) {
    return { error: "لا تملك صلاحية معالجة القوائم" }
  }

  // نحذف الطلب مباشرة من قاعدة البيانات
  const { error } = await supabase
    .from("orders")
    .delete()
    .eq("id", orderId)
    .eq("merchant_id", ctx.merchantId)
    .eq("cancel_requested", true) // تأكيد أن المشتري طلب الحذف

  if (error) {
    return { error: error.message }
  }

  revalidatePath("/dashboard/orders")
  return { success: true }
}

// 6. اقتراح تعديلات على كميات القائمة وإعلام المشتري بها
// يخزن التعديلات في pending_edits ولا تُطبق فعلياً إلا بعد موافقة المشتري
export async function proposeOrderEdits(orderId: string, edits: { item_id: string, new_quantity: number }[]) {
  const supabase = await createClient()

  const ctx = await actingMerchantId()
  if (!ctx) {
    return { error: "يجب تسجيل الدخول" }
  }
  if (ctx.isStaff && !hasPermission(ctx, "sales") && !hasPermission(ctx, "warehouse")) {
    return { error: "لا تملك صلاحية معالجة القوائم" }
  }

  // جلب الطلب والتأكد من ملكيته وحالته
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("id, user_id, counter_actor, invoice_number, status, pending_edits")
    .eq("id", orderId)
    .eq("merchant_id", ctx.merchantId)
    .single()

  if (orderError || !order) {
    return { error: "لم يتم العثور على الطلب" }
  }
  if (order.counter_actor || !order.user_id) return { error: "لا يمكن اقتراح تعديلات على الفاتورة الحضورية" }
  if (order.status !== "pending") {
    return { error: "لا يمكن تعديل قائمة تم تجهيزها أو تسليمها" }
  }

  // يجب أن تبقى مادة واحدة متوفرة على الأقل — لعدم التوفر الكامل يُستخدم زر الرفض
  const positiveEdits = edits.filter(e => e.new_quantity > 0)
  if (positiveEdits.length === 0) {
    return { error: "جميع المواد غير متوفرة — استخدم زر «رفض» لإلغاء القائمة بالكامل" }
  }

  // جلب عناصر الطلب لبناء لقطة التعديلات
  const { data: items, error: itemsError } = await supabase
    .from("order_items")
    .select("id, product_name, product_price, quantity, unit_type")
    .eq("order_id", orderId)

  if (itemsError || !items || items.length === 0) {
    return { error: "تعذر جلب عناصر القائمة" }
  }

  const snapshotItems = edits
    .filter(e => items.some(it => it.id === e.item_id))
    .map(e => {
      const item = items.find(it => it.id === e.item_id)!
      return {
        item_id: item.id,
        product_name: item.product_name,
        product_price: item.product_price,
        unit_type: item.unit_type,
        old_quantity: item.quantity,
        new_quantity: Math.max(0, Math.floor(e.new_quantity)),
      }
    })

  // يجب ألا تكون الكميات المقترحة مطابقة للأصل كلها (لا تعديل حقيقي)
  if (snapshotItems.every(s => s.new_quantity === s.old_quantity)) {
    return { error: "لا يوجد أي تغيير فعلي على الكميات" }
  }

  const pendingEdits = {
    proposed_at: new Date().toISOString(),
    items: snapshotItems,
  }

  const { error: updateError } = await supabase
    .from("orders")
    .update({ pending_edits: pendingEdits })
    .eq("id", orderId)
    .eq("merchant_id", ctx.merchantId)
    .eq("status", "pending")

  if (updateError) {
    return { error: updateError.message }
  }

  // إشعار فوري للمشتري داخل التطبيق
  const changedList = snapshotItems
    .filter(s => s.new_quantity !== s.old_quantity)
    .map(s => `${s.product_name}: ${s.old_quantity} ← ${s.new_quantity > 0 ? s.new_quantity : "غير متوفر"}`)
    .join("، ")

  await supabase.from("notifications").insert({
    user_id: order.user_id,
    title: "تم تعديل قائمة مشترياتك",
    message: `عدّل التاجر كميات القائمة رقم #${order.invoice_number}: ${changedList}. افتح «تتبع مشترياتي» لمراجعة القائمة المعدلة والموافقة عليها أو إلغاء الشراء.\n[order_id:${order.id}]`,
  })

  // إشعار فوري (Push) للمشتري
  await sendNotificationToUser(
    order.user_id,
    "تم تعديل قائمة مشترياتك",
    `عدّل التاجر كميات القائمة رقم #${order.invoice_number}. افتح «تتبع مشترياتي» للموافقة على التغيير أو إلغاء الشراء.`
  )

  revalidatePath("/dashboard/orders")
  return { success: true, pending_edits: pendingEdits }
}

// 7. موافقة التاجر أو رفضه لمقترح تعديل وارد من موظف الدعم الفني
export async function respondToSupportEditRequest(
  logId: string,
  decision: "approve" | "reject"
): Promise<{ success: boolean; error?: string }> {
  const ctx = await actingMerchantId()
  if (!ctx) {
    return { success: false, error: "يجب تسجيل الدخول" }
  }
  if (ctx.isStaff && !hasPermission(ctx, "sales") && !hasPermission(ctx, "warehouse")) {
    return { success: false, error: "لا تملك صلاحية اعتماد تعديلات الفواتير" }
  }

  const { data: log, error: logErr } = await supabaseAdmin
    .from("support_operation_logs")
    .select("*")
    .eq("id", logId)
    .eq("merchant_id", ctx.merchantId)
    .eq("approval_status", "pending_merchant")
    .single()

  if (logErr || !log || !log.order_id) {
    return { success: false, error: "طلب التعديل غير موجود أو تمت معالجته مسبقاً." }
  }

  if (decision === "reject") {
    const { data: updatedLog, error: rejErr } = await supabaseAdmin
      .from("support_operation_logs")
      .update({ approval_status: "rejected" })
      .eq("id", log.id)
      .eq("approval_status", "pending_merchant")
      .select("id")

    if (rejErr || !updatedLog || updatedLog.length === 0) {
      return { success: false, error: "تعذر رفض التعديل أو تمت معالجته مسبقاً." }
    }

    if (log.staff_id) {
      const msg = `رفض التاجر مقترح التعديل على الفاتورة #${log.invoice_number} (${log.changes_summary}).`
      await supabaseAdmin.from("notifications").insert({
        user_id: log.staff_id,
        title: "تم رفض مقترح تعديل الفاتورة",
        message: msg,
      })
      await sendNotificationToUser(log.staff_id, "تم رفض مقترح تعديل الفاتورة", msg)
    }

    revalidatePath("/dashboard/orders")
    revalidatePath("/support")
    return { success: true }
  }

  // decision === "approve"
  const { data: order, error: orderErr } = await supabaseAdmin
    .from("orders")
    .select("*, order_items(*)")
    .eq("id", log.order_id)
    .eq("merchant_id", ctx.merchantId)
    .single()

  if (orderErr || !order) {
    return { success: false, error: "الطلب المرتبط غير موجود." }
  }
  if (order.counter_actor) {
    return { success: false, error: "الفاتورة الحضورية مقفلة ولا يمكن تعديلها." }
  }
  if (!["pending", "preparing"].includes(order.status)) {
    return { success: false, error: "لا يمكن تطبيق التعديل بعد تجهيز القائمة أو خروجها للتوصيل." }
  }

  let pickList: { id: string; status: string } | null = null
  if (order.status === "preparing") {
    const { data: pl } = await supabaseAdmin
      .from("picking_lists")
      .select("id, status")
      .eq("order_id", order.id)
      .maybeSingle()
    if (pl && pl.status !== "issued") {
      return { success: false, error: "تم جمع هذه القائمة بالفعل ولا يمكن تطبيق التعديل." }
    }
    pickList = pl
  }

  const snapshot = log.after_snapshot as {
    support_notes?: string | null
    items?: {
      id?: string
      product_id?: string | null
      name: string
      qty: number
      unit: string
      price?: number
    }[]
  } | null

  const proposedItems = snapshot?.items || []
  if (proposedItems.length === 0) {
    return { success: false, error: "تفاصيل البنود المقترحة فارغة." }
  }

  const currentItems = (order.order_items || []) as {
    id: string
    product_id: string | null
    product_name: string
    product_price: number
    quantity: number
    unit_type: string
  }[]

  // التحقق من الأسعار الفعلية ووحدات القياس من جدول products الخاص بالتاجر حصراً
  const currentById = new Map(currentItems.map((it) => [it.id, it]))
  const allProductIds = Array.from(
    new Set(
      [...currentItems.map((c) => c.product_id), ...proposedItems.map((p) => p.product_id)]
        .filter((id): id is string => Boolean(id))
    )
  )

  const [productsRes, warehouseRes] = await Promise.all([
    allProductIds.length > 0
      ? supabaseAdmin
          .from("products")
          .select("id, name, price, unit_type, units, stock_quantity")
          .eq("merchant_id", ctx.merchantId)
          .in("id", allProductIds)
      : Promise.resolve({ data: [], error: null }),
    supabaseAdmin
      .from("warehouses")
      .select("id")
      .eq("merchant_id", ctx.merchantId)
      .eq("is_default", true)
      .maybeSingle(),
  ])

  if (productsRes.error) {
    return { success: false, error: "تعذر التحقق من منتجات وأسعار المتجر." }
  }

  const prodMap = new Map((productsRes.data || []).map((p: any) => [String(p.id), p]))
  const defaultWarehouseId = warehouseRes.data?.id ?? null

  const verifiedNewItems: {
    product_id: string | null
    product_name: string
    product_price: number
    quantity: number
    unit_type: string
  }[] = []

  for (const prop of proposedItems) {
    const qty = Number(prop.qty)
    if (!Number.isInteger(qty) || qty < 1) {
      return { success: false, error: `كمية غير صالحة للمادة ${prop.name}` }
    }
    const existing = prop.id ? currentById.get(prop.id) : undefined
    const pid = prop.product_id || existing?.product_id || null
    const prod = pid ? prodMap.get(String(pid)) : undefined

    if (prod) {
      const units: { type: string; price?: number }[] =
        Array.isArray(prod.units) && prod.units.length > 0
          ? prod.units
          : [{ type: prod.unit_type || "وحدة", price: prod.price }]
      const matchedUnit = units.find((u) => u.type === prop.unit)
      const unitPrice = matchedUnit ? Number(matchedUnit.price || prod.price || 0) : Number(prod.price || 0)
      if (unitPrice <= 0) {
        return { success: false, error: `سعر غير صالح للمادة ${prod.name}` }
      }
      verifiedNewItems.push({
        product_id: prod.id,
        product_name: prod.name,
        product_price: unitPrice,
        quantity: qty,
        unit_type: matchedUnit?.type || prop.unit,
      })
    } else if (existing) {
      verifiedNewItems.push({
        product_id: existing.product_id,
        product_name: existing.product_name,
        product_price: Number(existing.product_price),
        quantity: qty,
        unit_type: existing.unit_type,
      })
    } else {
      return { success: false, error: `تعذر التحقق من المادة ${prop.name} في متجرك.` }
    }
  }

  // تسوية فروقات المخزون في المخزن الافتراضي
  const getMultiplier = (productId: string | null, unitType: string): number => {
    if (!productId) return 1
    const p = prodMap.get(String(productId))
    if (!p || !Array.isArray(p.units)) return 1
    const u = p.units.find((x: any) => x.type === unitType)
    return u && Number(u.multiplier_to_base) > 0 ? Number(u.multiplier_to_base) : 1
  }

  const oldBase = new Map<string, number>()
  for (const it of currentItems) {
    if (!it.product_id) continue
    const b = Math.ceil(Number(it.quantity) * getMultiplier(it.product_id, it.unit_type))
    oldBase.set(it.product_id, (oldBase.get(it.product_id) ?? 0) + b)
  }

  const newBase = new Map<string, number>()
  for (const it of verifiedNewItems) {
    if (!it.product_id) continue
    const b = Math.ceil(Number(it.quantity) * getMultiplier(it.product_id, it.unit_type))
    newBase.set(it.product_id, (newBase.get(it.product_id) ?? 0) + b)
  }

  const deltas: { productId: string; name: string; deltaBase: number }[] = []
  for (const pid of allProductIds) {
    const deltaBase = (newBase.get(pid) ?? 0) - (oldBase.get(pid) ?? 0)
    if (deltaBase !== 0) {
      deltas.push({ productId: pid, name: prodMap.get(pid)?.name || "مادة", deltaBase })
    }
  }

  if (deltas.length > 0) {
    const whMap = new Map<string, { id: string; quantity: number }>()
    if (defaultWarehouseId) {
      const { data: whRows } = await supabaseAdmin
        .from("warehouse_items")
        .select("id, product_id, quantity")
        .eq("warehouse_id", defaultWarehouseId)
        .eq("merchant_id", ctx.merchantId)
        .in("product_id", deltas.map((d) => d.productId))
      for (const r of whRows || []) {
        whMap.set(String(r.product_id), { id: r.id, quantity: Number(r.quantity || 0) })
      }
    }

    for (const d of deltas) {
      if (d.deltaBase <= 0) continue
      const wi = whMap.get(d.productId)
      const stock = wi ? wi.quantity : Number(prodMap.get(d.productId)?.stock_quantity || 0)
      if (stock < d.deltaBase) {
        return { success: false, error: `رصيد المخزن لا يكفي لزيادة/إضافة المادة ${d.name}` }
      }
    }

    for (const d of deltas) {
      const wi = whMap.get(d.productId)
      if (wi && defaultWarehouseId) {
        const nextBalance = wi.quantity - d.deltaBase
        let q = supabaseAdmin
          .from("warehouse_items")
          .update({ quantity: nextBalance, updated_at: new Date().toISOString() })
          .eq("id", wi.id)
        if (d.deltaBase > 0) q = q.gte("quantity", d.deltaBase)
        const { data: updRows, error: updErr } = await q.select("quantity")
        if (updErr || !updRows || updRows.length === 0) {
          return { success: false, error: `تعذر تحديث رصيد المخزن للمادة ${d.name}` }
        }
        await supabaseAdmin.from("warehouse_movements").insert({
          merchant_id: ctx.merchantId,
          warehouse_id: defaultWarehouseId,
          product_id: d.productId,
          kind: d.deltaBase > 0 ? "order_deduction" : "order_restore",
          quantity: -d.deltaBase,
          balance_after: Number(updRows[0].quantity),
          reference_type: "orders",
          reference_id: order.id,
          note: `اعتماد تعديل الدعم للفاتورة #${order.invoice_number}`,
          performed_by: ctx.userId,
        })
      } else {
        const cur = Number(prodMap.get(d.productId)?.stock_quantity || 0)
        await supabaseAdmin
          .from("products")
          .update({ stock_quantity: Math.max(0, cur - d.deltaBase) })
          .eq("id", d.productId)
          .eq("merchant_id", ctx.merchantId)
      }
    }
  }

  // استبدال order_items بالبنود المتحقّق منها
  const { error: delItemsErr } = await supabaseAdmin
    .from("order_items")
    .delete()
    .eq("order_id", order.id)
  if (delItemsErr) {
    return { success: false, error: "تعذر تحديث بنود الفاتورة." }
  }

  const { data: insertedItems, error: insItemsErr } = await supabaseAdmin
    .from("order_items")
    .insert(verifiedNewItems.map((it) => ({ order_id: order.id, ...it })))
    .select("id, product_id, product_name, quantity, unit_type")

  if (insItemsErr || !insertedItems) {
    return { success: false, error: "تعذر حفظ بنود الفاتورة المحدثة." }
  }

  const newSubtotal = verifiedNewItems.reduce((s, it) => s + it.product_price * it.quantity, 0)
  const newTotalRounded = roundTo250(newSubtotal + Number(order.delivery_fee || 0))
  const orderPatch: Record<string, unknown> = {
    subtotal: newSubtotal,
    total_rounded: newTotalRounded,
  }
  if (snapshot?.support_notes) {
    orderPatch.support_notes = snapshot.support_notes
  }

  const { error: ordUpdErr } = await supabaseAdmin
    .from("orders")
    .update(orderPatch)
    .eq("id", order.id)
  if (ordUpdErr && (ordUpdErr.code === "42703" || ordUpdErr.message?.includes("support_notes"))) {
    await supabaseAdmin
      .from("orders")
      .update({ subtotal: newSubtotal, total_rounded: newTotalRounded })
      .eq("id", order.id)
  }

  // مزامنة قائمة التجهيز إن كانت بحالة issued
  if (pickList) {
    await supabaseAdmin.from("picking_list_items").delete().eq("picking_list_id", pickList.id)
    await supabaseAdmin.from("picking_list_items").insert(
      insertedItems.map((it) => ({
        picking_list_id: pickList!.id,
        order_item_id: it.id,
        product_id: it.product_id,
        product_name: it.product_name,
        unit_type: it.unit_type,
        ordered_quantity: it.quantity,
        confirmed_quantity: it.quantity,
        shortage_quantity: 0,
      }))
    )
  }

  await supabaseAdmin
    .from("support_operation_logs")
    .update({ approval_status: "approved" })
    .eq("id", log.id)
    .eq("approval_status", "pending_merchant")

  if (log.staff_id) {
    const staffMsg = `وافق التاجر على تعديل الفاتورة #${order.invoice_number} وتم تطبيقه بنجاح.`
    await supabaseAdmin.from("notifications").insert({
      user_id: log.staff_id,
      title: "تمت الموافقة على تعديل الفاتورة",
      message: staffMsg,
    })
    await sendNotificationToUser(log.staff_id, "تمت الموافقة على تعديل الفاتورة", staffMsg)
  }

  if (order.user_id) {
    const buyerMsg = `تم تحديث فاتورتك رقم #${order.invoice_number} بموافقة التاجر. الإجمالي الجديد: ${newTotalRounded.toLocaleString("en-US")} د.ع\n[order_id:${order.id}]`
    await supabaseAdmin.from("notifications").insert({
      user_id: order.user_id,
      title: "تم تحديث فاتورتك",
      message: buyerMsg,
    })
    await sendNotificationToUser(order.user_id, "تم تحديث فاتورتك", buyerMsg)
  }

  revalidatePath("/dashboard/orders")
  revalidatePath("/dashboard/picking")
  revalidatePath("/support")
  return { success: true }
}
